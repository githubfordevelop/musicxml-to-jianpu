#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { spawnSync } = require('node:child_process')
const { parseArgs } = require('node:util')
const { KEYS, readScore } = require('./lib/score')
const { decodeXml } = require('./lib/xml-text')
const { readMidi, midiNotes } = require('./lib/midi-input')
const { analyzeAudio, inferMidiKey, quantize, toScore } = require('./lib/transcription')
const { wavSamples } = require('./lib/pitch')
const { rightsOptions, scoreOrigin } = require('./lib/score-origin')
const { writePracticePack } = require('./lib/practice-pack')
const { packExcerpt } = require('./lib/class-excerpt')
const { normalKey, parseAbc, readNumbers, transpose, writeAbc, writeMidi, writeMusicXml, writeNumbers, xmlSettings } = require('./score-formats.js')
const { previewPage, attachImportCode, showImportError } = require('./score-preview.js')
const { pianoPreview } = require('./score-listen.js')
const audioExtensions = new Set(['.wav', '.m4a', '.aac', '.mp3', '.flac', '.ogg', '.opus'])
const scoreExtensions = new Set(['.musicxml', '.xml', '.mxl', '.txt', '.jianpu', '.mid', '.midi', '.abc'])
const maxAudioSeconds = 300
const longScoreLimits = { maxBars: 400, maxNotes: 6000 }

const formats = {
  musicxml: ['乐谱.musicxml', 'MusicXML 可编辑谱'],
  mid: ['试听.mid', 'MIDI 试听'],
  abc: ['旋律.abc', 'ABC 文本谱'],
  txt: ['简谱.txt', '简谱 TXT'],
  html: ['五线谱与简谱.html', '双谱预览'],
  png: ['简谱.png', '简谱图片']
}
const presets = {
  '4/4': [[1, 1, 1, 1], [1, 0.5, 0.5, 2], [1.5, 0.5, 1, 1]],
  '3/4': [[1, 1, 1], [0.5, 0.5, 1, 1], [1.5, 0.5, 1]],
  '2/4': [[1, 1], [0.5, 0.5, 1], [1.5, 0.5]],
  '6/8': [[0.5, 0.5, 0.5, 0.5, 0.5, 0.5], [1.5, 0.5, 0.5, 0.5], [1, 0.5, 0.5, 1]]
}
const arrayBuffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)

function python(script, args) {
  const run = spawnSync('python3', [path.join(__dirname, 'scripts', script), ...args], { maxBuffer: 4 * 1024 * 1024 })
  if (run.error) throw Error('该操作需要 Python 3：' + run.error.message)
  if (run.status !== 0) throw Error(run.stderr.toString('utf8').trim() || '无法生成请求的文件')
  if (run.stderr.length) process.stderr.write(run.stderr)
  return run.stdout
}

function integer(value, low, high, name) {
  if (!/^-?\d+$/.test(String(value)) || Number(value) < low || Number(value) > high) {
    throw Error(name + '应在 ' + low + '–' + high + ' 之间')
  }
  return Number(value)
}

function audioWindow(file, options) {
  const explicitLength = options['clip-length'] !== undefined
  const extension = path.extname(file).toLowerCase()
  const start = Number(options['clip-start'] ?? 0)
  const length = Number(options['clip-length'] ?? maxAudioSeconds)
  if (!Number.isFinite(start) || start < 0 || start > 86400 ||
      !Number.isFinite(length) || length <= 0 || length > maxAudioSeconds) {
    throw Error('请选择合法的录音片段，单次最多处理 5 分钟')
  }
  const durationError = () => Error('录音超过 5 分钟，请用 --clip-start 和 --clip-length 选择要转谱的片段')
  if (extension === '.wav' && !start && !explicitLength) {
    try { return wavSamples(arrayBuffer(fs.readFileSync(file)), maxAudioSeconds) }
    catch (error) { if (error.code === 'WAV_DURATION_LIMIT') throw durationError() }
  }
  const rate = 16000
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-protocol_whitelist', 'file,pipe', '-ss', String(start), '-i', path.resolve(file), '-t', String(explicitLength ? length : length + 0.25),
    '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'],
    { maxBuffer: (maxAudioSeconds + 1) * rate * 2, timeout: 25000 })
  if (run.error?.code === 'ENOENT') throw Error('找不到 FFmpeg。请安装 FFmpeg、加入 PATH，并运行 ffmpeg -version 确认；也可先将录音另存为 16 位 PCM WAV，再直接导入')
  if (run.error || run.status !== 0 || !run.stdout?.length) throw Error('无法解码这个音频片段，请检查文件和起始时间')
  const pcm = run.stdout
  if (pcm.length > maxAudioSeconds * rate * 2) throw durationError()
  const header = Buffer.from('524946460000000057415645666d74201000000001000100803e0000007d0000020010006461746100000000', 'hex')
  header.writeUInt32LE(pcm.length + 36, 4)
  header.writeUInt32LE(pcm.length, 40)
  return wavSamples(arrayBuffer(Buffer.concat([header, pcm])), maxAudioSeconds)
}

