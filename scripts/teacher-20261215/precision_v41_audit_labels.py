"""Audit the old merged-manifest labels against the original PPT without training on it."""
from __future__ import annotations

import csv
import json
from collections import Counter
from pathlib import Path


DATA = Path.home() / 'Desktop' / '無塵一新版本'
CANONICAL = DATA / '原始PPT-20區裁切覆核' / '五項原判核對' / '逐張判讀.csv'
MANIFEST = Path.home() / 'Downloads' / 'cleanroom-2026-12-15-labeled-split' / 'manifest.json'
OUT = DATA / 'V4.1-原始PPT重裁確認'
ITEMS = {'頭套': 'hood', '口罩': 'mask', '手套': 'gloves', '鞋套': 'shoes', '無塵衣': 'suit'}


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def main() -> None:
    canonical_rows = read_csv(CANONICAL)
    manifest = json.loads(MANIFEST.read_text(encoding='utf-8'))
    photos = {row['photo']: row for row in manifest['photos']}
    if len(canonical_rows) != 136 or len(photos) != 136 or set(photos) != {r['照片'] for r in canonical_rows}:
        raise ValueError('The original PPT photo set does not match the merged manifest')

    rows = [['頁碼', '照片', '項目', '原始PPT標籤', '合併manifest標籤', '是否衝突', 'manifest來源PPT', '拍攝群組', '分組']]
    by_item = Counter()
    source_decks = Counter()
    for row in canonical_rows:
        photo = photos[row['照片']]
        source_decks[photo['sourceDeck']] += 1
        labels = photo['manualLabels']
        for item, key in ITEMS.items():
            canonical = row[item]
            merged = '合格' if labels[key] == 'PASS' else 'NG'
            conflict = canonical != merged
            by_item[item] += int(conflict)
            rows.append([row['頁碼'], row['照片'], item, canonical, merged, int(conflict),
                         photo['sourceDeck'], photo['captureGroup'], photo['split']])
    out = OUT / '標籤來源差異.csv'
    with out.open('w', encoding='utf-8-sig', newline='') as stream:
        csv.writer(stream).writerows(rows)
    summary = {
        'canonicalSource': str(CANONICAL),
        'mergedManifest': str(MANIFEST),
        'sourcePhotos': len(canonical_rows),
        'labelsCompared': len(rows) - 1,
        'mismatchCount': sum(by_item.values()),
        'mismatchByItem': dict(by_item),
        'manifestSourceDeckCounts': dict(source_decks),
        'trainingUsesManifestLabels': False,
    }
    (OUT / '標籤來源差異摘要.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(summary, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
