const { KEYS, makeNote, sequence } = require('./lib/score')
const { readJianpu, readJianpuDocument } = require('./lib/jianpu-input')
const { readPitch } = require('./lib/staff-score')
const { children, child, read } = require('./lib/score-lines')
const { DOMParser } = require('./lib/xml-dom')
const { writeOrigin } = require('./lib/score-origin')

const steps = 'CDEFGAB'
const semitones = [0, 2, 4, 5, 7, 9, 11]
const chromaticKeys = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
const lengths = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25, '32nd': 0.125, '64th': 0.0625 }
const escapeXml = value => String(value).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c])
const textLine = value => String(value).replace(/[\r\n\x00-\x1f]/g, ' ')
const mod = (value, divisor) => ((value % divisor) + divisor) % divisor
const normalKey = value => String(value).replace('#', '♯').replace('b', '♭')
const absAlter = symbol => symbol === '♯' ? 1 : symbol === '♭' ? -1 : 0
const keyPitch = key => semitones[steps.indexOf(key[0])] + absAlter(key[1])
const quartersPerBeat = score => 4 / Number(score.meter.split('/')[1])
const gcd = (a, b) => b ? gcd(b, a % b) : a

function writtenLength(quarters) {
  for (const [type, value] of Object.entries(lengths)) {
    for (let dots = 0; dots <= 2; dots++) {
      if (Math.abs(value * (2 - 2 ** -dots) - quarters) < 1e-7) return { type, dots }
    }
  }
  throw Error('含普通音符无法表达的时值')
}

function signatureAlter(key, step) {
  const fifths = KEYS.indexOf(key) - 7
  const order = fifths < 0 ? 'BEADGCF' : 'FCGDAEB'
  return order.slice(0, Math.abs(fifths)).includes(step) ? Math.sign(fifths) : 0
}

function applyTies(score, marks) {
  let previous
  let tiePending = false
  score.bars.forEach((bar, i) => {
    bar.notes.forEach((note, j) => {
      if (tiePending) {
        if (!note.pitch || note.midi !== previous.midi) throw Error('第 ' + bar.number + ' 小节的延音线必须连到下一个同音高音符')
        previous.tieStart = note.tieStop = score.hasTies = true
      }
      tiePending = marks[i][j] === true
      previous = note
    })
  })
  if (tiePending) throw Error('最后一个音符的延音线缺少后续音符')
  return score
}

function readNumbers(value, title, key = 'C', meter = '4/4') {
  const parsed = readJianpuDocument(value.replace(/^\uFEFF/, ''))
  const annotated = parsed.text.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  const clean = annotated.map(line => line.replace(/~/g, '').replace(/⌒/g, ''))
  const marks = annotated.map(line => {
    const out = []
    for (const token of line.trim().split(/\s+/)) {
      if (/^(?:[-‐‑‒–—−]+[~⌒]?|[~⌒])$/.test(token)) {
        if (/[~⌒]/.test(token) && out.length) out[out.length - 1] = true
      } else out.push(/[~⌒]$/.test(token))
    }
    return out
  })
  return applyTies(readJianpu(clean.join('|'), title, parsed.key || normalKey(key), parsed.meter || meter), marks)
}

function writeNumbers(score) {
  if (score.hasTuplets) throw Error('连音组请使用 MusicXML、MIDI 或双谱预览')
  if (score.mixedSignatures) {
    const sections = []
    for (const bar of score.bars) {
      const current = sections.at(-1)
      if (current?.key === bar.key && current.meter === bar.meter) current.bars.push(bar)
      else sections.push({ key: bar.key, meter: bar.meter, bars: [bar] })
    }
    return sections.map(writeNumbers).join('\n')
  }
  const factor = quartersPerBeat(score)
  const bars = score.bars.map(bar => {
    const notes = bar.notes.flatMap(note => {
      if ((note.accidental || '').length > 1) throw Error('简谱 TXT 暂不表示重升降，请使用 MusicXML 或 ABC')
      const pitch = (note.accidental || '').replace('♭', 'b').replace('♯', '#') + note.number +
        "'".repeat((note.above || '').length) + ','.repeat((note.below || '').length)
      const length = note.beats * factor
      if (note.tail === '（全小节）') {
        let remaining = Math.round(length * 16)
        const rests = []
        for (const [size, token] of [[64, '0 - - -'], [32, '0 -'], [16, '0'], [8, '0_'], [4, '0__'], [2, '0___'], [1, '0____']]) {
          while (remaining >= size) { rests.push(token); remaining -= size }
        }
        return rests
      }
      const whole = length >= 1 ? Math.floor(length) : 0
      const base = length < 1 || length === whole ? length : length - whole
      const { type, dots } = writtenLength(base)
      const extensions = Math.max(0, Math.round(length - base))
      const unit = lengths[type]
      // Whole and half notes are written as extensions to one quarter.
      return pitch + '_'.repeat(unit < 1 ? -Math.log2(unit) : 0) +
        '.'.repeat(unit <= 1 ? dots : 0) + (note.tieStart ? '~' : '') +
        ' -'.repeat(unit >= 2 ? whole - 1 : extensions)
    })
    return '| ' + notes.join(' ')
  })
  return '1=' + score.key + ' ' + score.meter + '\n' + bars.join('\n') + ' |\n'
}

