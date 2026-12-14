const KEYS = ['C♭','G♭','D♭','A♭','E♭','B♭','F','C','G','D','A','E','B','F♯','C♯']
const STEPS = 'CDEFGAB'
const SEMITONES = [0, 2, 4, 5, 7, 9, 11]
const SHARPS = 'FCGDAEB'
const FLATS = 'BEADGCF'

const quarterLengths = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25, '32nd': 0.125, '64th': 0.0625 }

function writtenDuration(type, dots, quarters, normal, actual) {
  const matches = (name, count) =>
    Math.abs(quarters - quarterLengths[name] * (2 - 2 ** -count) * normal / actual) < 0.001
  if (type) return matches(type, dots) ? { type, dots } : null
  for (const name of Object.keys(quarterLengths)) {
    for (const count of dots ? [dots] : [0, 1, 2]) {
      if (matches(name, count)) return { type: name, dots: count }
    }
  }
  return null
}

function makeNote(pitch, beats, fifths, type, dots) {
  const flags = { eighth: 1, '16th': 2, '32nd': 3, '64th': 4 }
  const underlines = flags[type] || 0
  const tail = dots === 2 && type === 'half' ? '（' + beats + '拍）' : dots === 2 && type === 'whole' ? '– – – – – –' : type === 'half' ? (dots ? '– –' : '–') : type === 'whole' ? (dots ? '– – – – –' : '– – –') : ''
  const note = {
    beats, type, dots, underlines, tail, dot: tail ? '' : '·'.repeat(dots || 0),
    midi: null, number: '0', above: '', below: '', accidental: ''
  }
  if (!pitch) return note
  const { step, alter, octave } = pitch
  note.pitch = { step, alter, octave }
  const tonic = KEYS[fifths + 7][0]
  const distance = (STEPS.indexOf(step) - STEPS.indexOf(tonic) + 7) % 7
  const octaveMark = octave - 4 - (STEPS.indexOf(step) < STEPS.indexOf(tonic) ? 1 : 0)
  const expected = fifths > 0 && SHARPS.slice(0, fifths).includes(step) ? 1 :
    fifths < 0 && FLATS.slice(0, -fifths).includes(step) ? -1 : 0
  note.midi = (octave + 1) * 12 + SEMITONES[STEPS.indexOf(step)] + alter
  note.number = String(distance + 1)
  note.above = '•'.repeat(Math.max(0, octaveMark))
  note.below = '•'.repeat(Math.max(0, -octaveMark))
  const offset = alter - expected
  note.accidental = offset > 0 ? '♯'.repeat(offset) : offset < 0 ? '♭'.repeat(-offset) : ''
  return note
}

function sample() {
  const bars = [
    [['C',1],['D',1],['E',1],['G',1]],
    [['G',1],['E',1],['D',2]],
    [['E',0.5],['F',0.5],['G',1],['A',1],['G',1]],
    [['F',1],[null,1],['E',0.5],['D',0.5],['C',1]],
    [['D',1],['E',1],['F',1],['A',1]],
    [['G',0.5],['F',0.5],['E',1],['D',2]],
    [['E',1],['G',1],['F',1],['D',1]],
    [['C',4]]
  ]
  return {
    title: '晨光练习曲', key: 'C', meter: '4/4', pulses: 4,
    bars: bars.map((bar, i) => ({
      number: String(i + 1),
      notes: bar.map(([step, beats]) => makeNote(step && { step, alter: 0, octave: 4 }, beats, 0,
        ({ 0.5: 'eighth', 1: 'quarter', 2: 'half', 4: 'whole' })[beats], 0))
    }))
  }
}

