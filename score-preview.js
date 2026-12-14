const { staffScore } = require('./lib/staff-score')
const { lyricVerses, lyricLabel } = require('./lib/score-lines')
const { escapeXml } = require('./score-formats.js')
const glyphs = require('./lib/glyphs')
const { readFileSync } = require('node:fs')
const { basename, extname, join } = require('node:path')
const readerStyle = readFileSync(join(__dirname, 'score-reader.css'), 'utf8')
const proofreaderScript = readFileSync(join(__dirname, 'score-proofreader.js'), 'utf8')
const importCodeStart = '<!-- WECHAT_SCORE_IMPORT_START -->'
const importCodeEnd = '<!-- WECHAT_SCORE_IMPORT_END -->'
const readerControls =
  '<div class="reader-controls" aria-label="看谱工具">' +
  '<div class="notation-views" role="group" aria-label="谱式">' +
  '<button type="button" data-view="both" aria-pressed="true">双谱</button><button type="button" data-view="staff" aria-pressed="false">五线谱</button><button type="button" data-view="numbers" aria-pressed="false">简谱</button></div>' +
  '<div class="reading-actions"><button type="button" data-action="focus" aria-pressed="false">全屏</button>' +
  '<label class="reading-mode"><span>阅读模式</span><select data-setting="mode" aria-label="阅读模式">' +
  '<option value="reading">舒展阅读</option><option value="compact">紧凑总览</option><option value="stand">大字练琴</option><option value="custom" hidden>自定义</option></select></label>' +
  '<details class="reader-settings"><summary>阅读设置</summary><div>' +
  '<fieldset><legend>阅读主题</legend><div class="paper-swatches">' +
  [['warm','米白'],['white','白纸'],['green','浅绿'],['night','夜读'],['mist','海雾'],['rose','暮霞'],['linen','亚麻'],['indigo','靛夜']].map(([theme,label]) =>
    '<button type="button" data-paper="'+theme+'" aria-pressed="false">'+label+'</button>').join('') +
  '</div></fieldset>' +
  '<label>字体 <select data-setting="font"><option value="song">宋体</option><option value="hei">黑体</option><option value="kai">楷体</option></select></label>' +
  '<label>谱面字号 <select data-setting="scale"><option value="0.5">极小 · 50%</option><option value="0.6">更小 · 60%</option><option value="0.75">小 · 75%</option><option value="0.85">略小 · 85%</option><option value="1" selected>标准</option><option value="1.25">大</option><option value="1.5">更大</option><option value="2">最大</option></select></label>' +
  '<label>谱面缩放 <select data-setting="zoom">' +
  [45,55,65,75,85,100,115,130].map(percent =>
    '<option value="'+percent/100+'"'+(percent===85?' selected':'')+'>'+percent+'%</option>').join('') +
  '</select></label>' +
  '<label>每页 <select data-setting="rows">' +
  [1,2,3,4,6,8,12,16].map(count =>
    '<option value="'+count+'"'+(count===4?' selected':'')+'>'+count+' 小节</option>').join('') +
  '<option value="all">整首连续阅读</option></select></label>' +
  '<label>版式 <select data-setting="layout"><option value="flow">自动排小节</option><option value="book">单栏书页</option><option value="spread">双栏总览 · 宽屏</option></select></label>' +
  '<label>小节间距 <select data-setting="spacing"><option value="tight">极紧</option><option value="compact">紧凑</option><option value="normal" selected>标准</option><option value="airy">舒展</option></select></label>' +
  '<label>歌词 <select data-setting="lyrics"><option value="show">显示</option><option value="hide">隐藏</option></select></label></div></details>' +
  '<button type="button" class="focus-import" data-action="import">微信导入</button></div>' +
  '</div><button type="button" class="quiet-mode" data-action="quiet" aria-pressed="false">隐藏工具</button>'
const readerPager = '<div class="reader-pager" aria-label="翻页"><button type="button" data-action="prev">〈 上一页</button>' +
  '<output aria-live="polite" data-position></output><button type="button" data-action="next">下一页 〉</button>' +
  '<details class="jump-panel"><summary>跳小节</summary><form class="measure-jump"><input name="measure" type="text" maxlength="32" aria-label="原谱小节编号" placeholder="原谱小节号"><button type="submit">跳转</button></form></details></div>'
