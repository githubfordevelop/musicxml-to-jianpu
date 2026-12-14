"""Render one or two MusicXML measures with a shared horizontal beat grid."""
import argparse
import re
from pathlib import Path
from xml.etree import ElementTree

from PIL import Image, ImageDraw

from convert import FIFTH_KEYS, child, key_alter, open_mini_program_code, parse_musicxml, tag, to_tokens, value
from font_locator import FontNotFound, load_font


INK = '#242820'
SECONDARY = '#52604d'
RULE = '#d8dfd3'
LEAF = '#365636'
STEPS = 'CDEFGAB'
FLAGS = {'eighth': 1, '16th': 2, '32nd': 3, '64th': 4}


def measure_numbers(file):
    root = ElementTree.parse(file).getroot()
    parts = [[measure for measure in part if tag(measure) == 'measure']
             for part in root if tag(part) == 'part']
    if len(parts) != 1:
        raise ValueError('请先把需要的声部导出为一条旋律')
    clef = next((child(child(bar, 'attributes'), 'clef') for bar in parts[0]
                 if child(child(bar, 'attributes'), 'clef') is not None), None)
    if clef is not None and (value(clef, 'sign'), value(clef, 'line')) != ('G', '2'):
        raise ValueError('双谱卡当前支持高音谱表')
    return [bar.get('number') or str(i + 1) for i, bar in enumerate(parts[0])]


def label(draw, position, text, font, color=INK, anchor='lt'):
    draw.text(position, text, font=font, fill=color, anchor=anchor)


