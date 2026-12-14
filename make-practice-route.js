const { readPracticePack } = require('./lib/practice-pack')
const { routeStage } = require('./lib/practice-route')
const { unpackExcerpt } = require('./lib/class-excerpt')
const { noteLabel, beatsLabel } = require('./lib/score-challenge')
const { miniProgramFooter } = require('./mini-program-code.js')
const escape = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))

function makeRoute(text) {
  const pack = readPracticePack(text)
  if (!pack) throw Error('请先提供选段练习包 TXT')
  return { pack, stages:[1,2,3].map(n=>routeStage(pack,n)) }
}

function routePage(text) {
  const { pack, stages } = makeRoute(text)
  const score = unpackExcerpt(pack.score)
  const measures = score.bars.map(bar =>
    '<p><small>第 '+escape(bar.number)+' 小节</small><br>'+bar.notes.map(n=>
      '<span>'+escape(noteLabel(n))+'<small>'+escape(beatsLabel(n.beats))+'</small></span>').join('')+'</p>').join('')
  const sections = stages.map(stage => {
    const name = '第'+stage.stage+'练-'+stage.title+'.txt'
    return '<article><small>第 '+stage.stage+' 练</small><h2>'+stage.title+'</h2><p>'+stage.tempo+' 拍/分</p>'+
      '<a download="'+name+'" href="data:text/plain;charset=utf-8,'+encodeURIComponent(stage.text)+'">下载这次练习 TXT</a></article>'
  }).join('')
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+
    escape(score.title)+' · 三次练习</title><style>*{box-sizing:border-box}body{font:16px/1.55 system-ui;color:#204235;background:#f4f6f1;margin:0 auto;padding:2rem 1rem;max-width:65rem}h1{overflow-wrap:anywhere}h2{font-size:1.25rem;margin:.4rem 0}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:1rem}article{background:white;border:1px solid #c9d8cd;border-radius:12px;padding:1rem;break-inside:avoid}article svg{width:100%;max-width:19rem;shape-rendering:crispEdges}a{display:block;color:#145640;font-weight:600}small{font-size:.85rem;color:#506a58}span{display:inline-block;margin:.2rem 1rem .2rem 0;font:600 1.4rem Georgia}span small{display:block;font:normal .7rem system-ui}@media print{body{background:#fff}a{display:none}main{grid-template-columns:repeat(3,1fr)}article{padding:.4rem}}</style>'+
    '<header><small>翻谱练琴 · 三次练习</small><h1>'+escape(score.title)+'</h1><p>1 = '+escape(score.key)+'　'+escape(score.meter)+'</p>'+
    (pack.reminder?'<p>'+escape(pack.reminder)+'</p>':'')+measures+'</header><p>每一练可在电脑上保存，用本技能生成离线互动题卡。</p><main>'+sections+'</main>'+miniProgramFooter()+'</html>'
}

if (require.main === module) {
  try {
    const fs=require('node:fs')
    const {values} = require('node:util').parseArgs({options:{pack:{type:'string'},output:{type:'string'}}})
    if (!values.pack || !/\.html$/i.test(values.output || '')) throw Error('用法：node make-practice-route.js --pack 选段.txt --output 三次练习.html')
    if (fs.statSync(values.pack).size>1048576) throw Error('请选择 1 MB 以内的选段')
    fs.writeFileSync(values.output,routePage(fs.readFileSync(values.pack,'utf8')),{encoding:'utf8',flag:'wx'})
    console.log(values.output)
  } catch (error) {console.error(error.message);process.exitCode=1}
}
module.exports = { makeRoute, routePage }