function readScore(xml, partId, lineId, fileTitle = '', options = {}) {
  if (/<!ENTITY/i.test(xml)) throw Error('文件包含不支持的 XML 实体声明')
  const { DOMParser } = require('./xml-dom')
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
  if (root?.localName !== 'score-partwise') throw Error('请选择 score-partwise 格式的 MusicXML 文件')
  const { children, child, read, notationChoices, lineTiming, splitRest, readLyrics } = require('./score-lines')
  const parts = children(root, 'part')
  if (!parts.length) throw Error('谱面没有可用声部')
  const names = children(child(root, 'part-list'), 'score-part')
  if (!partId && parts.length > 1) {
    return { parts: parts.map(part => {
      const id = part.getAttribute('id')
      const name = names.find(item => item.getAttribute('id') === id)
      return { id, name: read(name, 'part-name') || id }
    }) }
  }
  const part = partId ? parts.find(item => item.getAttribute('id') === partId) : parts[0]
  if (!part) throw Error('找不到所选声部')
  const measures = children(part, 'measure')
  const numbers = measures.map((measure, index) => (measure.getAttribute('number') || String(index + 1)).slice(0, 10))
  function measureIndex(number, fallback) {
    if (!number) return fallback
    const index = numbers.indexOf(number)
    if (index < 0 || index !== numbers.lastIndexOf(number)) throw Error('找不到唯一的原谱小节编号 ' + number)
    return index
  }
  const first = measureIndex(options.from, 0)
  const last = measureIndex(options.to, options.from ? first : measures.length - 1)
  if (last < first && measures.length) throw Error('请按原谱顺序填写 --from 和 --to 的小节编号')
  const lines = notationChoices(measures)
  if (!lineId && lines.length > 1) return { lines: lines.map(({ id, name }) => ({ id, name })) }
  const line = lineId ? lines.find(item => item.id === lineId) : lines[0]
  if (lineId && !line) throw Error('找不到所选谱表与声部')
  const split = line && (lines.length > 1 || measures.some(measure => child(measure, 'backup') || child(measure, 'forward')))
  const partInfo = names.find(item => item.getAttribute('id') === part.getAttribute('id'))
  const partName = read(partInfo, 'part-name')
  const name = partName + ' ' + read(child(partInfo, 'score-instrument'), 'instrument-name')
  const suggestedVoice = /小提琴|\bviolin(?:o|s)?\b/i.test(name) ? 'violin' :
    /管风琴|管風琴|\b(?:organ|orgue|organo)\b/i.test(name) ? 'organ' :
    /钢琴|鋼琴|\b(?:piano|pianoforte)\b/i.test(name) ? 'piano' : ''
  let fifths = 0, divisions = 1, numerator = 4, denominator = 4, clef = '', mode = ''
  const usedNumbers = new Set()
  const bars = []
  let graceCount = 0
  let hasTies = false
  let hasTuplets = false
  for (let index = 0; index <= last; index++) {
    const measure = measures[index]
    const number = numbers[index]
    const location = '第 ' + number + ' 小节'
    const attributes = child(measure, 'attributes')
    const clefNode = children(attributes, 'clef').find(item => (item.getAttribute('number') || '1') === (line?.staff || '1'))
    if (!bars.length && clefNode) {
      const clefSign = read(clefNode, 'sign')
      if (clefSign === 'G' || clefSign === 'F') clef = clefSign
    }
    const keyNode = child(attributes, 'key')
    const key = read(keyNode, 'fifths')
    if (keyNode) mode = read(keyNode, 'mode')
    const beats = read(child(attributes, 'time'), 'beats')
    const beatType = read(child(attributes, 'time'), 'beat-type')
    const nextDivisions = Number(read(attributes, 'divisions') || divisions)
    const nextKey = key === '' ? fifths : Number(key)
    const nextNumerator = Number(beats || numerator)
    const nextDenominator = Number(beatType || denominator)
    if (!options.allowSignatureChanges && bars.length &&
        (nextKey !== fifths || nextNumerator !== numerator || nextDenominator !== denominator)) {
      throw Object.assign(Error(location + ' 更改了调号或拍号。可选取调号、拍号一致的一段，或单独导出简谱 PNG。'),
        { code: 'SCORE_SIGNATURE_CHANGE' })
    }
    fifths = nextKey
    divisions = nextDivisions
    numerator = nextNumerator
    denominator = nextDenominator
    if (index < first) continue
    if (!Number.isInteger(fifths) || Math.abs(fifths) > 7 || !Number.isInteger(numerator) || numerator < 1 ||
        numerator > 12 || ![2, 4, 8, 16].includes(denominator) || !(divisions > 0) || !Number.isFinite(divisions)) {
      throw Error(location + ' 的调号、拍号或时值不受支持')
    }
    const notes = []
    const measuredNotes = children(measure, 'note').filter(element => {
      if (!child(element, 'grace')) return true
      if (!line || ((read(element, 'staff') || '1') === line.staff && (read(element, 'voice') || '1') === line.voice)) graceCount++
      return false
    })
    let timed
    if (split) {
      try { timed = lineTiming(measure, line) }
      catch (error) { throw Error(location + '：' + error.message) }
    }
    if (timed && (!Number.isFinite(timed.end) || timed.end / divisions > numerator * 4 / denominator + 0.001)) {
      throw Error(location + ' 的声部时值超出拍号，请检查原谱')
    }
    const elements = timed?.events || measuredNotes.map(element => ({ element, duration: Number(read(element, 'duration')) }))
    let cursor = 0
    function restGap(target) {
      const quarters = (target - cursor) / divisions
      if (quarters < -0.001) throw Error(location + ' 的音符相互重叠，请另选一个声部')
      if (quarters > 0.001) {
        for (const rest of splitRest(quarters)) {
          notes.push(makeNote(null, rest.quarters * denominator / 4, fifths, rest.type, rest.dots))
        }
      }
      cursor = target
    }
    for (const { element, duration: length, onset } of elements) {
      if (timed) restGap(onset)
      const rest = child(element, 'rest')
      const measureRest = rest && rest.getAttribute('measure') === 'yes'
      const type = read(element, 'type')
      const dots = children(element, 'dot').length
      const pitch = child(element, 'pitch')
      const step = read(pitch, 'step')
      const octaveText = read(pitch, 'octave')
      const octave = Number(octaveText)
      const alter = Number(read(pitch, 'alter') || 0)
      const tuplet = child(element, 'time-modification')
      const actual = tuplet ? Number(read(tuplet, 'actual-notes')) : 1
      const normal = tuplet ? Number(read(tuplet, 'normal-notes')) : 1
      const duration = measureRest ? { type: 'whole', dots: 0 } : writtenDuration(type, dots, length / divisions, normal, actual)
      if ((!timed && child(element, 'chord')) ||
          !Number.isInteger(actual) || !Number.isInteger(normal) || actual < 1 || normal < 1 || actual > 16 || normal > 16 ||
          dots > 2 || !Number.isFinite(length) || !(length > 0) || (measureRest ? Math.abs(length / divisions - numerator * 4 / denominator) > 0.001 :
            !duration) ||
          (pitch ? !/^[A-G]$/.test(step) || !octaveText || !Number.isInteger(octave) || octave < 0 || octave > 8 ||
            !Number.isInteger(alter) || Math.abs(alter) > 2 : !rest)) {
        throw Error(location + ' 所选声部含有暂不支持的音符或时值')
      }
      const note = makeNote(pitch && { step, alter, octave }, length / divisions * denominator / 4, fifths, duration.type, duration.dots)
      if (measureRest) note.tail = '（全小节）'
      const notations = child(element, 'notations')
      if (pitch) {
        Object.assign(note, readLyrics(element))
        const ties = [...children(element, 'tie'), ...children(notations, 'tied')].map(tie => tie.getAttribute('type'))
        if (ties.includes('start') || ties.includes('continue')) note.tieStart = hasTies = true
        if (ties.includes('stop') || ties.includes('continue')) note.tieStop = hasTies = true
      }
      if (tuplet && actual !== normal) {
        note.tuplet = { actual, normal, start: children(notations, 'tuplet').some(item => item.getAttribute('type') === 'start') }
        hasTuplets = true
      }
      notes.push(note)
      cursor += length
    }
    if (timed && !notes.length && Math.abs(timed.end / divisions - numerator * 4 / denominator) < 0.001) {
      const fullRest = makeNote(null, numerator, fifths, 'whole', 0)
      fullRest.tail = '（全小节）'
      notes.push(fullRest)
      cursor = timed.end
    }
    if (timed) restGap(timed.end)
    if (!notes.length) continue
    let tupletGroup = null
    let left = 0
    for (const note of notes) {
      const ratio = note.tuplet
      if (!ratio) {
        tupletGroup = null
        continue
      }
      if (!left || ratio.start || !tupletGroup || ratio.actual !== tupletGroup.actual || ratio.normal !== tupletGroup.normal) {
        note.tupletLabel = String(ratio.actual)
        left = ratio.actual
        tupletGroup = ratio
      }
      left--
    }
    if (usedNumbers.has(number) || notes.reduce((total, note) => total + note.beats, 0) > numerator + 0.001) {
      throw Error(location + ' 编号重复或音符超过小节时值，请检查原谱')
    }
    usedNumbers.add(number)
    const rehearsals = children(measure, 'direction').flatMap(direction =>
      children(direction, 'direction-type').flatMap(kind =>
        children(kind, 'rehearsal').map(mark => mark.textContent.trim()).filter(Boolean)))
    const rehearsal = [...new Set(rehearsals)].join(' / ').slice(0, 40)
    const bar = rehearsal ? { number, rehearsal, notes } : { number, notes }
    if (options.allowSignatureChanges) {
      Object.assign(bar, { key: KEYS[fifths + 7], meter: numerator + '/' + denominator, mode })
    }
    bars.push(bar)
  }
  if (!bars.length || !bars.some(bar => bar.notes.some(note => note.midi !== null))) throw Error('没有找到可练习的音符')
  const { maxBars = 80, maxNotes = 600 } = options
  if (bars.length > maxBars || bars.reduce((n, bar) => n + bar.notes.length, 0) > maxNotes) {
    throw Object.assign(Error('请选择 ' + maxBars + ' 小节和 ' + maxNotes + ' 个音符以内的乐谱'), { code: 'SCORE_SIZE_LIMIT' })
  }
  const title = (read(child(root, 'work'), 'work-title') || read(root, 'movement-title') || fileTitle.trim() || '导入的练习曲').slice(0, 80)
  const creators = children(child(root, 'identification'), 'creator')
  const namesOfComposers = creators.filter(item => item.getAttribute('type') === 'composer')
    .map(item => item.textContent.trim()).filter(Boolean)
  const composerName = [...new Set(namesOfComposers)].join('、').slice(0, 120)
  const voiceLabel = [parts.length > 1 ? partName : '', split ? line.name : ''].filter(Boolean).join(' · ')
  const firstBar = bars[0]
  const key = firstBar.key || KEYS[fifths + 7]
  const meter = firstBar.meter || numerator + '/' + denominator
  const mixedSignatures = bars.some(bar => bar.key !== firstBar.key || bar.meter !== firstBar.meter || bar.mode !== firstBar.mode)
  mode = firstBar.mode ?? mode
  return { title, key, meter, pulses: Number(meter.split('/')[0]), clef, bars,
    ...(mixedSignatures ? { mixedSignatures } : {}),
    origin: require('./score-origin').readOrigin(root),
    ...(mode ? { mode } : {}), ...(graceCount ? { graceCount } : {}), ...(composerName ? { composerName } : {}), ...(voiceLabel ? { voiceLabel } : {}), ...(suggestedVoice ? { suggestedVoice } : {}), ...(hasTies ? { hasTies } : {}), ...(hasTuplets ? { hasTuplets } : {}) }
}

function sequence(bars) {
  let start = 0
  let previous = null
  let attack = null
  return bars.flatMap(bar => bar.notes.map((note, index) => {
    const event = { ...note, start, bar: bar.number, id: bar.number + ':' + index }
    if (note.midi !== null && note.tieStop && previous?.tieStart && previous.midi === note.midi) {
      event.continuation = true
      attack.holdBeats = (attack.holdBeats || attack.beats) + note.beats
    } else attack = event
    previous = event
    start += note.beats
    return event
  }))
}

module.exports = { KEYS, sample, readScore, sequence, makeNote }