const readerScript = String.raw`
<script>
(() => {
  const reader = document.querySelector('.score-reader');
  const content = reader.querySelector('.reader-pages');
  const measures = [...content.querySelectorAll('article')];
  const numbers = measures.map(measure => measure.dataset.number);
  const staffs = measures.map(measure => {
    const svg = measure.querySelector('svg');
    return { svg, box: svg.getAttribute('viewBox').split(' ').map(Number),
      lyricHeight: Number(svg.dataset.lyricHeight) };
  });
  const rows = reader.querySelector('[data-setting="rows"]');
  const scale = reader.querySelector('[data-setting="scale"]');
  const zoom = reader.querySelector('[data-setting="zoom"]');
  const layout = reader.querySelector('[data-setting="layout"]');
  const mode = reader.querySelector('[data-setting="mode"]');
  const font = reader.querySelector('[data-setting="font"]');
  const spacing = reader.querySelector('[data-setting="spacing"]');
  const lyricsSetting = reader.querySelector('[data-setting="lyrics"]');
  const papers = [...reader.querySelectorAll('[data-paper]')];
  const previous = reader.querySelector('[data-action="prev"]');
  const next = reader.querySelector('[data-action="next"]');
  const focus = reader.querySelector('[data-action="focus"]');
  const quiet = reader.querySelector('[data-action="quiet"]');
  const position = reader.querySelector('[data-position]');
  const views = [...reader.querySelectorAll('[data-view]')];
  const settings = reader.querySelector('.reader-settings');
  const panel = document.querySelector('#wechat-import-panel');
  const banner = document.querySelector('.import-banner');
  const until = banner.querySelector('[data-expiry]');
  const key = 'fanpu-score-reader:' + location.pathname;
  let start = 0;
  let view = 'both';
  let theme = 'warm';
  let touch;
  let highlighted;
  try {
    const prefs = JSON.parse(localStorage.getItem(key) || '{}');
    if (Array.from(rows.options).some(option => option.value === prefs.rows)) rows.value = prefs.rows;
    if (Array.from(scale.options).some(option => option.value === prefs.scale)) scale.value = prefs.scale;
    if (Array.from(zoom.options).some(option => option.value === prefs.zoom)) zoom.value = prefs.zoom;
    if (['flow','book','spread'].includes(prefs.layout)) layout.value = prefs.layout;
    if (Array.from(mode.options).some(option => option.value === prefs.mode)) mode.value = prefs.mode;
    if (papers.some(button => button.dataset.paper === prefs.theme)) theme = prefs.theme;
    if (['song','hei','kai'].includes(prefs.font)) font.value = prefs.font;
    if (Array.from(spacing.options).some(option => option.value === prefs.spacing)) spacing.value = prefs.spacing;
    if (prefs.lyrics === 'hide') lyricsSetting.value = 'hide';
    if (views.some(button => button.dataset.view === prefs.view)) view = prefs.view;
    if (Number.isInteger(prefs.start) && prefs.start >= 0 && prefs.start < measures.length) start = prefs.start;
  } catch (_) {}
  function show({resetScroll = false} = {}) {
    const continuous = rows.value === 'all';
    const perPage = continuous ? Math.max(1, measures.length) : Number(rows.value);
    const page = continuous ? 1 : Math.floor(start / perPage) + 1;
    const first = (page - 1) * perPage;
    const end = Math.min(first + perPage, measures.length);
    measures.forEach((measure, index) => { measure.hidden = index < first || index >= end; });
    reader.dataset.notation = view;
    reader.dataset.layout = layout.value;
    reader.dataset.mode = mode.value;
    document.body.dataset.theme = theme;
    document.body.dataset.font = font.value;
    reader.dataset.spacing = spacing.value;
    reader.dataset.lyrics = lyricsSetting.value;
    papers.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.paper === theme)));
    views.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
    reader.style.setProperty('--reader-scale', scale.value);
    reader.style.setProperty('--score-zoom', zoom.value);
    for (const {svg, box, lyricHeight} of staffs) {
      const height = box[3] + (view === 'staff' && lyricsSetting.value === 'show' ? lyricHeight : 0);
      svg.setAttribute('viewBox', [box[0], box[1], box[2], height].join(' '));
    }
    previous.hidden = next.hidden = continuous;
    previous.disabled = first === 0;
    next.disabled = end === measures.length;
    const range = numbers[first] + (first + 1 === end ? '' : '–' + numbers[end - 1]);
    position.textContent = (continuous ? '共 ' + measures.length + ' 小节'
      : '第 ' + page + ' / ' + Math.max(1, Math.ceil(measures.length / perPage)) + ' 页') + ' · 原谱 ' + range + ' 小节';
    if (resetScroll) {
      content.scrollTop = 0;
      if (!reader.classList.contains('reader-focus') && content.getBoundingClientRect().top < 0) {
        content.scrollIntoView({block:'start'});
      }
    }
    try { localStorage.setItem(key, JSON.stringify({start, rows:rows.value, scale:scale.value, zoom:zoom.value, view, layout:layout.value, mode:mode.value, theme, font:font.value, spacing:spacing.value, lyrics:lyricsSetting.value})); } catch (_) {}
  }
  function turn(direction) {
    if (rows.value === 'all') return;
    const perPage = Number(rows.value);
    const target = (Math.floor(start / perPage) + direction) * perPage;
    if (target < 0 || target >= measures.length) return;
    if (highlighted) highlighted.classList.remove('jump-target');
    start = target;
    show({resetScroll:true});
  }
  function full(on) {
    reader.classList.toggle('reader-focus', on);
    document.body.classList.toggle('score-focused', on);
    focus.textContent = on ? '退出全屏' : '全屏';
    focus.setAttribute('aria-pressed', String(on));
    if (!on) setQuiet(false);
    if (on) reader.focus({preventScroll:true});
    else focus.focus({preventScroll:true});
  }
  function setQuiet(on) {
    reader.classList.toggle('reader-quiet', on);
    quiet.setAttribute('aria-pressed', String(on));
    quiet.textContent = on ? '显示工具' : '隐藏工具';
    if (on) settings.open = false;
  }
  focus.addEventListener('click', () => full(!reader.classList.contains('reader-focus')));
  quiet.addEventListener('click', () => setQuiet(!reader.classList.contains('reader-quiet')));
  views.forEach(button => button.addEventListener('click', () => { view = button.dataset.view; show(); }));
  function updateExpiry() {
    if (until && Date.now() >= Number(until.dataset.expiry)) {
      for (const code of [banner, panel]) {
        const expiry = code.querySelector('[data-expiry]');
        if (expiry) {
          expiry.textContent = '导入码已过期。请让 Skill 给这份谱换码。';
          expiry.closest('.import-code').classList.add('expired');
        }
      }
    }
  }
  updateExpiry();
  if (until && Date.now() < Number(until.dataset.expiry)) setTimeout(updateExpiry, Number(until.dataset.expiry) - Date.now() + 100);
  document.querySelectorAll('[data-action="import"]').forEach(button => button.addEventListener('click', () => {
    updateExpiry();
    panel.querySelector('.import-copy').replaceChildren(...Array.from(banner.children, child => child.cloneNode(true)));
    if (typeof panel.showModal === 'function') panel.showModal();
    else panel.setAttribute('open', '');
  }));
  panel.querySelector('[data-action="close-import"]').addEventListener('click', () => {
    if (typeof panel.close === 'function') panel.close();
    else panel.removeAttribute('open');
  });
  const jumpPanel = reader.querySelector('.jump-panel');
  document.addEventListener('click', event => {
    if (!settings.contains(event.target)) settings.open = false;
    if (!jumpPanel.contains(event.target)) jumpPanel.open = false;
  });
  previous.addEventListener('click', () => turn(-1));
  next.addEventListener('click', () => turn(1));
  papers.forEach(button => button.addEventListener('click', () => { theme = button.dataset.paper; show(); }));
  mode.addEventListener('change', () => {
    const preset = {
      reading: ['4', '1', '0.85', 'flow', 'normal'],
      compact: ['12', '0.75', '0.85', 'flow', 'tight'],
      stand: ['2', '1.25', '1', 'book', 'compact']
    }[mode.value];
    [rows.value, scale.value, zoom.value, layout.value, spacing.value] = preset;
    show({resetScroll:true});
  });
  [rows,scale,zoom,layout,spacing].forEach(control => control.addEventListener('change', () => {
    mode.value = 'custom';
    show({resetScroll:control === rows});
  }));
  [font,lyricsSetting].forEach(control => control.addEventListener('change', () => show()));
  const jump = reader.querySelector('.measure-jump');
  const measureInput = jump.elements.measure;
  measureInput.addEventListener('input', () => measureInput.setCustomValidity(''));
  jump.addEventListener('submit', event => {
    event.preventDefault();
    const index = numbers.indexOf(measureInput.value.trim());
    if (index < 0) {
      measureInput.setCustomValidity('找不到这个原谱小节编号');
      measureInput.reportValidity();
      return;
    }
    start = index;
    jumpPanel.open = false;
    if (highlighted) highlighted.classList.remove('jump-target');
    highlighted = measures[index];
    highlighted.classList.add('jump-target');
    show();
    highlighted.scrollIntoView({block:'start'});
  });
  jumpPanel.addEventListener('toggle', () => { if (jumpPanel.open) measureInput.focus(); });
  reader.addEventListener('keydown', event => {
    if (event.key === 'Escape' && reader.classList.contains('reader-focus')) { full(false); return; }
    if (event.target.matches('select, a, input')) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      turn(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  content.addEventListener('touchstart', event => {
    const point = event.touches[0];
    const row = event.target.closest('.measure-canvas');
    const horizontallyScrollable = row && row.scrollWidth > row.clientWidth + 2;
    touch = event.touches.length === 1 && !horizontallyScrollable ? [point.clientX, point.clientY] : null;
  }, {passive:true});
  content.addEventListener('touchcancel', () => { touch = null; });
  content.addEventListener('touchend', event => {
    if (!touch) return;
    const dx = event.changedTouches[0].clientX - touch[0];
    const dy = event.changedTouches[0].clientY - touch[1];
    touch = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > 1.4 * Math.abs(dy)) turn(dx < 0 ? 1 : -1);
  }, {passive:true});
  show();
})();
</script>`

