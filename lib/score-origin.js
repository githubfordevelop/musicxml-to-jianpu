const { children, child, read } = require('./score-lines')

const rightsOptions = ['未知', '原创', '公共领域', '已获授权']

function sourceLabel(value) {
  if (typeof value !== 'string') return '未知'
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (/^https?:\/\//i.test(text)) {
    const publicAddress = text.split(/[?#]/, 1)[0]
    if (/^https?:\/\/[^/]*@/i.test(publicAddress)) return '未知'
    return publicAddress.slice(0, 240)
  }
  return text.slice(0, 240) || '未知'
}

function scoreOrigin(value = {}) {
  value ||= {}
  return {
    source: sourceLabel(value.source),
    rights: rightsOptions.includes(value.rights) ? value.rights : '未知',
    rightsNote: typeof value.rightsNote === 'string' ? value.rightsNote.trim().slice(0, 240) : ''
  }
}

function readOrigin(root) {
  const identification = child(root, 'identification')
  const entries = children(identification, 'rights')
  const rights = entries.find(node => node.getAttribute('type') === 'fanpu-share-status')?.textContent.trim()
  const rightsNote = entries.filter(node => node.getAttribute('type') !== 'fanpu-share-status')
    .map(node => node.textContent.trim()).filter(Boolean).join(' / ')
  return scoreOrigin({ source: read(identification, 'source'), rights, rightsNote })
}

function writeOrigin(origin, escape, composer = '') {
  const { source, rights, rightsNote } = scoreOrigin(origin)
  return '<identification>' + (composer ? '<creator type="composer">' + escape(composer) + '</creator>' : '') +
    (rightsNote ? '<rights>' + escape(rightsNote) + '</rights>' : '') +
    '<rights type="fanpu-share-status">' + escape(rights) + '</rights><source>' + escape(source) + '</source></identification>'
}

module.exports = { rightsOptions, scoreOrigin, readOrigin, writeOrigin }