function generate(kind, options) {
  const key = normalKey(options.key || 'C')
  const meter = options.meter || '4/4'
  if (!KEYS.includes(key) || !presets[meter]) throw Error('生成练习支持大调与 2/4、3/4、4/4、6/8 拍')
  const bars = integer(options.bars || '4', 1, 32, '小节数')
  const seed = integer(options.seed || '17', 0, 4294967295, '种子')
  const level = options.level || 'beginner'
  const names = { melody: '原创旋律练习', rhythm: '节奏练习', scale: '音阶练习' }
  if (!Object.hasOwn(names, kind) || !['beginner','intermediate'].includes(level)) {
    throw Error('请选择 melody、rhythm 或 scale，级别用 beginner 或 intermediate')
  }
  let random = seed
  const next = max => {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0
    return Math.floor(random / 4294967296 * max)
  }
  const noteToken = { 0.5: '_', 1: '', 1.5: '.', 2: ' -', 3: ' - -', 4: ' - - -' }
  const scale = [1,2,3,4,5,6,7,8,7,6,5,4,3,2]
  let position = 0, degree = 1
  const sections = Array.from({ length: bars }, (_, index) => {
    const choices = presets[meter]
    const cadence = kind === 'melody' && index === bars - 1 && bars > 1
    const quarterLengths = cadence ? [choices[0].reduce((sum,n) => sum + n, 0)] :
      choices[level === 'beginner' && index === 0 ? 0 : next(level === 'beginner' ? 2 : 3)]
    return quarterLengths.map((duration, noteAt) => {
      if (cadence) return '1' + noteToken[duration]
      if (kind === 'rhythm') return (noteAt > 0 && next(5) === 0 ? '0' : '1') + noteToken[duration]
      if (kind === 'scale') {
        const note = scale[position++ % scale.length]
        return (note === 8 ? "1'" : note) + noteToken[duration]
      }
      const choices = level === 'beginner' ? [-1,0,1,2] : [-2,-1,1,2,3]
      const note = degree
      degree = Math.min(level === 'beginner' ? 5 : 8, Math.max(1, degree + choices[next(choices.length)]))
      return (note === 8 ? "1'" : note) + noteToken[duration]
    }).join(' ')
  })
  return readNumbers(sections.join(' | '), options.title || names[kind], key, meter)
}

function choices(name, options, indexed = true) {
  const error = Error('请选择 --' + name + '：\n' + options.map((label, index) =>
    (indexed ? (index + 1) + '  ' : '') + label).join('\n'))
  error.exitCode = 2
  throw error
}

