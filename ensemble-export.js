const { writeOrigin } = require('./lib/score-origin')
const divisions = 10080
const escape = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const ticks = value => Math.round(value * divisions)
const types = new Set(['whole', 'half', 'quarter', 'eighth', '16th', '32nd', '64th', '128th'])

function ensembleXml(score) {
  if (!Array.isArray(score?.tracks) || !score.tracks.length || !Array.isArray(score.bars) || !score.bars.length) {
    throw Error('这份数字谱的内容无效')
  }
  const labels = score.tracks.map(({ label, name }, track) => escape(label || name || '声部 ' + (track + 1)))
  const parts = labels.map((label, track) => {
    let fifths = 0
    const measures = score.bars.map((bar, index) => {
      const notes = bar.events.filter(note => note.track === track).sort((a, b) => a.onset - b.onset)
      const signature = notes.find(note => Number.isInteger(note.fifths))?.fifths
      fifths = signature ?? fifths
      const [, beats, unit] = /^(\d+)\/(\d+)$/.exec(bar.meter) || ['', '4', '4']
      const sign = ['G', 'F', 'C'].includes(bar.clefs?.[track]) ? bar.clefs[track] : 'G'
      const attributes = '<attributes><divisions>' + divisions + '</divisions><key><fifths>' + fifths +
        '</fifths></key><time><beats>' + beats + '</beats><beat-type>' + unit + '</beat-type></time><clef><sign>' +
        sign + '</sign><line>' + ({ G: 2, F: 4, C: 3 }[sign]) + '</line></clef></attributes>'
      const tempo = index === 0 && Number.isFinite(score.tempo) && score.tempo > 0
        ? '<direction><sound tempo="' + score.tempo + '"/></direction>' : ''
      let cursor = 0, previous
      const children = []
      for (const note of notes) {
        const start = ticks(note.onset)
        const duration = Math.max(1, ticks(note.duration))
        if (!Number.isInteger(start) || start < 0 || !Number.isInteger(duration)) throw Error('数字谱含有无效时值')
        const rest = note.midi === null
        const voice = escape(note.voice || '1')
        const chord = !rest && previous?.pitched && previous.voice === voice && previous.start === start
        if (!chord && start !== cursor) {
          const movement = start < cursor ? 'backup' : 'forward'
          children.push('<' + movement + '><duration>' + Math.abs(start - cursor) + '</duration></' + movement + '>')
        }
        const pitch = rest ? '<rest/>' : '<pitch><step>' + escape(note.step) + '</step><alter>' +
          escape(note.alter || 0) + '</alter><octave>' + escape(note.octave) + '</octave></pitch>'
        const ties = [note.tieStop && 'stop', note.tieStart && 'start'].filter(Boolean)
        const printTies = name => ties.map(type => '<' + name + ' type="' + type + '"/>').join('')
        children.push('<note>' + (chord ? '<chord/>' : '') + pitch + '<duration>' + duration + '</duration>' +
          printTies('tie') + '<voice>' + voice + '</voice>' +
          (types.has(note.type) ? '<type>' + note.type + '</type>' : '') +
          '<dot/>'.repeat(Math.min(4, Math.max(0, note.dots || 0))) +
          (ties.length ? '<notations>' + printTies('tied') + '</notations>' : '') + '</note>')
        if (!chord) cursor = start + duration
        previous = { voice, start, pitched: !rest }
      }
      const length = ticks(bar.length)
      if (length > cursor) children.push('<forward><duration>' + (length - cursor) + '</duration></forward>')
      return '<measure number="' + escape(bar.number) + '">' + attributes + tempo + children.join('') + '</measure>'
    })
    return '<part id="P' + (track + 1) + '">' + measures.join('\n') + '</part>'
  })
  const list = labels.map((name, i) => '<score-part id="P' + (i + 1) + '"><part-name>' + name + '</part-name></score-part>')
  return '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0"><work><work-title>' +
    escape(score.title) + '</work-title></work>' + writeOrigin(score.origin, escape, score.composerName) +
    '<part-list>' + list.join('') + '</part-list>\n' + parts.join('\n') + '</score-partwise>\n'
}

module.exports = { ensembleXml }
