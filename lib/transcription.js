const { wavSamples, frequency } = require('./pitch')
const { KEYS, makeNote } = require('./score')

function detectAudioEvents(buffer, rhythm, bpm) {
  const { samples, rate } = wavSamples(buffer, 20)
  return analyzeAudio(samples, rate, rhythm, bpm)
}

function* analysisFrames(rate, hop, window, sampleCount) {
  const framesPerSegment = Math.max(1, Math.floor(rate * 20 / hop))
  const frameCount = Math.max(0, Math.floor((sampleCount - window) / hop) + 1)
  for (let start = 0; start < frameCount; start += framesPerSegment) {
    const end = Math.min(frameCount, start + framesPerSegment)
    for (let frame = start; frame < end; frame++) yield frame * hop
  }
}

// Keep pitch runs and onset detection state across adjacent analysis segments.
function analyzeAudio(samples, rate, rhythm, bpm) {
  const hop = Math.round(rate * (rhythm ? 0.01 : 0.0125))
  const events = []
  if (rhythm) {
    let floor = 80, previous = 0, last = -1
    for (const i of analysisFrames(rate, hop, hop, samples.length)) {
      let sum = 0
      for (let j = i; j < i + hop; j++) sum += samples[j] ** 2
      const rms = Math.sqrt(sum / hop)
      const start = i / rate
      if (start - last > 0.09 && rms > Math.max(260, floor * 2.6, previous * 1.35)) {
        events.push({ midi: 60, start, end: start + 60 / bpm })
        last = start
      }
      floor += (rms - floor) * 0.07
      previous = rms
    }
    events.forEach((e, i) => { if (events[i + 1]) e.end = Math.min(e.end, events[i + 1].start) })
  } else {
    const win = Math.round(rate * 0.033), hi = Math.ceil(rate / 75)
    const values = new Float32Array(hi + 1)
    let run
    let level = 0
    for (const i of analysisFrames(rate, hop, Math.max(hop, win + hi), samples.length)) {
      // Measure short gaps independently of the longer pitch-analysis window.
      let sum = 0
      for (let j = i; j < i + hop; j++) sum += samples[j] ** 2
      const rms = Math.sqrt(sum / hop)
      if (rms < Math.max(175, level * 0.17)) { run = null; continue }
      level += (rms - level) * 0.12
      const hz = frequency(samples, i, win, Math.max(2, Math.floor(rate / 1300)), hi, rate, values)
      const midi = hz ? Math.round(69 + 12 * Math.log2(hz / 440)) : null
      if (midi === null) { run = null; continue }
      if (run?.midi !== midi) {
        run = { midi, start: i / rate, end: i / rate }
        events.push(run)
      }
      run.end = (i + hop) / rate
    }
  }
  const clean = events.filter(e => rhythm || e.end - e.start >= 0.075)
  if (!clean.length) throw Error(rhythm ? '没有听到清楚的拍点，请靠近麦克风再拍一次' : '没有识别到稳定音高，请单独哼唱或演奏一句')
  return clean
}

function audioEvents(buffer, rhythm, bpm) {
  return quantize(detectAudioEvents(buffer, rhythm, bpm), bpm / 60, true)
}

// Times in a source are either seconds or MIDI quarter notes.
function quantize(events, quartersPerUnit, trim) {
  const origin = trim ? events[0].start : 0
  const units = t => Math.round((t - origin) * quartersPerUnit * 4)
  const notes = []
  let cursor = 0
  for (let i = 0; i < events.length; i++) {
    const e = events[i], start = Math.max(cursor, units(e.start))
    if (start > cursor) notes.push({ midi: null, units: start - cursor })
    const next = events[i + 1]
    const stop = next ? Math.min(units(next.start), units(e.end)) : units(e.end)
    if (next && units(next.start) <= start) { cursor = start; continue }
    const length = Math.max(1, stop - start)
    notes.push({ midi: e.midi, units: length, from: e.start, to: e.end, ...(e.lyrics ? { lyrics: e.lyrics } : {}) })
    cursor = start + length
  }
  return notes
}

const spellings = ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B']
const steps = 'CDEFGAB'
const natural = [0, 2, 4, 5, 7, 9, 11]
const pitchClass = midi => (midi + 12) % 12
const profiles = {
  major: [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],
  minor: [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17]
}

