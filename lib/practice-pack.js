const { KEYS } = require('./score')
const header = 'FANPU_PRACTICE_PACK_V1'
const maxLength = 240000

function readPracticePack(content) {
  if (typeof content !== 'string') return null
  content = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!content.startsWith(header + '\n')) return null
  const invalid = () => { throw Error('练习包格式有误或超出 8 小节，请从翻谱练琴重新导出') }
  if (content.length > maxLength) invalid()
  let pack
  try { pack = JSON.parse(content.slice(header.length + 1)) } catch (_) { invalid() }
  const x = pack?.score
  const route = pack?.route
  if (route !== undefined && (!route || ![1,2,3].includes(route.stage) ||
      !Number.isFinite(route.targetTempo) || route.targetTempo < 8 || route.targetTempo > 960)) invalid()
  if (pack?.game !== undefined && !['mixed','memory','rhythm','ear'].includes(pack.game)) invalid()
  if (!x || typeof pack.reminder !== 'string' || pack.reminder.length > 120 ||
      typeof x.title !== 'string' || !x.title.trim() || x.title.length > 160 || !KEYS.includes(x.key) ||
      typeof x.meter !== 'string' || !/^(?:[1-9]|1[0-2])\/(2|4|8|16)$/.test(x.meter) || !['', 'F', 'G'].includes(x.clef) ||
      !['piano', 'violin', 'organ'].includes(x.voice) || !['staff', 'jianpu'].includes(x.view) ||
      !['rhythm', 'sing', 'listen'].includes(x.mode) || !Number.isFinite(x.tempo) || x.tempo < 8 || x.tempo > 960 ||
      !Array.isArray(x.bars) || !x.bars.length || x.bars.length > 8) invalid()
  let duration = 0
  let noteCount = 0
  const barNumbers = new Set()
  const bars = x.bars.map(bar => {
    if (!bar || !(typeof bar.number === 'string' || Number.isSafeInteger(bar.number)) ||
        !String(bar.number).trim() || !/^[\p{L}\p{N}. -]{1,20}$/u.test(String(bar.number)) ||
        barNumbers.has(String(bar.number)) ||
        !Array.isArray(bar.notes) || !bar.notes.length) invalid()
    barNumbers.add(String(bar.number))
    let beats = 0
    const notes = bar.notes.map(note => {
      if (!note || !Number.isFinite(note.beats) || note.beats <= 0 ||
          !['whole', 'half', 'quarter', 'eighth', '16th', '32nd', '64th'].includes(note.type) ||
          ![0, 1, 2].includes(note.dots)) invalid()
      const p = note.pitch
      if (p !== null && (!p || typeof p.step !== 'string' || !/^[A-G]$/.test(p.step) || !Number.isInteger(p.octave) || p.octave < 0 || p.octave > 8 ||
          !Number.isInteger(p.alter) || Math.abs(p.alter) > 2)) invalid()
      beats += note.beats
      noteCount++
      return { pitch: p && { step: p.step, octave: p.octave, alter: p.alter }, beats: note.beats,
        type: note.type, dots: note.dots, fullRest: note.fullRest === true, tieStart: note.tieStart === true,
        tieStop: note.tieStop === true, tupletLabel: /^(?:[1-9]|1[0-6])$/.test(note.tupletLabel) ? String(note.tupletLabel) : '' }
    })
    if (beats > Number(x.meter.split('/')[0]) + 0.001 || noteCount > 600) invalid()
    duration += beats
    return { number: String(bar.number), rehearsal: String(bar.rehearsal || '').slice(0, 40), notes }
  })
  let tempoMap
  if (x.tempoMap !== undefined) {
    if (!Array.isArray(x.tempoMap) || x.tempoMap.length > 4096) invalid()
    let lastBeat = -1
    tempoMap = x.tempoMap.map(point => {
      if (!point || !Number.isFinite(point.beat) || point.beat <= lastBeat || point.beat < 0 || point.beat >= duration ||
          !Number.isFinite(point.ratio) || point.ratio < 1 / 120 || point.ratio > 120) invalid()
      lastBeat = point.beat
      return { beat: point.beat, ratio: point.ratio }
    })
  }
  const { title, key, meter, clef, voice, view, mode, tempo } = x
  return { ...(pack.game ? { game: pack.game } : {}), ...(route ? { route: { stage: route.stage, targetTempo: route.targetTempo } } : {}), reminder: pack.reminder, score: { title, key, meter, clef, voice, view, mode, tempo, bars,
    voiceLabel: String(x.voiceLabel || '').slice(0, 160), ...(tempoMap?.length ? { tempoMap } : {}) } }
}

function writePracticePack(score, reminder, game, route) {
  const checked = readPracticePack(header + '\n' + JSON.stringify({ score, reminder, game, route }))
  return header + '\n' + JSON.stringify(checked) + '\n'
}

module.exports = { readPracticePack, writePracticePack }
