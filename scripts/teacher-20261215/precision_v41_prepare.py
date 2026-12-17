"""Build a reproducible V4.1 ROI dataset from the canonical original PPT labels."""
from __future__ import annotations

import csv
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

import cv2
import numpy as np

from precision_roi import crop as crop_original_rois, load


DESKTOP = Path.home() / 'Desktop'
DATA = DESKTOP / '無塵一新版本'
PPT_AUDIT = DATA / '原始PPT-20區裁切覆核' / '五項原判核對'
OLD_CROPS = DATA / '精準裁切-v3'
PHOTOS = DATA / '原始照片'
POSES = OLD_CROPS / 'pose.json'
OUTPUT = DATA / 'V4.1-原始PPT重裁確認'
REGIONS = {
    '頭套': ['cap', 'fringe', 'earL', 'earR'],
    '口罩': ['mask', 'nose'],
    '手套': ['wristL', 'wristR', 'handL', 'handR'],
    '鞋套': ['shoeL', 'shoeR'],
    '無塵衣': ['style', 'collar', 'placket', 'body'],
}
LABELS = {'NG': 'NG', '合格': 'PASS'}


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def write_csv(path: Path, rows: list[list[object]]) -> None:
    with path.open('w', encoding='utf-8-sig', newline='') as stream:
        csv.writer(stream).writerows(rows)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def make_boxes(image: np.ndarray, pose: np.ndarray) -> dict[str, tuple[int, int, int, int]]:
    """Retain validated V3 hand/foot ROIs and widen the head/front-garment evidence."""
    _, boxes = crop_original_rois(image, pose)
    h, w = image.shape[:2]
    xy = pose[:, :2]
    shoulder = (xy[11] + xy[12]) / 2
    hip = (xy[23] + xy[24]) / 2
    span = float(np.linalg.norm(xy[11] - xy[12]))
    eyes = (xy[2] + xy[5]) / 2
    e = float(np.clip(np.linalg.norm(xy[2] - xy[5]), span * .17, span * .29))
    neck = shoulder.copy()
    neck[0] = shoulder[0] * .65 + eyes[0] * .35

    def add(name: str, center: np.ndarray, width: float, height: float) -> None:
        x, y = center
        bounds = (
            max(0, round(x - width / 2)), max(0, round(y - height / 2)),
            min(w, round(x + width / 2)), min(h, round(y + height / 2)),
        )
        if bounds[2] - bounds[0] <= 10 or bounds[3] - bounds[1] <= 10:
            raise ValueError(f'Invalid V4.1 crop {name}: {bounds}')
        boxes[name] = bounds

    # Preserve the complete cap view. Add more forehead and side-hair context.
    add('fringe', eyes + [0, -.58 * e], 2.60 * e, 1.70 * e)
    for j, side in enumerate('LR'):
        ear = xy[7 + j]
        add(f'ear{side}', [ear[0] + (.16 if j == 0 else -.16) * e, eyes[1] + .65 * e],
            1.44 * e, 3.00 * e)

    # Cover both shirt-collar and adhesive-front designs with shared torso views.
    add('style', neck + [0, .20 * span], 1.48 * span, 1.13 * span)
    add('collar', neck + [0, .06 * span], 1.02 * span, .84 * span)
    add('placket', neck + .36 * (hip - shoulder), .74 * span, .82 * (hip[1] - shoulder[1]))
    add('body', shoulder + .36 * (hip - shoulder), 1.62 * span, .92 * (hip[1] - shoulder[1]))
    return boxes


def crop_name(page: int, photo: str, region: str) -> str:
    return f'{page:03d}_{Path(photo).stem}__{region}.png'


