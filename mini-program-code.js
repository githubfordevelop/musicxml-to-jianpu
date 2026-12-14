const { readFileSync } = require('node:fs')
const { join } = require('node:path')

function miniProgramFooter() {
  const assetPath = join(__dirname, 'assets', 'fanpu-mini-program.b64.txt')
  const source = readFileSync(assetPath, 'utf8').trim()
  return '<aside style="display:flex;align-items:center;gap:.75rem;margin:1rem 0;break-inside:avoid">' +
    '<img src="data:image/jpeg;base64,' + source + '" width="112" height="112" ' +
    'style="flex:none;width:112px;height:112px;padding:6px;box-sizing:content-box;background:#fff" alt="翻谱练琴微信小程序码">' +
    '<div><strong>微信扫码打开翻谱练琴正式版</strong><br>这是小程序入口。要练当前曲谱，请导入对应文件。</div></aside>'
}

module.exports = { miniProgramFooter }