function inferMidiKey(notes) {
  const weights = Array(12).fill(0)
  let last
  for (const note of notes) {
    if (note.midi === null) continue
    last = pitchClass(note.midi)
    weights[last] += Math.min(note.units, 16)
  }
  if (weights.filter(Boolean).length < 5) return null
  const average = weights.reduce((sum, weight) => sum + weight, 0) / 12
  const centered = weights.map(weight => weight - average)
  const magnitude = Math.hypot(...centered)
  if (!magnitude) return null
  const candidates = []
  for (const [mode, profile] of Object.entries(profiles)) {
    const mean = profile.reduce((sum, weight) => sum + weight, 0) / 12
    const normalized = profile.map(weight => weight - mean)
    const scale = magnitude * Math.hypot(...normalized)
    for (let root = 0; root < 12; root++) {
      const correlation = normalized.reduce((sum, weight, i) => sum + weight * centered[(root + i) % 12], 0) / scale
      candidates.push({ mode, root, rating: correlation + (root === last ? 0.09 : 0) })
    }
  }
  candidates.sort((a, b) => b.rating - a.rating)
  const [best, next] = candidates
  if (best.rating < 0.65 || best.rating - next.rating < 0.065) return null
  const relativeMajor = (best.root + (best.mode === 'minor' ? 3 : 0)) % 12
  const key = KEYS.filter(key => pitchClass(natural[steps.indexOf(key[0])] + (key[1] === '♯' ? 1 : key[1] === '♭' ? -1 : 0)) === relativeMajor)
    .sort((a, b) => Math.abs(KEYS.indexOf(a) - 7) - Math.abs(KEYS.indexOf(b) - 7))[0]
  return { key, mode: best.mode }
}

function spellMidi(midi, fifths) {
  const pc = pitchClass(midi)
  const alterations = (fifths < 0 ? 'BEADGCF' : 'FCGDAEB').slice(0, Math.abs(fifths))
  const scale = natural.map((tone, index) => {
    const step = steps[index], alter = alterations.includes(step) ? Math.sign(fifths) : 0
    return { step, alter, tone: tone + alter }
  })
  const inKey = scale.find(note => pitchClass(note.tone) === pc)
  const fallback = (fifths > 0 ? ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']
    : fifths < 0 ? ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'] : spellings)[pc]
  const step = inKey?.step || fallback[0]
  const alter = inKey?.alter ?? (fallback[1] === '#' ? 1 : fallback[1] === 'b' ? -1 : 0)
  return { step, alter, octave: (midi - natural[steps.indexOf(step)] - alter) / 12 - 1 }
}

const lengths = [[16,'whole',0],[12,'half',1],[8,'half',0],[6,'quarter',1],[4,'quarter',0],[3,'eighth',1],[2,'eighth',0],[1,'16th',0]]
function toScore(notes, meter, title, signature, options = {}) {
  const [pulses, denominator] = meter.split('/').map(Number)
  const capacity = pulses * 16 / denominator
  if (!Number.isInteger(capacity) || capacity <= 0) throw Error('拍号无法处理')
  if (!notes.some(n => n.midi !== null)) throw Error('至少需要一个音符')
  const bars = []
  const key = signature?.key || 'C'
  const fifths = KEYS.indexOf(key) - 7
  const { from = 1, maxBars = 80, maxNotes = 600 } = options
  let left = 0, count = 0, hasTies = false
  for (const { midi, units, lyrics } of notes) {
    if (!Number.isInteger(units) || units <= 0) throw Error('音符长度无效')
    const pitch = midi === null ? null : spellMidi(midi, fifths)
    for (let remaining = units; remaining;) {
      if (!left) { bars.push({ number: String(bars.length + from), notes: [] }); left = capacity }
      if (bars.length > maxBars || ++count > maxNotes) throw Error('请选取 ' + maxBars + ' 小节、' + maxNotes + ' 个音符以内的片段')
      const [size,type,dots] = lengths.find(([size]) => size <= Math.min(remaining, left))
      const note = makeNote(pitch, size * denominator / 16, fifths, type, dots)
      if (pitch && remaining === units && lyrics?.length) note.lyrics = lyrics
      if (pitch && remaining !== units) note.tieStop = true
      if (pitch && remaining > size) note.tieStart = hasTies = true
      bars[bars.length - 1].notes.push(note)
      left -= size
      remaining -= size
    }
  }
  return { title, meter, key, ...(signature?.mode ? { mode: signature.mode } : {}), pulses, bars, hasTies }
}
module.exports = { audioEvents, analyzeAudio, detectAudioEvents, inferMidiKey, quantize, toScore }
