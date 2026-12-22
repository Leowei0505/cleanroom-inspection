"""Train and group-validate V4.8 heads with simulated resolution degradation.

The MobileNet feature extractor and linear-head architecture are unchanged.
Every resolution variant inherits the label and capture group of its source.
"""
from __future__ import annotations

import csv
import json
import os
import sys
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps
from sklearn.model_selection import GroupKFold

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import precision_v41_train as v41
import precision_features as pf
import precision_roi as roi
import precision_v41_prepare as prep

ROOT = Path.home() / 'Desktop' / 'cleanroom-training'
PPT_LABELS = ROOT / 'v47' / 'ppt-labels.json'
SUPPLEMENT_LABELS = ROOT / 'v47' / 'supplement-ng.json'
BASE_INDEX = ROOT / 'v46-ppt136-photo-only' / '項目標籤索引-v46-ppt136-photo-only.csv'
ROI_INDEX = v41.SOURCE / 'ROI裁切索引.csv'
BASE_HEADS = Path('public/models/precision-v472/heads.json')
OUTPUT = Path(os.environ.get('V48_OUTPUT', 'public/models/precision-v48/heads.json'))
REPORT_DIR = Path(os.environ.get('V48_REPORT_DIR', 'reports/v48-resolution'))
LABEL_OVERRIDES_PATH = Path(os.environ['V48_LABEL_OVERRIDES_PATH']) if os.environ.get('V48_LABEL_OVERRIDES_PATH') else None
DEPLOY_ITEMS = tuple(filter(None, os.environ.get('V48_DEPLOY_ITEMS', '鞋套').split(',')))
GLOVE_THRESHOLD_OFFSET = float(os.environ.get('V48_GLOVE_THRESHOLD_OFFSET', '0'))
VARIANTS = [('720p', .667, 85), ('480p', .445, 65), ('360p', .333, 45)]
SEED = 20261221


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def apply_label_overrides(rows: list[dict], path: Path | None) -> list[dict]:
    """Apply user-reviewed per-item label corrections without editing PPT labels."""
    if path is None:
        return []
    payload = json.loads(path.read_text(encoding='utf-8'))
    applied = []
    for correction in payload.get('corrections', []):
        matches = [row for row in rows if row.get('photo') == correction.get('photo')]
        if len(matches) != 1:
            raise ValueError(f"label correction must match exactly one source photo: {correction.get('photo')}")
        row = matches[0]
        if correction.get('sourceSha256') and row.get('source_sha256') != correction['sourceSha256']:
            raise ValueError(f"label correction source hash changed for {correction['photo']}")
        item = correction['item']
        previous = row.get('labels', {}).get(item)
        if previous != correction.get('from'):
            raise ValueError(f"label correction source changed for {correction['photo']} {item}: {previous!r}")
        row['labels'][item] = correction['to']
        applied.append({'photo': correction['photo'], 'item': item,
                        'from': previous, 'to': correction['to'],
                        'reason': correction.get('reason', '')})
    return applied


