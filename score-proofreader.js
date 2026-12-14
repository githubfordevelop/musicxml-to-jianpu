(() => {
  const sheet = document.querySelector('.score-reader')
  const toggle = document.querySelector('.proof-toggle')
  const toolbar = document.querySelector('.proof-bar')
  const dialog = document.querySelector('.proof-dialog')
  const form = dialog.querySelector('form')
  const status = toolbar.querySelector('.proof-status')
  const exportButton = toolbar.querySelector('.proof-export')
  const error = dialog.querySelector('.proof-error')
  const xml = new DOMParser().parseFromString(JSON.parse(document.querySelector('#proof-source').textContent), 'application/xml')
  const bars = [...xml.querySelectorAll('part > measure')]
  const cells = [...sheet.querySelectorAll('.note-cell')]
  const byBar = bar => [...bar.children].filter(element => element.localName === 'note')
  const total = bar => byBar(bar).reduce((sum, note) => sum + Number(note.querySelector('duration').textContent), 0)
  const barTotals = bars.map(total)
  const originalNotes = bars.map(bar => byBar(bar).map(note => note.outerHTML))
  const allNotes = bars.flatMap(byBar)
  const divisions = Number(xml.querySelector('attributes > divisions')?.textContent)
  const lengths = [['whole','全音符',4],['half','二分音符',2],['quarter','四分音符',1],
    ['eighth','八分音符',.5],['16th','十六分音符',.25],['32nd','三十二分音符',.125]]
  const accidentalText = ['', '#', '##']
  let selected, focusedCell, previousView

  function refresh() {
    const uneven = bars.findIndex((bar, index) => total(bar) !== barTotals[index])
    const changed = sheet.querySelectorAll('.note-cell[data-edited]').length
    status.textContent = uneven >= 0
      ? '第 ' + bars[uneven].getAttribute('number') + ' 小节总时值已改变，请调整该小节的另一个音符。'
      : changed ? '已校对 ' + changed + ' 个音符 · 下载后可重新打开查看新谱面' : '点下面的简谱数字，修改音高、时值或歌词。'
    exportButton.disabled = !changed || uneven >= 0
  }

  function activate(on) {
    toggle.setAttribute('aria-pressed', String(on))
    sheet.classList.toggle('proof-active', on)
    toolbar.hidden = !on
    for (const cell of cells) {
      if (on) {
        cell.tabIndex = 0
        cell.setAttribute('role', 'button')
      } else {
        cell.removeAttribute('tabindex')
        cell.removeAttribute('role')
      }
    }
    if (on) {
      previousView = sheet.dataset.notation
      if (previousView === 'staff') sheet.querySelector('[data-view="both"]').click()
      refresh()
      toolbar.focus()
    } else if (previousView) {
      sheet.querySelector('[data-view="' + previousView + '"]').click()
      toggle.focus()
    }
  }

  function pitchName(note) {
    const pitch = note.querySelector('pitch')
    if (!pitch) return ''
    const alteration = Number(pitch.querySelector('alter')?.textContent || 0)
    return pitch.querySelector('step').textContent +
      (alteration >= 0 ? accidentalText[alteration] || '' : 'b'.repeat(-alteration)) +
      pitch.querySelector('octave').textContent
  }

  function lyricAt(note, verse) {
    return [...note.querySelectorAll('lyric')].find(lyric => (lyric.getAttribute('number') || '1') === verse)
  }

  function setOptions(select, options) {
    select.replaceChildren(...options.map(([value, label]) => new Option(label, value)))
  }

  function hasTie(note, type) {
    return Boolean(note?.querySelector('tie[type="' + type + '"]'))
  }

  function chainFor(index) {
    let start = index
    let end = index
    while (hasTie(allNotes[start], 'stop') && hasTie(allNotes[start - 1], 'start')) start--
    while (hasTie(allNotes[end], 'start') && hasTie(allNotes[end + 1], 'stop')) end++
    return allNotes.slice(start, end + 1)
  }

  function toggleTie(note, type, enabled) {
    const tie = note.querySelector('tie[type="' + type + '"]')
    const tied = note.querySelector('notations > tied[type="' + type + '"]')
    if (enabled && !tie) {
      const item = xml.createElement('tie')
      item.setAttribute('type', type)
      note.querySelector('duration').after(item)
    }
    if (enabled && !tied) {
      let notations = note.querySelector('notations')
      if (!notations) {
        notations = xml.createElement('notations')
        const lyric = note.querySelector('lyric')
        if (lyric) lyric.before(notations)
        else note.append(notations)
      }
      const item = xml.createElement('tied')
      item.setAttribute('type', type)
      notations.append(item)
    }
    if (!enabled) {
      tie?.remove()
      const notations = tied?.parentElement
      tied?.remove()
      if (notations && !notations.children.length) notations.remove()
    }
  }

  function lengthChoices(ratio) {
    return lengths.flatMap(([type, label, beats]) => [
      [type, label, beats], [type + '.', '附点' + label, beats * 1.5],
      [type + '..', '双附点' + label, beats * 1.75]
    ].map(([value, text, duration]) => ({ value, text, duration: duration * divisions * ratio }))
      .filter(option => Math.abs(option.duration - Math.round(option.duration)) < 1e-7))
  }

  function writeLength(note, value, duration) {
    const [type, ...dots] = value.split('.')
    const durationNode = note.querySelector('duration')
    durationNode.textContent = Math.round(duration)
    let typeElement = note.querySelector('type')
    if (!typeElement) {
      typeElement = xml.createElement('type')
      const lastTie = [...note.querySelectorAll('tie')].at(-1)
      ;(lastTie || durationNode).after(typeElement)
    }
    typeElement.textContent = type
    for (const dot of note.querySelectorAll('dot')) dot.remove()
    typeElement.after(...dots.map(() => xml.createElement('dot')))
  }

  function writePitch(note, match) {
    const [, step, accidental, octave] = match
    let target = note.querySelector('pitch')
    if (!target) {
      target = xml.createElement('pitch')
      note.querySelector('rest').replaceWith(target)
      target.append(...['step', 'alter', 'octave'].map(name => xml.createElement(name)))
    }
    const alter = target.querySelector('alter') || xml.createElement('alter')
    target.querySelector('step').textContent = step.toUpperCase()
    alter.textContent = accidental.toLowerCase().startsWith('b') ? -accidental.length : accidental.length
    target.querySelector('octave').textContent = octave
    target.querySelector('octave').before(alter)
  }

  function syncRestMode() {
    const converting = form.elements.restMode.value === 'note'
    form.elements.pitch.disabled = !converting
    if (converting && !form.elements.pitch.value) form.elements.pitch.value = 'C4'
  }

  function openNote(cell) {
    const barIndex = Number(cell.closest('article').dataset.barIndex)
    const noteIndex = Number(cell.dataset.noteIndex)
    const note = byBar(bars[barIndex])[noteIndex]
    if (!note) return
    focusedCell = cell
    const index = allNotes.indexOf(note)
    const chain = chainFor(index)
    const next = allNotes[index + 1]
    const rest = Boolean(note.querySelector('rest[measure="yes"]'))
    const tuplet = note.querySelector('time-modification')
    const ratio = tuplet ? Number(tuplet.querySelector('normal-notes').textContent) / Number(tuplet.querySelector('actual-notes').textContent) : 1
    const options = lengthChoices(ratio)
    const fullLength = rest && options.find(option => Math.abs(option.duration - total(bars[barIndex])) < 1e-7)
    selected = { note, chain, next, options, fullLength, rest }
    const pitch = form.elements.pitch
    pitch.value = pitchName(note)
    pitch.disabled = !pitch.value
    const length = form.elements.namedItem('length')
    length.disabled = rest
    setOptions(length, [['', '保留原时值'], ...options.map(option => [option.value, option.text])])
    form.elements.tieNext.value = hasTie(note, 'start') ? 'yes' : 'no'
    form.elements.tieNext.disabled = !pitch.value || !pitchName(next || note) || !next
    dialog.querySelector('.proof-tie-control').hidden = form.elements.tieNext.disabled
    form.elements.restMode.value = 'keep'
    form.elements.restMode.options[1].disabled = !fullLength
    dialog.querySelector('.proof-rest-control').hidden = !rest
    const verse = form.elements.verse
    const verses = [...new Set(['1', ...[...note.querySelectorAll('lyric')].map(lyric => lyric.getAttribute('number') || '1')])]
    setOptions(verse, verses.map(n => [n, '第 ' + n + ' 段']))
    verse.disabled = form.elements.lyric.disabled = !pitch.value
    updateLyric()
    error.textContent = rest ? (fullLength ? '可保留休止，或补入一个占满本小节的音。' : '此拍号的整小节休止保留原时值。')
      : chain.length > 1 ? '改音高会同步整条延音线。此处的时值只影响当前音符。'
      : tuplet ? '保留连音比例。调整时值后，请补齐本小节总拍数。' : ''
    dialog.querySelector('h2').textContent = '第 ' + bars[barIndex].getAttribute('number') + ' 小节 · 第 ' + (noteIndex + 1) + ' 音'
    dialog.showModal()
  }

  function updateLyric() {
    const lyric = lyricAt(selected.note, form.elements.verse.value)
    form.elements.lyric.value = lyric ? [...lyric.children].filter(n => ['text','elision'].includes(n.localName)).map(n => n.textContent).join('') : ''
  }

  function setLyric(note, verse, value) {
    const current = lyricAt(note, verse)
    const prior = current ? [...current.children].filter(n => ['text','elision'].includes(n.localName)).map(n => n.textContent).join('') : ''
    if (value === prior) return
    if (!value) { current?.remove(); return }
    const node = current || xml.createElement('lyric')
    if (!current) { node.setAttribute('number', verse); note.append(node) }
    for (const child of [...node.children]) if (['text','elision'].includes(child.localName)) child.remove()
    const text = xml.createElement('text')
    text.textContent = value
    node.append(text)
  }

  form.addEventListener('submit', event => {
    event.preventDefault()
    if (!selected) return
    const { note, chain, next, options, rest, fullLength } = selected
    const pitch = form.elements.pitch
    const newPitch = /^([A-G])([#b]{0,2})([0-8])$/i.exec(pitch.value.trim().replace(/♯/g,'#').replace(/♭/g,'b'))
    if (!pitch.disabled && (!newPitch || newPitch[2].includes('#') && newPitch[2].includes('b'))) {
      error.textContent = '请输入音名和八度，例如 C4、F#4 或 Bb3。'
      return
    }
    if (!form.elements.tieNext.disabled && form.elements.tieNext.value === 'yes' && !chain.includes(next)) {
      const spelling = newPitch[1].toUpperCase() + newPitch[2].toLowerCase() + newPitch[3]
      if (spelling !== pitchName(next)) {
        error.textContent = '延音线两端需要同名同八度的音高。'
        return
      }
    }
    if (!pitch.disabled && pitch.value.trim() !== pitchName(note)) chain.forEach(member => writePitch(member, newPitch))
    const length = form.elements.namedItem('length')
    if (!length.disabled && length.value) {
      const option = options.find(item => item.value === length.value)
      writeLength(note, option.value, option.duration)
    }
    if (rest && !pitch.disabled) writeLength(note, fullLength.value, fullLength.duration)
    if (!form.elements.tieNext.disabled) {
      const enabled = form.elements.tieNext.value === 'yes'
      toggleTie(note, 'start', enabled)
      toggleTie(next, 'stop', enabled)
    }
    if (!form.elements.lyric.disabled) setLyric(note, form.elements.verse.value, form.elements.lyric.value.trim())
    const edited = bars.flatMap((bar, i) => byBar(bar).map((item, j) => item.outerHTML !== originalNotes[i][j]))
    cells.forEach((cell, i) => cell.toggleAttribute('data-edited', edited[i]))
    refresh()
    dialog.close()
  })

  toggle.addEventListener('click', () => activate(true))
  toolbar.querySelector('.proof-exit').addEventListener('click', () => activate(false))
  form.elements.verse.addEventListener('change', updateLyric)
  form.elements.restMode.addEventListener('change', syncRestMode)
  form.querySelector('[value="cancel"]').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', () => focusedCell?.focus())
  sheet.addEventListener('click', event => {
    const cell = event.target.closest('.note-cell')
    if (cell && sheet.classList.contains('proof-active')) openNote(cell)
  })
  sheet.addEventListener('keydown', event => {
    if (!['Enter',' '].includes(event.key) || !sheet.classList.contains('proof-active') || !event.target.matches('.note-cell')) return
    event.preventDefault()
    openNote(event.target)
  })
  exportButton.addEventListener('click', () => {
    if (exportButton.disabled) return
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(xml)], { type: 'application/vnd.recordare.musicxml+xml' }))
    const link = document.createElement('a')
    link.href = url
    link.download = '校对后.musicxml'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  })
})()
