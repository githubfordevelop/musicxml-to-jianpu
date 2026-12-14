const fs=require('node:fs')
const {parseArgs}=require('node:util')
const { games,writePlay,detectiveRound,treasureNotes,splitDuet }=require('./lib/score-play')
const { readPracticePack }=require('./lib/practice-pack')
const { unpackExcerpt }=require('./lib/class-excerpt')
const { miniProgramFooter }=require('./mini-program-code.js')

function html(value){return String(value).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))}
function scriptData(value){return JSON.stringify(value).replace(/</g,'\\u003c')}
function render(game,pack) {
  const score=unpackExcerpt(pack.score)
  const duet=game==='duet' ? splitDuet(pack).map(p=>p.score.bars.map(b=>b.number).join('、')) : null
  const treasure=game==='treasure' ? treasureNotes(pack,pack.score.voice==='violin').map(x=>x.label).join('、') : ''
  const detective=game==='detective' ? detectiveRound(pack,Math.floor(Math.random()*48),Math.random()<.5?'A':'B') : null
  const noteTable=score.bars.map(b=>'<li><b>第 '+html(b.number)+' 小节</b><span>'+html(b.notes.map(n=>n.accidental+n.number+n.dot+n.tail).join('  '))+'</span></li>').join('')
  const interactive=detective ? '<div class="controls"><button data-hear="A">听 A</button><button data-hear="B">听 B</button><button data-answer="A" disabled>A 漏拍</button><button data-answer="B" disabled>B 漏拍</button></div><p aria-live="polite" id="feedback">第 '+html(detective.bar)+' 小节，先听完两个版本。</p>' : ''
  const instructions=duet ? 'A 练第 '+html(duet[0])+' 小节，B 练第 '+html(duet[1])+' 小节。可打印这张卡，各自按谱演奏。' :
    treasure ? '这一段要找的音：'+html(treasure)+'。可按音名在自己的琴上寻找。' : ''
  const samples=detective ? fs.readFileSync(require('node:path').join(__dirname,'assets/ear-piano.json'),'utf8') : '[]'
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${html(games[game])} · ${html(score.title)}</title>
<style>body{max-width:720px;margin:38px auto;padding:0 18px;color:#24261e;font:16px/1.6 system-ui,sans-serif}h1{line-height:1.1}li{display:flex;gap:16px;border-bottom:1px solid #e1e4d5;padding:8px}ol{padding:0}.controls{display:flex;gap:8px;flex-wrap:wrap}button{min-height:44px;padding:0 12px;background:#eaf3d2;border:1px solid #d6e1bb;border-radius:6px;font:inherit}button:disabled{opacity:.42}img{max-width:100%;height:auto}@media print{.controls{display:none}}</style>
<h1>${html(games[game])}</h1><p>${html(score.title)} · ${html(score.meter)} · ${pack.score.tempo} 拍/分</p><p>${html(pack.reminder)}</p>${interactive}<ol${detective?' hidden':''}>${noteTable}</ol><p>${instructions}</p>
${miniProgramFooter()}
${detective ? `<script>
const round=${scriptData(detective)},samples=${samples},tempo=${pack.score.tempo},heard=new Set();
let context,buffers,playing=[];
async function hear(side){
  for(const note of playing)try{note.stop()}catch(_){}
  context ||= new AudioContext();
  await context.resume();
  buffers ||= await Promise.all(samples.map(async sample=>({root:sample.root,audio:await context.decodeAudioData(Uint8Array.from(atob(sample.wav),x=>x.charCodeAt(0)).buffer)})));
  const start=context.currentTime+.08;
  playing=[];
  for(const note of round[side]){
    if(note.midi===null||note.continuation)continue;
    const selected=buffers.reduce((a,b)=>Math.abs(note.midi-a.root)<Math.abs(note.midi-b.root)?a:b);
    const source=context.createBufferSource(), gain=context.createGain(), position=start+note.start*60/tempo;
    const end=position+(note.holdBeats||note.beats)*60/tempo;
    source.buffer=selected.audio;
    source.playbackRate.value=Math.pow(2,(note.midi-selected.root)/12);
    source.connect(gain).connect(context.destination);
    gain.gain.setValueAtTime(.85,position);gain.gain.setValueAtTime(.85,end);gain.gain.linearRampToValueAtTime(0,end+.03);
    source.start(position);source.stop(end+.035);playing.push(source);
  }
  heard.add(side);
  document.querySelectorAll('[data-answer]').forEach(b=>b.disabled=heard.size<2);
}
document.querySelectorAll('[data-hear]').forEach(b=>b.onclick=()=>hear(b.dataset.hear).catch(()=>document.getElementById('feedback').textContent='无法播放，请检查浏览器声音设置。'));
document.querySelectorAll('[data-answer]').forEach(b=>b.onclick=()=>{
  const missed=round.correctSide==='A'?'B':'A';
  document.getElementById('feedback').textContent=(b.dataset.answer===missed?'找对了。':'再听一次。')+missed+' 漏了第 '+round.missedAttack+' 个起音。';
  document.querySelector('ol').hidden=false;
});
</script>` : ''}`
}

if(require.main===module){
  try{
    const {values}=parseArgs({options:{pack:{type:'string'},game:{type:'string'},output:{type:'string'},html:{type:'string'}}})
    if(!values.pack||!values.output)throw Error('用法：node make-play-card.js --pack 原练习包.txt --game detective --output 玩法卡.txt --html 玩法卡.html')
    if([values.output,values.html].filter(Boolean).some(path=>fs.existsSync(path)))throw Error('输出文件已经存在')
    if(fs.statSync(values.pack).size>260000)throw Error('请选择翻谱练琴的选段练习包')
    const raw=fs.readFileSync(values.pack,'utf8'),pack=readPracticePack(raw)
    if(!pack)throw Error('请先把 MusicXML 做成选段练习包')
    const text=writePlay(values.game,pack)
    if(values.game==='duet')splitDuet(pack)
    if(values.game==='detective')detectiveRound(pack,0,'A')
    const page=values.html?render(values.game,pack):null
    fs.writeFileSync(values.output,text,{encoding:'utf8',flag:'wx'})
    if(values.html)fs.writeFileSync(values.html,page,{encoding:'utf8',flag:'wx'})
    console.log(games[values.game]+' · '+pack.score.title)
  }catch(error){console.error(error.message);process.exitCode=1}
}
module.exports={render}
