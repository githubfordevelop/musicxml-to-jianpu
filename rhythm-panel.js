// Runs inside the generated, offline lesson page. Timestamps are relative to the first score beat.
function attachRhythmPanel({ timeline, clicks, leadBeats, leadScale }, pack) {
  const button = document.getElementById('tap-start'), pad = document.getElementById('tap-pad')
  const status = document.getElementById('tap-status'), result = document.getElementById('tap-result')
  const exportTake = document.getElementById('tap-export'), section = document.getElementById('rhythm-panel')
  const beat = 60 / pack.score.tempo
  const length = timeline.reduce((end, n) => Math.max(end, n.start + n.beats), 0) * beat
  let start = 0, active = false, taps = [], timer, serial = 0, mode = '', finalTaps = null
  const sources = new Set()

  function stopSession() {
    serial++
    active = false
    clearInterval(timer)
    for (const node of sources) { try { node.stop() } catch (_) {} }
    sources.clear()
    pad.disabled = true
    button.textContent = '开始跟拍'
    document.getElementById('tap-demo').textContent = '先听原句'
  }

  function keyDown(event) {
    if (event.code !== 'Space' || !active || mode !== 'tap' || !section.open) return
    if (['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName)) return
    event.preventDefault()
    if (!event.repeat) strike()
  }

  function strike() {
    if (!active || mode !== 'tap' || audio.currentTime < start - .15 || taps.length >= 1000) return
    const elapsed = Math.round((audio.currentTime - start) * 1000)
    taps.push(elapsed)
    pad.textContent = '已敲 ' + taps.length + ' 次'
  }

  function track(node) {
    sources.add(node)
    node.onended = () => { sources.delete(node); node.disconnect() }
    return node
  }

  function tick(at, accent) {
    const osc = track(audio.createOscillator()), gain = audio.createGain()
    osc.frequency.value = accent ? 1150 : 860
    gain.gain.setValueAtTime(.0001, at)
    gain.gain.exponentialRampToValueAtTime(.12,at+.002)
    gain.gain.exponentialRampToValueAtTime(.0001,at+.045)
    osc.connect(gain).connect(audio.destination)
    osc.start(at); osc.stop(at+.05)
  }

  async function playScore(id) {
    const sounding = timeline.filter(n => n.midi !== null && !n.continuation)
    const prepared = await Promise.all(sounding.map(async n => {
      const sample = lesson.samples.reduce((a,b) => Math.abs(a.root - n.midi) <= Math.abs(b.root - n.midi) ? a : b)
      if (!buffers.has(sample.root)) {
        const bytes = Uint8Array.from(atob(sample.wav), c => c.charCodeAt(0))
        buffers.set(sample.root, audio.decodeAudioData(bytes.buffer))
      }
      return { n, sample, buffer: await buffers.get(sample.root) }
    }))
    if (id !== serial) return
    start = audio.currentTime + .08
    for (const {n,sample,buffer} of prepared) {
      const node = track(audio.createBufferSource()), gain = audio.createGain()
      node.buffer = buffer
      node.playbackRate.value = 2 ** ((n.midi - sample.root) / 12)
      const at = start + n.start * beat, hold = (n.holdBeats || n.beats) * beat * .92
      gain.gain.setValueAtTime(.8,at)
      gain.gain.setTargetAtTime(.0001,at+hold,.045)
      node.connect(gain).connect(audio.destination)
      node.start(at); node.stop(at + hold + .18)
    }
  }

  function finish() {
    const wasTap = mode === 'tap'
    stopSession()
    if (!wasTap) { status.textContent = '听完了，可以跟拍这一句。'; return }
    if (!taps.length) { status.textContent = '正式段没有收到敲击。等预备拍结束后点拍键或按空格。'; return }
    const report = grade(timeline,taps,pack.score.tempo)
    finalTaps = [...taps]
    status.textContent = '节奏得分 '+report.score+' / 100'
    result.replaceChildren()
    for (const row of report.bars) add(result,'p','第 '+row.bar+' 小节　踩准 '+row.hit+' · 抢拍 '+row.early+' · 拖拍 '+row.late+' · 漏拍 '+row.missed+' · 多敲 '+row.extra)
    if (report.hint) add(result,'p',report.hint)
    exportTake.hidden = false
  }

  async function begin(nextMode) {
    if (active && mode === nextMode) { stopSession(); status.textContent = '练习已停止。'; return }
    stopSession(); stop()
    if (length > 90 || length + leadBeats * leadScale * beat > 120) {
      status.textContent = '这一段较长，请缩短选段或提高速度后再跟拍。'; return
    }
    if (!timeline.some(n => n.midi !== null && !n.continuation)) {
      status.textContent = '这段里没有起音。请选择带旋律的选段跟拍。'; return
    }
    const id = serial
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)()
      await audio.resume()
      if (serial !== id) return
      mode = nextMode; active = true
      if (mode === 'listen') {
        document.getElementById('tap-demo').textContent = '停止示范'
        status.textContent = '正在播放原句 · 钢琴采样'
        await playScore(id)
      } else {
        const pre = audio.currentTime + .10
        start = pre + leadBeats * beat * leadScale
        for (let i = 0; i < leadBeats; i++) tick(pre + i * beat * leadScale, i === 0)
        for (const mark of clicks) tick(start + mark.start * beat, mark.accent)
        taps = []; status.textContent = '预备拍'
        button.textContent = '停止跟拍'
        pad.disabled = false; pad.textContent = '准备'; pad.focus()
        result.replaceChildren(); finalTaps = null; exportTake.hidden = true
      }
      if (serial !== id) return
      timer = setInterval(()=>{
        const offset=audio.currentTime-start
        if (offset >= length + .24) return finish()
        if (mode !== 'tap') return
        const label = offset < 0 ? '预备 '+Math.ceil(-offset/(beat*leadScale)) : '点这里敲击，或按空格'
        if (!taps.length && label !== pad.textContent) pad.textContent = label
        if (offset >= 0 && status.textContent === '预备拍') status.textContent = '跟着拍点敲出谱面上的起音。'
      },40)
    } catch (_) {
      stopSession(); status.textContent = '浏览器暂时无法播放声音，请检查输出设备后重试。'
    }
  }
  button.onclick = () => begin('tap')
  document.getElementById('tap-demo').onclick = () => begin('listen')
  pad.onpointerdown = event => { if (event.button === 0 && event.isPrimary) { event.preventDefault(); strike() } }
  pad.onclick = event => { if (event.detail === 0 && !event.pointerType) strike() }
  document.addEventListener('keydown',keyDown)
  exportTake.onclick = () => { if (finalTaps) save('翻谱跟拍记录','FANPU_RHYTHM_TAKE_V1',{pack,taps:finalTaps}) }
  function suspend() { if (active) { stopSession(); status.textContent = '练习已暂停，可重新开始。' } }
  section.addEventListener('toggle',()=>{if(!section.open)suspend()})
  window.addEventListener('pagehide',suspend)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend()})
  return suspend
}
