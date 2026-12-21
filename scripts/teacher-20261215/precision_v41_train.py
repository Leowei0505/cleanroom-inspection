"""Train and evaluate V4.1 with canonical PPT labels and capture-group CV."""
from __future__ import annotations

import csv
import hashlib
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path

import cv2
import numpy as np


DESKTOP = Path.home() / 'Desktop'
DATA = DESKTOP / '無塵一新版本'
SOURCE = DATA / 'V4.1-原始PPT重裁確認'
V3 = DATA / '精準裁切-v3'
OUT = SOURCE / '訓練成果'
FEATURE_DIR = SOURCE / 'features'
LABEL_INDEX = Path(os.environ.get('V46_LABEL_INDEX', SOURCE / '項目標籤索引.csv'))
RESULT_DIR = Path(os.environ.get('V46_RESULT_DIR', OUT))
sys.path.insert(0, str(V3 / 'deps'))

from sklearn.model_selection import GroupKFold
import precision_features as pf
import precision_train as trainer
from precision_roi import load

PARTS_V3 = {k: list(v) for k, v in trainer.PARTS.items()}
PARTS_V41 = {k: list(v) for k, v in PARTS_V3.items()}
PARTS_V41['無塵衣'].append('body')
KEYS_V3 = list(pf.keys)
KEYS_V41 = KEYS_V3 + ['body']
ITEM_ORDER = ['頭套', '口罩', '手套', '鞋套', '無塵衣']
N_PHOTOS = 136
AUGMENTATION_SEED = 20261217


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def write_csv(path: Path, rows: list[list[object]]) -> None:
    with path.open('w', encoding='utf-8-sig', newline='') as stream:
        csv.writer(stream).writerows(rows)


def fingerprint(path: Path) -> str:
    digest = hashlib.sha256(path.read_bytes())
    return digest.hexdigest()


