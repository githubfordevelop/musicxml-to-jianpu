const { sequence } = require('./lib/score')
const { wavSamples } = require('./lib/pitch')

const previewLimit = 180
const rate = 16000

function pianoPreview(score, bpm) {
  const bars = score.bars.map(bar => {
    const meter = score.mixedSignatures ? bar.meter : score.meter
    const quarterPerBeat = 4 / Number(meter.split('/')[1])
    return { ...bar, notes: bar.notes.map(note => ({ ...note, beats: note.beats * quarterPerBeat })) }
  })
  const events = sequence(bars)
  const last = events.at(-1)
  const secondsPerQuarter = 60 / bpm
  const seconds = (last.start + last.beats) * secondsPerQuarter
  const frames = Math.ceil(Math.min(previewLimit, seconds) * rate)
  const pcm = new Float32Array(frames)
  const bank = require('./assets/ear-piano.json').map(({ root, wav }) => {
    const bytes = Uint8Array.from(Buffer.from(wav, 'base64'))
    return { root, ...wavSamples(bytes.buffer) }
  })
  for (const note of events) {
    if (note.midi === null || note.continuation) continue
    const start = Math.round(note.start * secondsPerQuarter * rate)
    if (start >= frames) break
    const sample = bank.reduce((a, b) => Math.abs(a.root - note.midi) < Math.abs(b.root - note.midi) ? a : b)
    const step = sample.rate / rate * 2 ** ((note.midi - sample.root) / 12)
    const held = (note.holdBeats || note.beats) * secondsPerQuarter * rate
    const length = Math.min(frames - start, Math.floor((sample.samples.length - 1) / step), Math.ceil(held + rate * .08))
    for (let i = 0; i < length; i++) {
      const at = i * step
      const left = Math.floor(at)
      const value = sample.samples[left] + (sample.samples[left + 1] - sample.samples[left]) * (at - left)
      const fade = Math.min(1, (length - i) / (rate * .04))
      pcm[start + i] += value * fade * .8
    }
  }
  const wav = Buffer.alloc(44 + frames * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(frames * 2, 40)
  for (let i = 0; i < frames; i++) {
    wav.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i]))), 44 + i * 2)
  }
  return { audio: wav.toString('base64'), excerptSeconds: seconds > previewLimit ? previewLimit : 0 }
}

module.exports = { pianoPreview }
