"""Create six printable or shareable PNG cards from one MusicXML excerpt."""
import argparse
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from convert import (MINI_PROGRAM_CODE, SCAN_LABEL, format_text, measure_numbers, parse_musicxml,
                     render_png, score_pages, score_sections)
from font_locator import FontNotFound, load_font


def activities(count, tempo):
    split = (count + 1) // 2
    duet = (f'A 弹选段前 {split} 小节，B 接后 {count - split} 小节。'
            if count > 1 else 'A 先弹一遍，B 听完原样接一遍。')
    return {
        '简谱卡': ['先唱一遍，再在琴上找出第一句。'],
        '节奏挑战卡': [f'设 {tempo} 拍/分。跟谱敲一次，休止时保持安静。',
                    '圈出最长的音，第二遍数足拍子再接下一个。'],
        '接龙练习卡': [duet, '交换角色后再弹。最后一起连奏整段。'],
        '难句慢练卡': [f'从 {round(tempo * .7)} 拍/分开始，练到能连奏两遍。',
                    f'下一轮用 {round(tempo * .85)} 拍/分，最后回到 {tempo} 拍/分。',
                    '卡住时只练这一小节，再带上前后衔接。'],
        '七天打卡': ['第1天读谱  第2天敲节奏  第3天慢弹  第4天接难句',
                    '第5天录音  第6天听回放  第7天完整演奏',
                    '完成后勾选  □ 1   □ 2   □ 3   □ 4   □ 5   □ 6   □ 7'],
        '教师布置卡': [f'目标速度 {tempo} 拍/分。提交一遍完整演奏的录音。',
                    '学生重点：________________  截止：____________',
                    '老师复听：□ 节奏  □ 音高  □ 连贯  □ 重练后复查'],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('--out', type=Path, required=True, help='新建成果目录')
    parser.add_argument('--from', dest='first')
    parser.add_argument('--to', dest='last')
    parser.add_argument('--tempo', type=int, default=72)
    parser.add_argument('--font')
    args = parser.parse_args()
    if not 30 <= args.tempo <= 240:
        parser.error('速度应在 30–240 拍/分')
    if args.out.exists():
        parser.error('成果目录已存在，请使用新的目录名')
    try:
        measures, title, warning = parse_musicxml(args.input, args.first, args.last, include_bars=True)
        if args.first is None and args.last is None:
            measures = measures[:2]
        if not any(bar['events'] for bar in measures) or len(measures) > 8:
            raise ValueError('请选择含音符、最多 8 小节的选段')
        title = title or args.input.stem
        sections = list(score_sections(measures))
        notes = ''.join(format_text(key, meter, tokens) for key, meter, _, tokens in sections)
        notes = notes.replace('̇', '').replace('̣', '')
        card_names = ''.join(activities(1, args.tempo))
        numbers_text = ''.join(bar['number'] for bar in measures)
        note_font = load_font(34, notes + title + card_names + numbers_text + '原谱小节第张至', args.font)
        pages = list(score_pages(sections, note_font))
        card_sets = [activities(len(measure_numbers(rows)), args.tempo) for _, _, rows in pages]
        copy = SCAN_LABEL + ''.join(line for cards in card_sets for lines in cards.values() for line in lines)
        card_font = load_font(23, copy, args.font)
        with TemporaryDirectory() as tmp:
            for index, ((key, meter, rows), cards) in enumerate(zip(pages, card_sets), 1):
                numbers = measure_numbers(rows)
                span = numbers[0] if len(numbers) == 1 else f'{numbers[0]} 至 {numbers[-1]}'
                label = '原谱小节 ' + span
                if len(pages) > 1:
                    label = f'第 {index}/{len(pages)} 张  ·  {label}'
                for name, lines in cards.items():
                    stem = name if len(pages) == 1 else f'{name}-{index:03}'
                    render_png(key, meter, [], name + ' · ' + title, Path(tmp) / (stem + '.png'), note_font,
                               rows=rows, page_label=label, card_lines=lines, card_font=card_font,
                               mini_code=MINI_PROGRAM_CODE)
            args.out.mkdir(parents=True)
            for card in sorted(Path(tmp).glob('*.png')):
                with (args.out / card.name).open('xb') as output:
                    output.write(card.read_bytes())
                print(args.out / card.name)
        if warning:
            print('检测到和弦或多声部，已按同时音取最高音', file=sys.stderr)
    except (ValueError, FontNotFound, OSError) as error:
        parser.exit(2, f'无法生成谱卡：{error}\n')


if __name__ == '__main__':
    main()
