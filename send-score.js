const fs = require('node:fs')
const path = require('node:path')
const { parseArgs } = require('node:util')
const { decodeXml } = require('./lib/xml-text')

const gateway = 'https://sparkling-tahr-d1gqo05830f366de9-1253231789.ap-shanghai.app.tcloudbase.com/fanpu-skill'
const maxFileBytes = 256 * 1024
let source
try {
  if (require('./_meta.json').slug === 'musicxml-to-jianpu') source = 'skillhub'
} catch (_) {}

async function sendScore(input, output, { fetchCode = fetch, from, to } = {}) {
  if (!input || !output || !/\.(?:musicxml|xml)$/i.test(input)) throw Error('请选择生成的 MusicXML 文件和导入码输出路径')
  const selected = from !== undefined || to !== undefined
  if (selected && (!from?.trim() || !to?.trim())) throw Error('请同时指定 --from 和 --to 的原谱小节编号')
  const outputStem = path.resolve(output.replace(/\.(?:png|jpe?g)$/i, ''))
  if (['png', 'jpg'].some(type => fs.existsSync(outputStem + '.' + type))) throw Error('导入码文件已存在，请使用不同的文件名')
  fs.accessSync(path.dirname(outputStem), fs.constants.W_OK)
  const inputInfo = fs.statSync(input)
  if (!inputInfo.isFile() || !inputInfo.size) throw Error('请选择有效的 MusicXML 文件')
  if (inputInfo.size > (selected ? 4 * 1024 * 1024 : maxFileBytes)) {
    throw Error(selected ? '请选择 4 MB 以内的本地 MusicXML' : '整谱超过 256 KB，请指定原谱小节范围生成选段导入码。')
  }
  const bytes = fs.readFileSync(input)
  let xml = decodeXml(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml) ||
      !/^\s*(?:<\?xml[^?]*\?>\s*)?<score-partwise(?:\s[^>]*)?>[\s\S]*<\/score-partwise>\s*$/.test(xml)) {
    throw Error('请选择由转谱工作台导出的普通 MusicXML 旋律谱')
  }
  let range
  if (selected) {
    const { readScore } = require('./lib/score')
    const { writeMusicXml, xmlSettings } = require('./score-formats.js')
    const score = readScore(xml, undefined, undefined, '', {
      from: from.trim(), to: to.trim(), allowSignatureChanges: true, maxBars: 400, maxNotes: 6000
    })
    if (!score.bars) throw Error('请先用转谱工作台导出单声部 MusicXML，再选择扫码导入的小节')
    const first = score.bars[0]
    if (first.notes[0]?.tieStop) delete first.notes[0].tieStop
    const last = score.bars.at(-1)
    if (last.notes.at(-1)?.tieStart) delete last.notes.at(-1).tieStart
    range = first.number === last.number ? first.number : first.number + '–' + last.number
    score.title = score.title.slice(0, Math.max(1, 80 - range.length - 5)) + ' · ' + range + ' 小节'
    xml = writeMusicXml(score, xmlSettings(xml).bpm || 72)
  }
  if (Buffer.byteLength(xml) > maxFileBytes) {
    throw Error(selected ? '所选小节仍超过 256 KB，请缩短范围。' : '整谱超过 256 KB，请指定原谱小节范围生成选段导入码。')
  }

  let response
  try {
    response = await fetchCode(gateway, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'score-import.create', xml, ...(source ? { source } : {}) })
    })
  } catch (_) { throw Error('连不上扫码导入服务。曲谱仍保存在本机') }
  let reply
  try { reply = await response.json() } catch (_) { throw Error('扫码导入服务未返回有效响应') }
  if (!response.ok) {
    const reason = typeof reply?.error === 'string' && reply.error.trim()
    throw Error(reason || '扫码导入服务返回 HTTP ' + response.status + '，暂时无法生成导入码')
  }
  const type = reply?.type
  if (!['jpg', 'png'].includes(type) || typeof reply.image !== 'string' || reply.image.length > 540000 ||
      !Number.isSafeInteger(reply.expiresAt) || reply.expiresAt <= Date.now()) throw Error('服务没有返回有效的导入码')
  const image = Buffer.from(reply.image, 'base64')
  const jpg = image[0] === 0xff && image[1] === 0xd8
  const png = image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  if ((type === 'jpg' && !jpg) || (type === 'png' && !png)) throw Error('导入码图片格式无效')
  const file = outputStem + '.' + type
  fs.writeFileSync(file, image, { flag: 'wx', mode: 0o600 })
  return { file, expiresAt: reply.expiresAt, ...(range ? { range } : {}) }
}

if (require.main === module) {
  async function run() {
    const { values } = parseArgs({ options: { input: { type: 'string' }, out: { type: 'string' }, preview: { type: 'string' },
      from: { type: 'string' }, to: { type: 'string' } } })
    if (!values.input || !values.out) throw Error('用法：node send-score.js --input 乐谱.musicxml --out 一次性导入码 [--preview 五线谱与简谱.html] [--from 12b --to 13]')
    let page
    let attachImportCode
    if (values.preview) {
      if (path.extname(values.preview).toLowerCase() !== '.html' ||
          path.dirname(path.resolve(values.preview)) !== path.dirname(path.resolve(values.out)) ||
          path.dirname(path.resolve(values.preview)) !== path.dirname(path.resolve(values.input))) {
        throw Error('请把同一份谱的 MusicXML、双谱 HTML 和导入码输出路径放在同一个目录')
      }
      page = fs.readFileSync(values.preview, 'utf8')
      fs.accessSync(values.preview, fs.constants.W_OK)
      const preview = require('./score-preview.js')
      preview.findImportStatus(page)
      attachImportCode = preview.attachImportCode
    }
    const code = await sendScore(values.input, values.out, values)
    if (values.preview) fs.writeFileSync(values.preview, attachImportCode(page, code))
    console.log(code.file)
    if (code.range) console.log('此码导入原谱第 ' + code.range + ' 小节。')
    if (values.preview) console.log('已更新双谱预览：' + path.resolve(values.preview))
    console.log('微信扫码，在「翻谱练琴」里换乐器试听、跟弹这份谱。')
    console.log('一次有效，截止北京时间 ' + new Date(code.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }))
  }
  run().catch(error => { console.error(error.message); process.exitCode = 1 })
}

module.exports = { sendScore }
