#!/usr/bin/env python3
import argparse,json,math,sys,xml.etree.ElementTree as ET
import os
from base64 import b64decode
from io import BytesIO
from pathlib import Path
from collections import defaultdict
from itertools import groupby
from PIL import Image,ImageDraw
from font_locator import FontNotFound,load_font,_cmap
from read_mxl import read_score
from zipfile import BadZipFile

ASSETS = Path(__file__).resolve().parent.parent / 'assets'
MINI_PROGRAM_CODE = ASSETS / 'fanpu-mini-program.b64.txt'
if not MINI_PROGRAM_CODE.exists():
    MINI_PROGRAM_CODE = ASSETS / 'fanpu-mini-program.jpg'
SCAN_LABEL = '微信扫码打开翻谱练琴'
PAGE_ROWS = 10
MARGIN, NOTE_SPACE, MAX_WIDTH = 36, 22, 1040


def open_mini_program_code(path):
    path = Path(path)
    data = b64decode(path.read_bytes(), validate=True) if path.suffix == '.txt' else path.read_bytes()
    return Image.open(BytesIO(data))

STEP_SEMITONES={'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
FIFTH_KEYS={-7:'Cb',-6:'Gb',-5:'Db',-4:'Ab',-3:'Eb',-2:'Bb',-1:'F',0:'C',1:'G',2:'D',3:'A',4:'E',5:'B',6:'F#',7:'C#'}
TYPE_BEATS={'maxima':32,'long':16,'breve':8,'whole':4,'half':2,'quarter':1,'eighth':.5,'16th':.25,'32nd':.125,'64th':.0625}
SHARP_ORDER='FCGDAEB'; FLAT_ORDER='BEADGCF'

def tag(el): return el.tag.rsplit('}',1)[-1]
def child(el,name):
    for c in el:
        if tag(c)==name:return c
    return None
def value(el,name,default=None):
    x=child(el,name)
    return x.text.strip() if x is not None and x.text else default

def key_alter(step,fifths):
    if fifths>0 and step in SHARP_ORDER[:fifths]: return 1
    if fifths<0 and step in FLAT_ORDER[:-fifths]: return -1
    return 0

def midi_of(step,alter,octave): return 12*(octave+1)+STEP_SEMITONES[step]+alter

def pitch_to_jianpu(step, alter, octave, fifths):
    steps = 'CDEFGAB'
    tonic = FIFTH_KEYS[fifths][0]
    degree = (steps.index(step) - steps.index(tonic)) % 7 + 1
    difference = alter - key_alter(step, fifths)
    register = octave - 4 - int(steps.index(step) < steps.index(tonic))
    octave_mark = '̇' * max(0, register) + '̣' * max(0, -register)
    sign = '♯' * max(0, difference) + '♭' * max(0, -difference)
    return str(degree) + octave_mark + sign, midi_of(step, alter, octave)

def duration_marks(note,divisions,duration):
    typ=value(note,'type')
    dots=sum(1 for x in note if tag(x)=='dot')
    beats=duration/divisions
    if typ in TYPE_BEATS:
        base=TYPE_BEATS[typ]
    else:
        multiplier=2-2**(-dots) if dots else 1
        base=beats/multiplier
        typ=min(TYPE_BEATS,key=lambda k:abs(TYPE_BEATS[k]-base))
        base=TYPE_BEATS[typ]
    if base>1:
        total=base*(2-2**(-dots) if dots else 1)
        return ('·' if total % 1 == .5 else '') + '-' * (int(total) - 1)
    under=max(0,int(round(math.log2(1/base)))) if base<1 else 0
    return '_'*under+'·'*dots

def _parse_part(part,global_key,global_time,legacy_key=False):
    result=[]; key_fifths=global_key; time=global_time; divisions=1
    for measure in (x for x in part if tag(x)=='measure'):
        cursor=0.0; previous=None; events=[]; voices=set(); chord=False
        for item in measure:
            kind=tag(item)
            if kind=='attributes':
                dv=value(item,'divisions')
                if dv:
                    divisions=int(dv)
                    if divisions<=0: raise ValueError('divisions 必须为正数')
                key=child(item,'key')
                if key is not None:
                    fifths=value(key,'fifths','0'); key_fifths=int(fifths)
                    if key_fifths not in FIFTH_KEYS: raise ValueError('调号 fifths 超出 -7 到 7')
                tm=child(item,'time')
                if tm is not None: time=(value(tm,'beats','4'),value(tm,'beat-type','4'))
            elif kind in ('backup','forward'):
                dur=int(value(item,'duration','0'))/divisions
                cursor=cursor-dur if kind=='backup' else cursor+dur
                if cursor < -1e-9: raise ValueError('backup 超出当前小节位置')
            elif kind=='note':
                if child(item,'grace') is not None: continue
                duration=int(value(item,'duration','0'))
                if duration<=0: raise ValueError('音符 duration 必须为正数')
                dur=duration/divisions; is_chord=child(item,'chord') is not None
                onset=previous if is_chord and previous is not None else cursor
                if is_chord: chord=True
                voice=value(item,'voice')
                if voice is not None: voices.add(voice)
                rest=child(item,'rest') is not None
                pitch=None; step=None; octave=None; alter=None
                if not rest:
                    pitch_el=child(item,'pitch')
                    if pitch_el is None: raise ValueError('音符缺少 pitch 或 rest')
                    step=value(pitch_el,'step'); octave=value(pitch_el,'octave'); alter=value(pitch_el,'alter')
                    if step not in STEP_SEMITONES or octave is None: raise ValueError('音高字段无效')
                    amount = float(alter) if alter is not None else float(key_alter(step, key_fifths) if legacy_key else 0)
                    if not amount.is_integer() or abs(amount) > 2 or not 0 <= int(octave) <= 8:
                        raise ValueError('当前简谱支持整数升降和 0–8 组音高')
                    alter, octave = int(amount), int(octave)
                    pitch=midi_of(step, alter, octave)
                events.append({'onset':onset,'duration':dur,'duration_raw':duration,'step':step,'octave':octave,'alter':alter,'pitch':pitch,'rest':rest,'note':item,'divisions':divisions,'key':key_fifths,'time':time})
                if not is_chord:
                    previous=onset; cursor+=dur
        result.append({'number':measure.get('number') or str(len(result)+1), 'events':events,'key':key_fifths,'time':time,'multi':len(voices)>1 or chord})
    return result

def parse_musicxml(path, start=None, end=None, legacy_key=False, *, include_bars=False):
    p=Path(path)
    if p.stat().st_size > 4 * 1024 * 1024:
        raise ValueError('请选择 4 MB 以内的 MusicXML')
    raw=p.read_bytes()
    if p.suffix.lower()=='.mxl' or raw[:2]==b'PK':
        try:
            raw=read_score(p)
        except (BadZipFile, KeyError, RuntimeError, ET.ParseError) as error:
            raise ValueError(f'无法读取 MXL：{error}') from None
    try: root=ET.fromstring(raw)
    except ET.ParseError as e: raise ValueError(f'XML 格式错误：{e}') from None
    if tag(root)!='score-partwise': raise ValueError('只支持 partwise MusicXML')
    parts=[x for x in root if tag(x)=='part']
    if not parts: raise ValueError('MusicXML 中没有 part')
    global_key=0; global_time=('4','4')
    first_measure=next((m for m in parts[0] if tag(m)=='measure'),None)
    if first_measure is not None:
        attr=child(first_measure,'attributes')
        if attr is not None:
            key=child(attr,'key'); tm=child(attr,'time')
            if key is not None: global_key=int(value(key,'fifths','0'))
            if tm is not None: global_time=(value(tm,'beats','4'),value(tm,'beat-type','4'))
    if global_key not in FIFTH_KEYS: raise ValueError('调号 fifths 超出 -7 到 7')
    part_data=[_parse_part(part,global_key,global_time,legacy_key) for part in parts]
    count=max(len(x) for x in part_data)
    measures=[]; warning=False
    reference = max(part_data, key=len)
    numbers = [bar['number'] for bar in reference]
    def bar_index(number, default):
        if number is None:
            return default
        if numbers.count(number) != 1:
            raise ValueError('找不到唯一的原谱小节编号 ' + number)
        return numbers.index(number)
    first = bar_index(start, 0)
    last = bar_index(end, first if start is not None else count - 1)
    if first > last:
        raise ValueError('开始小节应在结束小节之前')
    for mi in range(first, last + 1):
        all_events=[]
        for pd in part_data:
            if mi>=len(pd): continue
            m=pd[mi]; warning=warning or m['multi']; all_events.extend(m['events'])
        grouped=defaultdict(list)
        for e in all_events: grouped[round(e['onset'],8)].append(e)
        selected=[]
        for onset,group in sorted(grouped.items()):
            pitched=[e for e in group if e['pitch'] is not None]
            event=max(pitched,key=lambda e:e['pitch']) if pitched else group[0]
            selected.append((event,event['key'],event['time']))
            if len(group)>1: warning=True
        bar = reference[mi]
        measures.append({'number':bar['number'], 'key':bar['key'], 'time':bar['time'], 'events':selected}
                        if include_bars else selected)
    title=''
    work=child(root,'work')
    if work is not None: title=value(work,'work-title','') or ''
    title = title or value(root, 'movement-title', '')
    return measures,title,warning

def to_tokens(measures):
    rendered=[]; key_label='C'; time_label='4/4'
    settings = {(key, tuple(time)) for events in measures for _, key, time in events}
    if len(settings) > 1:
        raise ValueError('选段内有调号或拍号变化，请用 --from 和 --to 分段转换')
    if settings:
        key, meter = settings.pop()
        key_label, time_label = FIFTH_KEYS[key], '/'.join(meter)
    for events in measures:
        tokens=[]
        for e,key,time in events:
            if e['rest']: base='0'
            else: base,_=pitch_to_jianpu(e['step'],e['alter'],e['octave'],key)
            tokens.append(base+duration_marks(e['note'],e['divisions'],e['duration_raw']))
        rendered.append(tokens)
    return key_label,time_label,rendered

def format_text(key,time,measures):
    bars=' '.join('| '+' '.join(m)+' ' for m in measures)+'|'
    return f'1={key} {time}\n{bars}\n'

def score_sections(bars):
    fragments = []
    for bar in bars:
        settings = lambda event: (event[1], tuple(event[2]))
        groups = groupby(bar['events'], key=settings)
        if not bar['events']:
            fragments.append(((bar['key'], tuple(bar['time'])), bar['number'], []))
        for signature, events in groups:
            fragments.append((signature, bar['number'], list(events)))
    for (fifths, meter), group in groupby(fragments, key=lambda entry: entry[0]):
        entries = list(group)
        _, _, tokens = to_tokens([events for _, _, events in entries])
        yield FIFTH_KEYS[fifths], '/'.join(meter), [number for _, number, _ in entries], tokens

def token_parts(token):
    clean = token.replace('̇', '').replace('̣', '').replace('_', '')
    return (clean, token.count('̇'), token.count('̣'), token.count('_'))

def cell_width(token, probe, font):
    return max(27, int(probe.textlength(token_parts(token)[0], font=font) + 1)) + NOTE_SPACE

def score_rows(measures, numbers, font):
    probe = ImageDraw.Draw(Image.new('L', (1, 1)))
    available = MAX_WIDTH - 2 * MARGIN - 6
    rows, row, used = [], [], 0
    for number, measure in zip(numbers, measures):
        chunks, fragment, pixels = [], [], 22
        for token in measure:
            size = cell_width(token, probe, font)
            if fragment and pixels + size > available:
                chunks.append((fragment, pixels))
                fragment, pixels = [], 22
            fragment.append(token)
            pixels += size
        chunks.append((fragment, pixels))
        for tokens, size in chunks:
            if row and used + size > available:
                rows.append((row, used))
                row, used = [], 0
            row.append((number, tokens))
            used += size
    if row:
        rows.append((row, used))
    return rows

def score_pages(sections, font):
    for key, meter, numbers, tokens in sections:
        rows = score_rows(tokens, numbers, font)
        for start in range(0, len(rows), PAGE_ROWS):
            yield key, meter, rows[start:start + PAGE_ROWS]

def measure_numbers(rows):
    return list(dict.fromkeys(number for row, _ in rows for number, _ in row))

def render_png(key, time, measures, title, path, font, *, card_lines=(), card_font=None, mini_code=None,
               scan_label=SCAN_LABEL, rows=None, page_label=''):
    margin, max_width = MARGIN, MAX_WIDTH
    probe = ImageDraw.Draw(Image.new('L', (1, 1)))
    if rows is None:
        rows = score_rows(measures, [None] * len(measures), font)
    width = min(max_width, max(760 if card_lines else 480, max(used for _, used in rows) + 2 * margin + 6))
    # Reserve separate lanes for octave dots and duration strokes.
    all_tokens = [token_parts(token) for row, _ in rows for _, tokens in row for token in tokens]
    top_space = 12 + 8 * max((x[1] for x in all_tokens), default=0)
    bottom_space = 16 + max((8 * x[2] + 5 * x[3] for x in all_tokens), default=0)
    row_height = top_space + 47 + bottom_space + 16
    def wrap(text, face):
        lines = []
        line = ''
        for ch in text:
            if line and probe.textlength(line + ch, font=face) > width - 2 * margin:
                lines.append(line)
                line = ''
            line += ch
        if line:
            lines.append(line)
        return lines
    title_lines = wrap(title[:240], font)
    header_y = 15 + 46 * len(title_lines)
    meta_font = font.font_variant(size=22) if page_label else None
    meta_lines = wrap(page_label, meta_font)
    music_y = header_y + 67 + 27 * len(meta_lines)
    score_end = music_y + len(rows) * row_height + 20
    panel = []
    if card_lines:
        for paragraph in card_lines:
            line = ''
            for char in paragraph:
                if line and probe.textlength(line + char, font=card_font) > width - 2 * margin - 40:
                    panel.append(line)
                    line = ''
                line += char
            if line:
                panel.append(line)
    panel_height = 36 + 39 * len(panel) if panel else 0
    height = score_end + panel_height + (216 if mini_code else 0)
    if width * height > 22_000_000:
        raise ValueError('谱图较长，请用 --from 和 --to 选段导出')
    image = Image.new('RGB', (width, height), 'white')
    draw = ImageDraw.Draw(image)
    boxes, bars, dots, underlines, layouts = [], [], [], [], []
    def label(x, y, text):
        draw.text((x, y), text, fill='#1a2a25', font=font, anchor='lt')
        bb = list(draw.textbbox((x, y), text, font=font, anchor='lt'))
        boxes.append(bb)
        return bb
    for i, line in enumerate(title_lines):
        label(margin, 15 + i * 46, line)
    label(margin, header_y, f'1={key} {time}')
    for index, line in enumerate(meta_lines):
        draw.text((margin, header_y + 43 + index * 27), line, fill='#42554e', font=meta_font, anchor='lt')
    for row_index, (fragments, _) in enumerate(rows):
        top = music_y + row_index * row_height
        y = top + top_space
        bottom = top + row_height - 12
        x = margin
        bar_positions = [x]
        draw.line((x, top, x, bottom), fill='#333', width=2)
        for _, tokens in fragments:
            x += 12
            for token in tokens:
                clean, high, low, flags = token_parts(token)
                bb = label(x, y, clean)
                centre = (bb[0] + bb[2]) / 2
                for n in range(flags):
                    line_y = bb[3] + 4 + 5 * n
                    draw.line((bb[0], line_y, bb[2], line_y), fill='#111', width=2)
                    underlines.append([bb[0], line_y, bb[2], line_y])
                for kind, levels in [('high', high), ('low', low)]:
                    for n in range(levels):
                        cy = bb[1] - 7 - 8*n if kind == 'high' else bb[3] + 8 + flags*5 + 8*n
                        draw.ellipse((centre-2, cy-2, centre+2, cy+2), fill='#111')
                        dots.append({'kind':kind,'center':[centre,cy],'radius':2})
                x += cell_width(token, probe, font)
            x += 10
            bar_positions.append(x)
            draw.line((x, top, x, bottom), fill='#333', width=2)
        bars.extend(bar_positions)
        layouts.append({'bar_x':bar_positions,'bar_y':[top,bottom]})
    if panel:
        draw.rounded_rectangle((margin, score_end, width - margin, score_end + panel_height),
                               radius=15, fill='#eff4e8')
        for i, line in enumerate(panel):
            draw.text((margin + 20, score_end + 17 + i * 39), line,
                      fill='#243725', font=card_font, anchor='lt')
    if mini_code:
        footer_y = score_end + panel_height + 18
        with open_mini_program_code(mini_code) as code:
            image.paste(code.convert('RGB').resize((176, 176), Image.Resampling.LANCZOS),
                        (width - margin - 176, footer_y))
        draw.text((margin, footer_y + 70), scan_label, fill='#243725', font=card_font, anchor='lt')
    image.save(path)
    return {'text_boxes': boxes, 'bar_x': bars, 'bar_y': layouts[0]['bar_y'],
            'rows': layouts, 'octave_dots': dots, 'underlines': underlines, 'image_size':[width,height]}

def main(argv=None):
    p=argparse.ArgumentParser(description='MusicXML 五线谱旋律转简谱')
    p.add_argument('input'); p.add_argument('--txt'); p.add_argument('--png'); p.add_argument('--font'); p.add_argument('--layout-json')
    p.add_argument('--from', dest='first', help='原谱开始小节编号')
    p.add_argument('--to', dest='last', help='原谱结束小节编号')
    p.add_argument('--legacy-key-alter', action='store_true', help='为旧式文件按调号推断缺少 alter 的音')
    p.add_argument('--no-mini-code', action='store_true', help='导出纯谱图片')
    a=p.parse_args(argv)
    try:
        if not a.txt and not a.png: raise ValueError('至少提供 --txt 或 --png')
        measures,title,warning=parse_musicxml(a.input,a.first,a.last,a.legacy_key_alter,include_bars=True)
        sections = list(score_sections(measures))
        if not any(any(tokens) for _, _, _, tokens in sections): raise ValueError('MusicXML 没有可转换的音符')
        text = '\n'.join(format_text(key,time,tokens) for key,time,_,tokens in sections)
        if a.txt: Path(a.txt).write_text(text,encoding='utf-8')
        paths = []
        if a.png:
            font_text=text.replace('̇','').replace('̣','')
            font=load_font(34,font_text,a.font)
            if not (a.font or os.environ.get('SKILL_CJK_FONT')):
                try:
                    font=load_font(34,font_text+title+'第页小节至',report_missing=False)
                except FontNotFound:
                    pass
            try:
                has=_cmap(font.path,font.index)
            except (AttributeError,OSError,ValueError,IndexError):
                has=lambda cp: True
            missing=''.join(sorted({c for c in title if not c.isspace() and not has(ord(c))}))
            if missing:
                title=''.join(c if c.isspace() or has(ord(c)) else '□' for c in title)
                print('MISSING_GLYPHS: '+missing,file=sys.stderr)
            code = None if a.no_mini_code else MINI_PROGRAM_CODE
            caption = SCAN_LABEL
            footer_font = None
            if code:
                try:
                    footer_font = load_font(22, caption, a.font, report_missing=False)
                except FontNotFound:
                    caption = 'Scan in WeChat'
                    footer_font = font.font_variant(size=22)
            requested = Path(a.png)
            pages = list(score_pages(sections, font))
            layouts = []
            for index, (key, time, rows) in enumerate(pages, 1):
                path = requested if len(pages) == 1 else requested.with_name(f'{requested.stem}-{index:03}{requested.suffix}')
                numbers = measure_numbers(rows)
                first, last = numbers[0], numbers[-1]
                cjk = all(has(ord(ch)) for ch in '第页小节至')
                span = first if first == last else f'{first} 至 {last}' if cjk else f'{first}-{last}'
                label = f'第 {index}/{len(pages)} 页  ·  小节 {span}' if cjk else f'p. {index}/{len(pages)}  |  m. {span}'
                layout = render_png(key,time,[],title,path,font,card_font=footer_font,mini_code=code,
                                    scan_label=caption,rows=rows,page_label=label)
                layout.update(file=path.name,key=key,meter=time,first_measure=first,last_measure=last,
                              measures=numbers,page=index,pages=len(pages),page_label=label)
                layouts.append(layout)
                paths.append(str(path))
            if a.layout_json:
                data = layouts[0] if len(layouts) == 1 else {'pages':layouts}
                Path(a.layout_json).write_text(json.dumps(data,ensure_ascii=False),encoding='utf-8')
        if warning: print('检测到和弦或多声部，已按同时音取最高音',file=sys.stderr)
        print(f'小节数：{len(measures)}；音符数：{sum(len(bar["events"]) for bar in measures)}；文本：{a.txt or "未生成"}；图片：{len(paths)} 张')
        if paths: print('\n'.join(paths))
        return 0
    except FontNotFound as e: print(str(e),file=sys.stderr); return 3
    except (OSError,UnicodeError,ValueError,ET.ParseError) as e: print(f'输入错误：{e}',file=sys.stderr); return 2
if __name__=='__main__': raise SystemExit(main())