function readInput(options, notices) {
  const name = options.input
  const extension = path.extname(name).toLowerCase()
  const audioInput = audioExtensions.has(extension)
  const file = fs.statSync(name)
  if (!file.isFile() || file.size > (audioInput ? 50 : 4) * 1024 * 1024) {
    throw Error('请选择 4 MB 以内的谱件或 50 MB 以内的录音文件')
  }
  const title = path.basename(name, extension)
  if (audioInput) {
    const mode = options['audio-mode'] || options['wav-mode']
    if (!['melody', 'rhythm'].includes(mode) || !options.tempo) {
      throw Error('音频请选择 --audio-mode melody（哼唱）或 rhythm（拍手），并填写 --tempo')
    }
    const bpm = integer(options.tempo, 30, 320, '速度')
    const { samples, rate } = audioWindow(name, options)
    const duration = samples.length / rate
    const events = analyzeAudio(samples, rate, mode === 'rhythm', bpm)
    const notes = quantize(events, bpm / 60, duration <= 20)
    if (notes.some(note => note.midi !== null && (note.midi < 12 || note.midi > 119))) throw Error('录音估算音高超出可写谱音域')
    notices.push('这是本地音频估算初稿。请对照原录音核对音高和时值。')
    if (duration > 20) notices.push('已按最长 20 秒的连续分析段处理 ' + duration.toFixed(1) + ' 秒，合成同一份谱。')
    return { score: toScore(notes, options.meter || '4/4', title, undefined, longScoreLimits), bpm }
  }
  const content = extension === '.mxl' ? python('read_mxl.py', [name]) : fs.readFileSync(name)
  if (['.musicxml', '.xml', '.mxl'].includes(extension)) {
    const xml = decodeXml(arrayBuffer(content))
    const formats = options.formats?.split(',').map(format => format.trim().toLowerCase())
    const allowSignatureChanges = !options.practice && formats?.some(format => format !== 'png') &&
      formats.every(format => ['html', 'png', 'musicxml', 'txt'].includes(format))
    const range = { from: options.from, to: options.to, allowSignatureChanges, ...longScoreLimits }
    let result = readScore(xml, options.part, undefined, '', range)
    if (result.parts) choices('part', result.parts.map(part => part.id + '  ' + part.name), false)
    if (result.lines) {
      if (!options.line) choices('line', result.lines.map(item => item.name))
      const lineIndex = integer(options.line, 1, result.lines.length, '声部序号')
      result = readScore(xml, options.part, result.lines[lineIndex - 1].id, title, range)
      notices.push('已提取选定谱表和声部。')
    } else if (options.line) throw Error('该谱无需选择声部')
    if (!result.title || result.title === '导入的练习曲') result.title = title
    if (result.graceCount) notices.push('已跳过 ' + result.graceCount + ' 个装饰音。')
    notices.push('生成的是单声部练习谱。MusicXML 用于保留这一声部的音高、时值和小节号，原谱版面、反复结构和速度变化由原件保留。')
    const { bpm } = xmlSettings(xml, options.part)
    return { score: result, bpm, rangeApplied: true }
  }
  if (extension === '.mid' || extension === '.midi') {
    const midi = readMidi(arrayBuffer(content))
    if (!options.track && midi.parts.length > 1) choices('track', midi.parts.map(part => part.name))
    const track = integer(options.track || '1', 1, midi.parts.length, '音轨序号')
    const part = midi.parts[track - 1]
    const notes = midiNotes(part)
    const explicitKey = options.key && normalKey(options.key)
    if (explicitKey && !KEYS.includes(explicitKey)) throw Error('请选择可用的调号，例如 C、Eb 或 F#')
    const estimate = !explicitKey && !midi.keySignature && !part.percussion && inferMidiKey(notes)
    const signature = explicitKey ? { key: explicitKey } : midi.keySignature || estimate || undefined
    if (explicitKey) notices.push('写谱调号采用指定的 ' + explicitKey + '，音高保持原样。')
    else if (estimate) notices.push('根据所选轨旋律估计调号为 ' + estimate.key + '（' +
      (estimate.mode === 'minor' ? '关系小调' : '大调') + '）。如有原谱调号，请用 --key 指定。')
    else if (!midi.keySignature) notices.push('没有足够依据判断 MIDI 调号，暂按 C 调排版，可用 --key 指定调号。')
    if (midi.keyChanges) notices.push('MIDI 中后续的调号变化暂不写入，请按转调处拆分后分别指定调号。')
    notices.push('MIDI 选轨按单声部旋律转写。同起音保留最高音，并量化到十六分音符。')
    const [beats, denominator] = midi.meter.split('/').map(Number)
    const capacity = beats * 16 / denominator
    const count = Math.ceil(notes.reduce((sum, note) => sum + note.units, 0) / capacity)
    const from = options.from ? integer(options.from, 1, count, '开始小节') : 1
    const to = options.to ? integer(options.to, from, count, '结束小节') : options.from ? from : count
    const start = (from - 1) * capacity
    const end = to * capacity
    let offset = 0
    const selection = notes.flatMap(note => {
      const onset = offset
      offset += note.units
      const units = Math.min(end, offset) - Math.max(start, onset)
      if (units <= 0) return []
      return [{ ...note, units, ...(onset < start ? { lyrics: undefined } : {}) }]
    })
    return { score: toScore(selection, midi.meter, title, signature, { from, ...longScoreLimits }),
      bpm: midi.tempoChanges.filter(point => point.quarter <= start / 4).at(-1)?.bpm || midi.bpm,
      changes: midi.tempoChanges, rangeApplied: true }
  }
  const contentText = content.toString('utf8')
  if (extension === '.abc') {
    const score = parseAbc(contentText, title)
    return { score, bpm: score.tempo }
  }
  if (extension === '.txt' || extension === '.jianpu') return { score: readNumbers(contentText, title, options.key, options.meter) }
  throw Error('支持 MusicXML、MXL、简谱 TXT、基础 ABC、MIDI 或 WAV、M4A、MP3 等音频')
}

