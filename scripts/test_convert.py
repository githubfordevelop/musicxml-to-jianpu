#!/usr/bin/env python3
"""Focused integration checks for the MusicXML converter."""
import os
import json
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CONVERT = ROOT / 'scripts' / 'convert.py'


def focused_duration_check():
    sys.path.insert(0, str(ROOT / 'scripts'))
    from convert import duration_marks
    cases = [('whole', 0, '---'), ('half', 0, '-'), ('half', 1, '--'), ('half', 2, '·--'),
             ('quarter', 0, ''), ('quarter', 1, '·'), ('eighth', 0, '_'), ('16th', 0, '__')]
    for typ, dots, expected in cases:
        note = ET.fromstring('<note>' + '<type>' + typ + '</type>' + '<dot/>' * dots + '</note>')
        assert duration_marks(note, 4, 4) == expected, (typ, dots, duration_marks(note, 4, 4))
    print('时值断言通过，包含双附点二分音符的三拍半')


def focused_render_check():
    with tempfile.TemporaryDirectory() as td:
        work = Path(td)
        tune = ('<score-partwise><part><measure><attributes><divisions>8</divisions><key><fifths>-1</fifths></key>'
                '<time><beats>3</beats><beat-type>4</beat-type></time></attributes>'
                '<note><pitch><step>C</step><octave>4</octave></pitch><duration>24</duration><type>half</type><dot/></note>'
                '</measure><measure><note><pitch><step>B</step><alter>-1</alter><octave>3</octave></pitch><duration>4</duration><type>eighth</type></note>'
                '<note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><type>16th</type></note>'
                '</measure></part></score-partwise>')
        proc, txt, png = run(tune, work, extra=('--layout-json', str(work / 'layout.json')))
        assert proc.returncode == 0, proc.stderr
        assert txt.read_text(encoding='utf-8') == '1=F 3/4\n| 5̣--  | 4̣_ 5̣__ |\n', txt.read_text(encoding='utf-8')
        with Image.open(png) as image:
            gray = image.convert('L')
            layout = json.loads((work / 'layout.json').read_text(encoding='utf-8'))
            assert layout['underlines'] and all(gray.getpixel((round((x1+x2)/2), y)) < 80 for x1,y,x2,_ in layout['underlines'])
            assert layout['octave_dots'] and all(gray.getpixel(tuple(map(round, dot['center']))) < 80 for dot in layout['octave_dots'])
            assert len(layout['bar_x']) == 3 and all(gray.getpixel((x, layout['bar_y'][0])) < 80 for x in layout['bar_x'])
            assert image.height - layout['bar_y'][1] >= 12
    print('定向版面断言：低音点、下划线、小节线、底边距均为像素实测')


def focused_glyph_check():
    ttc = Path('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')
    if not ttc.exists():
        ttc = Path('/System/Library/Fonts/Hiragino Sans GB.ttc')
    if not ttc.exists():
        ttc = Path('/System/Library/Fonts/PingFang.ttc')
    if not ttc.exists():
        print('TTC 缺字检查跳过：未找到 Noto CJK、Hiragino 或 PingFang TTC')
        return
    with tempfile.TemporaryDirectory() as td:
        work = Path(td)
        tune = ('<score-partwise><work><work-title>𪚥😀</work-title></work><part><measure>'
                '<attributes><divisions>1</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch>'
                '<duration>1</duration><type>quarter</type></note></measure></part></score-partwise>')
        proc, _, _ = run(tune, work, extra=('--font', str(ttc)))
        assert proc.returncode == 0, proc.stderr
        assert 'MISSING_GLYPHS: ' in proc.stderr and '𪚥' in proc.stderr and '😀' in proc.stderr, proc.stderr
    print(f'TTC 缺字检查：{ttc}；MISSING_GLYPHS 含两个输入字符')


def run(source, work, suffix='.xml', extra=(), env=None):
    src = work / ('input' + suffix)
    txt = work / 'output.txt'
    png = work / 'output.png'
    src.write_text(source, encoding='utf-8')
    return subprocess.run(
        [sys.executable, str(CONVERT), str(src), '--txt', str(txt), '--png', str(png), *extra],
        capture_output=True, text=True, env=env, timeout=10), txt, png


