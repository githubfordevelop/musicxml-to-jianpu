const { readPracticePack, writePracticePack } = require('./practice-pack')
const { buildDeck } = require('./score-challenge')
const stops = [
  { title: '先把节奏敲稳', game:'rhythm', mode:'rhythm', factor:.8 },
  { title: '记住这一句', game:'memory', mode:'sing', factor:.9 },
  { title: '原速辨旋律', game:'ear', mode:'listen', factor:1 }
]

function routeStage(pack, number) {
  const stage = stops[number - 1]
  if (!Number.isInteger(number) || !stage) throw Error('请选择第 1、2 或 3 次练习')
  const targetTempo = pack.route?.targetTempo || pack.score.tempo
  const tempo = Math.max(8, Math.round(targetTempo * stage.factor))
  const score = { ...pack.score, tempo, mode: stage.mode }
  const route = { stage:number,targetTempo }
  let game = stage.game
  let title = stage.title
  let text = writePracticePack(score, pack.reminder, game, route)
  if (!buildDeck(readPracticePack(text)).length) {
    game = 'rhythm'
    title = number === 2 ? '记住休止的位置' : '原速数清起音'
    score.mode = 'rhythm'
    text = writePracticePack(score, pack.reminder, game, route)
  }
  return { stage:number, title, tempo, game, text }
}

module.exports = { routeStage }