function parseAbc(input, fallbackTitle) {
  const fields = {}
  const body = []
  for (const raw of input.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.split('%', 1)[0].trim()
    if (!line) continue
    const field = /^([A-Za-z]):\s*(.*)$/.exec(line)
    if (field) {
      const [, name, value] = field
      if ((body.length && name !== 'w') || name === 'V' || name === 'P' || name === 'w' || (name === 'X' && fields.X)) {
        throw Error('暂只支持单首、单声部、固定调拍号的 ABC 旋律')
      }
      if ('XTMKLQ'.includes(name) && !fields[name]) fields[name] = value
      continue
    }
    body.push(line)
  }
  const key = normalKey((fields.K || 'C').replace(/\s*(?:maj|major)$/i, ''))
  const meter = fields.M === 'C' ? '4/4' : fields.M === 'C|' ? '2/2' : fields.M || '4/4'
  const [pulses, denominator] = meter.split('/').map(Number)
  const unit = fields.L || (pulses / denominator < 0.75 ? '1/16' : '1/8')
  const unitParts = /^(\d+)\/(\d+)$/.exec(unit)
  if (!KEYS.includes(key) || !/^(?:[1-9]|1[012])\/(?:2|4|8|16)$/.test(meter) || !unitParts || !Number(unitParts[2])) {
    throw Error('ABC 请用大调、常用拍号和 L:1/8 一类的时值')
  }
  const quarters = 4 * Number(unitParts[1]) / Number(unitParts[2])
  const sections = body.join(' ').replace(/\|\]/g, '|').replace(/\[\|/g, '|').replace(/\|\|/g, '|')
    .trim().replace(/^\|\s*/, '').replace(/\s*\|$/, '').split('|')
  if (sections.length > 80) throw Error('一次最多转换 80 小节')
  const marks = []
  const fifths = KEYS.indexOf(key) - 7
  let count = 0
  let tiedPitch
  const bars = sections.map((section, index) => {
    const notes = []
    marks.push([])
    const recent = new Map()
    let line = section.trim()
    while (line) {
      const token = /^(\^\^|__|\^|_|=)?([a-gA-Gz])([,']*)(\d*)(\/{1,4}\d*)?(-)?/.exec(line)
      if (!token) throw Error('ABC 第 ' + (index + 1) + ' 小节含不支持的写法：' + line.slice(0, 20))
      const [, sign, letter, octaves, numerator, fraction, tie] = token
      const step = letter.toUpperCase()
      const octave = (letter === step ? 4 : 5) + [...octaves].reduce((n, c) => n + (c === "'" ? 1 : -1), 0)
      if (octave < 0 || octave > 8 || (step === 'Z' && (sign || octaves || tie))) throw Error('ABC 音高或休止符写法无效')
      const position = step + octave
      const implied = tiedPitch?.position === position ? tiedPitch.alter :
        recent.get(position) ?? signatureAlter(key, step)
      const alter = sign === '=' ? 0 : sign ? sign.length * (sign[0] === '^' ? 1 : -1) : implied
      if (sign) recent.set(position, alter)
      const slash = fraction?.match(/^\/+|$/)[0] || ''
      const divisor = !fraction ? 1 : Number(fraction.slice(slash.length) || 2 ** slash.length)
      const notesInQuarters = quarters * Number(numerator || 1) / divisor
      const length = writtenLength(notesInQuarters)
      const pitch = step === 'Z' ? null : { step, alter, octave }
      notes.push(makeNote(pitch, notesInQuarters * denominator / 4, fifths, length.type, length.dots))
      marks[index].push(Boolean(tie))
      tiedPitch = tie ? { position, alter } : undefined
      if (++count > 600) throw Error('一次最多转换 600 个音符')
      line = line.slice(token[0].length).trimStart()
    }
    if (!notes.length || notes.reduce((total, note) => total + note.beats, 0) > pulses + 1e-7) {
      throw Error('ABC 第 ' + (index + 1) + ' 小节为空或超过拍号')
    }
    return { number: String(index + 1), notes }
  })
  if (!bars.some(bar => bar.notes.some(note => note.pitch))) throw Error('ABC 没有带音高的音符')
  const tempo = /^(?:(\d+)\/(\d+)\s*=\s*)?(\d{1,3})$/.exec(fields.Q || '')
  return applyTies({ title: fields.T || fallbackTitle, key, meter, pulses, bars,
    ...(tempo ? { tempo: Number(tempo[3]) * (tempo[1] ? 4 * Number(tempo[1]) / Number(tempo[2]) : 1) } : {}) }, marks)
}

function fraction(length) {
  for (let denominator = 1; denominator <= 256; denominator *= 2) {
    const numerator = Math.round(length * denominator)
    if (Math.abs(numerator / denominator - length) < 1e-7) return denominator === 1 ? (numerator === 1 ? '' : String(numerator)) : numerator + '/' + denominator
  }
  throw Error('ABC 可导出普通时值，请用 MusicXML 保存此选段')
}

function writeAbc(score, bpm) {
  if (score.hasTuplets) throw Error('连音组请使用 MusicXML、MIDI 或双谱预览')
  if (score.mode && score.mode !== 'major') throw Error('此调式请使用 MusicXML 或双谱预览')
  const unit = quartersPerBeat(score) * 2
  const bars = score.bars.map(bar => bar.notes.map(note => {
    if (note.tail === '（全小节）') {
      let remaining = note.beats * unit
      const rests = []
      for (const length of [8, 4, 2, 1, 0.5, 0.25, 0.125]) {
        while (remaining >= length) { rests.push('z' + fraction(length)); remaining -= length }
      }
      return rests.join(' ')
    }
    const length = fraction(note.beats * unit)
    if (!note.pitch) return 'z' + length
    const { step, alter, octave } = readPitch(note, score.key)
    const below = octave < 5
    const prefix = alter ? (alter < 0 ? '_' : '^').repeat(Math.abs(alter)) : '='
    const letter = below ? step + ','.repeat(4 - octave) : step.toLowerCase() + "'".repeat(octave - 5)
    return prefix + letter + length + (note.tieStart ? '-' : '')
  }).join(' '))
  return ['X:1', 'T:' + textLine(score.title), 'M:' + score.meter, 'L:1/8',
    'Q:1/4=' + Math.round(bpm), 'K:' + score.key.replace('♯', '#').replace('♭', 'b'), bars.join(' | ') + ' |]'].join('\n') + '\n'
}

function transpose(score, shift) {
  if (!shift) return score
  const key = chromaticKeys[mod(keyPitch(score.key) + shift, 12)]
  const tonic = steps.indexOf(key[0])
  const previous = steps.indexOf(score.key[0])
  const previousMidi = 60 + keyPitch(score.key)
  const nextMidi = previousMidi + shift
  const octaves = Math.round((nextMidi - (60 + keyPitch(key))) / 12)
  const diatonic = tonic - previous + 7 * octaves
  const fifths = KEYS.indexOf(key) - 7
  const bars = score.bars.map(bar => ({ ...bar, notes: bar.notes.map(note => {
    if (note.midi === null) return note
    const original = readPitch(note, score.key)
    const position = original.octave * 7 + steps.indexOf(original.step) + diatonic
    const index = mod(position, 7)
    const octave = Math.floor(position / 7)
    const midi = note.midi + shift
    const alter = midi - ((octave + 1) * 12 + semitones[index])
    if (octave < 0 || octave > 8 || midi < 0 || midi > 127 || Math.abs(alter) > 2) {
      throw Error('移调后超出可支持的音域或升降号范围')
    }
    return { ...note, ...makeNote({ step: steps[index], alter, octave }, note.beats, fifths, note.type, note.dots) }
  }) }))
  return { ...score, key, bars }
}

function xmlSettings(xml, partId) {
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
  const parts = children(root, 'part')
  const selected = parts.find(part => part.getAttribute('id') === partId) || parts[0]
  const mode = read(child(child(child(selected, 'measure'), 'attributes'), 'key'), 'mode')
  for (const part of [selected, ...parts.filter(part => part !== selected)]) {
    const measure = child(part, 'measure')
    for (const element of Array.from(measure?.childNodes || [])) {
      if (element.localName === 'note' || element.localName === 'forward') break
      if (element.localName !== 'direction' || Number(read(element, 'offset'))) continue
      const bpm = Number(child(element, 'sound')?.getAttribute('tempo'))
      if (bpm > 0 && Number.isFinite(bpm)) return { bpm, mode }
      const metronome = child(child(element, 'direction-type'), 'metronome')
      const beatUnit = lengths[read(metronome, 'beat-unit')]
      const perMinute = Number(read(metronome, 'per-minute'))
      if (beatUnit && perMinute > 0) return { bpm: perMinute * beatUnit * (2 - 2 ** -children(metronome, 'beat-unit-dot').length), mode }
    }
  }
  return { mode }
}

function writeMusicXml(score, bpm) {
  let divisions = 64
  for (const note of score.bars.flatMap(bar => bar.notes)) {
    if (!note.tuplet) continue
    const written = Math.round(lengths[note.type] * (2 - 2 ** -(note.dots || 0)) * 64)
    const denominator = 64 * note.tuplet.actual
    const required = denominator / gcd(written * note.tuplet.normal, denominator)
    divisions = divisions / gcd(divisions, required) * required
  }
  const clef = score.clef === 'F' ? 'F' : 'G'
  const title = escapeXml(score.title)
  const identification = writeOrigin(score.origin, escapeXml, score.composerName)
  const partName = escapeXml(score.voiceLabel || '旋律')
  const measures = score.bars.map((bar, index) => {
    const signature = score.mixedSignatures ? bar : score
    const [meter, denominator] = signature.meter.split('/').map(Number)
    const previous = index && (score.mixedSignatures ? score.bars[index - 1] : score)
    const key = !previous || signature.key !== previous.key || signature.mode !== previous.mode
      ? '<key><fifths>' + (KEYS.indexOf(signature.key) - 7) + '</fifths>' +
        (signature.mode ? '<mode>' + escapeXml(signature.mode) + '</mode>' : '') + '</key>' : ''
    const time = !previous || signature.meter !== previous.meter
      ? '<time><beats>' + meter + '</beats><beat-type>' + denominator + '</beat-type></time>' : ''
    const initialDivisions = index ? '' : '<divisions>' + divisions + '</divisions>'
    const initialClef = index ? '' : '<clef><sign>' + clef + '</sign><line>' + (clef === 'F' ? 4 : 2) + '</line></clef>'
    const attributes = key || time ? '<attributes>' + initialDivisions + key + time + initialClef + '</attributes>' : ''
    const tempo = index ? '' : '<direction placement="above"><direction-type><metronome>' +
      '<beat-unit>quarter</beat-unit><per-minute>' + bpm + '</per-minute></metronome></direction-type><sound tempo="' + bpm + '"/></direction>'
    const rehearsal = bar.rehearsal ? '<direction><direction-type><rehearsal>' + escapeXml(bar.rehearsal) + '</rehearsal></direction-type></direction>' : ''
    const total = bar.notes.reduce((sum,n) => sum + n.beats, 0)
    const notes = bar.notes.map((note, index) => {
      const pitch = note.pitch
      const value = pitch ? '<pitch><step>' + pitch.step + '</step><alter>' + pitch.alter + '</alter><octave>' + pitch.octave + '</octave></pitch>' :
        (note.tail === '（全小节）' ? '<rest measure="yes"/>' : '<rest/>')
      const ties = [note.tieStop && 'stop', note.tieStart && 'start'].filter(Boolean)
      const tieElements = name => ties.map(tie => '<' + name + ' type="' + tie + '"/>').join('')
      const duration = Math.round(note.beats * 4 / denominator * divisions)
      const type = note.tail === '（全小节）' ? '' : '<type>' + note.type + '</type>' + '<dot/>'.repeat(note.dots || 0)
      const tuplet = note.tuplet ? '<time-modification><actual-notes>' + note.tuplet.actual + '</actual-notes><normal-notes>' +
        note.tuplet.normal + '</normal-notes></time-modification>' : ''
      const next = bar.notes[index + 1]
      const tupletMarks = !note.tuplet ? '' :
        (note.tupletLabel ? '<tuplet type="start"/>' : '') +
        (!next?.tuplet || next.tupletLabel ? '<tuplet type="stop"/>' : '')
      const notations = tieElements('tied') + tupletMarks
      const lyrics = (note.lyrics || []).map(lyric => '<lyric number="' + escapeXml(lyric.number) + '">' +
        (lyric.syllabic ? '<syllabic>' + escapeXml(lyric.syllabic) + '</syllabic>' : '') +
        '<text>' + escapeXml(lyric.text) + '</text></lyric>').join('')
      return '<note>' + value + '<duration>' + duration + '</duration>' + tieElements('tie') + type + tuplet +
        (notations ? '<notations>' + notations + '</notations>' : '') + lyrics + '</note>'
    }).join('\n')
    return '<measure number="' + escapeXml(bar.number) + '"' + (total < meter - 1e-6 ? ' implicit="yes"' : '') + '>' +
      attributes + tempo + rehearsal + notes + '</measure>'
  })
  return '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>' + title +
    '</work-title></work>' + identification + '<part-list><score-part id="P1"><part-name>' + partName +
    '</part-name></score-part></part-list><part id="P1">\n' + measures.join('\n') + '\n</part></score-partwise>\n'
}

function deltaValue(value) {
  const bytes = [value & 127]
  while ((value >>>= 7)) bytes.unshift((value & 127) | 128)
  return bytes
}

function writeMidi(score, bpm, changes = []) {
  const resolution = 960
  const [numerator, denominator] = score.meter.split('/').map(Number)
  const fifths = KEYS.indexOf(score.key) - 7
  const time = (beat) => Math.round(beat * 4 / denominator * resolution)
  const tempoMessage = tempo => {
    const micros = Math.round(60000000 / tempo)
    return [255, 81, 3, (micros >> 16) & 255, (micros >> 8) & 255, micros & 255]
  }
  const events = [
    { tick: 0, order: 0, data: [255, 88, 4, numerator, Math.log2(denominator), 24, 8] },
    { tick: 0, order: 0, data: [255, 89, 2, (fifths + 256) & 255, Number(score.mode === 'minor')] },
    { tick: 0, order: 0, data: tempoMessage(bpm) },
    ...changes.map(point => ({ tick: Math.round(point.quarter * resolution), order: 0, data: tempoMessage(point.bpm) }))
  ]
  for (const note of sequence(score.bars)) {
    if (note.midi === null || note.continuation) continue
    if (note.midi < 0 || note.midi > 127) throw Error('有音符超出 MIDI 音高范围')
    const start = time(note.start)
    const stop = Math.max(start + 1, time(note.start + (note.holdBeats || note.beats)))
    for (const lyric of note.lyrics || []) {
      const bytes = Buffer.from(lyric.text, 'utf8')
      events.push({ tick: start, order: 2, data: [255, 5, ...deltaValue(bytes.length), ...bytes] })
    }
    events.push({ tick: start, order: 2, data: [144, note.midi, 84] }, { tick: stop, order: 1, data: [128, note.midi, 0] })
  }
  const track = []
  let previous = 0
  for (const { tick, data } of events.sort((a, b) => a.tick - b.tick || a.order - b.order)) {
    track.push(...deltaValue(tick - previous), ...data)
    previous = tick
  }
  const end = time(score.bars.reduce((count, bar) => count + bar.notes.reduce((n, note) => n + note.beats, 0), 0))
  track.push(...deltaValue(Math.max(0, end - previous)), 255, 47, 0)
  const header = Buffer.from('4d546864000000060000000103c04d54726b00000000', 'hex')
  header.writeUInt32BE(track.length, 18)
  return Buffer.concat([header, Buffer.from(track)])
}

module.exports = { escapeXml, normalKey, parseAbc, readNumbers, transpose, writeAbc, writeMidi, writeMusicXml, writeNumbers, xmlSettings }
