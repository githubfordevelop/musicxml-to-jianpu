#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const { homedir } = require('node:os')
const { randomBytes } = require('node:crypto')
const { parseArgs } = require('node:util')
const { ensembleXml } = require('./ensemble-export.js')

const gateway = 'https://sparkling-tahr-d1gqo05830f366de9-1253231789.ap-shanghai.app.tcloudbase.com/fanpu-skill'
const codeFile = path.join(homedir(), '.fanpu-skill', 'shelf-access.json')
const codePattern = /^fp_[a-f0-9]{64}$/
const maxBytes = 24 * 1024 * 1024

function createShelfClient(code, fetcher = fetch) {
  if (!codePattern.test(code)) throw Error('请先在小程序的 AI 扩展里授权读取云谱夹')
  return async (action, fields = {}) => {
    let response
    try {
      response = await fetcher(gateway, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + code },
        body: JSON.stringify({ ...fields, action: 'shelf.' + action })
      })
    } catch (_) { throw Error('连不上云谱夹，请检查网络后重试') }
    if (response.status === 410) throw Error('当前微信云服务还未提供电脑查谱接口')
    const result = await response.json().catch(() => null)
    if (!response.ok || !result) throw Error(result?.error || '无法读取云谱夹（HTTP ' + response.status + '）')
    return result
  }
}

async function download(request, version, output) {
  if (!/^[a-f0-9]{32}$/.test(version || '')) throw Error('请先搜索并选择具体的曲谱编号')
  const { files, kind, transferBytes } = await request('files', { version })
  if (!Array.isArray(files) || !files.length || files.length > 800 || transferBytes !== 384 * 1024 ||
      files.some(file => !/^(?:score\.json|original\.pdf|page-[1-9]\d*\.(?:jpe?g|png|webp))$/.test(file?.name) ||
        !Number.isSafeInteger(file.size) || file.size <= 0) ||
      new Set(files.map(file => file.name)).size !== files.length ||
      files.reduce((sum, file) => sum + file.size, 0) > maxBytes) throw Error('云谱夹文件清单无效')
  const directory = path.resolve(output)
  fs.mkdirSync(directory, { mode: 0o700 })
  const paths = []
  try {
    for (const [file, { name, size }] of files.entries()) {
      const chunks = []
      for (let offset = 0; offset < size; offset += transferBytes) {
        const { content } = await request('part', { version, file, part: offset / transferBytes })
        const chunk = typeof content === 'string' ? Buffer.from(content, 'base64') : Buffer.alloc(0)
        if (chunk.length !== Math.min(transferBytes, size - offset)) throw Error('谱面下载不完整，请重试')
        chunks.push(chunk)
      }
      const data = Buffer.concat(chunks, size)
      const digital = kind === '分谱' && name === 'score.json'
      const target = path.join(directory, digital ? '乐谱.musicxml' : name)
      const content = digital ? ensembleXml(JSON.parse(data.toString('utf8'))) : data
      const descriptor = fs.openSync(target, 'wx', 0o600)
      paths.push(target)
      try { fs.writeFileSync(descriptor, content) }
      finally { fs.closeSync(descriptor) }
    }
    return paths
  } catch (error) {
    for (const target of paths) fs.rmSync(target, { force: true })
    try { fs.rmdirSync(directory) } catch (_) {}
    throw error
  }
}

async function main() {
  const { positionals: [operation], values } = parseArgs({ allowPositionals: true, options: {
    query: { type: 'string' }, id: { type: 'string' }, out: { type: 'string' }
  } })
  if (operation === 'disconnect') {
    fs.rmSync(codeFile, { force: true })
    return console.log('已移除此电脑保存的云谱夹口令')
  }
  if (operation === 'connect') {
    const code = fs.readFileSync(0, 'utf8').trim()
    await createShelfClient(code)('list')
    fs.mkdirSync(path.dirname(codeFile), { recursive: true, mode: 0o700 })
    const temporary = codeFile + '.' + randomBytes(6).toString('hex')
    try {
      fs.writeFileSync(temporary, JSON.stringify({ code }), { flag: 'wx', mode: 0o600 })
      fs.renameSync(temporary, codeFile)
    } finally { fs.rmSync(temporary, { force: true }) }
    return console.log('已连接云谱夹')
  }
  if (!['list', 'download'].includes(operation) || (operation === 'download' && (!values.id || !values.out))) {
    throw Error('用法：my-shelf.js connect（从标准输入读取口令） | list [--query 曲名] | download --id 曲谱编号 --out 新目录 | disconnect')
  }
  let code
  try { code = JSON.parse(fs.readFileSync(codeFile, 'utf8')).code } catch (_) {}
  const request = createShelfClient(code)
  if (operation === 'list') return console.log(JSON.stringify((await request('list', { query: values.query })).books))
  console.log(JSON.stringify(await download(request, values.id, values.out)))
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { createShelfClient, download }
