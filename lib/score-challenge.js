const { unpackExcerpt, packExcerpt } = require('./class-excerpt')
const { sequence } = require('./score')
const { applyTempo, sliceTempo, barBeats } = require('./tempo-map')
const { readPracticePack, writePracticePack } = require('./practice-pack')

const gameNames = { mixed: '综合挑战', memory: '旋律填空', rhythm: '节奏侦探', ear: '听辨走向' }
const resultHeader = 'FANPU_CHALLENGE_RESULT_V1\n'
const handoffHeader = 'FANPU_CHALLENGE_HANDOFF_V1\n'
const maxRounds = 8

function noteLabel(note) {
  return note.accidental + note.number + '̇'.repeat(note.above.length) + '̣'.repeat(note.below.length)
}

function beatsLabel(value) {
  const near = (a, b) => Math.abs(a - b) < 0.001
  for (const [num, den] of [[1, 2], [1, 3], [2, 3], [1, 4], [3, 4], [1, 6], [1, 8]]) {
    if (near(value, num / den)) return num + '/' + den + ' 拍'
  }
  return Number(value.toFixed(3)) + ' 拍'
}

function choicesFor(answer, alternatives, offset) {
  const choices = [...new Set([answer, ...alternatives])].slice(0, 3)
  const rotate = offset % choices.length
  return choices.slice(rotate).concat(choices.slice(0, rotate))
}

function barAttacksForListening(score, index) {
  const from = barBeats(score.bars.slice(0, index))
  const length = barBeats([score.bars[index]])
  const notes = sequence(score.bars).filter(n => n.bar === score.bars[index].number).map(n => ({
    ...n, start: n.start - from,
    ...(n.holdBeats ? { holdBeats: Math.min(n.holdBeats, from + length - n.start) } : {})
  }))
  return applyTempo(notes, sliceTempo(score.tempoMap, from, length))
}

function buildDeck(pack) {
  const score = unpackExcerpt(pack.score)
  const events = sequence(score.bars)
  const groups = score.bars.map((bar, index) => {
    const attacks = events.filter(note => note.bar === bar.number && note.midi !== null && !note.continuation)
    const questions = []
    const add = (kind, prompt, answer, alternatives, explanation, extra = {}) => {
      const choices = choicesFor(answer, alternatives, index + questions.length + 1)
      questions.push({ kind, bar: bar.number, index, prompt, answer, choices, explanation, ...extra })
    }
    if (attacks.length) {
      const target = attacks[Math.min(attacks.length - 1, Math.floor(attacks.length / 2))]
      const label = noteLabel(target)
      const noteIndex = Number(target.id.slice(target.id.lastIndexOf(':') + 1))
      add('memory', '记住旋律，再找出空格里的音。', label,
        [...attacks.map(noteLabel), '1', '2', '3', '5'], '空格处唱 ' + label + '。', { noteIndex })
    }
    if (attacks.length >= 2) {
      const a = attacks[0], b = attacks[1]
      const options = ['升高', '降低', '同音']
      const answer = b.midi > a.midi ? options[0] : b.midi < a.midi ? options[1] : options[2]
      add('ear', '听前两个起音。第二个音往哪里走？', answer, options,
        '从 ' + noteLabel(a) + ' 到 ' + noteLabel(b) + '，音高' + answer + '。')
    }
    add('rhythm', '这一小节有几次新的起音？', String(attacks.length) + ' 次',
      [attacks.length + 1, Math.max(0, attacks.length - 1), attacks.length + 2].map(n => n + ' 次'),
      '数每个新起的音，休止和从前面延续的音不用再敲。')
    if (attacks.length) {
      const longest = Math.max(...attacks.map(note => note.beats))
      add('rhythm', '这一小节里，新起的音最长写了几拍？', beatsLabel(longest),
        [1, 2, 0.5, 3, 4].map(beatsLabel), '本小节的新起音中，最长的谱面时值是 ' + beatsLabel(longest) + '。')
    }
    return pack.game && pack.game !== 'mixed' ? questions.filter(q => q.kind === pack.game) : questions
  })
  const deck = []
  // Visit every selected bar before giving a second question on the same bar.
  for (let round = 0; round < 4 && deck.length < maxRounds; round++) {
    groups.forEach((group, index) => {
      if (round >= group.length || deck.length >= maxRounds) return
      const position = pack.game && pack.game !== 'mixed' ? round : (index + round) % group.length
      deck.push(group[position])
    })
  }
  return deck
}