function excerpt(score, firstNumber, lastNumber, rangeApplied) {
  if (!firstNumber && !lastNumber) return score
  const first = !rangeApplied && firstNumber ? score.bars.findIndex(bar => bar.number === firstNumber) : 0
  const last = rangeApplied ? score.bars.length - 1 : lastNumber ? score.bars.findIndex(bar => bar.number === lastNumber) : first
  if (first < 0 || last < first) throw Error('请按原谱顺序填写 --from 和 --to 的小节编号')
  const bars = score.bars.slice(first, last + 1).map(bar => ({ ...bar, notes: bar.notes.map(note => ({ ...note })) }))
  bars[0].notes[0].tieStop = false
  bars.at(-1).notes.at(-1).tieStart = false
  const count = bars.flatMap(bar => bar.notes)
  return { ...score, bars, hasTies: count.some(note => note.tieStart), hasTuplets: count.some(note => note.tuplet) }
}

function readFromUrl(options) {
  const source = options['input-url']
  const url = URL.canParse(source) ? new URL(source) : null
  if (!url || url.protocol !== 'https:' || url.username || url.password) {
    throw Error('请提供公开的 HTTPS 曲谱文件链接')
  }
  const filename = path.basename(decodeURIComponent(path.basename(url.pathname)))
  const extension = path.extname(filename).toLowerCase()
  const audio = audioExtensions.has(extension)
  if (!audio && !scoreExtensions.has(extension)) {
    throw Error('请使用 MusicXML、MIDI、简谱、ABC 或音频文件的直链。PDF 和图片可在小程序中看原谱。')
  }
  const temporary = fs.mkdtempSync(path.join(tmpdir(), 'fanpu-url-'))
  try {
    const input = path.join(temporary, filename)
    const result = spawnSync('curl', ['--disable', '--fail', '--silent', '--show-error', '--location',
      '--proto', '=https', '--proto-redir', '=https', '--max-redirs', '5', '--connect-timeout', '10',
      '--max-time', '30', '--max-filesize', String((audio ? 50 : 4) * 1024 * 1024),
      '--output', input, '--', url.href], { encoding: 'utf8', timeout: 35000 })
    if (result.error?.code === 'ENOENT') throw Error('直接读取链接需要本机 curl')
    if (result.status !== 0) throw Error('无法读取链接里的文件，请检查链接权限、网络或文件大小')
    if (!fs.statSync(input).size) throw Error('该链接没有返回曲谱文件')
    return writeBundle({ ...options, input, source: options.source ?? url.origin + url.pathname })
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true })
  }
}

