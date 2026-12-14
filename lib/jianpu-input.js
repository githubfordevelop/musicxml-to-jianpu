const { KEYS, makeNote } = require('./score')
const { splitRest } = require('./score-lines')

const meters = ['4/4', '3/4', '2/4', '6/8']
const steps = 'CDEFGAB'
const durations = { 1: 'quarter', 2: 'half', 4: 'whole', 0.5: 'eighth', 0.25: '16th', 0.125: '32nd', 0.0625: '64th' }

function readJianpuDocument(value) {
  const text = value.normalize('NFKC').trim()
  const body = /^\x60{3}(?:text|txt|jianpu)?[^\S\n]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(text)?.[1].trim() || text
  const header = /^1\s*=\s*([A-G][#♯b♭]?)\s+(\d{1,2})\s*\/\s*(\d{1,2})\s*(?:拍)?[^\S\n]*(?:\n|$)/.exec(body)
  if (!header) return { text: body }
  return { text: body.slice(header[0].length), key: header[1].replace('#', '♯').replace('b', '♭'),
    meter: header[2] + '/' + header[3] }
}

function readJianpu(text, title, key, meter) {
  const fifths = KEYS.indexOf(key) - 7
  const [pulses, denominator] = String(meter).split('/').map(Number)
  if (!KEYS.includes(key) || !Number.isInteger(pulses) || pulses < 1 || pulses > 12 || ![2, 4, 8, 16].includes(denominator)) {
    throw Error('请检查调号和拍号，拍号分母支持 2、4、8 或 16')
  }
  const tonic = steps.indexOf(key[0])
  const signature = (fifths < 0 ? 'BEADGCF' : 'FCGDAEB').slice(0, Math.abs(fifths))
  const normalized = text.normalize('NFKC').replace(/[‘’\u0307]/g, "'").replace(/\u0323/g, ',')
    .replace(/[‐‑‒–—−]/g, '-').replace(/[·・]/g, '.')
    .replace(/-+(?=\s|\||$)/g, bars => ' ' + Array.from(bars).join(' '))
  const lines = normalized.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  if (lines.length > 80) throw Error('一次最多录入 80 小节')
  let count = 0
  const bars = lines.map((line, index) => {
    const fail = reason => { throw Error('第 ' + (index + 1) + ' 小节：' + reason) }
    if (!line.trim()) fail('请填写音符')
    const tokens = line.trim().split(/\s+/)
    const notes = []
    let total = 0
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      const match = /^([#♯b♭]?)([0-7])('{1,5}|,{1,5})?([#♯b♭]?)(_{1,4})?(\.{1,2})?$/.exec(token)
      if (!match) {
        const preview = token.length > 24 ? token.slice(0, 23) + '…' : token
        fail('无法识别「' + preview + '」，请用空格分开音符')
      }
      const [, prefix, digit, octaveMarks = '', suffix, flags = '', dotsWritten = ''] = match
      if (prefix && suffix) fail('同一音符只能标一个升降号')
      const accidental = prefix || suffix
      if (digit === '0' && (octaveMarks || accidental)) fail('休止符不能加升降或八度记号')
      let quarters = (2 - 2 ** -dotsWritten.length) / (2 ** flags.length)
      while (tokens[i + 1] === '-') { quarters++; i++ }
      const dots = durations[quarters] ? 0 : durations[quarters / 1.5] ? 1 : 2
      const type = durations[quarters / (2 - 2 ** -dots)]
      if (!type) fail('暂不支持这个延音长度')
      const beats = quarters * denominator / 4
      const stepIndex = tonic + Number(digit) - 1
      const step = steps[stepIndex % 7]
      const octave = 4 + Math.floor(stepIndex / 7) + (octaveMarks.startsWith(',') ? -1 : 1) * octaveMarks.length
      const alter = (signature.includes(step) ? Math.sign(fifths) : 0) + (accidental ? ('#♯'.includes(accidental) ? 1 : -1) : 0)
      if (digit !== '0' && (octave < 0 || octave > 8)) fail('音高超出了可跟练的八度范围')
      notes.push(makeNote(digit === '0' ? null : { step, octave, alter }, beats, fifths, type, dots))
      total += beats
      if (++count > 600) fail('整首最多录入 600 个音符')
    }
    if (total > pulses) fail('音符时值超过 ' + meter + ' 拍号，请检查小节线')
    if (index < lines.length - 1 && total < pulses) {
      for (const rest of splitRest((pulses - total) * 4 / denominator)) {
        notes.push(makeNote(null, rest.quarters * denominator / 4, fifths, rest.type, rest.dots))
        if (++count > 600) fail('整首最多录入 600 个音符')
      }
    }
    return { number: String(index + 1), notes }
  })
  if (!bars.some(bar => bar.notes.some(n => n.pitch))) throw Error('请至少输入一个有音高的音符')
  return { title: title.trim() || '我的简谱', key, meter, pulses, bars }
}
module.exports = { readJianpu, readJianpuDocument, meters }
