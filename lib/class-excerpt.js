const { KEYS, makeNote } = require('./score')

const { sliceTempo, barBeats } = require('./tempo-map')
const { readPitch, noteType } = require('./staff-score')

function packExcerpt(score, start, end, tempo, view, voice, mode) {
  const denominator = Number(score.meter.split('/')[1])
  const bars = score.bars.slice(start, end + 1).map(bar => ({
    number: bar.number, rehearsal: bar.rehearsal || '',
    notes: bar.notes.map(note => ({
      pitch: note.midi === null ? null : readPitch(note, score.key), beats: note.beats, ...noteType(note, denominator),
      fullRest: note.tail === '（全小节）', tieStart: !!note.tieStart, tieStop: !!note.tieStop,
      tupletLabel: note.tupletLabel || ''
    }))
  }))
  const tempoMap = sliceTempo(score.tempoMap, barBeats(score.bars.slice(0, start)), barBeats(score.bars.slice(start, end + 1)))
  return { ...(tempoMap.length ? { tempoMap } : {}), title: score.title, key: score.key, meter: score.meter, clef: score.clef || '',
    voiceLabel: score.voiceLabel || '', voice, tempo, view, mode, bars }
}

function unpackExcerpt(excerpt) {
  const fifths = KEYS.indexOf(excerpt.key) - 7
  const bars = excerpt.bars.map(bar => ({ ...bar, notes: bar.notes.map(info => {
    const note = makeNote(info.pitch, info.beats, fifths, info.type, info.dots)
    if (info.fullRest) note.tail = '（全小节）'
    if (info.tieStart) note.tieStart = true
    if (info.tieStop) note.tieStop = true
    if (info.tupletLabel) note.tupletLabel = info.tupletLabel
    return note
  }) }))
  return { title: excerpt.title, meter: excerpt.meter, key: excerpt.key, clef: excerpt.clef,
    tempoMap: excerpt.tempoMap, voiceLabel: excerpt.voiceLabel, suggestedVoice: excerpt.voice, pulses: Number(excerpt.meter.split('/')[0]), bars,
    hasTies: bars.some(b => b.notes.some(n => n.tieStart || n.tieStop)),
    hasTuplets: bars.some(b => b.notes.some(n => n.tupletLabel)) }
}

module.exports = { packExcerpt, unpackExcerpt }
