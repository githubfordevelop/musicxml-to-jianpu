const SCALE = 'CDEFGAB'
const PITCHES = [0, 2, 4, 5, 7, 9, 11]
const REST_UNITS = [
  [96, 'whole', 1], [64, 'whole', 0], [48, 'half', 1], [32, 'half', 0], [24, 'quarter', 1],
  [16, 'quarter', 0], [12, 'eighth', 1], [8, 'eighth', 0], [6, '16th', 1], [4, '16th', 0],
  [3, '32nd', 1], [2, '32nd', 0], [1, '64th', 0]
]

const children = (element, name) => Array.from(element?.childNodes || []).filter(node => node.localName === name)
const child = (element, name) => children(element, name)[0]
const read = (element, name) => child(element, name)?.textContent.trim() || ''

function readLyrics(note) {
  const lyrics = children(note, 'lyric').flatMap((lyric, index) => {
    const text = Array.from(lyric.childNodes).filter(node => ['text', 'elision'].includes(node.localName))
      .map(node => node.textContent).join('').trim()
    if (!text) return []
    const number = lyric.getAttribute('number') || String(index + 1)
    const syllabic = read(lyric, 'syllabic')
    return [{ number, text, ...(['single', 'begin', 'middle', 'end'].includes(syllabic) ? { syllabic } : {}) }]
  })
  return lyrics.length ? { lyrics } : {}
}

const lyricVerses = notes => Array.from(new Set(notes.flatMap(note => (note.lyrics || []).map(lyric => lyric.number))))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
function lyricLabel(note, verse) {
  const lyric = note.lyrics?.find(item => item.number === verse)
  return lyric ? lyric.text + (['begin', 'middle'].includes(lyric.syllabic) ? '–' : '') : ''
}

function notationLine(note) {
  const staff = read(note, 'staff') || '1'
  const voice = read(note, 'voice') || '1'
  return { staff, voice, key: staff + '\u0000' + voice }
}

function notationChoices(measures) {
  const lines = new Map()
  for (const measure of measures) {
    for (const note of children(measure, 'note')) {
      if (!child(note, 'pitch') || child(note, 'grace')) continue
      const line = notationLine(note)
      const existing = lines.get(line.key)
      if (!existing) lines.set(line.key, { ...line, chord: Boolean(child(note, 'chord')) })
      else if (child(note, 'chord')) existing.chord = true
    }
  }
  return Array.from(lines.values())
    .sort((a, b) => Number(a.staff) - Number(b.staff) || Number(a.voice) - Number(b.voice))
    .flatMap(line => {
      const label = '谱表 ' + line.staff + ' · 声部 ' + line.voice
      return line.chord ? [
        { ...line, id: line.key + ':high', name: label + ' · 取和弦最高音' },
        { ...line, id: line.key + ':low', name: label + ' · 取和弦最低音', low: true }
      ] : [{ ...line, id: line.key, name: label }]
    })
}

function midiOf(note) {
  const pitch = child(note, 'pitch')
  if (!pitch) return null
  const octave = Number(read(pitch, 'octave'))
  const step = SCALE.indexOf(read(pitch, 'step'))
  const alter = Number(read(pitch, 'alter') || 0)
  return step < 0 ? null : (octave + 1) * 12 + PITCHES[step] + alter
}

function lineTiming(measure, line) {
  let cursor = 0
  let end = 0
  let onset = 0
  const attacks = new Map()
  for (const element of Array.from(measure.childNodes)) {
    const kind = element.localName
    if (kind !== 'note' && kind !== 'backup' && kind !== 'forward') continue
    if (kind === 'note' && child(element, 'grace')) continue
    const duration = Number(read(element, 'duration'))
    if (!(duration > 0)) throw Error('谱面的音符或声部缺少有效时值')
    if (kind === 'backup' || kind === 'forward') {
      cursor += kind === 'backup' ? -duration : duration
      if (cursor < -0.001) throw Error('请检查乐谱里的声部与小节时值')
      cursor = Math.max(0, cursor)
      end = Math.max(end, cursor)
      continue
    }
    if (!child(element, 'chord')) {
      onset = cursor
      cursor += duration
    }
    end = Math.max(end, cursor, onset + duration)
    if (notationLine(element).key !== line.key) continue
    const old = attacks.get(onset)
    if (old) {
      const newPitch = midiOf(element)
      const oldPitch = midiOf(old.element)
      if (newPitch === null || (oldPitch !== null && (line.low ? newPitch >= oldPitch : newPitch <= oldPitch))) continue
    }
    attacks.set(onset, { onset, element, duration })
  }
  return { end, events: Array.from(attacks.values()).sort((a, b) => a.onset - b.onset) }
}

function splitRest(quarters) {
  let remaining = Math.round(quarters * 16)
  if (Math.abs(quarters * 16 - remaining) > 0.001) throw Error('所选声部的空拍无法写成常规休止符')
  const result = []
  for (const [length, type, dots] of REST_UNITS) {
    while (length <= remaining) {
      result.push({ quarters: length / 16, type, dots })
      remaining -= length
    }
  }
  return result
}

module.exports = { children, child, read, notationChoices, lineTiming, splitRest, readLyrics, lyricVerses, lyricLabel }