// Backups stay on the destination filesystem so restoration only needs rename.
function publishFiles(payload, output, options) {
  const exists = fs.lstatSync(output, { throwIfNoEntry: false })
  if (!exists) fs.mkdirSync(output)
  else if (!options.force || !exists.isDirectory()) throw Error('输出目录不可用，请检查路径和 --force')
  const directories = []
  const files = []
  const input = options.input && fs.realpathSync(options.input)
  function plan(source, destination) {
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      const from = path.join(source, entry.name)
      const to = path.join(destination, entry.name)
      const old = fs.lstatSync(to, { throwIfNoEntry: false })
      if (entry.isDirectory()) {
        if (old && !old.isDirectory()) throw Error('目录冲突：' + to)
        if (!old) directories.push(to)
        plan(from, to)
      } else {
        if (old && (!options.force || !old.isFile() || fs.realpathSync(to) === input)) {
          throw Error('无法覆盖输入文件、链接或目录：' + to)
        }
        files.push({ from, to, old })
      }
    }
  }
  const undo = []
  let backup
  try {
    plan(payload, output)
    backup = fs.mkdtempSync(path.join(output, '.fanpu-'))
    for (const directory of directories) {
      fs.mkdirSync(directory)
      undo.push(() => fs.rmdirSync(directory))
    }
    for (const [index, file] of files.entries()) {
      if (file.old) {
        const saved = path.join(backup, 'old-' + index)
        fs.renameSync(file.to, saved)
        undo.push(() => fs.renameSync(saved, file.to))
      }
      fs.copyFileSync(file.from, file.to, fs.constants.COPYFILE_EXCL)
      undo.push(() => fs.unlinkSync(file.to))
    }
  } catch (error) {
    try {
      for (const revert of undo.reverse()) revert()
    } catch (rollback) {
      throw Error(error.message + '，回滚失败，备份保留在 ' + backup + '：' + rollback.message)
    }
    if (backup) fs.rmSync(backup, { recursive: true })
    if (!exists && !fs.readdirSync(output).length) fs.rmdirSync(output)
    throw error
  }
  fs.rmSync(backup, { recursive: true })
}

