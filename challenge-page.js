const fs = require('node:fs')
const path = require('node:path')
const { readPracticePack } = require('./lib/practice-pack')
const { buildDeck, gameNames, noteLabel, beatsLabel, isChallengeHandoff, readChallengeHandoff } = require('./lib/score-challenge')
const { unpackExcerpt } = require('./lib/class-excerpt')
const { sequence } = require('./lib/score')
const { applyTempo, metronomeBeats, tempoAt } = require('./lib/tempo-map')
const { grade } = require('./lib/rhythm-grade')
const { miniProgramFooter } = require('./mini-program-code.js')

function renderChallengePage(text) {
  const handoff = isChallengeHandoff(text) ? readChallengeHandoff(text) : null
  const pack = handoff?.pack || readPracticePack(text)
  if (!pack) throw Error('请选择翻谱练琴选段练习包 TXT')
  const score = unpackExcerpt(pack.score)
  const deck = buildDeck(pack)
  if (!deck.length) throw Error('所选小节无法生成这类题，请换小节或改选 rhythm')
  const events = sequence(score.bars)
  const notation = score.bars.map(bar => ({ number: bar.number, notes: bar.notes.map(note => ({
    pitch: noteLabel(note), length: beatsLabel(note.beats), tie: !!note.tieStart
  })) }))
  const questions = deck.map(q => ({
    ...q, name: gameNames[q.kind],
    notes: notation[q.index].notes,
    pitches: q.kind === 'ear' ? events.filter(n => n.bar === q.bar && n.midi !== null && !n.continuation).slice(0, 2).map(n => n.midi) : []
  }))
  const samples = require('./assets/ear-piano.json')
  const timeline = applyTempo(events, score.tempoMap).map(({ start, beats, midi, continuation, holdBeats, bar }) =>
    ({ start, beats, midi, continuation, holdBeats, bar }))
  const rhythm = { notation, timeline, clicks: metronomeBeats(score.bars, score.tempoMap, 0), leadBeats: score.pulses,
    leadScale: tempoAt(score.tempoMap || [], 0) }
  const body = JSON.stringify({ pack, questions, samples, rhythm, savedAnswers: handoff?.answers || [] }).replace(/</g, '\\u003c')
  return fs.readFileSync(path.join(__dirname, 'challenge-template.html'), 'utf8')
    .replace('<!-- MINI_PROGRAM_CODE -->', () => miniProgramFooter())
    .replace('/*__RHYTHM_ENGINE__*/', () => grade.toString() + '\n' + fs.readFileSync(path.join(__dirname, 'rhythm-panel.js'), 'utf8'))
    .replace('/*__PAYLOAD__*/null', () => body)
}

module.exports = { renderChallengePage }
