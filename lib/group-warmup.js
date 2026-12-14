const { readChallengeResult, buildDeck } = require('./score-challenge')
const { readRhythmTake, isRhythmTake } = require('./rhythm-take')
const { writePracticePack } = require('./practice-pack')
const { packExcerpt, unpackExcerpt } = require('./class-excerpt')

function summarizeInput(text) {
  if (isRhythmTake(text)) {
    const { pack, grade } = readRhythmTake(text)
    return { pack, kind: '跟拍', bars: grade.bars.map(b => ({
      number: b.bar, mistakes: b.early + b.late + b.missed + b.extra,
      total: b.hit + b.early + b.late + b.missed + b.extra
    })) }
  }
  const { pack, answers } = readChallengeResult(text)
  const tally = new Map()
  buildDeck(pack).forEach((q,i) => {
    const bar = tally.get(q.bar) || { number:q.bar, mistakes:0, total:0 }
    bar.mistakes += Number(answers[i] !== q.answer)
    bar.total++
    tally.set(q.bar,bar)
  })
  return { pack, kind: '答题', bars: [...tally.values()] }
}

function makeWarmup(texts) {
  if (!Array.isArray(texts) || texts.length < 2 || texts.length > 40)
    throw Error('请选择同一练习的 2–40 份结果')
  const inputs = texts.map(summarizeInput), first = inputs[0]
  const { pack } = first
  function identity(input) {
    const s = input.pack.score
    return JSON.stringify([input.kind,s.key,s.meter,s.tempo,s.tempoMap || [],s.bars,
      input.kind === '答题' ? input.pack.game || 'mixed' : 'rhythm'])
  }
  const required = identity(first)
  if (inputs.some(input => identity(input) !== required))
    throw Error('请使用同一选段、同一速度、同一种练习的结果。跟拍和答题请分别汇总。')
  const rows = pack.score.bars.map(b => ({ number: b.number, reports: 0, withMistakes: 0, mistakes: 0, attempts: 0 }))
  for (const input of inputs) {
    for (const bar of input.bars) {
      const row = rows.find(item => item.number === bar.number)
      if (!bar.total) continue
      row.reports++; row.withMistakes += Number(bar.mistakes > 0)
      row.mistakes += bar.mistakes; row.attempts += bar.total
    }
  }
  const ranked = [...rows].filter(row => row.withMistakes).sort((a,b) => b.withMistakes - a.withMistakes ||
    b.mistakes / b.attempts - a.mistakes / a.attempts)
  const target = ranked[0], score = unpackExcerpt(pack.score)
  const start = target ? score.bars.findIndex(bar => bar.number === target.number) : 0
  const end = target ? start : score.bars.length - 1
  const tempo = target ? Math.max(8,Math.round(pack.score.tempo * .8)) : pack.score.tempo
  const reminder = target ? '合练热身：'+target.reports+' 份记录里有 '+target.withMistakes+' 份在第 '+target.number+' 小节需要再练。先慢速跟拍，再连起来弹。原速 '+pack.score.tempo+' 拍/分。' :
    '合练热身：这一组全对。原速 '+pack.score.tempo+' 拍/分。留意彼此的起音。'
  const game = first.kind === '跟拍' ? 'rhythm' : pack.game || 'mixed'
  const text = writePracticePack(packExcerpt(score,start,end,tempo,pack.score.view,pack.score.voice,'rhythm'), reminder.slice(0,120), game)
  return { title:score.title, kind:first.kind, count:inputs.length, rows, focus:target?.number || null, tempo, originalTempo:pack.score.tempo, text }
}

module.exports = { makeWarmup }
