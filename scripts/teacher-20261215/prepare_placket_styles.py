"""Create separate neckline, upper closure, and lower closure review crops.

Only explicitly reviewed style examples receive a style label. PPT item labels
and notes are retained as provenance, not copied to every crop as defect labels.
"""
import argparse
import json
from collections import Counter
from pathlib import Path

from PIL import Image


SOURCE = Path.home() / 'Desktop/無塵一新版本/衣型與部位重裁-v2'
OUTPUT = Path.home() / 'Desktop/無塵一新版本/衣襟樣式與分區重裁-v1'

# Visually checked against the front contact sheet. All other styles await review.
SHIRT_STYLE = {
    '20261202-162754.jpg', '20261202-163038.jpg', '20261202-163238.jpg',
    '20261202-165521.jpg', '20261202-165850.jpg', '20261202-165914.jpg',
    '20261202-160750.jpg', '20261202-210458.jpg',
}
ADHESIVE_STYLE = {
    '20261202-150221.jpg', '20261202-150414.jpg', '20261202-150445.jpg',
    '20261202-150518.jpg', '20261202-150532.jpg', '20261202-150643.jpg',
    '20261202-150658.jpg', '20261202-161339.jpg', '20261202-161405.jpg',
    '20261202-161425.jpg', '20261202-181852.jpg', '20261202-181951.jpg',
    '20261202-210408.jpg', '20261203-000048.jpg', '20261203-000220.jpg',
    '20261203-000234.jpg', '20261201-153500.jpg', '20261201-153531.jpg',
    '20261202-095623.jpg', '20261202-095642.jpg', '20261202-134147.jpg',
    '20261202-230146.jpg', '20261203-012704.jpg', '20261203-012720.jpg',
    '20261203-084322.jpg', '20261203-000141.jpg',
}


def crop_box(image, region):
    w, h = image.size
    if region == 'neckline':
        return (round(w * .17), 0, round(w * .83), round(h * .46))
    if region == 'upper_closure':
        return (round(w * .30), round(h * .27), round(w * .70), round(h * .82))
    if region == 'lower_closure':
        return (round(w * .32), round(h * .12), round(w * .68), round(h * .93))
    raise ValueError(region)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=SOURCE)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    if args.output.exists():
        raise FileExistsError(f'Output already exists: {args.output}')
    rows = json.loads((args.source / 'index.json').read_text(encoding='utf-8'))
    args.output.mkdir(parents=True)
    manifest = []
    for row in rows:
        source = row['source']
        paths = {}
        for region, source_part in [('neckline', 'front'), ('upper_closure', 'front'),
                                    ('lower_closure', 'body')]:
            with Image.open(args.source / row['files'][source_part]) as image:
                bounds = crop_box(image, region)
                if min(bounds[2] - bounds[0], bounds[3] - bounds[1]) < 8:
                    continue
                destination = args.output / region / (Path(source).stem + '.jpg')
                destination.parent.mkdir(exist_ok=True)
                image.crop(bounds).save(destination, quality=95)
                paths[region] = str(destination.relative_to(args.output))
        note = row['note']
        manifest.append({
            'source': source, 'captureGroup': row['group'], 'split': row['split'],
            'pptSuitLabel': row['suitLabel'], 'pptNote': note,
            'closureStyle': 'SHIRT' if source in SHIRT_STYLE else 'ADHESIVE' if source in ADHESIVE_STYLE else 'UNREVIEWED',
            'closureStyleSource': 'visual_contact_sheet_review' if source in SHIRT_STYLE | ADHESIVE_STYLE else None,
            'necklineDefect': 'OPEN_INNER_VISIBLE' if '領口敞開' in note else 'UNREVIEWED',
            'upperClosureDefect': 'OPEN' if '開口' in note and '領口敞開' not in note else 'UNREVIEWED',
            'lowerClosureDefect': 'UNREVIEWED',
            'partLabelSource': 'ppt_note' if row['suitLabel'] == 'NG' else None,
            'crops': paths,
        })
    (args.output / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    counts = {
        'photos': len(manifest),
        'styles': dict(Counter(row['closureStyle'] for row in manifest)),
        'pptSuit': dict(Counter(row['pptSuitLabel'] for row in manifest)),
        'regions': dict(Counter(region for row in manifest for region in row['crops'])),
    }
    (args.output / 'summary.json').write_text(json.dumps(counts, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(counts, ensure_ascii=False))


if __name__ == '__main__':
    main()
