const { KEYS } = require('./score')
const STEPS = 'CDEFGAB'
const PITCH_CLASSES = [0, 2, 4, 5, 7, 9, 11]
const SHARPS = 'FCGDAEB'
const FLATS = 'BEADGCF'
const SIG_POSITIONS = {
  G: { sharp: [8, 5, 9, 6, 3, 7, 4], flat: [4, 7, 3, 6, 2, 5, 1] },
  F: { sharp: [6, 3, 7, 4, 1, 5, 2], flat: [2, 5, 1, 4, 0, 3, 6] }
}
const RESTS = { whole: '𝄻', half: '𝄼', quarter: '𝄽', eighth: '𝄾',
  '16th': '𝄿', '32nd': '𝅀', '64th': '𝅁' }
const DURATION = { 4: 'whole', 2: 'half', 1: 'quarter', 0.5: 'eighth',
  0.25: '16th', 0.125: '32nd', 0.0625: '64th' }

function readPitch(note, key) {
  if (note.pitch) return note.pitch
  const tonic = STEPS.indexOf(key[0])
  const stepIndex = (Math.max(0, tonic) + Number(note.number) - 1) % 7
  const pitchClass = PITCH_CLASSES[stepIndex]
  const octave = Math.round((note.midi - pitchClass) / 12) - 1
  return { step: STEPS[stepIndex], octave, alter: note.midi - ((octave + 1) * 12 + pitchClass) }
}

function noteType(note, denominator) {
  if (note.tail === '（全小节）') return { type: 'whole', dots: 0 }
  if (note.type) return { type: note.type, dots: note.dots || 0 }
  const quarterLength = note.beats * 4 / denominator
  const type = DURATION[quarterLength]
  if (type) return { type, dots: 0 }
  return { type: DURATION[quarterLength / 1.5] || 'quarter', dots: 1 }
}

function signedAccidental(alter) {
  if (alter === 0) return '♮'
  return alter < 0 ? '♭'.repeat(-alter) : '♯'.repeat(alter)
}

function staffSignature(key, time, clef, top) {
  const keyIndex = KEYS.indexOf(key)
  const fifths = keyIndex >= 0 ? keyIndex - 7 : 0
  const count = Math.abs(fifths)
  const marks = fifths < 0 ? 'flat' : 'sharp'
  const meter = time.split('/')
  const signature = SIG_POSITIONS[clef][marks].slice(0, count).map((pos, index) => ({
    id: index, x: 47 + index * 13, y: top - pos * 9, label: marks === 'flat' ? '♭' : '♯'
  }))
  const meterX = 52 + count * 13
  return { fifths, count, meter, signature, meterX, firstX: meterX + 55 }
}

function staffScore(score, { minMeasureWidth = 585 } = {}) {
  const pitches = score.bars.flatMap(bar => bar.notes.filter(note => note.midi !== null))
  const clef = score.clef || (pitches.length && pitches.filter(note => note.midi < 57).length > pitches.length / 2 ? 'F' : 'G')
  const base = clef === 'F' ? 18 : 30
  const position = pitch => pitch.octave * 7 + STEPS.indexOf(pitch.step) - base
  const positions = pitches.map(note => position(readPitch(note, score.key)))
  const top = Math.max(8, ...positions) * 9 + 38
  const height = top - Math.min(0, ...positions) * 9 + 30
  const initial = staffSignature(score.key, score.meter, clef, top)
  const lines = [0, 2, 4, 6, 8].map(pos => top - pos * 9)
  const bars = score.bars.map((bar, barIndex) => {
    const key = score.mixedSignatures ? bar.key : score.key
    const { fifths, count, meter, signature, meterX, firstX } = score.mixedSignatures
      ? staffSignature(key, bar.meter, clef, top) : initial
    const measureAccidentals = new Map()
    // Give every symbol room, then spread short measures across the visible staff.
    const advances = bar.notes.map(note => Math.max(34, Math.round(48 * Math.sqrt(note.beats))))
    const naturalWidth = advances.reduce((sum, advance) => sum + advance, 0)
    const width = Math.max(minMeasureWidth, firstX + naturalWidth + 24)
    const scale = (width - firstX - 24) / (naturalWidth || 1)
    let x = firstX
    const notes = bar.notes.map((note, index) => {
      const id = bar.number + ':' + index
      const { type, dots } = noteType(note, Number(meter[1]))
      const gap = advances[index] * scale
      const isMeasureRest = bar.notes.length === 1 && note.midi === null
      const next = { id, midi: note.midi, x: Math.round(isMeasureRest ? (firstX + width - 24) / 2 : x),
        y: top - 4 * 9, dots, dotY: -14, ledger: [], tuplet: note.tupletLabel || '' }
      x += gap
      if (note.midi === null) return { ...next, rest: RESTS[type] || RESTS.quarter }
      const pitch = readPitch(note, key)
      const pos = position(pitch)
      const keySteps = (fifths < 0 ? FLATS : SHARPS).slice(0, count)
      const name = pitch.step + pitch.octave
      const implied = keySteps.includes(pitch.step) ? Math.sign(fifths) : 0
      const previous = measureAccidentals.has(name) ? measureAccidentals.get(name) : implied
      measureAccidentals.set(name, pitch.alter)
      for (let step = -2; step >= pos; step -= 2) next.ledger.push((pos - step) * 9)
      for (let step = 10; step <= pos; step += 2) next.ledger.push((pos - step) * 9)
      const following = bar.notes[index + 1]
      const tieWidth = note.tieStart ? (following?.tieStop && following.midi === note.midi ? gap - 5 : 32) : 0
      return { ...next, y: top - pos * 9, dotY: pos % 2 === 0 ? -23 : -14, down: pos >= 4, hollow: type === 'whole' || type === 'half',
        tieWidth, tieFromPrevious: index === 0 && note.tieStop,
        stem: type !== 'whole', accidental: previous === pitch.alter ? '' : signedAccidental(pitch.alter),
        flags: Array.from({ length: note.underlines || 0 }, (_, flag) => flag * 8) }
    })
    return { number: bar.number, rehearsal: bar.rehearsal || '', barIndex, width, notes,
      ...(score.mixedSignatures ? { signature, meter, meterX } : {}) }
  })
  const { signature, meter, meterX } = initial
  return { clef, lines, height, top, signature, meter, meterX, bars }
}

module.exports = { staffScore, readPitch, noteType }