def main():
    expected = {
        'sample-c-3-4': '1=C 3/4\n| 1 2_ 0_ 1̇ |\n',
        'sample-g-6-8': '1=G 6/8\n| 7̣_ 1 2̇ 0_ |\n',
        'sample-eb-4-4': '1=Eb 4/4\n| 1 2 3̣ 4 |\n',
    }
    for stem, text in expected.items():
        actual = (ROOT / 'examples' / f'{stem}.txt').read_text(encoding='utf-8')
        assert actual == text, f'{stem}: {actual!r}'
        with tempfile.TemporaryDirectory() as tmp:
            png = Path(tmp) / 'example.png'
            result = subprocess.run([sys.executable, str(CONVERT), str(ROOT / 'examples' / f'{stem}.xml'),
                                     '--png', str(png)], capture_output=True, text=True)
            assert result.returncode == 0 and png.stat().st_size > 0, result.stderr

    with tempfile.TemporaryDirectory() as td:
        work = Path(td)
        chord = ('<score-partwise><part><measure><attributes><divisions>1</divisions>'
                 '<key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>'
                 '</attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>'
                 '<type>quarter</type></note><note><chord/><pitch><step>G</step><octave>4</octave></pitch>'
                 '<duration>1</duration><type>quarter</type></note></measure></part></score-partwise>')
        proc, txt, png = run(chord, work)
        assert proc.returncode == 0, proc.stderr
        assert txt.read_text(encoding='utf-8') == '1=C 4/4\n| 5 |\n'
        assert '按同时音取最高音' in proc.stderr
        assert png.stat().st_size > 0

        cases = [
            ('<score-partwise><part>', '.xml'),
            ('<score-partwise/>', '.mxl'),
            ('<score-partwise><part><measure><attributes><divisions>0</divisions></attributes></measure></part></score-partwise>', '.xml'),
        ]
        for source, suffix in cases:
            proc, _, _ = run(source, work, suffix)
            assert proc.returncode == 2, (proc.returncode, proc.stderr)
            assert 'Traceback' not in proc.stderr and proc.stderr.count('\n') <= 1

        empty = work / 'empty-fonts'
        empty.mkdir()
        env = os.environ.copy()
        env['SKILL_FONT_SEARCH_DIRS'] = str(empty)
        proc, _, _ = run(chord, work, env=env)
        assert proc.returncode == 3 and 'FONT_NOT_FOUND' in proc.stderr

        # A fresh melody exercises accidentals, dotted values, rests, and both octaves.
        tune = ('<score-partwise><work><work-title>新作𪚥😀</work-title></work><part>'
                '<measure><attributes><divisions>8</divisions><key><fifths>-1</fifths></key>'
                '<time><beats>3</beats><beat-type>4</beat-type></time></attributes>'
                '<note><pitch><step>C</step><octave>4</octave></pitch><duration>24</duration><type>half</type><dot/></note></measure>'
                '<measure><note><pitch><step>A</step><octave>3</octave></pitch><duration>12</duration><type>quarter</type><dot/></note>'
                '<note><pitch><step>B</step><alter>-1</alter><octave>3</octave></pitch><duration>4</duration><type>eighth</type></note>'
                '<note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><type>16th</type></note></measure>'
                '<measure>'
                '<note><rest/><duration>4</duration><type>eighth</type></note>'
                '<note><pitch><step>D</step><octave>6</octave></pitch><duration>2</duration><type>16th</type></note>'
                '</measure></part></score-partwise>')
        noto = Path('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')
        ttc = noto if noto.exists() else Path('/System/Library/Fonts/Hiragino Sans GB.ttc')
        if ttc.exists():
            layout_path = work / 'layout.json'
            proc, txt, png = run(tune, work, extra=('--font', str(ttc), '--layout-json', str(layout_path)))
            assert proc.returncode == 0, proc.stderr
            actual = txt.read_text(encoding='utf-8')
            assert actual == '1=F 3/4\n| 5̣--  | 3̣· 4̣_ 5̣__  | 0_ 6̇__ |\n', actual
            assert 'MISSING_GLYPHS:' in proc.stderr and proc.stderr.count('\n') <= 3
            with Image.open(png) as rendered:
                assert rendered.width >= 480 and rendered.height >= 160
                dark = sum(1 for pixel in rendered.convert('L').tobytes() if pixel < 80)
                assert dark > 100
                layout = json.loads(layout_path.read_text(encoding='utf-8'))
                dots = layout['octave_dots']
                assert {dot['kind'] for dot in dots} >= {'high', 'low'}
                gray = rendered.convert('L')
                assert all(gray.getpixel(tuple(map(round, dot['center']))) < 80 for dot in dots)
                assert layout['bar_x'] and len(set(layout['bar_x'])) == len(layout['bar_x'])
                assert all(12 <= dot['center'][1] < rendered.height-12 for dot in dots if dot['kind']=='low')
                for row in layout['rows']:
                    mid = sum(row['bar_y']) // 2
                    assert all(gray.getpixel((x, mid)) < 100 for x in row['bar_x'])
        else:
            print('字体覆盖检查跳过：未找到 Noto CJK TTC 或 PingFang TTC')

        changed = tune.replace('<measure><note><rest/>', '<measure><attributes><time><beats>6</beats><beat-type>8</beat-type></time></attributes><note><rest/>')
        manifest = work / 'pages.json'
        split, _, _ = run(changed, work, extra=('--layout-json', str(manifest)))
        assert split.returncode == 0, split.stderr
        pages = json.loads(manifest.read_text())['pages']
        assert [(p['key'], p['meter'], p['measures']) for p in pages] == [
            ('F', '3/4', ['1', '2']), ('F', '6/8', ['3'])]
        assert all((work / p['file']).stat().st_size > 0 for p in pages)
        singled, selected, _ = run(changed, work, extra=('--from','3','--to','3'))
        assert singled.returncode == 0 and selected.read_text().startswith('1=F 6/8')
        no_alter = tune.replace('<alter>-1</alter>', '')
        natural, txt, _ = run(no_alter, work)
        assert natural.returncode == 0 and '4̣♯_' in txt.read_text()
        legacy, txt, _ = run(no_alter, work, extra=('--legacy-key-alter',))
        assert legacy.returncode == 0 and '4̣_' in txt.read_text()
        src = work / 'text-only.xml'
        src.write_text(tune, encoding='utf-8')
        text_only = subprocess.run([sys.executable, str(CONVERT), str(src), '--txt', str(work / 'only.txt')],
                                   capture_output=True, text=True, timeout=10)
        assert text_only.returncode == 0, text_only.stderr
        assert (work / 'only.txt').read_text(encoding='utf-8').startswith('1=F 3/4')
        src.write_text(changed, encoding='utf-8')
        mixed_text = subprocess.run([sys.executable, str(CONVERT), str(src), '--txt', str(work / 'only.txt')],
                                    capture_output=True, text=True, timeout=10)
        assert mixed_text.returncode == 0, mixed_text.stderr
        text = (work / 'only.txt').read_text(encoding='utf-8')
        assert [line for line in text.splitlines() if line.startswith('1=')] == ['1=F 3/4', '1=F 6/8']

    print('断言数：25+；示例文本、PNG、和弦、非法输入、空字体目录、TTC 全音域曲目及纯文本输出均已核对')
    return 0


if __name__ == '__main__':
    if sys.argv[1:] == ['--duration-check']:
        focused_duration_check()
        raise SystemExit(0)
    if sys.argv[1:] == ['--render-check']:
        focused_render_check()
        raise SystemExit(0)
    if sys.argv[1:] == ['--glyph-check']:
        focused_glyph_check()
        raise SystemExit(0)
    try:
        raise SystemExit(main())
    except AssertionError as exc:
        print(f'检查失败：{exc}', file=sys.stderr)
        raise SystemExit(1)
