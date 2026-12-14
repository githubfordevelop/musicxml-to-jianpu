const { readPracticePack, writePracticePack } = require('./practice-pack')
const prefix = 'FANPU:S1:'
const limit = 820
const types = ['whole','half','quarter','eighth','16th','32nd','64th']

function encodeCard(pack) {
  const { score, reminder, game } = pack
  const bars = score.bars.map(bar => [bar.number, bar.rehearsal, bar.notes.map(n => [
    n.pitch ? n.pitch.step + n.pitch.octave + ',' + n.pitch.alter : '',
    n.beats, types.indexOf(n.type), n.dots + (n.tieStart ? 4 : 0) + (n.tieStop ? 8 : 0) + (n.fullRest ? 16 : 0),
    ...(n.tupletLabel ? [n.tupletLabel] : [])
  ])])
  const fields = [score.title, score.key, score.meter, score.tempo, score.voice, score.view, score.mode,
    game || '', reminder, bars, score.clef, score.voiceLabel, score.tempoMap || [], ...(pack.route ? [[pack.route.stage,pack.route.targetTempo]] : [])]
  const text = prefix + JSON.stringify(fields).replace(/[^\x20-\x7e]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4,'0'))
  return text.length <= limit ? text : ''
}

function decodeCard(text) {
  if (typeof text !== 'string' || !text.startsWith(prefix)) throw Error('请扫描翻谱练琴的选段题卡')
  if (text.length > limit) throw Error('这张题卡内容过长，请用原 TXT 导入')
  try {
    const fields = JSON.parse(text.slice(prefix.length))
    if (!Array.isArray(fields) || ![13,14].includes(fields.length)) throw Error()
    const [title,key,meter,tempo,voice,view,mode,game,reminder,source,clef,voiceLabel,tempoMap,route] = fields
    const bars = source.map(([number,rehearsal,notes]) => ({ number, rehearsal, notes: notes.map(row => {
      const [tone, beats, type, flags, tupletLabel] = row
      if (!Array.isArray(row) || row.length < 4 || row.length > 5 || !Number.isInteger(type) ||
          !Number.isInteger(flags) || flags < 0 || flags > 31) throw Error()
      const match = typeof tone === 'string' && /^([A-G])([0-8]),(-?[0-2])$/.exec(tone)
      if (tone !== '' && !match) throw Error()
      return { pitch: match ? { step: match[1], octave: Number(match[2]), alter: Number(match[3]) } : null,
        beats, type: types[type], dots: flags & 3, tieStart: !!(flags & 4), tieStop: !!(flags & 8),
        fullRest: !!(flags & 16), tupletLabel }
    }) }))
    return readPracticePack(writePracticePack({ title,key,meter,tempo,voice,view,mode,bars,clef,voiceLabel,tempoMap },
      reminder, game || undefined, route === undefined ? undefined : { stage:route[0],targetTempo:route[1] }))
  } catch (_) { throw Error('这张选段题卡读不完整，请重新扫描或导入 TXT') }
}

function cardMatrix(text) {
  const qr = require('./vendor/qrcode')(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  return qr
}

function decodeTransfer(text) {
  if (typeof text === 'string' && text.startsWith('FANPU:H1:')) {
    const match = /^FANPU:H1:([0-2]{1,7}):(.+)$/.exec(text)
    if (!match || text.length > limit) throw Error('无法读取题卡进度，请使用进度 TXT')
    const pack = decodeCard(prefix + match[2])
    const { buildDeck, writeChallengeHandoff } = require('./score-challenge')
    const deck = buildDeck(pack)
    const answers = [...match[1]].map((value, i) => deck[i]?.choices[Number(value)])
    return writeChallengeHandoff(pack, answers)
  }
  const pack = decodeCard(text)
  return writePracticePack(pack.score, pack.reminder, pack.game, pack.route)
}

module.exports = { encodeCard, decodeCard, decodeTransfer, cardMatrix }