def make_degraded(image: np.ndarray, scale: float, quality: int) -> np.ndarray:
    h, w = image.shape[:2]
    small = cv2.resize(image, (max(1, round(w * scale)), max(1, round(h * scale))),
                       interpolation=cv2.INTER_AREA)
    ok, encoded = cv2.imencode('.jpg', small, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise RuntimeError('JPEG degradation encoding failed')
    compressed = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
    return cv2.resize(compressed, (w, h), interpolation=cv2.INTER_LINEAR)


def light_augmentation(image: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    h, w = image.shape[:2]
    matrix = cv2.getRotationMatrix2D((w / 2, h / 2), rng.uniform(-2, 2), rng.uniform(.98, 1.02))
    matrix[:, 2] += rng.uniform(-.015, .015, 2) * [w, h]
    out = cv2.warpAffine(image, matrix, (w, h), borderMode=cv2.BORDER_REFLECT)
    return cv2.convertScaleAbs(out, alpha=rng.uniform(.96, 1.04), beta=rng.uniform(-3, 3))


def encode_views(encoder, views: list[np.ndarray], rng: np.random.Generator):
    augmented = [light_augmentation(view, rng) for view in views]
    mobile = encoder(views + augmented).reshape(2, len(v41.KEYS_V41), -1)
    colors = np.stack([pf.signals(view) for view in views + augmented]).reshape(
        2, len(v41.KEYS_V41), -1)
    return mobile.astype(np.float32), colors.astype(np.float32)


def load_upright(path: Path) -> np.ndarray:
    with Image.open(path) as source:
        return cv2.cvtColor(np.asarray(ImageOps.exif_transpose(source).convert('RGB')),
                            cv2.COLOR_RGB2BGR)


def extra_views(image: np.ndarray, landmarks: np.ndarray) -> list[np.ndarray]:
    try:
        boxes = prep.make_boxes(image, landmarks)
    except Exception:
        h, w = image.shape[:2]
        left, top = max(16, round(w * .12)), max(16, round(h * .12))
        padded = cv2.copyMakeBorder(image, top, max(16, h // 2), left, left,
                                    cv2.BORDER_REFLECT_101)
        adjusted = landmarks.copy()
        adjusted[:, 0] += left
        adjusted[:, 1] += top
        boxes = prep.make_boxes(padded, adjusted)
        image = padded
    views = []
    for key in v41.KEYS_V41:
        left, top, right, bottom = boxes[key]
        view = image[top:bottom, left:right]
        if key.endswith('R'):
            view = cv2.flip(view, 1)
        if not view.size:
            raise ValueError(f'empty ROI {key}')
        views.append(view)
    return views


def score_stats(labels: np.ndarray, predicted: np.ndarray) -> dict[str, float | int]:
    tp, fn, tn, fp = v41.trainer.stats(labels, predicted)
    return {
        'n': int(len(labels)), 'pass_n': int(tp + fn), 'ng_n': int(tn + fp),
        'correct': int(tp + tn), 'accuracy': float((tp + tn) / max(1, len(labels))),
        'pass_recall': float(tp / max(1, tp + fn)), 'ng_recall': float(tn / max(1, tn + fp)),
        'pass_false_reject': int(fn), 'ng_false_accept': int(fp),
    }


def decode_head(head: dict):
    local = [(list(entry['ks']), np.asarray(entry['w'], dtype=np.float32), float(entry['b']))
             for entry in head.get('local', [])]
    style = head.get('style')
    if style:
        style = (np.asarray(style['w'], dtype=np.float32), float(style['b']))
    return (list(head['ks']), float(head['ratio']), np.asarray(head['w'], dtype=np.float32),
            float(head['b']), local, style)


def tune_resolution(item, rows, features, colors, train_indices, groups):
    """Tune mode and a wider score threshold using only grouped inner folds."""
    y = np.asarray([int(row[3] == '合格') for row in rows], dtype=np.int64)
    train_groups = groups[train_indices]
    n_splits = min(4, len(set(train_groups)))
    if n_splits < 2:
        raise ValueError(f'not enough groups to tune {item}')
    folds = list(GroupKFold(n_splits=n_splits).split(
        train_indices, y[train_indices], train_groups))
    choices = []
    thresholds = np.round(np.arange(-.30, .801, .05), 2)
    for mode in range(6):
        scores = np.zeros(len(train_indices), dtype=np.float32)
        for left, right in folds:
            model = v41.trainer.train_one(
                item, rows, features, colors, train_indices[left], mode)
            evaluate = train_indices[right]
            scores[right] = v41.trainer.predict(
                model, features[evaluate, 0], colors[evaluate, 0])
        truth = y[train_indices]
        for threshold in thresholds:
            tp, fn, tn, fp = v41.trainer.stats(truth, scores >= threshold)
            balanced = (tp / max(1, tp + fn) + tn / max(1, tn + fp)) / 2
            accuracy = (tp + tn) / max(1, len(truth))
            pass_recall = tp / max(1, tp + fn)
            ng_recall = tn / max(1, tn + fp)
            if item in ('鞋套', '手套'):
                # Keep PASS recall at or above the user's 90% floor, then
                # prefer the threshold that rejects more NG samples.
                objective = (ng_recall + .05 * accuracy - .001 * abs(float(threshold))
                             if pass_recall >= .90 else -2 + pass_recall)
            else:
                objective = .55 * balanced + .45 * accuracy - .03 * abs(float(threshold))
            choices.append((objective, mode, float(threshold)))
    return max(choices, key=lambda choice: choice[0])


def main() -> None:
    started = time.perf_counter()
    cv2.setNumThreads(2)
    v41.configure_parts(v41.PARTS_V41, v41.KEYS_V41)
    rng = np.random.default_rng(SEED)
    base_labels = json.loads(PPT_LABELS.read_text(encoding='utf-8'))
    applied_overrides = apply_label_overrides(base_labels, LABEL_OVERRIDES_PATH)
    supplement = json.loads(SUPPLEMENT_LABELS.read_text(encoding='utf-8'))
    base_map = {row['照片']: row for row in read_csv(BASE_INDEX)}
    crop_map: dict[str, dict[str, Path]] = {}
    for row in read_csv(ROI_INDEX):
        if row['頁碼'] and row['部位']:
            crop_map.setdefault(row['照片'], {})[row['部位']] = v41.SOURCE / row['相對路徑']

    base_mobile = np.load(v41.FEATURE_DIR / 'mobile.npy', mmap_mode='r')
    base_colors = np.load(v41.FEATURE_DIR / 'color.npy', mmap_mode='r')
    encoder = pf.Encoder('mobile')
    pose = roi.Pose()

    all_features: list[np.ndarray] = []
    all_colors: list[np.ndarray] = []
    rows_by_item = {item: [] for item in v41.ITEM_ORDER}
    conditions: list[str] = []
    feature_groups: list[str] = []
    source_photo: list[str] = []

    def append_sample(photo: str, group: str, condition: str,
                      features: np.ndarray, colors: np.ndarray,
                      labels: dict[str, str], source_split: str = 'train') -> None:
        index = len(all_features)
        all_features.append(features)
        all_colors.append(colors)
        conditions.append(condition)
        feature_groups.append(group)
        source_photo.append(photo)
        for item, label in labels.items():
            if item not in rows_by_item or label not in ('PASS', '合格', 'NG'):
                continue
            value = '合格' if label in ('PASS', '合格') else 'NG'
            rows_by_item[item].append([str(index + 1), photo, item, value, '', group,
                                       condition, '', '', '', '1'])

    # Keep the exact V4.7.2 feature arrays as the original-resolution rows.
    photo_to_page = {photo: int(row['頁碼']) - 1 for photo, row in base_map.items()}
    for label_record in base_labels:
        photo = label_record['photo']
        old = base_map[photo]
        page = photo_to_page[photo]
        group = old.get('拍攝群組') or f"ppt-{Path(photo).stem}"
        append_sample(photo, group, 'original', np.asarray(base_mobile[page]),
                      np.asarray(base_colors[page]), label_record['labels'])

    # Re-encode ROI crops after downsampling and JPEG compression. All variants
    # stay attached to the source capture group so none can cross CV folds.
    for variant_name, scale, quality in VARIANTS:
        for label_record in base_labels:
            photo = label_record['photo']
            crop_paths = crop_map.get(photo, {})
            if set(v41.KEYS_V41) - set(crop_paths):
                raise ValueError(f'missing ROI crops for {photo}')
            views = []
            for key in v41.KEYS_V41:
                view = roi.load(crop_paths[key])
                if view is None:
                    raise ValueError(f'cannot decode ROI {crop_paths[key]}')
                views.append(make_degraded(view, scale, quality))
            old = base_map[photo]
            append_sample(photo, old.get('拍攝群組') or f"ppt-{Path(photo).stem}",
                          variant_name, *encode_views(encoder, views, rng), label_record['labels'])
        print(f'encoded PPT {variant_name} {len(base_labels)}/{len(base_labels)}', flush=True)

    # Decode and crop supplementary NG records once, then create the same three
    # resolution views. The explicit per-item labels and source group are kept.
    for record_index, entry in enumerate(supplement, 1):
        path = Path(entry['path'])
        image = load_upright(path)
        landmarks = pose(image)
        views = extra_views(image, landmarks)
        labels = entry.get('labels') or {}
        if not labels:
            raise ValueError(f'supplement has no explicit labels: {path.name}')
        append_sample(path.name, entry.get('group') or f"supp-{path.stem}", 'original',
                      *encode_views(encoder, views, rng), labels)
        for variant_name, scale, quality in VARIANTS:
            degraded = [make_degraded(view, scale, quality) for view in views]
            append_sample(path.name, entry.get('group') or f"supp-{path.stem}", variant_name,
                          *encode_views(encoder, degraded, rng), labels)
        if record_index % 5 == 0 or record_index == len(supplement):
            print(f'encoded NG supplements {record_index}/{len(supplement)}', flush=True)
    pose.det.close()

    feature_matrix = np.asarray(all_features, dtype=np.float32)
    color_matrix = np.asarray(all_colors, dtype=np.float32)
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    print(f'feature matrix {feature_matrix.shape}, samples={len(feature_matrix)}', flush=True)
    candidate_heads: dict[str, dict] = {}
    baseline_heads = json.loads(BASE_HEADS.read_text(encoding='utf-8'))
    metrics: dict[str, dict] = {}
    predictions: list[dict] = []

    for item in v41.ITEM_ORDER:
        rows = rows_by_item[item]
        labels = np.asarray([int(row[3] == '合格') for row in rows], dtype=np.int8)
        groups = np.asarray([row[5] for row in rows])
        indices = np.asarray([int(row[0]) - 1 for row in rows], dtype=np.int64)
        if len(set(groups)) < 5:
            raise ValueError(f'not enough independent capture groups for {item}: {len(set(groups))}')

        oof = np.full(len(rows), -1, dtype=np.int8)
        oof_scores = np.full(len(rows), np.nan, dtype=np.float32)
        oof_thresholds = np.full(len(rows), np.nan, dtype=np.float32)
        oof_fold = np.zeros(len(rows), dtype=np.int8)
        item_features = feature_matrix[indices]
        item_colors = color_matrix[indices]
        for fold, (train, test) in enumerate(GroupKFold(5).split(indices, labels, groups), 1):
            _, mode, threshold = tune_resolution(
                item, rows, item_features, item_colors, train, groups)
            if item == '手套':
                threshold += GLOVE_THRESHOLD_OFFSET
            model = v41.trainer.train_one(item, rows, item_features, item_colors, train, mode)
            scores = v41.trainer.predict(model, item_features[test, 0], item_colors[test, 0])
            oof_scores[test] = scores
            oof_thresholds[test] = threshold
            oof[test] = (scores >= threshold).astype(np.int8)
            oof_fold[test] = fold
            print(f'{item} fold {fold}/5 mode={mode} threshold={threshold:.5f}', flush=True)

        full_train = np.arange(len(rows))
        _, mode, threshold = tune_resolution(
            item, rows, item_features, item_colors, full_train, groups)
        if item == '手套':
            threshold += GLOVE_THRESHOLD_OFFSET
        model = v41.trainer.train_one(item, rows, item_features, item_colors, full_train, mode)
        ks, ratio, weight, bias, local, style = model
        candidate_heads[item] = {
            'name': 'mobile', 'threshold': float(threshold), 'ks': list(ks), 'ratio': float(ratio),
            'w': np.asarray(weight).astype(float).tolist(), 'b': float(bias),
            'local': [{'ks': list(views), 'w': np.asarray(w).astype(float).tolist(), 'b': float(b)}
                      for views, w, b in local],
            'style': None if style is None else {
                'w': np.asarray(style[0]).astype(float).tolist(), 'b': float(style[1])},
        }

        base_model = decode_head(baseline_heads[item])
        base_scores = v41.trainer.predict(base_model, item_features[:, 0], item_colors[:, 0])
        base_pred = base_scores >= float(baseline_heads[item]['threshold'])
        candidate_pred = oof.astype(bool)
        per_condition = {}
        for condition in ['original', *[v[0] for v in VARIANTS]]:
            selected = np.asarray([row[6] == condition for row in rows], dtype=bool)
            if not selected.any():
                continue
            per_condition[condition] = {
                'baseline': score_stats(labels[selected], base_pred[selected]),
                'v48_oof': score_stats(labels[selected], candidate_pred[selected]),
                'deployed_hybrid': score_stats(
                    labels[selected],
                    (candidate_pred if item in DEPLOY_ITEMS else base_pred)[selected]),
            }
            for i in np.flatnonzero(selected):
                predictions.append({
                    'item': item, 'photo': rows[i][1], 'group': rows[i][5],
                    'condition': rows[i][6], 'label': rows[i][3],
                    'baseline': '合格' if base_pred[i] else 'NG',
                    'baseline_margin': float(base_scores[i] - float(baseline_heads[item]['threshold'])),
                    'v48_oof': '合格' if candidate_pred[i] else 'NG',
                    'v48_score': float(oof_scores[i]),
                    'v48_threshold': float(oof_thresholds[i]),
                    'v48_margin': float(oof_scores[i] - oof_thresholds[i]),
                    'fold': int(oof_fold[i]),
                })
        metrics[item] = per_condition
        print(f'{item} original={per_condition["original"]["v48_oof"]["accuracy"]:.1%} '
              f'720p={per_condition["720p"]["v48_oof"]["accuracy"]:.1%}', flush=True)

    # Keep the four stable V4.7.2 heads and ship the resolution-trained shoe
    # head only. The other candidate heads did not beat the current baseline.
    deployment_heads = dict(baseline_heads)
    for item in DEPLOY_ITEMS:
        if item not in candidate_heads:
            raise ValueError(f'unknown deployment item: {item}')
        deployment_heads[item] = candidate_heads[item]
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(deployment_heads, ensure_ascii=False, separators=(',', ':')),
                      encoding='utf-8')
    (REPORT_DIR / 'metrics.json').write_text(json.dumps({
        'resolution_variants': [{'condition': n, 'scale': s, 'jpeg_quality': q}
                                for n, s, q in VARIANTS],
        'samples': len(feature_matrix), 'elapsed_seconds': round(time.perf_counter() - started, 2),
        'deployment_policy': f"V4.7.2 heads retained except for trained items: {', '.join(DEPLOY_ITEMS)}.",
        'applied_label_overrides': applied_overrides,
        'threshold_offsets': {'手套': GLOVE_THRESHOLD_OFFSET} if GLOVE_THRESHOLD_OFFSET else {},
        'items': metrics,
        'limitations': [
            'Augmented versions inherit source labels and are grouped with their source capture.',
            'The resolution degradation is synthetic. Real-device and screen-photo validation remains required.',
            'Group CV is not an independent external-device test.',
        ],
    }, ensure_ascii=False, indent=2), encoding='utf-8')
    (REPORT_DIR / 'predictions.json').write_text(json.dumps(predictions, ensure_ascii=False),
                                                 encoding='utf-8')
    print(json.dumps({'output': str(OUTPUT), 'metrics': str(REPORT_DIR / 'metrics.json'),
                      'predictions': str(REPORT_DIR / 'predictions.json'),
                      'samples': len(feature_matrix),
                      'seconds': round(time.perf_counter() - started, 1)}, ensure_ascii=False),
          flush=True)


if __name__ == '__main__':
    main()
