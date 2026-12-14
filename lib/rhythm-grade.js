function grade(events, taps, bpm) {
  const beat = 60000 / bpm
  const maxWindow = 240
  const rows = new Map()
  const barStarts = []
  for (const event of events) {
    if (rows.has(event.bar)) continue
    rows.set(event.bar, { bar: event.bar, hit: 0, early: 0, late: 0, missed: 0, extra: 0, timing: [] })
    barStarts.push(event)
  }
  let extra = 0
  let cursor = 0
  function countExtra(time) {
    extra++
    let index = barStarts.length - 1
    while (index > 0 && barStarts[index].start * beat > time) index--
    if (index >= 0) rows.get(barStarts[index].bar).extra++
  }
  const targets = events.filter(event => event.midi !== null && !event.continuation)
  for (let i = 0; i < targets.length; i++) {
    const event = targets[i]
    const expected = event.start * beat
    const nextGap = i + 1 < targets.length ? (targets[i + 1].start - event.start) * beat : Infinity
    const lastGap = i ? (event.start - targets[i - 1].start) * beat : Infinity
    const lower = expected - Math.min(maxWindow, lastGap / 2)
    const upper = expected + Math.min(maxWindow, nextGap / 2)
    while (cursor < taps.length && taps[cursor] < lower) countExtra(taps[cursor++])
    const row = rows.get(event.bar)
    const first = cursor
    let best = -1
    let distance = Infinity
    while (cursor < taps.length && taps[cursor] <= upper) {
      const gap = Math.abs(taps[cursor] - expected)
      if (gap < distance) {
        best = cursor
        distance = gap
      }
      cursor++
    }
    if (best >= 0) {
      const ms = taps[best] - expected
      const tolerance = Math.min(100, beat * 0.15)
      const status = ms < -tolerance ? 'early' : ms > tolerance ? 'late' : 'hit'
      row[status]++
      row.timing.push({ id: row.timing.length, status, offset: Math.round(ms) || 0 })
      for (let index = first; index < cursor; index++) {
        if (index !== best) countExtra(taps[index])
      }
    } else {
      row.missed++
      row.timing.push({ id: row.timing.length, status: 'missed', offset: null })
    }
  }
  while (cursor < taps.length) countExtra(taps[cursor++])
  const bars = Array.from(rows.values())
  const hits = bars.reduce((sum, row) => sum + row.hit, 0)
  const total = targets.length + extra
  const counts = { early: 0, late: 0, missed: 0, extra }
  let worstBar
  let worstCount = 0
  for (const row of bars) {
    counts.early += row.early
    counts.late += row.late
    counts.missed += row.missed
    const count = row.early + row.late + row.missed + row.extra
    if (count > worstCount) {
      worstBar = row.bar
      worstCount = count
    }
  }
  const advice = {
    missed: ['漏拍', '先慢听漏拍的小节，再跟拍。'],
    extra: ['多敲', '留意休止符和延音，中间让手停住。'],
    early: ['抢拍', '跟着拍点落手，别提前。'],
    late: ['拖拍', '在前一拍准备好下一次敲击。']
  }
  const dominant = Object.keys(advice).reduce((best, key) => counts[key] > counts[best] ? key : best, 'missed')
  const hint = counts[dominant] ? advice[dominant][0] + ' ' + counts[dominant] + ' 次。' + advice[dominant][1] : ''
  return { bars, extra, score: total ? Math.round(100 * hits / total) : 100, hint, ...(worstCount ? { worstBar } : {}) }
}

module.exports = { grade }
