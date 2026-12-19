"""Train lightweight equipment-presence heads using existing MobileNet features.

Public negatives: Fitting Room dataset, Pedrayes and Usamentiaga, CC BY 4.0.
https://doi.org/10.5281/zenodo.13625682
Download and extract male.zip and female.zip into --public-dir first.
"""
import os
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"
import argparse
import json
from pathlib import Path
from precision_roi import ROOT, DATA, OUT, read, Pose, crop, load
from precision_features import Encoder, signals, keys, norm
import cv2
import numpy as np
from scipy.optimize import minimize
from scipy.special import expit

parser = argparse.ArgumentParser()
parser.add_argument("--public-dir", type=Path, required=True)
args = parser.parse_args()
cache = args.public_dir / "features-v45.npz"
heads = json.loads((ROOT / "public/models/precision-v442/heads.json").read_text(encoding="utf-8"))
rows = read(DATA / "原始PPT-20區裁切覆核/五項原判核對/逐張判讀.csv")
base = np.load(OUT / "mobile.npy", mmap_mode="r")
colors = np.load(OUT / "color.npy", mmap_mode="r")
parts = {"無塵衣": (["style", "collar", "placket"], .45, 6),
         "鞋套": (["shoeL", "shoeR"], 0., 5)}

def matrix(feat, col, regions, ratio):
    ix = [keys.index(k) for k in regions]
    a, b = feat[ix], norm(col[ix])
    return norm(np.concatenate((a, b * ratio), -1).ravel())

# Indices refer to the lexically sorted male then female image lists.
# Only images with visible ordinary footwear are used for the shoe head.
shoe_ids = {3,10,11,12,16,17,18,21,22,23,24,25,26,28,30,31,32,33,34,
            35,36,37,38,39,40,41,42,44,47,51,52,55,60,64,65,69,70,
            72,73,74,75,76,77,79,80,81,82,83,84,85,86,88,89,90,92,93,95,96,98}
garment_ids = set(range(99)) - {8, 27, 29, 43, 45, 46, 48, 50, 51, 52, 57, 59,
                                63, 65, 66, 67, 70, 73, 78, 82, 83, 86, 87, 93, 94, 97}
if cache.exists():
    data = np.load(cache)
    ids, feats, cols = data["ids"], data["feats"], data["cols"]
else:
    paths = sorted((args.public_dir / "male").glob("*.jpg")) + sorted((args.public_dir / "female").glob("*.jpg"))
    assert len(paths) == 99, "Expected the 99 JPG files reviewed in the contact sheets"
    pose, encoder = Pose(), Encoder("mobile")
    ids, feats, cols = [], [], []
    for i, path in enumerate(paths):
        if i not in garment_ids | shoe_ids:
            continue
        try:
            im = load(path)
            views, boxes = crop(im, pose(im))
            h, w = im.shape[:2]
            if any((boxes[k][2]-boxes[k][0]) < 12 or (boxes[k][3]-boxes[k][1]) < 12
                   for k in ["style", "collar", "placket", "shoeL", "shoeR"]):
                continue
            images = [cv2.flip(views[k], 1) if k.endswith("R") else views[k] for k in keys]
            feats.append(encoder(images))
            cols.append(np.stack([signals(v) for v in images]))
            ids.append(i)
        except (ValueError, AssertionError, cv2.error):
            continue
    pose.det.close()
    ids, feats, cols = np.array(ids), np.array(feats), np.array(cols)
    np.savez_compressed(cache, ids=ids, feats=feats, cols=cols)

def fit(x, y):
    # Balanced L2 logistic regression, using only training samples.
    weights = np.where(y, .5 / y.sum(), .5 / (~y).sum())
    def loss(v):
        z = x @ v[:-1] + v[-1]
        cost = np.sum(weights * (np.logaddexp(0, z) - y * z)) + .0002 * np.dot(v[:-1], v[:-1]) / 2
        err = weights * (expit(z) - y)
        return cost, np.r_[x.T @ err + .0002 * v[:-1], err.sum()]
    result = minimize(loss, np.zeros(x.shape[1]+1), jac=True, method="L-BFGS-B",
                      options={"maxiter": 250, "ftol": 1e-10})
    return result.x[:-1], result.x[-1]

