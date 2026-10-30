#!/usr/bin/env python3
"""Train an experiment-only nose-coverage head from reviewed mask ROIs."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import time
from collections import Counter
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from scipy.optimize import minimize


ROOT = Path(__file__).resolve().parents[2]
MODEL_PATH = ROOT / "public/models/mobilenetv3-small-imagenet1k-v1-features.onnx"
MEANS = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STDS = np.array([0.229, 0.224, 0.225], dtype=np.float32)
L2_GRID = (100.0, 10.0, 1.0, 0.1, 0.01)


def read_samples(labels_path: Path, index_path: Path) -> tuple[list[dict], list[dict]]:
    with labels_path.open(encoding="utf-8-sig", newline="") as handle:
        labels = list(csv.DictReader(handle))
    index = json.loads(index_path.read_text(encoding="utf-8-sig"))
    by_hash = {sample.get("sha256"): sample for sample in index.get("samples", [])}
    records, excluded = [], []
    for label in labels:
        if label.get("maskCoversNose_manual") not in {"YES", "NO"}:
            excluded.append({"sourceId": label.get("sourceId"), "reason": "nose_label_missing"})
            continue
        sample = by_hash.get(label.get("sha256"))
        if not sample:
            raise ValueError(f"No sample-index row matches SHA-256 {label.get('sha256')}")
        analysis = sample.get("analysis") or {}
        roi = ((analysis.get("roiSet") or {}).get("subRois") or {}).get("mask") or {}
        if roi.get("status") != "available" or not roi.get("roi"):
            excluded.append({"sourceId": label.get("sourceId"), "path": label.get("relativePath"),
                             "personGroup": label.get("personGroup_manual"), "reason": roi.get("reason") or "mask_roi_unavailable"})
            continue
        image_path = Path(sample.get("originalPath", ""))
        if not image_path.is_file():
            raise FileNotFoundError(image_path)
        actual_hash = hashlib.sha256(image_path.read_bytes()).hexdigest()
        if actual_hash != sample.get("sha256"):
            raise ValueError(f"Source changed since annotation: {image_path}")
        group = label.get("personGroup_manual", "").strip()
        if not group:
            raise ValueError(f"Person group is required for group-safe splitting: {label.get('relativePath')}")
        if label.get("reviewStatus") != "REVIEWED":
            raise ValueError(f"Unreviewed label: {label.get('relativePath')}")
        records.append({"sourceId": label.get("sourceId"), "relativePath": label.get("relativePath"),
                        "sha256": actual_hash, "imagePath": str(image_path), "group": group,
                        "label": int(label["maskCoversNose_manual"] == "YES"),
                        "roi": roi["roi"], "imageSize": {"width": sample["width"], "height": sample["height"]},
                        "baseline": ((analysis.get("result") or {}).get("items") or {}).get("mask")})
    groups_by_class = {label: {r["group"] for r in records if r["label"] == label} for label in (0, 1)}
    if min(map(len, groups_by_class.values())) < 3:
        raise ValueError(f"Need at least 3 person groups per class for nested grouped CV; got { {k: len(v) for k, v in groups_by_class.items()} }")
    return records, excluded


def extract_embedding(session: ort.InferenceSession, record: dict) -> tuple[np.ndarray, float]:
    image = ImageOps.exif_transpose(Image.open(record["imagePath"])).convert("RGB")
    roi = record["roi"]
    bounds = (roi.get("quality") or {}).get("pixelBounds") or {}
    if bounds:
        left, top = int(bounds["x"]), int(bounds["y"])
        right, bottom = left + int(bounds["width"]), top + int(bounds["height"])
    else:
        left, top = round(roi["x"] * image.width), round(roi["y"] * image.height)
        right, bottom = left + round(roi["width"] * image.width), top + round(roi["height"] * image.height)
    if left < 0 or top < 0 or right > image.width or bottom > image.height or right <= left or bottom <= top:
        raise ValueError(f"Invalid mask ROI for {record['relativePath']}: {(left, top, right, bottom)}")
    crop = image.crop((left, top, right, bottom))
    scale = min(128 / crop.width, 128 / crop.height)
    resized = crop.resize((max(1, round(crop.width * scale)), max(1, round(crop.height * scale))), Image.Resampling.BILINEAR)
    canvas = Image.new("RGB", (128, 128), (127, 127, 127))
    canvas.paste(resized, ((128 - resized.width) // 2, (128 - resized.height) // 2))
    pixels = np.asarray(canvas.resize((224, 224), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    tensor = ((pixels - MEANS) / STDS).transpose(2, 0, 1)[None].astype(np.float32)
    started = time.perf_counter()
    output = session.run([session.get_outputs()[0].name], {session.get_inputs()[0].name: tensor})[0].reshape(-1)
    inference_ms = (time.perf_counter() - started) * 1000
    if output.shape != (576,) or not np.isfinite(output).all():
        raise ValueError(f"Expected a finite 576-D embedding, got {output.shape}")
    norm = np.linalg.norm(output)
    if norm <= 1e-12:
        raise ValueError(f"Zero embedding: {record['relativePath']}")
    return output / norm, inference_ms


def sigmoid(logits: np.ndarray) -> np.ndarray:
    return 1 / (1 + np.exp(-np.clip(logits, -40, 40)))


def fit_logistic(x: np.ndarray, y: np.ndarray, regularization: float) -> tuple[np.ndarray, float]:
    counts = Counter(y.tolist())
    if set(counts) != {0, 1}:
        raise ValueError("Training fold must contain both nose-covered and uncovered labels")
    sample_weights = np.asarray([0.5 / counts[int(value)] for value in y], dtype=np.float64)
    dimension = x.shape[1]

    def objective(params):
        weights, bias = params[:dimension], params[dimension]
        logits = x @ weights + bias
        loss = np.logaddexp(0.0, logits) - y * logits
        total = float(np.sum(sample_weights * loss) + regularization * np.dot(weights, weights) / 2)
        residual = sample_weights * (sigmoid(logits) - y)
        return total, np.concatenate((x.T @ residual + regularization * weights, [np.sum(residual)]))

    result = minimize(objective, np.zeros(dimension + 1), jac=True, method="L-BFGS-B", options={"maxiter": 1000, "ftol": 1e-12})
    if not result.success and result.status != 1:
        raise RuntimeError(f"Logistic optimization failed: {result.message}")
    return result.x[:-1], float(result.x[-1])


def fold_predictions(records: list[dict], x: np.ndarray, held_group: str, regularization: float) -> list[dict]:
    train_ids = [i for i, row in enumerate(records) if row["group"] != held_group]
    test_ids = [i for i, row in enumerate(records) if row["group"] == held_group]
    y_train = np.asarray([records[i]["label"] for i in train_ids], dtype=np.float64)
    weights, bias = fit_logistic(x[train_ids], y_train, regularization)
    logits = x[test_ids] @ weights + bias
    scores = sigmoid(logits)
    return [{"index": i, "score": float(score), "logit": float(logit)} for i, score, logit in zip(test_ids, scores, logits)]


def grouped_oof_scores(records: list[dict], x: np.ndarray, regularization: float) -> list[dict]:
    predictions=[]
    for group in sorted({r["group"] for r in records}):
        train=[r for r in records if r["group"]!=group]
        if len({r["label"] for r in train})<2:
            continue
        predictions.extend(fold_predictions(records,x,group,regularization))
    return predictions


def calibrate_reject_band(records: list[dict], predictions: list[dict]) -> dict:
    labels=np.asarray([records[p["index"]]["label"] for p in predictions])
    scores=np.asarray([p["score"] for p in predictions])
    negatives=scores[labels==0]; positives=scores[labels==1]
    if not len(negatives) or not len(positives):
        raise ValueError("Reject band needs both classes in grouped validation predictions")
    min_positive=float(np.min(positives)); max_negative=float(np.max(negatives))
    if min_positive>max_negative:
        boundary=(min_positive+max_negative)/2
        return {"ngMaxScore":boundary,"passMinScore":boundary,"validationOverlap":False}
    epsilon=1e-6
    return {"ngMaxScore":max(0.0,min_positive-epsilon),"passMinScore":min(1.0,max_negative+epsilon),"validationOverlap":True}


def apply_reject_band(score: float, band: dict) -> str:
    if score<=band["ngMaxScore"]:
        return "NG"
    if score>=band["passMinScore"]:
        return "PASS"
    return "UNKNOWN"


def select_regularization(records: list[dict], x: np.ndarray, grid=L2_GRID) -> tuple[float, list[dict]]:
    groups = sorted({row["group"] for row in records})
    scores = []
    for reg in grid:
        predictions = grouped_oof_scores(records,x,reg)
        if not predictions:
            continue
        band=calibrate_reject_band(records,predictions)
        decisions=[apply_reject_band(p["score"],band) for p in predictions]
        y_true=np.asarray([records[p["index"]]["label"] for p in predictions])
        false_pass=int(sum(y==0 and d=="PASS" for y,d in zip(y_true,decisions)))
        false_ng=int(sum(y==1 and d=="NG" for y,d in zip(y_true,decisions)))
        scores.append({"regularization":float(reg),"falsePasses":false_pass,"falseNgs":false_ng,
                       "unknown":decisions.count("UNKNOWN"),"coverage":1-decisions.count("UNKNOWN")/len(decisions),
                       "groupFoldSamples":len(predictions),"rejectBand":band})
    if not scores:
        raise ValueError("No valid grouped validation folds")
    # Both errors are avoided before maximizing decisive coverage; stronger L2 breaks ties.
    selected = sorted(scores, key=lambda row: (row["falsePasses"],row["falseNgs"],-row["coverage"],-row["regularization"]))[0]
    return selected["regularization"], scores


def evaluate_nested_group_cv(records: list[dict], x: np.ndarray) -> tuple[list[dict], list[dict]]:
    predictions, tuning = [], []
    for held_group in sorted({r["group"] for r in records}):
        train_ids = [i for i, row in enumerate(records) if row["group"] != held_group]
        train_records = [records[i] for i in train_ids]
        if len({r["label"] for r in train_records}) < 2:
            raise ValueError(f"Training data lacks one class when holding out group {held_group}")
        reg, validation_scores = select_regularization(train_records, x[train_ids])
        inner_scores=grouped_oof_scores(train_records,x[train_ids],reg)
        band=calibrate_reject_band(train_records,inner_scores)
        fold = fold_predictions(records, x, held_group, reg)
        tuning.append({"heldOutPersonGroup": held_group, "selectedL2": reg, "rejectBand":band,"innerGroupCV": validation_scores})
        for p in fold:
            row = records[p["index"]]
            predictions.append({"sourceId": row["sourceId"], "relativePath": row["relativePath"],
                                "sha256": row["sha256"], "personGroup": row["group"],
                                "label": row["label"], "score": p["score"], "logit": p["logit"],
                                "prediction":apply_reject_band(p["score"],band),
                                "correct": (apply_reject_band(p["score"],band)=="PASS" and row["label"]==1) or (apply_reject_band(p["score"],band)=="NG" and row["label"]==0),
                                "outerHeldOutGroup": held_group,"selectedL2":reg,"rejectBand":band,
                                "roi":row["roi"],"imageSize":row["imageSize"],
                                "mobileNetInferenceMs":row["featureInferenceMs"],
                                "reasonCode": {"PASS":"nose_coverage_classifier_pass_candidate","NG":"nose_coverage_classifier_ng_candidate","UNKNOWN":"nose_coverage_classifier_abstained"}[apply_reject_band(p["score"],band)],
                                "scope":"nose_coverage_only",
                                "baselineStatus":(row.get("baseline") or {}).get("status"),
                                "baselineScore":(row.get("baseline") or {}).get("score"),
                                "baselineThreshold":(row.get("baseline") or {}).get("threshold")})
    return predictions, tuning


def summarize(predictions: list[dict]) -> dict:
    tp=sum(p["label"]==1 and p["prediction"]=="PASS" for p in predictions)
    tn=sum(p["label"]==0 and p["prediction"]=="NG" for p in predictions)
    fp=sum(p["label"]==0 and p["prediction"]=="PASS" for p in predictions)
    fn=sum(p["label"]==1 and p["prediction"]=="NG" for p in predictions)
    unknown=sum(p["prediction"]=="UNKNOWN" for p in predictions)
    positive=sum(p["label"]==1 for p in predictions); negative=sum(p["label"]==0 for p in predictions)
    accepted=tp+tn+fp+fn
    return {"n":len(predictions),"truePass":tp,"falsePass":fp,"trueNg":tn,"falseNg":fn,
            "unknown":unknown,"coverage":accepted/len(predictions) if predictions else None,
            "sensitivityAmongAllPositive":tp/positive if positive else None,
            "specificityAmongAllNegative":tn/negative if negative else None,
            "falsePassRateAmongNg":fp/negative if negative else None,
            "errorRateAmongDecided":(fp+fn)/accepted if accepted else None,
            "groupCount":len({p["personGroup"] for p in predictions})}


def summarize_baseline(predictions: list[dict]) -> dict:
    counts={"truePass":0,"falsePass":0,"trueNg":0,"falseNg":0,"unknown":0,"missing":0}
    thresholds=set()
    for row in predictions:
        status=row.get("baselineStatus")
        if status not in {"PASS","NG","UNKNOWN"}:
            counts["missing"]+=1
            continue
        if row.get("baselineThreshold") is not None:
            thresholds.add(row["baselineThreshold"])
        if status=="UNKNOWN":
            counts["unknown"]+=1
            continue
        expected="PASS" if row["label"]==1 else "NG"
        if status==expected:
            counts["truePass" if expected=="PASS" else "trueNg"]+=1
        else:
            counts["falsePass" if status=="PASS" else "falseNg"]+=1
    return {**counts,"thresholds":sorted(thresholds)}


def run(labels_path: Path, index_path: Path, output_path: Path, model_version: str = "v1") -> dict:
    if model_version not in {"v1", "v2"}:
        raise ValueError(f"Unsupported model version: {model_version}")
    records, excluded = read_samples(labels_path, index_path)
    session = ort.InferenceSession(str(MODEL_PATH), providers=["CPUExecutionProvider"])
    embeddings, timings = [], []
    for record in records:
        vector, elapsed = extract_embedding(session, record)
        embeddings.append(vector)
        timings.append(elapsed)
        record["featureInferenceMs"] = round(elapsed, 3)
    x = np.stack(embeddings)
    predictions, tuning = evaluate_nested_group_cv(records, x)
    final_reg, final_cv = select_regularization(records, x)
    final_oof=grouped_oof_scores(records,x,final_reg)
    final_band=calibrate_reject_band(records,final_oof)
    final_w, final_b = fit_logistic(x, np.asarray([r["label"] for r in records], dtype=np.float64), final_reg)
    model = {"schemaVersion": f"mask-nose-coverage-linear-{model_version}", "modelVersion": f"mask-nose-coverage-lr-poc-{model_version}",
             "status": "EXPERIMENT_ONLY_DEV", "target": "nose_covered", "featureDimension": 576,
             "backboneVersion": "torchvision-mobilenet_v3_small-imagenet1k_v1-features-onnx-v1",
             "featureNormalization": "L2-normalized 576-D embedding from the existing mask analysis ROI",
             "rejectBand":final_band,"decisionThresholdStatus":"inner grouped CV reject band; research-only and not externally validated",
             "regularizationL2": final_reg, "bias": final_b, "weights": final_w.tolist()}
    report={"schemaVersion":"mask-nose-coverage-experiment-report-v1","createdAt":time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),
            "scope":"Development-only nose-coverage experiment. Formal decisions, thresholds, SQLite, and shoe models remain unchanged.",
            "task":{"name":"nose coverage only","positive":"manual YES","negative":"manual NO","notEquivalentTo":"complete mask compliance"},
            "data":{"source":"docs/wear-evidence-review-v1.csv","samplesUsed":len(records),"samplesExcluded":excluded,
                    "personGroupsUsed":len({r['group'] for r in records}),"classCounts":dict(Counter('YES' if r['label'] else 'NO' for r in records)),
                    "classPersonGroups":{name:len({r['group'] for r in records if r['label']==label}) for name,label in [('YES',1),('NO',0)]},
                    "groupSplit":"Nested leave-one-person-group-out. No person group crosses an outer train/test fold.",
                    "independentTestSet":"No separate blind holdout; nested group CV is exploratory and was used for model selection."},
            "training":{"backbone":"frozen MobileNetV3-Small ONNX, 576-D","head":"class-balanced L2 logistic regression","l2Grid":list(L2_GRID),
                        "selection":"inner grouped CV minimizes both false PASS and false NG, then maximizes decided coverage; the remaining region returns UNKNOWN.",
                        "finalSelectedL2":final_reg,"finalInnerGroupCV":final_cv,"samplesTrainingUse":"Explicitly authorized by the user's current request for this experiment."},
            "nestedGroupCv":{"metrics":summarize(predictions),"perSample":predictions,"foldTuning":tuning},
            "baselineComparison":{"method":"stored current Max Cosine mask-region demo result","comparisonTarget":"nose coverage labels; this is not an equivalent task and is diagnostic only","metrics":summarize_baseline(predictions)},
            "timing":{"embeddingInferenceMsMean":float(np.mean(timings)),"embeddingInferenceMsMedian":float(np.median(timings)),"embeddingInferenceMsMax":float(np.max(timings)),"trainingWallSeconds":None},
            "otherMaskTasks":{"maskPresence":{"status":"NOT_TRAINED_INSUFFICIENT_NEGATIVE_PERSON_GROUPS","negativeGroups":2},
                              "mouthCoverage":{"status":"NOT_TRAINED_INSUFFICIENT_NEGATIVE_PERSON_GROUPS","negativeGroups":2}},
            "fullMaskDecision":{"status":"NOT_IMPLEMENTED","output":"UNKNOWN","reason":"A nose-coverage candidate alone cannot confirm mask presence and mouth coverage; each task needs adequate labeled person groups."},
            "limits":["Only 7 person groups contain nose-uncovered samples; results are exploratory.","The selective UNKNOWN band was introduced after reviewing an earlier cross-validation result; this evaluation is exploratory and not a blind independent test.","Nested grouped CV is not an untouched independent test.","The logistic score is not a calibrated probability.","No model was integrated into the app.","Four reviewed photos had no usable mask ROI and were excluded; all four were labeled nose-covered."]}
    output_path.parent.mkdir(parents=True,exist_ok=True)
    model_path=output_path.with_name(f'mask-nose-coverage-linear-poc-{model_version}.json')
    model_path.write_text(json.dumps(model,indent=2)+'\n',encoding='utf-8')
    report["modelArtifactPath"]=str(model_path)
    report["modelArtifactBytes"]=model_path.stat().st_size
    report["modelArtifactSHA256"]=hashlib.sha256(model_path.read_bytes()).hexdigest()
    report["timing"]["trainingWallSeconds"] = None
    output_path.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    return report


def main() -> None:
    parser=argparse.ArgumentParser()
    parser.add_argument('--labels',type=Path,default=ROOT/'docs/wear-evidence-review-v1.csv')
    parser.add_argument('--index',type=Path,default=Path.home()/'Desktop/Test1021/samples-index.json')
    parser.add_argument('--output',type=Path,default=Path.home()/'Desktop/Test1021-mask-experiment-20261027/mask-nose-coverage-report.json')
    parser.add_argument('--model-version', choices=('v1', 'v2'), default='v1')
    args=parser.parse_args()
    started=time.perf_counter(); report=run(args.labels,args.index,args.output,args.model_version)
    report['timing']['trainingWallSeconds']=round(time.perf_counter()-started,3)
    args.output.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
    metrics=report['nestedGroupCv']['metrics']
    print(json.dumps({'samples':report['data']['samplesUsed'],'groups':report['data']['personGroupsUsed'],
                      'metrics':metrics,'modelArtifact':report['modelArtifactPath'],
                      'wallSeconds':report['timing']['trainingWallSeconds']},ensure_ascii=False,indent=2))


if __name__=='__main__':
    main()