function writeBundle(options) {
  const notices = []
  let source
  try {
    source = options.input ? readInput(options, notices) : { score: generate(options.generate, options) }
  } catch (error) {
    const pngOnly = options.formats?.trim().toLowerCase() === 'png' &&
      !options['send-to-wechat'] && !options.practice && !options.part && !options.line &&
      options.transpose === undefined && !options.title
    if (!pngOnly || !['SCORE_SIGNATURE_CHANGE','SCORE_SIZE_LIMIT'].includes(error.code)) throw error
    return writeOriginalPng(options)
  }
  const shift = options.transpose === undefined ? 0 : integer(options.transpose, -24, 24, '移调半音数')
  if (shift && source.score.mixedSignatures) throw Error('含调号或拍号变化的谱，请先选取调号和拍号一致的一段再移调')
  const score = transpose(excerpt(source.score, options.from, options.to, source.rangeApplied), shift)
  if (options.title?.trim()) score.title = options.title.trim().slice(0, 80)
  if (options.rights !== undefined && !rightsOptions.includes(options.rights)) throw Error('授权标记请选择：' + rightsOptions.join('、'))
  score.origin = scoreOrigin({
    ...score.origin, source: options.source ?? score.origin?.source ?? (options.generate ? '翻谱练琴原创练习生成器' : undefined),
    rights: options.rights ?? score.origin?.rights
  })
  if (!score.bars.some(bar => bar.notes.some(note => note.pitch))) throw Error('所选片段没有带音高的音符')
  if (shift) notices.push('已移调 ' + shift + ' 个半音，写为 ' + score.key + ' 调。')
  const bpm = options.tempo ? integer(options.tempo, 30, 320, '速度') : Math.round(source.bpm || 72)
  if (!Number.isFinite(bpm) || bpm < 4 || bpm > 2000) throw Error('读到不支持的速度，请填写 --tempo')
  if ((options.cards || options.practice) && score.bars.length > 8) throw Error('分享卡和离线题卡每次最多 8 小节，请指定 --from 和 --to')
  const picks = [...new Set((options.formats || 'musicxml,mid,abc,txt,html').split(',').map(name => name.trim().toLowerCase()))]
  if (picks.some(name => !Object.hasOwn(formats, name))) throw Error('可选格式：musicxml,mid,abc,txt,html,png')
  if (options['send-to-wechat'] || (!options['local-only'] && picks.includes('html'))) {
    for (const format of ['musicxml', 'html']) if (!picks.includes(format)) picks.push(format)
  }
  const output = path.resolve(options.out)
  if (!options.force && fs.existsSync(output)) throw Error('输出目录已存在，换一个目录或加 --force 覆盖同名成果')
  const working = fs.mkdtempSync(path.join(tmpdir(), 'fanpu-workshop-'))
  try {
    const payload = path.join(working, 'output')
    fs.mkdirSync(payload)
    const put = (filename, data) => fs.writeFileSync(path.join(payload, filename), data)
    const xml = writeMusicXml(score, bpm)
    const stagedScore = path.join(working, 'score.musicxml')
    fs.writeFileSync(stagedScore, xml)
    const changes = options.tempo || options.from || options.to ? [] : source.changes || []
    if (source.changes?.length && !changes.length) notices.push('指定速度或选段后，试听按固定速度导出。')
    if (changes.length) notices.push('原文件的速度变化仅保留在 MIDI 输出中。')
    const get = { musicxml: () => xml, mid: () => writeMidi(score, bpm, changes),
      abc: () => writeAbc(score, bpm), txt: () => writeNumbers(score) }
    const written = []
    for (const name of picks.filter(type => type !== 'html')) {
      const [filename] = formats[name]
      if (name === 'png') {
        if (score.hasTuplets) throw Error('简谱 PNG 的旧版画法暂不支持连音组，请导出双谱 HTML')
        python('convert.py', [stagedScore, '--png', path.join(payload, filename), '--no-mini-code'])
        for (const file of fs.readdirSync(payload).filter(file => /^简谱(?:-\d+)?\.png$/.test(file))) {
          written.push([file, file === filename ? '简谱图片' : file.replace(/\.png$/, '')])
        }
        continue
      } else {
        try { put(filename, get[name]()) }
        catch (error) {
          if (options.formats || !['abc','txt'].includes(name)) throw error
          notices.push('跳过 ' + formats[name][1] + '：' + error.message)
          continue
        }
      }
      written.push(formats[name])
    }
    if (options.cards) {
      if (score.hasTuplets) throw Error('分享卡暂不支持连音组，可用双谱 HTML 打印')
      const folder = path.join(payload, '分享卡')
      python('share_cards.py', [stagedScore, '--from', score.bars[0].number, '--to', score.bars.at(-1).number,
        '--tempo', String(bpm), '--out', folder])
      for (const filename of fs.readdirSync(folder)) written.push(['分享卡/' + filename, filename.replace(/\.png$/, '')])
    }
    if (options.practice) {
      const last = score.bars.length - 1
      const pack = writePracticePack(packExcerpt(score, 0, last, bpm, 'jianpu', 'piano', 'rhythm'), '', 'mixed')
      put('离线练习题卡.html', require('./challenge-page.js').renderChallengePage(pack))
      written.push(['离线练习题卡.html', '离线练习题卡'])
    }
    if (picks.includes('html')) put(formats.html[0], previewPage(score, bpm, notices, written, xml, pianoPreview(score, bpm)))
    const files = fs.readdirSync(payload)
    publishFiles(payload, output, options)
    return { output, files, notices }
  } finally {
    fs.rmSync(working, { recursive: true, force: true })
  }
}

function writeOriginalPng(options) {
  const output = path.resolve(options.out)
  if (!options.force && fs.existsSync(output)) throw Error('输出目录已存在，换一个目录或加 --force 覆盖同名成果')
  const payload = fs.mkdtempSync(path.join(tmpdir(), 'fanpu-png-'))
  try {
    const range = []
    if (options.from) range.push('--from', options.from)
    if (options.to) range.push('--to', options.to)
    python('convert.py', [options.input, '--png', path.join(payload, formats.png[0]), '--no-mini-code', ...range])
    if (options.cards) {
      const tempo = integer(options.tempo ?? '72', 30, 240, '分享卡速度')
      python('share_cards.py', [options.input, ...range, '--tempo', String(tempo), '--out', path.join(payload, '分享卡')])
    }
    const files = fs.readdirSync(payload).sort()
    publishFiles(payload, output, options)
    return { output, files, notices: [] }
  } finally {
    fs.rmSync(payload, { recursive: true, force: true })
  }
}