function staffBounds(bar, staff) {
  const top = staff.lines[4], bottom = staff.lines[0]
  return [
    Math.min(top - 12, ...bar.notes.map(n => Math.min(
      n.y - (n.rest ? 20 : n.stem && !n.down ? 43 : 13),
      n.tuplet ? Math.min(top - 11, n.y - 46) - 17 : top
    ))),
    Math.max(bottom + 14, ...bar.notes.map(n =>
      n.y + (n.rest ? 24 : n.stem && n.down ? 43 : 13) + (n.tieWidth || n.tieFromPrevious ? 12 : 0)))
  ]
}

function staffMeasure(bar, staff, source, verses, [inkTop, inkBottom]) {
  const line = (x1, y1, x2, y2) => '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>'
  const text = (x, y, value, type) => '<text x="' + x + '" y="' + y + '" class="' + type +
    '">' + escapeXml(value) + '</text>'
  const lines = staff.lines.map(y => line(6, y, bar.width - 4, y)).join('')
  const top = staff.lines[4], bottom = staff.lines[0]
  const signature = (bar.signature || staff.signature).map(note => text(note.x, note.y + 7, note.label, 'signature')).join('')
  const glyph = (key, x, y, scale = 1.3) => '<path class="notation-glyph" transform="translate(' + x + ' ' + y +
    ') scale(' + scale + ')" d="' + glyphs[key].map(segment => segment.join(' ')).join(' ') + '"/>'
  const clef = glyph(staff.clef, 14, top + (staff.clef === 'F' ? 18 : 47), 1.12)
  const time = bar.meter || staff.meter
  const meterX = bar.meterX ?? staff.meterX
  const meter = text(meterX, top + 25, time[0], 'meter') + text(meterX, top + 62, time[1], 'meter')
  const notes = bar.notes.map(note => {
    const { x, y } = note
    if (note.rest) return glyph(({ '𝄻':'rest1', '𝄼':'rest2', '𝄾':'rest8', '𝄿':'rest16', '𝅀':'rest32', '𝅁':'rest64' })[note.rest] || 'rest4', x, y) +
      (note.dots ? text(x + 18, y, '·'.repeat(note.dots), 'dots') : '') +
      (note.tuplet ? text(x, top - 11, note.tuplet, 'tuplet') : '')
    const ledger = note.ledger.map(offset => line(x - 13, y + offset, x + 13, y + offset)).join('')
    const head = '<ellipse cx="' + x + '" cy="' + y + '" rx="8.5" ry="5.8" transform="rotate(-15 ' + x + ' ' + y +
      ')" class="' + (note.hollow ? 'hollow' : 'head') + '"/>'
    const stemX = x + (note.down ? -8 : 8)
    const stemY = y + (note.down ? 37 : -37)
    const stem = note.stem ? line(stemX, y, stemX, stemY) : ''
    const flags = note.flags.map(offset => {
      const flagY = stemY + (note.down ? -offset : offset)
      return '<path d="M' + stemX + ' ' + flagY + ' q20 ' + (note.down ? '-10 14 -23' : '10 14 23') + '"/>'
    }).join('')
    const tie = (a, b) => '<path d="M' + a + ' ' + (y + 12) + ' q' + (b - a) / 2 + ' 18 ' + (b - a) + ' 0"/>'
    return ledger + head + stem + flags +
      (note.tieWidth ? tie(x, x + note.tieWidth) : '') +
      (note.tieFromPrevious ? tie(x - 28, x) : '') +
      (note.accidental ? text(x - 18, y + 6, note.accidental, 'accidental') : '') +
      (note.dots ? text(x + 12, y + 6, '·'.repeat(note.dots), 'dots') : '') +
      (note.tuplet ? text(x, Math.min(top - 11, y - 46), note.tuplet, 'tuplet') : '')
  }).join('')
  const lyrics = verses.map((verse, row) => bar.notes.map((note, index) => {
    const label = lyricLabel(source.notes[index], verse)
    const y = inkBottom + 19 + row * 24
    return label ? '<text class="lyric" x="' + note.x +
      '" y="' + y + '">' + escapeXml(label) + '</text>' : ''
  }).join('')).join('')
  return '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="第 ' + escapeXml(bar.number) +
    ' 小节五线谱" data-lyric-height="' + (verses.length ? 8 + verses.length * 24 : 0) +
    '" viewBox="0 ' + inkTop + ' ' + bar.width + ' ' + (inkBottom - inkTop) + '">' + lines +
    line(bar.width - 4, top, bar.width - 4, bottom) + clef + meter + signature + notes +
    (lyrics ? '<g class="staff-lyrics">' + lyrics + '</g>' : '') + '</svg>'
}

