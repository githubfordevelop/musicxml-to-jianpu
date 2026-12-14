const MIDI_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
const nameOf = midi => MIDI_NAMES[midi % 12] + (Math.floor(midi / 12) - 1)
const pitchTargets = [48, 52, 55, 60, 64, 67].map(midi => ({ midi, label: nameOf(midi) }))

function wavSamples(buffer, seconds = 3) {
  const view = new DataView(buffer)
  const WORD = { riff: 0x52494646, wave: 0x57415645, fmt: 0x666d7420, data: 0x64617461 }
  if (view.byteLength < 44 || view.getUint32(0) !== WORD.riff || view.getUint32(8) !== WORD.wave) throw Error('需要 WAV 格式的录音')
  let format, data
  for (let i = 12; i + 8 <= view.byteLength;) {
    const kind = view.getUint32(i)
    const length = view.getUint32(i + 4, true)
    const from = i + 8
    if (from + length > view.byteLength) throw Error('录音文件不完整')
    if (kind === WORD.fmt && length >= 16) {
      let tag = view.getUint16(from, true)
      if (tag === 0xfffe && length >= 40) tag = view.getUint16(from + 24, true)
      format = { tag, channels: view.getUint16(from + 2, true), rate: view.getUint32(from + 4, true), bits: view.getUint16(from + 14, true) }
    }
    if (kind === WORD.data) data = { from, length }
    if (data && format) break
    i = from + length + (length % 2)
  }
  if (!format || !data || format.tag !== 1 || format.bits !== 16 || ![1, 2].includes(format.channels) ||
      format.rate < 8000 || format.rate > 96000) throw Error('暂时读不了这个录音格式')
  const { rate, channels } = format
  const decimation = Math.max(1, Math.round(rate / 14000))
  const stride = channels * 2
  if (seconds > 3 && data.length / stride > rate * seconds) {
    throw Object.assign(Error('请选 ' + seconds + ' 秒以内的 WAV 录音'), { code: 'WAV_DURATION_LIMIT' })
  }
  const frames = Math.min(Math.floor(data.length / stride), Math.round(rate * seconds))
  const samples = new Float32Array(Math.floor(frames / decimation))
  for (let i = 0; i < samples.length; i++) {
    const offset = data.from + i * decimation * stride
    let sum = 0
    for (let lane = 0; lane < decimation * channels; lane++) sum += view.getInt16(offset + lane * 2, true)
    samples[i] = sum / (decimation * channels)
  }
  return { samples, rate: rate / decimation }
}

function frequency(samples, from, window, lo, hi, rate, values) {
  let sum = 0
  let squares = 0
  for (let i = 0; i < window; i++) {
    const value = samples[from + i]
    sum += value
    squares += value * value
  }
  if (squares / window - (sum / window) ** 2 < 175 ** 2) return 0
  // YIN cumulative mean normalized difference, de Cheveigné and Kawahara (2002).
  let differenceSum = 0
  values[0] = 1
  for (let lag = 1; lag <= hi; lag++) {
    let difference = 0
    for (let i = 0; i < window; i++) {
      const delta = samples[from + i] - samples[from + i + lag]
      difference += delta * delta
    }
    differenceSum += difference
    values[lag] = differenceSum ? difference * lag / differenceSum : 1
  }
  for (let lag = lo; lag < hi; lag++) {
    if (values[lag] >= 0.15) continue
    while (lag + 1 < hi && values[lag + 1] < values[lag]) lag++
    const left = values[lag - 1]
    const middle = values[lag]
    const right = values[lag + 1]
    const slope = left - 2 * middle + right
    const correction = slope > 0 ? (left - right) / (2 * slope) : 0
    return rate / (lag + Math.max(-0.5, Math.min(0.5, correction)))
  }
  return 0
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function measurePitch(buffer, target) {
  const { samples, rate } = wavSamples(buffer)
  const window = Math.round(rate * 0.045)
  const lo = Math.max(2, Math.floor(rate / 1800))
  const hi = Math.ceil(rate / Math.max(48, Math.min(64, 440 * 2 ** ((target - 69) / 12) * 0.8)))
  const step = Math.max(Math.floor(rate * 0.075), Math.ceil(samples.length / 18))
  const values = new Float32Array(hi + 1)
  const notes = []
  for (let start = Math.floor(rate * 0.06); start + window + hi <= samples.length; start += step) {
    const hz = frequency(samples, start, window, lo, hi, rate, values)
    if (hz) notes.push(69 + 12 * Math.log2(hz / 440))
  }
  if (notes.length < 3) return null
  const center = median(notes)
  const steady = notes.filter(note => Math.abs(note - center) <= 0.42)
  if (steady.length < Math.max(3, notes.length * 0.65)) return null
  const measured = median(steady)
  const cents = Math.round((measured - target) * 100) || 0
  const name = nameOf(Math.round(measured))
  return { cents, name, meter: Math.max(4, Math.min(96, 50 + cents * 0.92)) }
}

module.exports = { pitchTargets, measurePitch, wavSamples, frequency, nameOf }