local_root = Path.home() / "Desktop/Test1022/Test1022"
local_cache = args.public_dir / "local-features-v45.npz"
local_labels = json.loads((local_root / "V43-部位標註.json").read_text(encoding="utf-8"))
local_files = sorted((local_root / "NG").glob("*.jpg")) + sorted((local_root / "OK").glob("*.jpg"))
if local_cache.exists():
    data = np.load(local_cache)
    local_ids, local_feats, local_cols = data["ids"], data["feats"], data["cols"]
else:
    pose, encoder = Pose(), Encoder("mobile")
    local_ids, local_feats, local_cols = [], [], []
    for i, path in enumerate(local_files):
        try:
            im = load(path)
            views, _ = crop(im, pose(im))
            images = [cv2.flip(views[k], 1) if k.endswith("R") else views[k] for k in keys]
            local_feats.append(encoder(images))
            local_cols.append(np.stack([signals(v) for v in images]))
            local_ids.append(i)
        except (ValueError, AssertionError, cv2.error):
            continue
    pose.det.close()
    local_ids, local_feats, local_cols = np.array(local_ids), np.array(local_feats), np.array(local_cols)
    np.savez_compressed(local_cache, ids=local_ids, feats=local_feats, cols=local_cols)

out = ROOT / "public/models/precision-v45"
out.mkdir(exist_ok=True)
models, report = {}, {}
for item, (regions, ratio, col) in parts.items():
    # PASS images provide verified equipment examples. Other labels include fit violations.
    pos_ids = [int(r[0])-1 for r in rows if r[col] == "合格"]
    pos = np.stack([matrix(base[i,0], colors[i,0], regions, ratio) for i in pos_ids])
    selected = [j for j, i in enumerate(ids) if i in (garment_ids if item == "無塵衣" else shoe_ids)]
    neg = np.stack([matrix(feats[j], cols[j], regions, ratio) for j in selected])
    # Deterministic photo-level holdout. No public photo is shared between splits.
    rng = np.random.default_rng(4501)
    pi, ni = rng.permutation(len(pos)), rng.permutation(len(neg))
    pt, nt = max(1, len(pi)//5), max(1, len(ni)//5)
    ptest, ntest = pi[:pt], ni[:nt]
    label = "無塵衣" if item == "無塵衣" else "無塵鞋"
    local = []
    for j, i in enumerate(local_ids):
        path = local_files[i]
        tag = "PASS" if path.parent.name == "OK" else local_labels.get(path.name, {}).get(label)
        # NG can mean an ill-fitting cleanroom garment, so it is not a presence label.
        if tag == "PASS":
            local.append(matrix(local_feats[j], local_cols[j], regions, ratio))
    local = np.stack(local)
    li = rng.permutation(len(local))
    lt = max(1, len(li)//5)
    x = np.concatenate([pos[pi[pt:]], local[li[lt:]], neg[ni[nt:]]])
    y = np.r_[np.ones(len(pi)-pt+len(li)-lt, dtype=bool), np.zeros(len(ni)-nt, dtype=bool)]
    w, b = fit(x, y)
    # Fixed conservative boundary chosen before evaluating the holdout.
    threshold = 0.
    ps = np.concatenate([pos[ptest], local[li[:lt]]]) @ w + b
    ns = neg[ntest] @ w + b
    report[item] = {"trainPass":int(y.sum()), "trainOrdinary":int((~y).sum()),
                    "localPassTrain":len(li)-lt, "localPassTest":lt,
                    "testPass":len(ps), "testOrdinary":len(ns),
                    "passCorrect":int((ps >= threshold).sum()),
                    "ordinaryCorrect":int((ns < threshold).sum()),
                    "passRate":float((ps >= threshold).mean()),
                    "ordinaryRejectRate":float((ns < threshold).mean())}
    models[item] = {"ks":regions, "ratio":ratio, "w":w.tolist(), "b":float(b), "threshold":threshold}
(out / "presence.json").write_text(json.dumps(models, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
(out / "evaluation.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(report, ensure_ascii=False))