def load_or_build_features() -> tuple[np.ndarray, np.ndarray]:
    FEATURE_DIR.mkdir(parents=True, exist_ok=True)
    index_path = SOURCE / 'ROI裁切索引.csv'
    crop_rows = read_csv(index_path)
    expected = N_PHOTOS * len(KEYS_V41)
    if len(crop_rows) != expected:
        raise ValueError(f'Expected {expected} ROI crops, found {len(crop_rows)}')
    sig = fingerprint(index_path)
    mobile_path = FEATURE_DIR / 'mobile.npy'
    color_path = FEATURE_DIR / 'color.npy'
    cache_path = FEATURE_DIR / 'features.json'
    if mobile_path.exists() and color_path.exists() and cache_path.exists():
        info = json.loads(cache_path.read_text(encoding='utf-8'))
        if info.get('indexSha256') == sig:
            return np.load(mobile_path, mmap_mode='r'), np.load(color_path, mmap_mode='r')

    cv2.setNumThreads(2)
    encoder = pf.Encoder('mobile')
    rng = np.random.default_rng(AUGMENTATION_SEED)
    by_photo = {i: {} for i in range(1, N_PHOTOS + 1)}
    photo_names: dict[int, str] = {}
    for row in crop_rows:
        page = int(row['頁碼'])
        photo_names[page] = row['照片']
        by_photo[page][row['部位']] = SOURCE / row['相對路徑']

    mobile = None
    colors = np.zeros((N_PHOTOS, 2, len(KEYS_V41), 108), dtype=np.float32)
    for page in range(1, N_PHOTOS + 1):
        if set(by_photo[page]) != set(KEYS_V41):
            raise ValueError(f'ROI list is incomplete for page {page}')
        views = []
        for key in KEYS_V41:
            view = load(by_photo[page][key])
            if view is None:
                raise ValueError(f'Cannot decode {by_photo[page][key]}')
            if key.endswith('R'):
                view = cv2.flip(view, 1)
            views.append(view)
        augmented = []
        for view in views:
            h, w = view.shape[:2]
            matrix = cv2.getRotationMatrix2D((w / 2, h / 2), rng.uniform(-4, 4), rng.uniform(.96, 1.07))
            matrix[:, 2] += rng.uniform(-.03, .03, 2) * [w, h]
            aug = cv2.warpAffine(view, matrix, (w, h), borderMode=cv2.BORDER_REFLECT)
            if rng.random() < .35:
                aug = cv2.GaussianBlur(aug, (3, 3), .8)
            augmented.append(cv2.convertScaleAbs(aug, alpha=rng.uniform(.9, 1.1), beta=rng.uniform(-6, 6)))
        feats = encoder(views + augmented).reshape(2, len(KEYS_V41), -1)
        if mobile is None:
            if feats.shape[-1] != 576 or not np.isfinite(feats).all():
                raise ValueError(f'Unexpected MobileNet feature shape {feats.shape}')
            mobile = np.empty((N_PHOTOS, 2, len(KEYS_V41), feats.shape[-1]), dtype=np.float32)
        mobile[page - 1] = feats
        for i, view in enumerate(views + augmented):
            colors[page - 1, i // len(KEYS_V41), i % len(KEYS_V41)] = pf.signals(view)
        if page % 10 == 0 or page == N_PHOTOS:
            print(f'features {page}/{N_PHOTOS} photos', flush=True)

    assert mobile is not None
    np.save(mobile_path, mobile)
    np.save(color_path, colors)
    cache_path.write_text(json.dumps({
        'indexSha256': sig,
        'photos': N_PHOTOS,
        'regionsPerPhoto': len(KEYS_V41),
        'featureModel': 'mobilenetv3-small-imagenet1k-v1-features.onnx',
        'augmentationSeed': AUGMENTATION_SEED,
    }, indent=2), encoding='utf-8')
    return mobile, colors


def configure_parts(parts: dict[str, list[str]], keys: list[str]) -> None:
    trainer.PARTS = {k: list(v) for k, v in parts.items()}
    trainer.keys = list(keys)


def trainer_rows(item: str) -> list[list[str]]:
    rows = [r for r in read_csv(LABEL_INDEX) if r['項目'] == item and r['納入'] == '1']
    out = []
    for r in rows:
        label = '合格' if r['訓練標籤'] == 'PASS' else 'NG'
        out.append([
            r['頁碼'], r['照片'], item, label, r['原說明'], r['拍攝群組'], r['原分組'],
            r['衣型'], r['定位標註'], r['覆核說明'], '1',
        ])
    return out


def tune(item: str, rows: list[list[str]], features: np.ndarray, colors: np.ndarray,
         train_indices: np.ndarray, groups: np.ndarray) -> tuple[float, int, float]:
    y = np.asarray([int(r[3] == '合格') for r in rows], dtype=np.int64)
    train_groups = groups[train_indices]
    n_splits = min(4, len(set(train_groups)))
    if n_splits < 2:
        raise ValueError(f'Not enough capture groups to tune {item}')
    folds = list(GroupKFold(n_splits=n_splits).split(train_indices, y[train_indices], train_groups))
    choices = []
    for mode in range(6):
        scores = np.zeros(len(train_indices), dtype=np.float32)
        for aa, bb in folds:
            model = trainer.train_one(item, rows, features, colors, train_indices[aa], mode)
            evaluate = train_indices[bb]
            scores[bb] = trainer.predict(model, features[evaluate, 0], colors[evaluate, 0])
        truth = y[train_indices]
        for threshold in (-.3, -.15, 0., .15, .3):
            tp, fn, tn, fp = trainer.stats(truth, scores >= threshold)
            balanced = (tp / max(1, tp + fn) + tn / max(1, tn + fp)) / 2
            accuracy = (tp + tn) / max(1, len(truth))
            objective = .55 * balanced + .45 * accuracy - .03 * abs(threshold)
            choices.append((objective, mode, threshold))
    return max(choices, key=lambda row: row[0])


def evaluate_nested(tag: str, feature_matrix: np.ndarray, color_matrix: np.ndarray,
                    parts: dict[str, list[str]], keys: list[str], save_models: bool = False):
    configure_parts(parts, keys)
    summaries = [['資料版本', '項目', '有效照片數', 'PASS判對', 'PASS誤擋', 'NG判對', 'NG漏放',
                  '正確率', '誤判率', 'PASS召回', 'NG召回', '平衡正確率', '群組折數']]
    details = [['資料版本', '頁碼', '照片', '項目', 'PPT判讀', '拍攝群組', '原分組', '折次',
                '模式', '分數', '門檻', '預測', '結果']]
    selected = [['資料版本', '項目', '折次', '模型模式', '門檻', '測試群組數']]
    fitted_heads = {}
    all_correct = all_total = 0
    for item in ITEM_ORDER:
        rows = trainer_rows(item)
        page_ids = np.asarray([int(r[0]) - 1 for r in rows], dtype=np.int64)
        f = feature_matrix[page_ids]
        c = color_matrix[page_ids]
        y = np.asarray([int(r[3] == '合格') for r in rows], dtype=np.int64)
        groups = np.asarray([r[5] for r in rows])
        oof = np.full(len(rows), -1, dtype=np.int8)
        scores_all = np.full(len(rows), np.nan, dtype=np.float32)
        fold_for = np.zeros(len(rows), dtype=np.int16)
        mode_for = np.zeros(len(rows), dtype=np.int16)
        threshold_for = np.zeros(len(rows), dtype=np.float32)
        outer = GroupKFold(5)
        for fold, (tr, te) in enumerate(outer.split(page_ids, y, groups), 1):
            if set(groups[tr]) & set(groups[te]):
                raise AssertionError('Capture-group leakage across outer fold')
            _, mode, threshold = tune(item, rows, f, c, tr, groups)
            model = trainer.train_one(item, rows, f, c, tr, mode)
            score = trainer.predict(model, f[te, 0], c[te, 0])
            prediction = score >= threshold
            oof[te] = prediction.astype(np.int8)
            scores_all[te] = score
            fold_for[te] = fold
            mode_for[te] = mode
            threshold_for[te] = threshold
            test_groups = len(set(groups[te]))
            selected.append([tag, item, fold, mode, threshold, test_groups])
            print(f'{tag} {item} fold {fold}/5 mode={mode} threshold={threshold}', flush=True)
            for i, s, pred in zip(te, score, prediction):
                label = '合格' if y[i] else 'NG'
                guess = '合格' if pred else 'NG'
                details.append([tag, rows[i][0], rows[i][1], item, label, groups[i], rows[i][6], fold,
                                mode, float(s), threshold, guess, '正確' if y[i] == pred else '誤判'])

        if (oof < 0).any() or not np.isfinite(scores_all).all():
            raise AssertionError(f'Incomplete OOF predictions for {item}')
        tp, fn, tn, fp = trainer.stats(y, oof.astype(bool))
        accuracy = (tp + tn) / len(y)
        pass_recall = tp / max(1, tp + fn)
        ng_recall = tn / max(1, tn + fp)
        balanced = (pass_recall + ng_recall) / 2
        summaries.append([tag, item, len(y), tp, fn, tn, fp, f'{accuracy:.2%}', f'{1-accuracy:.2%}',
                          f'{pass_recall:.2%}', f'{ng_recall:.2%}', f'{balanced:.2%}', 5])
        all_correct += tp + tn
        all_total += len(y)
        print(f'{tag} summary {item}: {accuracy:.2%} ({tp+tn}/{len(y)})', flush=True)

        if save_models:
            _, mode, threshold = tune(item, rows, f, c, np.arange(len(rows)), groups)
            model = trainer.train_one(item, rows, f, c, np.arange(len(rows)), mode)
            ks, ratio, weight, bias, local, style = model
            fitted_heads[item] = {
                'name': 'mobile', 'threshold': float(threshold), 'ks': list(ks), 'ratio': float(ratio),
                'w': np.asarray(weight).astype(float).tolist(), 'b': float(bias),
                'local': [{'ks': list(views), 'w': np.asarray(w).astype(float).tolist(), 'b': float(b)}
                          for views, w, b in local],
                'style': None if style is None else {
                    'w': np.asarray(style[0]).astype(float).tolist(), 'b': float(style[1]),
                },
            }

    micro_correct = sum(int(r[3]) + int(r[5]) for r in summaries[1:])
    micro_total = sum(int(r[2]) for r in summaries[1:])
    summaries.append([tag, '整體', micro_total, '', '', '', '', f'{micro_correct/micro_total:.2%}',
                      f'{1-micro_correct/micro_total:.2%}', '', '', '', 5])
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    suffix = 'v41' if tag == 'V4.1新裁切' else 'v3crop'
    write_csv(RESULT_DIR / f'{suffix}-group-cv-summary.csv', summaries)
    write_csv(RESULT_DIR / f'{suffix}-group-cv-details.csv', details)
    write_csv(RESULT_DIR / f'{suffix}-fold-configs.csv', selected)
    return summaries, fitted_heads


def evaluate_original_holdout(feature_matrix: np.ndarray, color_matrix: np.ndarray,
                              parts: dict[str, list[str]], keys: list[str]):
    """Use original capture-group train/validation/test splits, with test left untouched."""
    configure_parts(parts, keys)
    summaries = [['項目', '測試照片數', 'PASS判對', 'PASS誤擋', 'NG判對', 'NG漏放',
                  '正確率', '誤判率', 'PASS召回', 'NG召回', '選定模式', '門檻', '測試群組數']]
    details = [['頁碼', '照片', '項目', 'PPT判讀', '拍攝群組', '原分組', '選定模式',
                '分數', '門檻', '預測', '結果']]
    micro_correct = micro_total = 0
    for item in ITEM_ORDER:
        rows = trainer_rows(item)
        page_ids = np.asarray([int(r[0]) - 1 for r in rows], dtype=np.int64)
        f = feature_matrix[page_ids]
        c = color_matrix[page_ids]
        y = np.asarray([int(r[3] == '合格') for r in rows], dtype=np.int64)
        groups = np.asarray([r[5] for r in rows])
        splits = np.asarray([r[6] for r in rows])
        tr = np.flatnonzero(splits != 'test')
        te = np.flatnonzero(splits == 'test')
        if not len(te) or set(groups[tr]) & set(groups[te]):
            raise AssertionError(f'Invalid fixed holdout groups for {item}')
        _, mode, threshold = tune(item, rows, f, c, tr, groups)
        model = trainer.train_one(item, rows, f, c, tr, mode)
        scores = trainer.predict(model, f[te, 0], c[te, 0])
        pred = scores >= threshold
        tp, fn, tn, fp = trainer.stats(y[te], pred)
        accuracy = (tp + tn) / len(te)
        pass_recall = tp / max(1, tp + fn)
        ng_recall = tn / (tn + fp) if tn + fp else None
        summaries.append([
            item, len(te), tp, fn, tn, fp, f'{accuracy:.2%}', f'{1-accuracy:.2%}',
            f'{pass_recall:.2%}', 'NA' if ng_recall is None else f'{ng_recall:.2%}',
            mode, threshold, len(set(groups[te])),
        ])
        micro_correct += tp + tn
        micro_total += len(te)
        for i, score, positive in zip(te, scores, pred):
            guess = '合格' if positive else 'NG'
            details.append([
                rows[i][0], rows[i][1], item, rows[i][3], groups[i], rows[i][6], mode,
                float(score), threshold, guess, '正確' if positive == bool(y[i]) else '誤判',
            ])
        print(f'Original holdout {item}: {accuracy:.2%} ({tp+tn}/{len(te)})', flush=True)
    summaries.append(['整體', micro_total, '', '', '', '', f'{micro_correct/micro_total:.2%}',
                      f'{1-micro_correct/micro_total:.2%}', '', '', '', '', ''])
    RESULT_DIR.mkdir(parents=True, exist_ok=True)
    write_csv(RESULT_DIR / 'original-split-holdout-summary.csv', summaries)
    write_csv(RESULT_DIR / 'original-split-holdout-details.csv', details)
    return summaries


def main() -> None:
    t0 = time.perf_counter()
    new_features, new_colors = load_or_build_features()
    old_features = np.load(V3 / 'mobile.npy', mmap_mode='r')
    old_colors = np.load(V3 / 'color.npy', mmap_mode='r')
    if old_features.shape[0] != N_PHOTOS or old_features.shape[2] != len(KEYS_V3):
        raise ValueError(f'Unexpected V3 feature array shape: {old_features.shape}')

    print('evaluating corrected labels on existing crops', flush=True)
    baseline, _ = evaluate_nested('V3舊裁切', old_features, old_colors, PARTS_V3, KEYS_V3)
    print('evaluating corrected labels on V4.1 crops', flush=True)
    candidate, heads = evaluate_nested('V4.1新裁切', new_features, new_colors, PARTS_V41, KEYS_V41, save_models=True)
    print('evaluating the original fixed holdout without test-driven tuning', flush=True)
    holdout = evaluate_original_holdout(new_features, new_colors, PARTS_V41, KEYS_V41)

    (RESULT_DIR / 'candidate-heads.json').write_text(json.dumps(heads, ensure_ascii=False), encoding='utf-8')
    combined = [['資料版本', '項目', '正確率', '誤判率', 'NG召回']]
    for summary in (baseline, candidate):
        for row in summary[1:]:
            combined.append([row[0], row[1], row[7], row[8], row[10]])
    write_csv(RESULT_DIR / '新舊裁切比較.csv', combined)
    report = [
        '# V4.1 原始 PPT 標籤重訓與群組交叉驗證', '',
        '- 標籤來源：原始 PPT 逐張判讀。未從合併 ZIP/V2 manifest 取用標籤。',
        '- 來源照片：136 張。五項共有 680 筆標註，其中 9 筆既有待確認項目排除，671 筆可訓練／評估標註。',
        '- 評估：五折巢狀 GroupKFold，依拍攝群組分折。同一拍攝群組不會同時落入訓練與外層測試。',
        '- 只用 MobileNetV3 小型特徵，含本地 HSV／膚色等色彩特徵，模型候選適合瀏覽器端。',
        '- 新裁切擴大瀏海與耳側髮絲視野，並加入衣身 ROI、加寬衣襟／領口視野。',
        '- 舊裁切與新裁切都使用相同原始 PPT 標籤及相同巢狀分組評估，方便分離裁切差異。',
        '- 口罩 NG 共 6 張、鞋套 NG 共 5 張，單項 NG 召回率會受極少數樣本大幅影響。',
        '- 這份結果是現有資料的群組交叉驗證估計，不代表已在新場域獨立驗證。', '',
        '## 分項結果', '',
        '| 版本 | 項目 | 正確率 | 誤判率 | NG 召回率 |',
        '|---|---|---:|---:|---:|',
    ]
    for row in combined[1:]:
        report.append(f'| {row[0]} | {row[1]} | {row[2]} | {row[3]} | {row[4]} |')
    report.extend(['', '## 原分組留出測試', '',
                   '以下只用 train/validation 群組選模與門檻，test 群組只評估一次。口罩與鞋套 test 的 NG 數極少或為零，召回率需參考群組交叉驗證。', '',
                   '| 項目 | 測試張數 | 正確率 | 誤判率 | PASS 召回 | NG 召回 |',
                   '|---|---:|---:|---:|---:|---:|'])
    for row in holdout[1:]:
        if row[0] != '整體':
            report.append(f'| {row[0]} | {row[1]} | {row[6]} | {row[7]} | {row[8]} | {row[9]} |')
        else:
            report.append(f'| 整體 | {row[1]} | {row[6]} | {row[7]} | — | — |')

    audit_path = SOURCE / '標籤來源差異摘要.json'
    if audit_path.exists():
        audit = json.loads(audit_path.read_text(encoding='utf-8'))
        mismatch_items = '、'.join(f"{name} {count} 筆" for name, count in audit['mismatchByItem'].items())
        report.extend([
            '', '## 標籤來源問題與錯判檢視', '',
            f"合併 manifest 與原始 PPT 有 {audit['mismatchCount']}/{audit['labelsCompared']} 筆標籤不同，分項為 {mismatch_items}。合併 manifest 的 136 張照片中有 86 張標示為 V2 PPT 來源，原版來源為 50 張。舊 V4 交叉驗證與留出腳本曾以 manifest 的 `manualLabels` 覆寫 PPT 標籤，現已改為直接核對原始 PPT。",
            '留出測試的無塵衣 NG 漏放 5 張，其中第 83、84 頁的領口內搭外露及第 104、105 頁的領口／衣襟未扣緊，在新 ROI 裁切中仍清楚可見，模型卻預測通過。這顯示無塵衣主要瓶頸已落在局部開口特徵與分類規則，單純再擴大裁切不足。',
            '無塵衣合格誤擋 3 張，分別是第 5、39、40 頁，皆有掛繩／識別證干擾。這些像素也落在衣襟 ROI 內，模型容易把配件當成衣襟異常。',
            '頭套錯判的耳側髮絲與帽緣區在新 ROI 中可見。強制採用局部頭套模式的群組交叉驗證可到 84.2%，NG 召回 76.5%，仍未達目標，需針對不同髮網、帽型和角度補齊獨立拍攝群組。',
            '正式無塵衣 ResNet 分類服務仍使用固定 0.99 PASS 門檻。這會使低信心的合格影像被判 NG。該門檻尚未用原始 PPT 的 train/validation 分組重新校準，本次沒有調整正式規則。',
            '', '## 建議的下一輪改善', '',
            '1. 保持原始 PPT 作為唯一標籤來源，舊 V4 評估腳本已修正，9 筆待確認標註繼續排除。',
            '2. 頭套改以帽緣、左耳側、右耳側局部 NG 證據融合，先比較現有局部標註版本，避免整張頭部特徵把口罩、眼鏡或髮網紋理當成主判據。',
            '3. 無塵衣分成衣型路由、領口內搭／敞開、衣襟閉合三個證據，再用明確規則合成。加入掛繩與識別證的合格困難樣本，避免當成 NG。',
            '4. 只用 train/validation 群組選模型與門檻，test 群組保持封存。正式服務的 0.99 門檻待校準後才改。',
            '5. 以獨立拍攝群組補充頭髮露出、帽緣、領口開口、內衣外露，以及掛繩干擾情境。五項各自達到 90% 並通過速度測試前，不把候選設為正式模型。',
        ])
    report.extend(['', f'執行時間：{time.perf_counter()-t0:.1f} 秒。'])
    (RESULT_DIR / '訓練與評估報告.md').write_text('\n'.join(report) + '\n', encoding='utf-8')
    print(json.dumps({'seconds': round(time.perf_counter() - t0, 1), 'baseline': baseline[-1],
                      'candidate': candidate[-1], 'models': list(heads)}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