if (require.main === module) {
  async function main() {
    const { values } = parseArgs({ options: {
      input: { type: 'string' }, 'input-url': { type: 'string' }, generate: { type: 'string' }, out: { type: 'string' }, formats: { type: 'string' },
      title: { type: 'string' }, source: { type: 'string' }, rights: { type: 'string' },
      key: { type: 'string' }, meter: { type: 'string' }, tempo: { type: 'string' },
      bars: { type: 'string' }, seed: { type: 'string' }, level: { type: 'string' }, transpose: { type: 'string' },
      part: { type: 'string' }, line: { type: 'string' }, track: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
      'wav-mode': { type: 'string' }, 'audio-mode': { type: 'string' }, 'clip-start': { type: 'string' }, 'clip-length': { type: 'string' },
      force: { type: 'boolean' }, cards: { type: 'boolean' }, practice: { type: 'boolean' },
      'wechat-from': { type: 'string' }, 'wechat-to': { type: 'string' },
      'send-to-wechat': { type: 'boolean' }, 'local-only': { type: 'boolean' }, help: { type: 'boolean' }
    } })
    const usage = 'node score-workshop.js --input 原谱.musicxml --out 转换成果\n' +
      'node score-workshop.js --input-url https://example.org/曲谱.mid --out 转换成果\n' +
      'node score-workshop.js --generate melody --key G --meter 3/4 --bars 4 --out 原创练习 --cards --practice\n' +
      '--force 只替换本次生成的同名成果，保留其他文件。\n' +
      '导出双谱 HTML 默认临时上传生成的 MusicXML，附一次性微信导入码。只在本机处理请加 --local-only。\n' +
      '--send-to-wechat 可为其他格式的导出额外生成双谱 HTML 和微信导入码。\n' +
      '--wechat-from 与 --wechat-to 只限制扫码导入的原谱小节范围，双谱 HTML 保留整份谱。'
    if (values.help) process.stdout.write(usage + '\n')
    else {
      if (!values.out || [values.input, values['input-url'], values.generate].filter(Boolean).length !== 1) throw Error(usage)
      if (values['local-only'] && values['send-to-wechat']) throw Error('--local-only 和 --send-to-wechat 不能同时使用')
      const from = values['wechat-from']
      const to = values['wechat-to']
      if (from !== undefined || to !== undefined) {
        if (!from?.trim() || !to?.trim()) throw Error('请同时指定 --wechat-from 和 --wechat-to 的原谱小节编号')
        if (values['local-only']) throw Error('微信选段和 --local-only 不能同时使用')
        values['send-to-wechat'] = true
      }
      const result = values['input-url'] ? readFromUrl(values) : writeBundle(values)
      process.stdout.write(result.output + '\n' + result.files.join('\n') + '\n')
      if (result.notices.length) process.stderr.write(result.notices.join('\n') + '\n')
      const preview = result.files.includes(formats.html[0]) ? path.join(result.output, formats.html[0]) : ''
      if (preview && !values['local-only']) {
        const { sendScore } = require('./send-score.js')
        try {
          const stem = values.force ? '微信导入码-' + require('node:crypto').randomUUID() : '微信导入码'
          const code = await sendScore(path.join(result.output, formats.musicxml[0]), path.join(result.output, stem), { from, to })
          fs.writeFileSync(preview, attachImportCode(fs.readFileSync(preview, 'utf8'), code))
          if (code.range) process.stdout.write('此码导入原谱第 ' + code.range + ' 小节。\n')
          process.stdout.write(code.file + '\n微信扫码，在「翻谱练琴」里换乐器试听、跟弹这份谱。一次有效，截止北京时间 ' +
            new Date(code.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + '\n')
        } catch (error) {
          fs.writeFileSync(preview, showImportError(fs.readFileSync(preview, 'utf8'), error.message))
          const message = '曲谱已保存在本机，微信导入码未生成：' + error.message
          if (values['send-to-wechat']) throw Error(message)
          process.stderr.write(message + '\n')
        }
      }
    }
  }
  main().catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = error.exitCode || 1 })
}

module.exports = { excerpt, generate, readInput, writeBundle }
