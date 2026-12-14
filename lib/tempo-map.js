// Positions use the same beat units as the score. Rates are relative to its initial tempo.
function relativeTempoMap(changes, meter, initialBpm) {
  const unitsPerQuarter = Number(meter.split('/')[1]) / 4
  return changes.map(({quarter, bpm}) => ({
    beat: quarter * unitsPerQuarter, ratio: initialBpm / bpm
  }))
}

function tempoAt(map, beat) {
  let ratio = 1
  for (const point of map) {
    if (point.beat > beat) break
    ratio = point.ratio
  }
  return ratio
}

function sliceTempo(map, from, total) {
  if (!map?.length) return []
  const changes = map.filter(p => p.beat > from && p.beat < from + total)
    .map(p => ({beat: p.beat - from, ratio: p.ratio}))
  const initial = tempoAt(map, from)
  if (initial !== 1) changes.unshift({beat: 0, ratio: initial})
  return changes
}

function applyTempo(events, map) {
  if (!map?.length) return events
  let previous = 0, elapsed = 0, ratio = 1
  const segments = [{beat: 0, elapsed, ratio}]
  for (const p of map) {
    elapsed += (p.beat - previous) * ratio
    segments.push({beat: p.beat, elapsed, ratio: p.ratio})
    previous = p.beat
    ratio = p.ratio
  }
  function time(beat) {
    let lo = 0, hi = segments.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (segments[mid].beat <= beat) lo = mid
      else hi = mid
    }
    const s = segments[lo]
    return s.elapsed + (beat - s.beat) * s.ratio
  }
  return events.map(note => {
    const start = time(note.start)
    return { ...note, start, beats: time(note.start + note.beats) - start,
      ...(note.holdBeats ? { holdBeats: time(note.start + note.holdBeats) - start } : {}) }
  })
}

const barBeats = bars => bars.reduce((total, bar) => bar.notes.reduce((sum, n) => sum + n.beats, total), 0)

function metronomeBeats(bars, map, from) {
  let offset = 0
  const pulses = []
  for (const bar of bars) {
    const length = barBeats([bar])
    for (let beat = 0; beat < length - 0.00001; beat++) {
      pulses.push({start: offset + beat, beats: 0, accent: beat === 0})
    }
    offset += length
  }
  return applyTempo(pulses, sliceTempo(map, from, offset))
}

module.exports = { relativeTempoMap, sliceTempo, applyTempo, barBeats, metronomeBeats, tempoAt }
