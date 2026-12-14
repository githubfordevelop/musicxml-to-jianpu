const { sequence } = require('./score')
const { packExcerpt, unpackExcerpt } = require('./class-excerpt')
const { applyTempo } = require('./tempo-map')
const { grade } = require('./rhythm-grade')
const { readPracticePack, writePracticePack } = require('./practice-pack')
const header = 'FANPU_RHYTHM_TAKE_V1'
const isRhythmTake = text => typeof text === 'string' && /^\uFEFF?FANPU_RHYTHM_TAKE_V1\r?\n/.test(text)

function review(pack, taps) {
  const clean = readPracticePack(writePracticePack(pack?.score, pack?.reminder, pack?.game, pack?.route))
  const score = unpackExcerpt(clean.score)
  const events = applyTempo(sequence(score.bars), score.tempoMap)
  const end = events.reduce((n, e) => Math.max(n,e.start+e.beats),0) * 60000 / clean.score.tempo
  if (!events.some(e => e.midi !== null && !e.continuation)) throw Error('请选含起音的小节跟拍')
  if (!Array.isArray(taps) || !taps.length || taps.length > 1000 ||
      taps.some((t,i) => !Number.isSafeInteger(t) || t < -1000 || t > end + 2500 || (i && t < taps[i-1])))
    throw Error('这份跟拍记录的敲击时序不完整')
  return { pack: clean, taps: [...taps], grade: grade(events,taps,clean.score.tempo) }
}

function writeRhythmTake(pack, taps) {
  const record = review(pack,taps)
  return header + '\n' + JSON.stringify({ pack: record.pack, taps: record.taps }) + '\n'
}

function readRhythmTake(text) {
  if (!isRhythmTake(text) || text.length > 260000) throw Error('请选择翻谱练琴导出的跟拍记录 TXT')
  const json = text.slice(text.indexOf('\n') + 1)
  let record
  try { record = JSON.parse(json) } catch (_) { throw Error('跟拍记录不完整，请重新导出') }
  return review(record?.pack,record?.taps)
}

function retryRhythmTake(text) {
  const { pack, grade: result } = readRhythmTake(text)
  const score = unpackExcerpt(pack.score)
  const worst = result.worstBar
  const first = worst === undefined ? 0 : score.bars.findIndex(bar => bar.number === worst)
  const last = worst === undefined ? score.bars.length - 1 : first
  const tempo = worst === undefined ? pack.score.tempo : Math.max(8,Math.round(pack.score.tempo * 0.8))
  const note = '上次跟拍 ' + result.score + ' 分。' + (worst === undefined ? '原速连起来再练一遍。' :
    '原谱第 ' + worst + ' 小节慢练。' + result.hint)
  return writePracticePack(packExcerpt(score, first, last, tempo, pack.score.view, pack.score.voice, 'rhythm'),
    note.slice(0,120), 'rhythm')
}

module.exports = { isRhythmTake, writeRhythmTake, readRhythmTake, retryRhythmTake }
