"""Create a local, printable HTML sheet from a Fanpu practice pack."""
import argparse
import html
import json
from pathlib import Path

from convert import FIFTH_KEYS, key_alter

HEADER = 'FANPU_PRACTICE_PACK_V1'
STEPS = 'CDEFGAB'
FLAGS = {'eighth': 1, '16th': 2, '32nd': 3, '64th': 4}


def note_text(note, fifths, tonic):
    pitch = note['pitch']
    token = '0'
    if pitch is not None:
        step = pitch['step']
        degree = (STEPS.index(step) - STEPS.index(tonic)) % 7 + 1
        octave = int(pitch['octave']) - 4 - (STEPS.index(step) < STEPS.index(tonic))
        accidental = int(pitch['alter']) - key_alter(step, fifths)
        token = (('♯' * max(0, accidental)) + ('♭' * max(0, -accidental)) +
                 str(degree) + '̇' * max(0, octave) + '̣' * max(0, -octave))
    if note.get('tupletLabel'):
        token = '[' + str(note['tupletLabel']) + '连音]' + token
    if note.get('fullRest'):
        return token + '（全小节）'
    note_type, dots = note['type'], int(note['dots'])
    if note_type == 'half':
        token += ('（' + str(note['beats']) + '拍）') if dots == 2 else ' –' * (1 + dots)
    elif note_type == 'whole':
        token += ' –' * (3 if dots == 0 else 5 if dots == 1 else 6)
    else:
        token += '_' * FLAGS.get(note_type, 0) + '·' * dots
    return token + (' ⌒' if note.get('tieStart') else '')


def render(path):
    if path.stat().st_size > 800000:
        raise ValueError('练习包文件过大')
    header, _, content = path.read_text(encoding='utf-8-sig').partition('\n')
    if header != HEADER:
        raise ValueError('请选择翻谱练琴导出的练习包 TXT')
    pack = json.loads(content)
    score, reminder = pack['score'], pack['reminder']
    bars, tempo, key = score['bars'], score['tempo'], score['key']
    if not 1 <= len(bars) <= 8 or not 8 <= tempo <= 960 or len(reminder) > 120:
        raise ValueError('练习包范围、速度或提醒有误')
    normalized_key = key.replace('♯', '#').replace('♭', 'b')
    fifths = next(fifth for fifth, name in FIFTH_KEYS.items() if name == normalized_key)
    rows = []
    for bar in bars:
        notes = '　'.join(note_text(note, fifths, key[0]) for note in bar['notes'])
        label = '第 ' + str(bar['number']) + ' 小节'
        rehearsal = bar.get('rehearsal')
        rows.append('<li><h2>' + html.escape(label + ('　' + str(rehearsal) if rehearsal else '')) +
                    '</h2><div>' + html.escape(notes) + '</div></li>')
    title = html.escape(score['title'])
    metadata = html.escape('1=' + key + '　' + score['meter'] + '　' + str(tempo) + ' 拍/分')
    assets = Path(__file__).resolve().parent.parent / 'assets'
    code = (assets / 'fanpu-mini-program.b64.txt').read_text(encoding='ascii').strip()
    return f"""<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><title>{title} · 选段练习单</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body {{max-width: 46rem; margin: 2rem auto; padding: 0 1rem; font: 16px/1.6 sans-serif; color: #182620;}}
h1 {{margin-bottom: 0;}} h2 {{font-size: 1rem; margin: 0 0 .3rem;}}
ol {{padding: 0; list-style: none;}} li {{padding: .75rem 0; border-top: 1px solid #abb7b0; break-inside: avoid;}}
li div {{font-size: 1.4rem; white-space: pre-wrap; overflow-wrap: anywhere;}}
aside {{display:flex; align-items:center; gap:1rem; break-inside:avoid;}}
aside img {{padding:6px; background:#fff;}}
</style>
<h1>{title}</h1><p>{metadata}</p>
<p>练习提醒　{html.escape(reminder) or '____________________'}</p>
<ol>{''.join(rows)}</ol><p>练习记录　□ 慢练　□ 录音回听　□ 连贯演奏</p>
<aside><img width="112" height="112" src="data:image/jpeg;base64,{code}" alt="翻谱练琴微信小程序码">
<strong>微信扫码打开翻谱练琴</strong></aside>
</html>
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('--html', type=Path, required=True)
    args = parser.parse_args()
    try:
        document = render(args.input)
        args.html.write_text(document, encoding='utf-8')
    except (ValueError, KeyError, OSError, TypeError, StopIteration) as error:
        parser.exit(2, f'无法制作练习单：{error}\n')


if __name__ == '__main__':
    main()