def render(input_path, output_path, first, last, title, bpm, code, code_caption):
    measures, source_title, polyphonic = parse_musicxml(input_path, first, last)
    numbers = measure_numbers(input_path)
    if polyphonic:
        raise ValueError('请先选一条单声部旋律，避免将和弦压成单音')
    if not 1 <= len(measures) <= 2 or not all(measures):
        raise ValueError('请选择含音符的一到两个连续小节')
    if any(child(e['note'], 'time-modification') is not None for measure in measures for e, _, _ in measure):
        raise ValueError('连音组选段请用双谱预览 HTML')
    offset = numbers.index(first) if first is not None else 0
    numbers = numbers[offset:offset + len(measures)]
    key, meter, tokens = to_tokens(measures)
    fifths = next(number for number, name in FIFTH_KEYS.items() if name == key)
    pulses, denominator = map(int, meter.split('/'))
    quarters = pulses * 4 / denominator
    title = title or source_title or '双谱对照'
    title = title[:30]
    scope = ('第 ' + numbers[0] + '–' + numbers[-1] + ' 小节') if len(numbers) > 1 else ('第 ' + numbers[0] + ' 小节')
    context = f'1 = {key}   ·   {meter} 拍   ·   {scope}' + (f'   ·   {bpm} 拍/分' if bpm else '')
    prose = title + scope + context + '五线谱简谱双谱对照翻谱练琴位置相同的是同一个音微信扫码' + code_caption
    content_font = load_font(26, prose)
    heading_font = load_font(57, prose)
    digit_font = load_font(52, '01234567#b♯♭·–')
    music_font = load_font(64, '𝄞')
    signs_font = load_font(44, '♯♭♮')
    rest_font = None
    rests = {'whole': '𝄻', 'half': '𝄼', 'quarter': '𝄽', 'eighth': '𝄾',
             '16th': '𝄿', '32nd': '𝅀', '64th': '𝅁'}
    if any(e['rest'] for measure in measures for e, _, _ in measure):
        rest_font = load_font(36, ''.join(rests.get(value(e['note'], 'type'), '𝄽')
                                          for measure in measures for e, _, _ in measure if e['rest']))
    positions = [(e['octave'] - 4) * 7 + STEPS.index(e['step']) - 2
                 for measure in measures for e, _, _ in measure if not e['rest']]
    if positions and (min(positions) < -8 or max(positions) > 17):
        raise ValueError('所选音域过宽，双谱卡请选高音谱表附近的片段')
    signatures = [8, 5, 9, 6, 3, 7, 4] if fifths >= 0 else [4, 7, 3, 6, 2, 5, 1]
    wide = 1230
    height = 852 if code else 722
    image = Image.new('RGB', (wide, height), '#fafaf5')
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((28, 28, wide - 28, height - 28), radius=30, fill='#ffffff', outline=RULE, width=2)
    label(draw, (70, 60), '翻谱练琴  /  双谱对照', content_font, LEAF)
    label(draw, (67, 107), title, heading_font)
    label(draw, (70, 189), context, content_font, SECONDARY)
    draw.line((70, 238, wide - 70, 238), fill=RULE, width=2)

    left, right = 219 + 23 * abs(fifths), wide - 80
    bar_width = (right - left) / len(measures)
    step_y = 10
    staff_bottom, numbers_y = 416, 545
    staff_top = staff_bottom - 8 * step_y
    grid = []
    for measure_index, measure in enumerate(measures):
        start = left + bar_width * measure_index
        step_x = (bar_width - 49) / quarters
        events = [(start + 36 + e['onset'] * step_x, e) for e, _, _ in measure]
        if any(b[0] - a[0] < 33 for a, b in zip(events, events[1:])):
            raise ValueError('此处音符太密，请缩短选段后生成')
        grid.append((start, step_x, events))
        for x, _ in events:
            for y in range(staff_bottom + 32, numbers_y - 34, 12):
                draw.line((x, y, x, y + 5), fill='#d5ded0', width=2)
    for line in range(5):
        y = staff_bottom - line * 20
        draw.line((76, y, right, y), fill=INK, width=2)
    label(draw, (91, staff_bottom - 41), '𝄞', music_font, anchor='lm')
    for index, position in enumerate(signatures[:abs(fifths)]):
        label(draw, (134 + 23 * index, staff_bottom - position * step_y), '♯' if fifths > 0 else '♭', signs_font, anchor='lm')
    for y, number in [(staff_top + 22, pulses), (staff_bottom - 19, denominator)]:
        label(draw, (left - 43, y), str(number), content_font, anchor='mm')

    pitch_map = {}
    for index, (start, step_x, events) in enumerate(grid):
        label(draw, (start + 5, 268), numbers[index], content_font, LEAF)
        draw.line((start, staff_top, start, staff_bottom), fill=INK, width=2)
        draw.line((start, numbers_y - 26, start, numbers_y + 30), fill=INK, width=2)
        pitch_map.clear()
        for note_index, (x, event) in enumerate(events):
            note = event['note']
            note_type = value(note, 'type', 'quarter')
            if event['rest']:
                label(draw, (x, staff_bottom - 40), rests.get(note_type, '𝄽'), rest_font, anchor='mm')
            else:
                position = (event['octave'] - 4) * 7 + STEPS.index(event['step']) - 2
                y = staff_bottom - position * step_y
                for ledger in range(-2, position - 1, -2) if position < 0 else range(10, position + 1, 2):
                    ly = staff_bottom - ledger * step_y
                    draw.line((x - 20, ly, x + 20, ly), fill=INK, width=2)
                actual = event['alter']
                previous = pitch_map.get((event['step'], event['octave']), key_alter(event['step'], fifths))
                pitch_map[(event['step'], event['octave'])] = actual
                if previous != actual:
                    sign = '♮' if actual == 0 else ('♯' if actual > 0 else '♭') * abs(actual)
                    label(draw, (x - 17, y), sign, signs_font, anchor='rm')
                if note_type != 'whole':
                    down = position >= 4
                    stem_x = x + (-11 if down else 11)
                    stem_y = y + (55 if down else -55)
                    draw.line((stem_x, y, stem_x, stem_y), fill=INK, width=3)
                    for flag in range(FLAGS.get(note_type, 0)):
                        fy = stem_y + (-1 if down else 1) * 10 * flag
                        draw.line([(stem_x, fy), (stem_x + 12, fy + (-1 if down else 1) * 11),
                                   (stem_x + 14, fy + (-1 if down else 1) * 22)], fill=INK, width=4)
                hollow = note_type in ('whole', 'half')
                draw.ellipse((x - 12, y - 8, x + 12, y + 8), fill='white' if hollow else INK, outline=INK, width=3)
                if any(tag(item) == 'tie' and item.get('type') == 'start' for item in note):
                    gap = events[note_index + 1][0] - x if note_index + 1 < len(events) else 48
                    draw.arc((x, y + 1, x + gap, y + 29), start=12, end=168, fill=INK, width=2)
                for dot in range(sum(tag(item) == 'dot' for item in note)):
                    dot_x = x + 20 + dot * 9
                    dot_y = y - (6 if position % 2 == 0 else 0)
                    draw.ellipse((dot_x - 2, dot_y - 2, dot_x + 2, dot_y + 2), fill=INK)
            token = tokens[index][note_index]
            degree = re.search(r'[0-7]', token).group()
            alteration = ''.join(mark for mark in token if mark in '♯♭')
            if '·' in token:
                label(draw, (x + 27, numbers_y), '·', content_font, anchor='mm')
            label(draw, (x, numbers_y), degree, digit_font, anchor='mm')
            if alteration:
                label(draw, (x - 20, numbers_y), alteration, content_font, anchor='rm')
            flags = token.count('_')
            for flag in range(flags):
                y = numbers_y + 33 + flag * 5
                draw.line((x - 15, y, x + 15, y), fill=INK, width=2)
            for mark, direction in [('̇', -1), ('̣', 1)]:
                for dot in range(token.count(mark)):
                    y = numbers_y + direction * (37 + dot * 7 + (flags * 5 if direction == 1 else 0))
                    draw.ellipse((x - 2, y - 2, x + 2, y + 2), fill=INK)
            for extension in range(token.count('-')):
                dash_x = x + (extension + 1) * step_x
                if dash_x < start + bar_width - 8:
                    draw.line((dash_x - 10, numbers_y, dash_x + 10, numbers_y), fill=INK, width=3)
    for top, bottom in [(staff_top, staff_bottom), (numbers_y - 26, numbers_y + 30)]:
        draw.line((right - 6, top, right - 6, bottom), fill=INK, width=2)
        draw.line((right, top, right, bottom), fill=INK, width=5)

    label(draw, (77, staff_top - 41), '五线谱', content_font, SECONDARY)
    label(draw, (78, numbers_y), '简谱', content_font, SECONDARY, 'lm')
    draw.line((70, 622, wide - 70, 622), fill=RULE, width=2)
    label(draw, (70, 642), '上下位置相同的是同一个音', content_font, SECONDARY)
    if code:
        with open_mini_program_code(code) as qr:
            image.paste(qr.convert('RGB').resize((162, 162), Image.Resampling.LANCZOS), (wide - 246, 630))
        label(draw, (70, 728), code_caption, content_font, LEAF)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    image.save(output_path)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--from', dest='first')
    parser.add_argument('--to', dest='last')
    parser.add_argument('--title')
    parser.add_argument('--tempo', type=int)
    parser.add_argument('--mini-code', type=Path)
    parser.add_argument('--code-caption', default='微信扫码打开翻谱练琴')
    args = parser.parse_args()
    try:
        render(args.input, args.output, args.first, args.last, args.title, args.tempo, args.mini_code, args.code_caption)
    except (OSError, ValueError, ElementTree.ParseError, FontNotFound) as error:
        parser.exit(2, f'无法生成双谱卡：{error}\n')