def main() -> None:
    photo_labels = {}
    for row in read_csv(PPT_AUDIT / '逐張判讀.csv'):
        photo = row['照片']
        photo_labels[photo] = {
            'page': int(row['頁碼']),
            'labels': {item: row[item] for item in REGIONS},
        }
    if len(photo_labels) != 136:
        raise ValueError(f'Expected 136 original PPT photos, got {len(photo_labels)}')

    annotations = read_csv(OLD_CROPS / '補強標註.csv')
    annotations_by_key = {(r['照片'], r['項目']): r for r in annotations}
    if len(annotations_by_key) != 680:
        raise ValueError(f'Expected 680 item annotations, got {len(annotations_by_key)}')

    # The audit table is the sole label source. The merged manifest is deliberately not read.
    for (photo, item), row in annotations_by_key.items():
        ppt = photo_labels[photo]
        if row['PPT判讀'] != ppt['labels'][item]:
            raise ValueError(f'PPT label mismatch for {photo} {item}: {row["PPT判讀"]} != {ppt["labels"][item]}')

    excluded = {(r['照片'], r['項目']) for r in annotations if r['納入'] != '1'}
    if len(excluded) != 9:
        raise ValueError(f'Expected exactly 9 uncertain item labels, got {len(excluded)}')

    poses = json.loads(POSES.read_text(encoding='utf-8'))
    if set(poses) != set(photo_labels):
        raise ValueError('Original PPT and stored-pose photo sets differ')

    out_crops = OUTPUT / '裁切資料集'
    out_crops.mkdir(parents=True, exist_ok=True)
    item_rows = [['頁碼', '照片', '項目', 'PPT標籤', '訓練標籤', '原說明', '拍攝群組', '原分組',
                  '衣型', '定位標註', '覆核說明', '納入', '裁切數']]
    roi_rows = [['頁碼', '照片', '項目', '部位', 'PPT標籤', '訓練標籤', '原說明', '拍攝群組', '原分組', '衣型', '納入', '左', '上', '右', '下', '相對路徑', '原圖SHA256', '裁切方式']]
    region_counts = Counter()
    source_hashes: dict[str, str] = {}
    rows_by_page = defaultdict(list)

    for photo, ppt in sorted(photo_labels.items(), key=lambda pair: pair[1]['page']):
        page = ppt['page']
        source_path = PHOTOS / photo
        if not source_path.is_file():
            raise FileNotFoundError(source_path)
        image = load(source_path)
        if image is None:
            raise ValueError(f'Cannot decode original photo {source_path}')
        source_hashes[photo] = sha256(source_path)
        pose = np.asarray(poses[photo], dtype=np.float32)
        boxes = make_boxes(image, pose)
        expected_regions = set(region for names in REGIONS.values() for region in names)
        if not expected_regions.issubset(boxes):
            raise ValueError(f'ROI mismatch on page {page}: {sorted(expected_regions - set(boxes))}')

        for item, regions in REGIONS.items():
            annotation = annotations_by_key[(photo, item)]
            canonical_label = ppt['labels'][item]
            include = annotation['納入'] == '1'
            destination_label = LABELS[canonical_label] if include else '待確認'
            item_rows.append([
                page, photo, item, canonical_label, destination_label, annotation['原說明'],
                annotation['拍攝群組'], annotation['原分組'], annotation['衣型'], annotation['定位標註'],
                annotation['覆核說明'], int(include), len(regions),
            ])
            for region in regions:
                bounds = boxes[region]
                left, top, right, bottom = bounds
                crop = image[top:bottom, left:right]
                rel = Path(item) / region / destination_label / crop_name(page, photo, region)
                file = out_crops / rel
                file.parent.mkdir(parents=True, exist_ok=True)
                ok, encoded = cv2.imencode('.png', crop)
                if not ok:
                    raise ValueError(f'Failed to encode crop {photo} {region}')
                encoded.tofile(str(file))
                row = [
                    page, photo, item, region, canonical_label, destination_label,
                    annotation['原說明'], annotation['拍攝群組'], annotation['原分組'],
                    annotation['衣型'], int(include), left, top, right, bottom,
                    str(Path('裁切資料集') / rel), source_hashes[photo], 'pose_v4_1_expanded',
                ]
                roi_rows.append(row)
                rows_by_page[page].append((item, region, destination_label, file))
                region_counts[(item, region, destination_label)] += 1
        if page % 10 == 0:
            print(f'cropped {page}/136 photos', flush=True)

    write_csv(OUTPUT / '項目標籤索引.csv', item_rows)
    write_csv(OUTPUT / 'ROI裁切索引.csv', roi_rows)

    counts = {}
    for item in REGIONS:
        rows = [r for r in item_rows[1:] if r[2] == item]
        counts[item] = {
            'pass': sum(r[4] == 'PASS' for r in rows),
            'ng': sum(r[4] == 'NG' for r in rows),
            'uncertainExcluded': sum(r[4] == '待確認' for r in rows),
        }
    report = {
        'datasetVersion': 'V4.1-original-ppt-roi',
        'canonicalLabelSource': str(PPT_AUDIT / '逐張判讀.csv'),
        'sourceImageFolder': str(PHOTOS),
        'sourcePhotoCount': len(photo_labels),
        'itemLabelCount': len(item_rows) - 1,
        'trainableItemLabelCount': sum(1 for row in item_rows[1:] if row[11] == 1),
        'uncertainExcludedItemLabelCount': len(excluded),
        'roiCount': len(roi_rows) - 1,
        'regions': REGIONS,
        'countsByItem': counts,
        'labelScopeWarning': 'Every ROI inherits its whole-item judgement from the original PPT. ROIs are combined per photo for item classification and are not independent local-defect labels.',
        'splitPolicy': 'Preserve capture-group assignments for reference. Performance evaluation uses nested GroupKFold by capture group.',
        'manifestPolicy': 'No labels were loaded from the merged ZIP/V2 manifest.',
    }
    (OUTPUT / '資料集報告.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    (OUTPUT / 'README.txt').write_text(
        'V4.1 重裁資料集\n\n'
        '五項標籤只取自原始 PPT 的逐張判讀表。九筆既有待確認項目保留在「待確認」資料夾並排除訓練。\n'
        '裁切採用原始照片與既有姿勢座標，重做頭部髮際／耳側，以及無塵衣衣身／領口／衣襟範圍。\n'
        '同一張照片的各 ROI 繼承該項目的 PPT 結果，供多區域合併分類。各 ROI 不代表獨立的局部缺陷標註。\n'
        '評估時以拍攝群組做巢狀交叉驗證，避免同一拍攝群組同時出現在訓練與測試折。\n',
        encoding='utf-8',
    )
    print(json.dumps({'photos': len(photo_labels), 'items': counts,
                      'trainableItemLabels': report['trainableItemLabelCount'],
                      'excludedUncertain': len(excluded), 'roiCrops': len(roi_rows) - 1},
                     ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
