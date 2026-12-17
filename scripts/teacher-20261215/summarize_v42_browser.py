"""Compare browser V4 output with every original PPT judgement."""
from __future__ import annotations

import csv
import json
import statistics
from pathlib import Path


ROOT = Path.home() / 'Desktop' / '無塵一新版本'
PPT = ROOT / '原始PPT-20區裁切覆核' / '五項原判核對' / '逐張判讀.csv'
RESULTS = ROOT / 'V4.1-原始PPT重裁確認' / '訓練成果'
SOURCE = RESULTS / 'v42-browser-full.csv'
OUTPUT = RESULTS / 'v42-browser-summary.json'
ITEMS = ('頭套', '口罩', '無塵衣', '手套', '鞋套')


def read(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def main():
    truth = read(PPT)
    guesses = read(SOURCE)
    if len(truth) != 136 or len(guesses) != 136:
        raise ValueError('Browser and PPT tables must each contain 136 photos')
    by_name = {row['照片']: row for row in guesses}
    if len(by_name) != 136 or set(by_name) != {row['照片'] for row in truth}:
        raise ValueError('Browser and PPT photo sets differ')

    summary = {'photos': 136, 'items': {}, 'errors': []}
    for item in ITEMS:
        correct = false_reject = false_pass = unknown = 0
        pass_count = ng_count = 0
        mistakes = []
        for row in truth:
            expected = 'PASS' if row[item] == '合格' else 'NG'
            got = by_name[row['照片']][item]
            if expected == 'PASS':
                pass_count += 1
            else:
                ng_count += 1
            if got == expected:
                correct += 1
            else:
                mistakes.append({'page': int(row['頁碼']), 'photo': row['照片'], 'ppt': expected, 'browser': got})
                false_reject += expected == 'PASS' and got == 'NG'
                false_pass += expected == 'NG' and got == 'PASS'
                unknown += got not in ('PASS', 'NG')
        summary['items'][item] = {
            'correct': correct, 'photos': 136, 'accuracy': round(correct / 136, 4),
            'pptPass': pass_count, 'pptNg': ng_count,
            'falseReject': false_reject, 'falsePass': false_pass, 'unknown': unknown,
            'ngRecall': round((ng_count - false_pass - sum(m['ppt'] == 'NG' and m['browser'] not in ('PASS', 'NG') for m in mistakes)) / ng_count, 4),
            'mistakes': mistakes,
        }
    times = sorted(int(row['完整判定ms']) for row in guesses if row['完整判定ms'])
    summary['timing'] = {
        'measured': len(times), 'minMs': times[0], 'medianMs': statistics.median(times),
        'p95Ms': times[int(.95 * (len(times) - 1))], 'maxMs': times[-1],
        'atLeast2s': sum(t >= 2000 for t in times),
    }
    summary['errors'] = [{'page': row['頁碼'], 'photo': row['照片'], 'error': row['錯誤']}
                         for row in guesses if row['錯誤']]
    OUTPUT.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({k: {x: v for x, v in d.items() if x != 'mistakes'} for k, d in summary['items'].items()}, ensure_ascii=False, indent=2))
    print(json.dumps({'timing': summary['timing'], 'errors': summary['errors']}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
