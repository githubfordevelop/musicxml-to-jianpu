const { readScore } = require('./lib/score')
const { packExcerpt } = require('./lib/class-excerpt')
const { readPracticePack, writePracticePack } = require('./lib/practice-pack')
const { buildDeck, retryChallenge, isChallengeHandoff, readChallengeHandoff, writeChallengeHandoff } = require('./lib/score-challenge')

function makePracticePack({ xml, part_id, line_id, title = '', from, to, tempo = 72, mode = 'rhythm', view = 'jianpu', voice, reminder = '', game }) {
  if (typeof xml !== 'string' || !xml.trim() || xml.length > 1048576) throw Error('请选择 1 MB 以内的 MusicXML')
  const score = readScore(xml, part_id, line_id, typeof title === 'string' ? title.slice(0, 80) : '')
  if (score.parts || score.lines) {
    return { parameter: score.parts ? 'part_id' : 'line_id', options: score.parts || score.lines }
  }
  const first = from === undefined ? 0 : score.bars.findIndex(bar => String(bar.number) === String(from))
  const last = to === undefined ? (from === undefined ? Math.min(1, score.bars.length - 1) : first) :
    score.bars.findIndex(bar => String(bar.number) === String(to))
  if (first < 0 || last < 0 || last < first) throw Error('请选择原谱中顺序正确的小节编号')
  if (last - first > 7) throw Error('一个练习包最多包含 8 小节')
  if (typeof reminder !== 'string' || reminder.length > 120) throw Error('练习提醒最多 120 字')
  const excerpt = packExcerpt(score, first, last, tempo, view, voice || score.suggestedVoice || 'piano', mode)
  const text = writePracticePack(excerpt, reminder.trim(), game)
  if (game && !buildDeck(readPracticePack(text)).length) throw Error('这段谱没有足够起音来制作这类题，请换小节或使用 --game rhythm')
  return { text }
}

function runCli() {
  const { readFileSync, writeFileSync, statSync } = require('node:fs')
  const { parseArgs } = require('node:util')
  const { basename, extname } = require('node:path')
  const { decodeXml } = require('./lib/xml-text')
  const { values } = parseArgs({
    options: {
      input: { type: 'string' }, output: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
      tempo: { type: 'string' }, mode: { type: 'string' }, view: { type: 'string' }, voice: { type: 'string' },
      reminder: { type: 'string' }, part: { type: 'string' }, line: { type: 'string' },
      game: { type: 'string' }, result: { type: 'string' }, pack: { type: 'string' }, cards: { type: 'string' }
    }
  })
  const { input, output, result: resultPath, pack, cards, part, line, tempo, ...selection } = values
  if ([input, resultPath, pack].filter(Boolean).length !== 1)
    throw Error('请选择一种输入：--input 原谱.musicxml、--pack 选段.txt 或 --result 挑战结果.txt')
  if ((!output && !cards) || (output && !/\.txt$/i.test(output)) || (cards && !/\.html$/i.test(cards)))
    throw Error('请指定 --output 练习包.txt、--cards 题卡.html，可同时生成两份')
  if (!input && (Object.keys(selection).length || [part, line, tempo].some(v => v !== undefined)))
    throw Error('结果和练习包已记录选段及速度，请移除原谱选择参数')
  if (statSync(input || pack || resultPath).size > 1048576) throw Error('请选择 1 MB 以内的曲谱或结果')
  const file = readFileSync(input || pack || resultPath)
  let result
  if (input) {
    const xml = decodeXml(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength))
    result = makePracticePack({
      ...selection, xml, part_id: part, line_id: line, title: basename(input, extname(input)),
      ...(tempo === undefined ? {} : { tempo: Number(tempo) })
    })
  } else {
    const { isRhythmTake, retryRhythmTake } = require('./lib/rhythm-take')
    const source = file.toString('utf8')
    const text = resultPath ? (isRhythmTake(source) ? retryRhythmTake(source) : retryChallenge(source)) : source
    if (isChallengeHandoff(text)) {
      const handoff = readChallengeHandoff(text)
      result = { text: writeChallengeHandoff(handoff.pack, handoff.answers) }
    } else {
      const checked = readPracticePack(text)
      if (!checked) throw Error('没有识别出翻谱练琴选段练习包')
      result = { text: writePracticePack(checked.score, checked.reminder, checked.game, checked.route) }
    }
  }
  if (result.options) {
    const flag = result.parameter === 'part_id' ? '--part' : '--line'
    process.stdout.write('请选择 ' + flag + ' 后重试\n' + result.options.map(option => option.id + '  ' + option.name).join('\n') + '\n')
    process.exitCode = 2
    return
  }
  const fs = require('node:fs')
  const files = []
  if (output) files.push([output, result.text])
  if (cards) files.push([cards, require('./challenge-page.js').renderChallengePage(result.text)])
  for (const [name] of files) if (fs.existsSync(name)) throw Error('文件已存在，请另选文件名：' + name)
  const created = []
  try {
    for (const [name, data] of files) {
      const descriptor = fs.openSync(name, 'wx')
      created.push(name)
      try { writeFileSync(descriptor, data, 'utf8') } finally { fs.closeSync(descriptor) }
    }
  } catch (error) {
    for (const name of created) fs.unlinkSync(name)
    throw error
  }
  process.stdout.write(created.join('\n') + '\n')
}

if (require.main === module) {
  try { runCli() }
  catch (error) {
    process.stderr.write(error.message + '\n')
    process.exitCode = 1
  }
}

module.exports = { makePracticePack }