function previewPage(score, bpm, notices, downloads, xml, listen) {
  const staff = staffScore(score, { minMeasureWidth: 225 })
  const bounds = staff.bars.map(bar => staffBounds(bar, staff))
  const sharedBounds = [Math.min(...bounds.map(([top]) => top)), Math.max(...bounds.map(([, bottom]) => bottom))]
  const measures = score.bars.map((bar, index) => {
    const verses = lyricVerses(bar.notes)
    const measure = staff.bars[index]
    const notes = bar.notes.map((note, noteIndex) => '<span class="note-cell" data-note-index="' + noteIndex + '" style="--note-x:' +
      (100 * measure.notes[noteIndex].x / measure.width).toFixed(3) + '%"><span class="note">' +
      (note.tupletLabel ? '<sup>连' + escapeXml(note.tupletLabel) + '</sup>' : '') +
      '<span class="degree">' + escapeXml(note.accidental + note.number) +
      '<span class="high">' + escapeXml(note.above) + '</span>' +
      '<span class="low">' + escapeXml(note.below) + '</span>' +
      '<span class="duration">' + '─'.repeat(note.underlines || 0) + '</span></span>' +
      escapeXml((note.dot || '') + (note.tail ? ' ' + note.tail : '') + (note.tieStart ? ' ⌒' : '')) + '</span>' +
      verses.map(verse => '<span class="lyric-row">' + escapeXml(lyricLabel(note, verse)) + '</span>').join('') + '</span>').join('')
    return '<article data-bar-index="' + index + '" data-number="' + escapeXml(bar.number) + '" style="--measure-width:' +
      measure.width + 'px"><h2>第 ' + escapeXml(bar.number) + ' 小节' +
      (score.mixedSignatures ? ' · 1=' + escapeXml(bar.key) + ' · ' + escapeXml(bar.meter) : '') +
      (bar.rehearsal ? ' · ' + escapeXml(bar.rehearsal) : '') + '</h2><div class="measure-canvas"><div class="notation-sheet" style="--note-count:' +
      bar.notes.length + '"><div class="staff">' + staffMeasure(measure, staff, bar, verses, sharedBounds) +
      '</div><div class="numbers" aria-label="简谱">' + notes + '</div></div></div></article>'
  }).join('')
  const files = downloads.map(([filename, label]) => '<a download href="' + filename.split('/').map(encodeURIComponent).join('/') + '">' +
    escapeXml(label) + '</a>').join('')
  const info = notices.length ? '<ul class="notes">' + notices.map(note => '<li>' + escapeXml(note) + '</li>').join('') + '</ul>' : ''
  const musicxml = downloads.find(([filename]) => filename.endsWith('.musicxml'))
  const manualImport = musicxml
    ? '<a download href="' + encodeURIComponent(musicxml[0]) + '">下载这份 MusicXML</a><p>发到微信文件传输助手，再在「翻谱练琴 → 转谱」导入。</p>'
    : '<p>先导出 MusicXML，再从「翻谱练琴 → 转谱」导入。</p>'
  const origin = score.origin || {}
  const signature = score.mixedSignatures ? ['调号和拍号见各小节'] : ['1 = ' + score.key, score.meter]
  const metadata = [score.composerName, score.voiceLabel, ...signature, '♩ ' + bpm]
    .filter(Boolean).map(item => '<span>' + escapeXml(item) + '</span>').join('')
  const audio = listen ? '<section class="piano-preview" aria-label="钢琴试听"><div><strong>钢琴试听</strong><small>' +
    (listen.excerptSeconds ? '前 ' + listen.excerptSeconds / 60 + ' 分钟' : '本谱') + '</small></div><audio controls preload="none" aria-label="钢琴试听播放器" src="data:audio/wav;base64,' +
    listen.audio + '"></audio><button type="button" data-action="import">更多乐器 · 微信导入</button></section>' : ''
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    escapeXml(score.title) + ' · 翻谱练琴</title><style>' + readerStyle + '</style><body><main class="edition">' +
    '<header class="edition-header"><div class="edition-title"><p class="edition-brand">翻谱练琴</p><h1>' + escapeXml(score.title) +
    '</h1><div class="metadata">' + metadata + '</div>' +
    '<div class="metadata score-origin"><span>来源 ' + escapeXml(origin.source || '未知') +
    '</span><span>授权 ' + escapeXml(origin.rights || '未知') + '</span>' +
    (origin.rightsNote ? '<span>原谱声明 ' + escapeXml(origin.rightsNote) + '</span>' : '') + '</div></div>' +
    '<div class="import-banner">' + importCodeStart +
    '<section class="import-request"><p>这份谱还没有专用导入码。对 Skill 说「把这份谱发到翻谱练琴」，即可在原页面补码。</p></section>' + importCodeEnd + '</div></header>' + audio +
    '<section class="score-reader" data-notation="both"' + (score.bars.length > 4 ? ' data-long-score' : '') +
    ' aria-label="乐谱阅读" tabindex="0"><div class="focus-title">' + escapeXml(score.title) + '</div>' + readerControls +
    '<div class="reader-pages">' + measures + '</div>' + readerPager + '</section>' +
    '<footer class="edition-footer">' + (xml ? '<button type="button" class="proof-toggle" aria-pressed="false">校对乐谱</button>' : '') + (files ? '<details><summary>下载谱件</summary><nav aria-label="下载谱件">' + files + '</nav></details>' : '') +
    (info ? '<details><summary>转谱说明</summary>' + info + '</details>' : '') + '</footer></main>' +
    '<dialog id="wechat-import-panel" aria-labelledby="wechat-import-title"><div class="import-header"><h2 id="wechat-import-title">带到翻谱练琴</h2>' +
    '<button type="button" data-action="close-import" aria-label="关闭微信导入">×</button></div>' +
    '<div class="import-copy"></div>' +
    '<details class="manual-import"><summary>手动导入 MusicXML</summary>' + manualImport + '</details></dialog>' + readerScript +
    (xml ? '<script type="application/json" id="proof-source">' + JSON.stringify(xml).replace(/</g, '\\u003c') + '</script>' +
      '<section class="proof-bar" aria-label="校对乐谱" tabindex="-1" hidden><button class="proof-exit" type="button">返回阅读</button>' +
      '<p class="proof-status" role="status"></p><button class="proof-export" type="button">导出校对谱</button></section>' +
      '<dialog class="proof-dialog" aria-labelledby="proof-title"><form><h2 id="proof-title">校对音符</h2>' +
      '<label>音高<input name="pitch" placeholder="例如 F#4"></label><label>时值<select name="length"></select></label>' +
      '<label class="proof-tie-control">延音线<select name="tieNext"><option value="no">不延到下一个音</option><option value="yes">延到下一个同音高</option></select></label>' +
      '<label class="proof-rest-control">整小节休止<select name="restMode"><option value="keep">保留整小节休止</option><option value="note">改为占满本小节的音</option></select></label>' +
      '<label>歌词段落<select name="verse"></select></label><label>歌词<input name="lyric" maxlength="120"></label>' +
      '<p class="proof-error" role="alert"></p><div class="proof-actions"><button type="button" value="cancel">取消</button>' +
      '<button type="submit">保存修改</button></div></form></dialog><script>' + proofreaderScript + '</script>' : '') + '</body></html>'
}

