const { quantize } = require('./transcription')
const { decodeUtf8 } = require('./xml-text')
const { KEYS } = require('./score')

function lyricText(bytes) {
  let text
  try { text = decodeUtf8(bytes) }
  catch (_) { return '' }
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().replace(/^[\\/]+\s*/, '')
}

function attachLyrics(lyricsByTick, candidates) {
  // The selected track can use tied matches. A track's own lyrics take priority.
  const matches = candidates.filter(part => !part.percussion).map(part => {
    const notes = part.events.filter(note => lyricsByTick.has(note.startTick))
    return { notes, count: notes.length }
  })
  const best = Math.max(0, ...matches.map(match => match.count))
  const winners = matches.filter(match => match.count === best)
  if (!best) return
  for (const { notes } of winners) {
    for (const note of notes) {
      if (!note.lyrics) note.lyrics = [...new Set(lyricsByTick.get(note.startTick))]
        .map((text, i) => ({ number: String(i + 1), text }))
    }
  }
}

function readMidi(buffer) {
  const bytes = new Uint8Array(buffer)
  let pos = 0, limit = bytes.length
  const bad = () => { throw Error('MIDI 文件不完整或含不支持的事件') }
  const byte = () => { if (pos >= limit) bad(); return bytes[pos++] }
  const word = () => byte() * 256 + byte()
  const long = () => word() * 65536 + word()
  const tag = () => String.fromCharCode(byte(), byte(), byte(), byte())
  function variable() {
    let value = 0
    for (let i = 0; i < 4; i++) { const b = byte(); value = value * 128 + (b & 127); if (b < 128) return value }
    bad()
  }
  if (tag() !== 'MThd') bad()
  const header = long(), format = word(), tracks = word(), ppq = word()
  if (header < 6 || format > 1 || !ppq || ppq >= 32768 || tracks > 128) throw Error('请选择使用拍点计时的标准 MIDI 0 或 1 型文件')
  pos = 8 + header
  let meter = '4/4', signature
  let keySignature, keyChanges = false
  const tempos = new Map()
  const parts = []
  const separateLyrics = []
  for (let t = 0; t < tracks; t++) {
    limit = bytes.length
    if (tag() !== 'MTrk') bad()
    const length = long()
    limit = pos + length
    if (limit > bytes.length) bad()
    let tick = 0, status = 0, name = ''
    const sounding = new Map(), channels = new Map(), lyricsByTick = new Map()
    function finish(key, end) {
      const note = sounding.get(key)
      if (note && end > note.start) channels.get(key >> 8).push({ ...note, end })
      sounding.delete(key)
    }
    while (pos < limit) {
      tick += variable()
      if (bytes[pos] >= 128) status = byte()
      if (status === 255 || status === 240 || status === 247) {
        const type = status === 255 ? byte() : -1, size = variable()
        const end = pos + size
        if (end > limit) bad()
        if (type === 3) name = String.fromCharCode(...bytes.slice(pos, Math.min(end, pos + 48))).replace(/[^ -~]/g,'').trim()
        if (type === 5) {
          const text = lyricText(bytes.subarray(pos, end))
          if (text) {
            if (!lyricsByTick.has(tick)) lyricsByTick.set(tick, [])
            lyricsByTick.get(tick).push(text)
          }
        }
        if (type === 81 && size === 3) {
          const micros = byte() * 65536 + word()
          if (micros) tempos.set(tick, Math.round(60000000 / micros * 100) / 100)
        }
        if (type === 88 && size >= 2) {
          const top = byte(), bottom = 2 ** byte(), value = top + '/' + bottom
          if (!top || top > 12 || ![2,4,8,16].includes(bottom) || (tick && value !== (signature || '4/4'))) throw Error('暂不支持变拍或特殊拍号的 MIDI')
          meter = signature = value
        }
        if (type === 89 && size === 2) {
          const fifths = (byte() << 24) >> 24, mode = byte()
          if (Math.abs(fifths) <= 7 && mode <= 1) {
            if (tick === 0) keySignature ||= { key: KEYS[fifths + 7], mode: mode ? 'minor' : 'major' }
            else if (KEYS[fifths + 7] !== keySignature?.key || (mode ? 'minor' : 'major') !== keySignature?.mode) keyChanges = true
          }
        }
        pos = end; status = 0; continue
      }
      if (status < 128 || status >= 240) bad()
      const kind = status >> 4, channel = status & 15, a = byte()
      const b = kind === 12 || kind === 13 ? 0 : byte()
      if (a >= 128 || b >= 128) bad()
      const key = channel * 256 + a
      if (kind === 8 || kind === 9) {
        finish(key, tick / ppq)
        if (kind === 9 && b) {
          if (!channels.has(channel)) channels.set(channel, [])
          sounding.set(key, { start: tick / ppq, startTick: tick, midi: a })
        }
      }
    }
    for (const key of sounding.keys()) finish(key, tick / ppq)
    const trackParts = []
    for (const [channel, events] of channels) {
      if (!events.length) continue
      events.sort((a,b) => a.start - b.start || b.midi - a.midi)
      const melody = events.filter((e,i) => !i || e.start !== events[i-1].start)
      trackParts.push({ name: (name || '音轨 ' + (t + 1)) + ' · 通道 ' + (channel + 1), events: melody, percussion: channel === 9 })
    }
    if (lyricsByTick.size) {
      if (trackParts.length) attachLyrics(lyricsByTick, trackParts)
      else separateLyrics.push(lyricsByTick)
    }
    parts.push(...trackParts)
  }
  if (!parts.length) throw Error('这个 MIDI 没有音符轨')
  for (const lyrics of separateLyrics) {
    attachLyrics(lyrics, parts)
  }
  const bpm = tempos.get(0) || 120
  const tempoChanges = [...tempos].filter(([tick]) => tick > 0).sort((a, b) => a[0] - b[0])
    .map(([tick, bpm]) => ({quarter: tick / ppq, bpm}))
  return { meter, bpm, tempoChanges, parts, keySignature, keyChanges }
}
function midiNotes(part) {
  if (part.events.some(e => e.midi < 12 || e.midi > 119)) throw Error('所选声部有超出支持音域的音，请换一轨')
  return quantize(part.events, 1, false)
}
module.exports = { readMidi, midiNotes }
