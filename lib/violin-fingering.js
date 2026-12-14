const strings = [
  { id: 'G', open: 55, notes: ['G3', 'G♯3', 'A3', 'B♭3', 'B3', 'C4', 'C♯4', 'D4'] },
  { id: 'D', open: 62, notes: ['D4', 'D♯4', 'E4', 'F4', 'F♯4', 'G4', 'G♯4', 'A4'] },
  { id: 'A', open: 69, notes: ['A4', 'A♯4', 'B4', 'C5', 'C♯5', 'D5', 'D♯5', 'E5'] },
  { id: 'E', open: 76, notes: ['E5', 'F5', 'F♯5', 'G5', 'G♯5', 'A5', 'A♯5', 'B5'] }
]
const labels = ['空弦', '低 1 指', '1 指', '低 2 指', '高 2 指', '3 指', '高 3 指', '4 指']
const fingers = [0, 1, 1, 2, 2, 3, 3, 4]
const standard = [0, 2, 3, 4, 5, 7]
const diatonic = 'CDEFGAB'
const lengthRatio = semitones => 1 - 2 ** (-semitones / 12)

function locateFingering(midi, preferredString) {
  if (!Number.isInteger(midi)) return null
  const preferred = strings.find(string => string.id === preferredString)
  const matches = string => midi >= string.open && midi <= string.open + 7
  const string = preferred && matches(preferred) ? preferred : [...strings].reverse().find(matches)
  if (!string) return null
  const offset = midi - string.open
  return { string: string.id, midi, name: string.notes[offset], offset, finger: fingers[offset], label: labels[offset],
    position: lengthRatio(offset) / lengthRatio(7) }
}

function fingeringStaff(string, activeOffset) {
  const row = strings.find(item => item.id === string)
  const attacks = row.notes.flatMap((name, offset) => {
    if (!standard.includes(offset) && activeOffset !== offset) return []
    return [{ ...locateFingering(row.open + offset, string),
      step: (Number(name.slice(-1)) - 4) * 7 + diatonic.indexOf(name[0]) - 2,
      accidental: name.length === 3 ? name[1] : '' }]
  })
  const max = Math.max(8, ...attacks.map(note => note.step))
  const min = Math.min(0, ...attacks.map(note => note.step))
  const y = step => 30 + (max - step) * 10
  return {
    height: y(min) + 76,
    lines: [0, 2, 4, 6, 8].map(y),
    notes: attacks.map(note => {
      const ledger = []
      for (let step = -2; step >= note.step; step -= 2) ledger.push(y(step))
      for (let step = 10; step <= note.step; step += 2) ledger.push(y(step))
      return { ...note, y: y(note.step), ledger }
    })
  }
}

module.exports = { strings, locateFingering, fingeringStaff }