function scoreResult(pack, answers) {
  const deck = buildDeck(pack)
  if (!deck.length || !Array.isArray(answers) || answers.length > deck.length) throw Error('挑战记录与谱面不匹配')
  const wrong = new Map()
  let hits = 0
  answers.forEach((choice, index) => {
    const q = deck[index]
    if (!q.choices.includes(choice)) throw Error('挑战答案无效')
    if (choice === q.answer) hits++
    else wrong.set(q.bar, (wrong.get(q.bar) || 0) + 1)
  })
  const missed = [...wrong.entries()].sort((a, b) => b[1] - a[1] ||
    pack.score.bars.findIndex(bar => bar.number === a[0]) - pack.score.bars.findIndex(bar => bar.number === b[0]))
  return { hits, answered: answers.length, total: deck.length, missed: missed.map(([bar]) => bar) }
}

function normalizedRecord(pack, answers, complete) {
  const clean = readPracticePack(writePracticePack(pack?.score, pack?.reminder, pack?.game, pack?.route))
  const result = scoreResult(clean, answers)
  if (complete && result.answered !== result.total) throw Error('请先做完这一组挑战')
  if (!complete && (!result.answered || result.answered === result.total)) throw Error('请在答完第一题、整轮结束前导出进度')
  return { pack: clean, answers: [...answers], result }
}

function encodeRecord(pack, answers, complete) {
  const clean = normalizedRecord(pack, answers, complete)
  return (complete ? resultHeader : handoffHeader) + JSON.stringify({ pack: clean.pack, answers: clean.answers }) + '\n'
}

function decodeRecord(text, complete) {
  const header = complete ? resultHeader : handoffHeader
  const expected = complete ? '挑战结果' : '接着练进度'
  if (typeof text !== 'string' || text.length > 250000) throw Error('请选择翻谱练琴的' + expected + ' TXT')
  text = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!text.startsWith(header)) throw Error('请选择翻谱练琴的' + expected + ' TXT')
  let record
  try { record = JSON.parse(text.slice(header.length)) } catch (_) { throw Error('文件不完整，请重新导出') }
  return normalizedRecord(record?.pack, record?.answers, complete)
}

const writeChallengeResult = (pack, answers) => encodeRecord(pack, answers, true)
const readChallengeResult = text => decodeRecord(text, true)
const writeChallengeHandoff = (pack, answers) => encodeRecord(pack, answers, false)
const readChallengeHandoff = text => decodeRecord(text, false)
const isChallengeHandoff = text => typeof text === 'string' && /^\uFEFF?FANPU_CHALLENGE_HANDOFF_V1\r?\n/.test(text)

function retryChallenge(text) {
  const { pack, result } = readChallengeResult(text)
  const score = unpackExcerpt(pack.score)
  const bar = result.missed[0]
  const start = bar === undefined ? 0 : score.bars.findIndex(item => item.number === bar)
  const end = bar === undefined ? score.bars.length - 1 : start
  const tempo = bar === undefined ? pack.score.tempo : Math.max(8, Math.round(pack.score.tempo * 0.8))
  const excerpt = packExcerpt(score, start, end, tempo, pack.score.view, pack.score.voice, bar === undefined ? pack.score.mode : 'rhythm')
  const reminder = bar === undefined ? '这组挑战已全对。连起来演奏一次，再回听。' : '先听原谱第 ' + bar + ' 小节，再按慢速跟拍。'
  return writePracticePack(excerpt, reminder, bar === undefined ? 'mixed' : pack.game)
}

function compareChallenges(first, second) {
  const a = readChallengeResult(first), b = readChallengeResult(second)
  const identity = ({ pack }) => JSON.stringify([pack.game || 'mixed', pack.score.key, pack.score.meter, pack.score.bars])
  if (identity(a) !== identity(b)) throw Error('请选同一选段、同一种题组的两份结果')
  const deck = buildDeck(a.pack)
  const improved = [], revisit = []
  deck.forEach((q, i) => {
    const previous = a.answers[i] === q.answer
    const current = b.answers[i] === q.answer
    const target = current && !previous ? improved : !current ? revisit : null
    if (target) target.push({ bar: q.bar, kind: gameNames[q.kind], question: q.prompt })
  })
  return { title: a.pack.score.title, total: deck.length, firstHits: a.result.hits, secondHits: b.result.hits, improved, revisit }
}

module.exports = { gameNames, buildDeck, scoreResult, writeChallengeResult, readChallengeResult, retryChallenge, compareChallenges, noteLabel, beatsLabel, barAttacksForListening,
  isChallengeHandoff, writeChallengeHandoff, readChallengeHandoff }
