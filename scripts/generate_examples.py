#!/usr/bin/env python3
"""Create the three checked-in example scores and their rendered outputs."""
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / 'examples'

def score(title, fifths, beats, beat_type, notes):
    body = []
    for kind, data in notes:
        if kind == 'rest':
            body.append(f'<note><rest/><duration>{data}</duration><type>{"eighth" if data == 1 else "quarter"}</type></note>')
        else:
            step, octave, duration, typ, dots, alter = data
            a = f'<alter>{alter}</alter>' if alter is not None else ''
            dot = '<dot/>' * dots
            body.append(f'<note><pitch><step>{step}</step>{a}<octave>{octave}</octave></pitch><duration>{duration}</duration><type>{typ}</type>{dot}</note>')
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<score-partwise version="3.1"><work><work-title>{title}</work-title></work>'
            '<part-list><score-part id="P1"><part-name>旋律</part-name></score-part></part-list>'
            '<part id="P1"><measure number="1"><attributes><divisions>2</divisions>'
            f'<key><fifths>{fifths}</fifths></key><time><beats>{beats}</beats><beat-type>{beat_type}</beat-type></time>'
            '</attributes>' + ''.join(body) + '</measure></part></score-partwise>\n')

SAMPLES = {
    'sample-c-3-4': score('C调三拍', 0, 3, 4, [('note', ('C',4,2,'quarter',0,None)),('note',('D',4,1,'eighth',0,None)),('rest',1),('note',('C',5,2,'quarter',0,None))]),
    'sample-g-6-8': score('G调六八', 1, 6, 8, [('note',('F',4,1,'eighth',0,1)),('note',('G',4,2,'quarter',0,None)),('note',('A',5,2,'quarter',0,None)),('rest',1)]),
    'sample-eb-4-4': score('降E调四拍', -3, 4, 4, [('note',('E',4,2,'quarter',0,-1)),('note',('F',4,2,'quarter',0,None)),('note',('G',3,2,'quarter',0,None)),('note',('A',4,2,'quarter',0,-1))]),
}

def main():
    EXAMPLES.mkdir(exist_ok=True)
    for stem, xml in SAMPLES.items():
        source = EXAMPLES / f'{stem}.xml'
        source.write_text(xml, encoding='utf-8')
        result = subprocess.run([sys.executable, str(ROOT/'scripts/convert.py'), str(source), '--txt', str(EXAMPLES/f'{stem}.txt'), '--png', str(EXAMPLES/f'{stem}.png')], text=True, capture_output=True)
        if result.returncode:
            sys.stderr.write(result.stderr)
            return result.returncode
        print(result.stdout.strip())
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
