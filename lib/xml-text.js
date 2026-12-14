const escapedByte = Array.from({ length: 256 }, (_, value) => '%' + value.toString(16).padStart(2, '0'))

function decodeUtf8(bytes) {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const parts = []
  let start = 0
  while (start < bytes.length) {
    let end = Math.min(start + 32768, bytes.length)
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end++
    parts.push(decodeURIComponent(Array.from(bytes.subarray(start, end), value => escapedByte[value]).join('')))
    start = end
  }
  return parts.join('').replace(/^\uFEFF/, '')
}

function decodeXml(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  const littleBom = bytes[0] === 0xff && bytes[1] === 0xfe
  const bigBom = bytes[0] === 0xfe && bytes[1] === 0xff
  const xmlStart = byte => byte === 60 || byte === 32 || byte === 9 || byte === 10 || byte === 13
  const little = littleBom || (xmlStart(bytes[0]) && bytes[1] === 0)
  const big = bigBom || (bytes[0] === 0 && xmlStart(bytes[1]))
  if (!little && !big) {
    try { return decodeUtf8(bytes) }
    catch (_) { throw Error('读不到谱面的文字，请从制谱软件导出 UTF-8 或 UTF-16 的 MusicXML') }
  }
  if (bytes.length % 2) throw Error('UTF-16 谱面文件不完整')
  const parts = []
  let units = []
  for (let i = littleBom || bigBom ? 2 : 0; i < bytes.length; i += 2) {
    units.push(little ? bytes[i] + bytes[i + 1] * 256 : bytes[i] * 256 + bytes[i + 1])
    if (units.length === 4096) {
      parts.push(String.fromCharCode(...units))
      units = []
    }
  }
  return parts.join('') + String.fromCharCode(...units)
}

module.exports = { decodeUtf8, decodeXml }