function findImportStatus(page) {
  const start = page.indexOf(importCodeStart)
  const end = page.indexOf(importCodeEnd, start + importCodeStart.length)
  if (start === -1 || end === -1) throw Error('请指定转谱工作台生成的新版双谱预览')
  return { start: start + importCodeStart.length, end }
}

function replaceImportStatus(page, content) {
  const { start, end } = findImportStatus(page)
  return page.slice(0, start) + content + page.slice(end)
}

function attachImportCode(page, { file, expiresAt, range }) {
  const type = extname(file).toLowerCase() === '.png' ? 'png' : 'jpeg'
  const source = readFileSync(file).toString('base64')
  const expiry = new Date(expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(expiresAt)
  return replaceImportStatus(page,
    '<section class="import-code" aria-label="扫码导入这份谱"><img src="data:image/' + type + ';base64,' + source +
    '" alt="这份曲谱的一次性微信导入码"><div class="import-card-copy"><h2>' +
    (range ? '扫码导入第 ' + escapeXml(range) + ' 小节' : '扫码带走这份谱') + '</h2>' +
    (range ? '<p>这个码只导入选段。</p>' : '<p>用微信扫一扫，存进谱夹。</p>') +
    '<p class="import-expiry" title="北京时间 ' + escapeXml(expiry) + ' 前有效" data-expiry="' + Number(expiresAt) + '">' + time + ' 前有效</p>' +
    '<a download href="' + encodeURIComponent(basename(file)) + '">下载导入码</a></div></section>')
}

function showImportError(page, message) {
  return replaceImportStatus(page, '<section role="status"><h2>微信导入码未生成</h2><p>' + escapeXml(message) + '</p></section>')
}

module.exports = { previewPage, attachImportCode, showImportError, findImportStatus }
