const { readPracticePack, writePracticePack } = require('./practice-pack')
const { packExcerpt, unpackExcerpt } = require('./class-excerpt')
const { sequence } = require('./score')
const { applyTempo } = require('./tempo-map')
const { locateFingering } = require('./violin-fingering')
const header = 'FANPU_PLAY_V1\n'
const qrPrefix = 'FANPU:P1:'
const games = {
  gates: '同谱闯三关', detective: '节奏侦探', treasure: '找音寻宝',
  duet: '你一句，我一句', blind: '猜哪遍是今天的', warmup: '全班救一小节'
}
const valid = game => Object.hasOwn(games, game)
const isPlay = text => typeof text === 'string' && text.replace(/^\uFEFF/, '').startsWith(header)
const isPlayCode = text => typeof text === 'string' && text.startsWith(qrPrefix)

function writePlay(game, pack) {
  if (!valid(game)) throw Error('这个玩法无法打开')
  const checked = writePracticePack(pack.score, pack.reminder || '', pack.game, pack.route)
  return header + game + '\n' + checked
}

function readPlay(text) {
  text = text?.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!isPlay(text)) throw Error('请选择翻谱练琴玩法 TXT')
  const end = text.indexOf('\n', header.length)
  const game = text.slice(header.length, end)
  if (!valid(game)) throw Error('这个玩法无法打开，请更新翻谱练琴')
  const pack = readPracticePack(text.slice(end + 1))
  if (!pack) throw Error('找不到这张卡的原谱')
  return { game, pack }
}

function encodePlay(game, pack) {
  if (!valid(game)) throw Error('这个玩法无法打开')
  const code = require('./portable-card').encodeCard(pack)
  const text = code && qrPrefix + game + ':' + code.slice('FANPU:S1:'.length)
  return text.length <= 820 ? text : ''
}

function decodePlay(text) {
  if (!isPlayCode(text) || text.length > 820) throw Error('请扫描翻谱练琴的玩法卡')
  const end = text.indexOf(':', qrPrefix.length)
  if (end < 0) throw Error('玩法卡不完整')
  return writePlay(text.slice(qrPrefix.length, end), require('./portable-card').decodeCard('FANPU:S1:' + text.slice(end + 1)))
}

function tempoEvents(pack) {
  const score = unpackExcerpt(pack.score)
  return applyTempo(sequence(score.bars), score.tempoMap)
}

function splitDuet(pack) {
  const score = unpackExcerpt(pack.score)
  if (score.bars.length < 2) throw Error('合奏卡至少选两个小节')
  const boundary = Math.ceil(score.bars.length / 2)
  return [[0, boundary-1],[boundary, score.bars.length-1]].map(([first,last]) => ({
    score: packExcerpt(score, first, last, pack.score.tempo, pack.score.view, pack.score.voice, pack.score.mode),
    reminder: pack.reminder
  }))
}

function detectiveRound(pack, omitIndex, correctSide) {
  const score = unpackExcerpt(pack.score)
  const usable = score.bars.flatMap((bar, i) => {
    const events = require('./score-challenge').barAttacksForListening(score, i)
    return events.filter(event => event.midi !== null).length >= 2 ? [{ bar: bar.number, events }] : []
  })
  if (!usable.length) throw Error('节奏侦探需要一个至少有两个起音的小节')
  const { bar, events } = usable[omitIndex % usable.length]
  const starts = events.filter(event=>event.midi!==null)
  const omit = starts[omitIndex % starts.length]
  const changed = events.map(event => event === omit ? {...event, midi: null} : event)
  return { bar, correctSide, missedAttack: starts.indexOf(omit)+1, A: correctSide==='A'?events:changed, B: correctSide==='B'?events:changed }
}

function namedPitch(pitch) {
  return pitch.step + (pitch.alter < 0 ? '♭'.repeat(-pitch.alter) : '♯'.repeat(pitch.alter)) + pitch.octave
}

function treasureNotes(pack, violin) {
  return unpackExcerpt(pack.score).bars.flatMap(bar => bar.notes.filter(note => note.pitch && !note.tieStop &&
    (violin ? locateFingering(note.midi) : note.midi >= 21 && note.midi <= 108))
    .map(note => ({ bar: bar.number, midi: note.midi, label: namedPitch(note.pitch), finger: violin ? locateFingering(note.midi) : null })))
    .filter((note, i, all) => i === 0 || note.midi !== all[i-1].midi).slice(0, 8)
}

module.exports = { games, isPlay, isPlayCode, writePlay, readPlay, encodePlay, decodePlay, tempoEvents, splitDuet, detectiveRound, treasureNotes }
