#!/usr/bin/env python3
"""Fit an experimental linear headwear head using existing and new MobileNet features."""

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.optimize import minimize


ROOT = Path(__file__).resolve().parents[2]
SOURCE_MODEL = ROOT / "public/models/headwear-knn-v9.json"


def sigmoid(values):
    return 1 / (1 + np.exp(-np.clip(values, -40, 40)))


def fit(features, labels, penalty):
    counts = np.bincount(labels.astype(int), minlength=2)
    weights = np.where(labels == 1, 0.5 / counts[1], 0.5 / counts[0])
    size = features.shape[1]

    def objective(parameters):
        coefficients, bias = parameters[:size], parameters[size]
        logits = features @ coefficients + bias
        residual = weights * (sigmoid(logits) - labels)
        loss = float(np.sum(weights * (np.logaddexp(0, logits) - labels * logits))
                     + penalty * np.dot(coefficients, coefficients) / 2)
        gradient = np.concatenate((features.T @ residual + penalty * coefficients, [residual.sum()]))
        return loss, gradient

    result = minimize(objective, np.zeros(size + 1), jac=True, method="L-BFGS-B", options={"maxiter": 500})
    if not result.success and result.status != 1:
        raise RuntimeError(result.message)
    return result.x


def counts(scores, labels, threshold):
    positive = scores >= threshold
    return {"passCorrect": int(np.sum(positive & (labels == 1))),
            "passRejected": int(np.sum(~positive & (labels == 1))),
            "ngCorrect": int(np.sum(~positive & (labels == 0))),
            "ngAccepted": int(np.sum(positive & (labels == 0)))}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--embeddings", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    dataset = np.load(args.embeddings)
    source = json.loads(SOURCE_MODEL.read_text(encoding="utf-8"))
    gallery = source["classifier"]["gallery"]
    features = dataset["features"].astype(np.float64)
    labels = (dataset["labels"] == "PASS").astype(np.float64)
    splits = dataset["splits"]
    old_features = np.asarray([entry["embedding"] for entry in gallery], dtype=np.float64)
    old_labels = np.asarray([entry["label"] == "PASS" for entry in gallery], dtype=np.float64)
    train_features = np.vstack((old_features, features[splits == "train"]))
    train_labels = np.concatenate((old_labels, labels[splits == "train"]))
    validation = splits == "validation"
    test = splits == "test"
    candidates = []
    for penalty in (0.0001, 0.001, 0.01, 0.1, 1.0):
        parameters = fit(train_features, train_labels, penalty)
        scores = sigmoid(features[validation] @ parameters[:-1] + parameters[-1])
        truth = labels[validation]
        thresholds = [0.0, 1.0] + [float(np.nextafter(score, 0)) for score in scores]
        for threshold in thresholds:
            result = counts(scores, truth, threshold)
            pass_total = max(1, int(np.sum(truth == 1)))
            ng_total = max(1, int(np.sum(truth == 0)))
            objective = (result["passCorrect"] / pass_total + result["ngCorrect"] / ng_total
                         - 0.5 * result["ngAccepted"] / ng_total)
            candidates.append((objective, -result["ngAccepted"], result["passCorrect"],
                               -penalty, threshold, parameters, result))
    selected = max(candidates, key=lambda row: row[:4])
    _, _, _, negative_penalty, threshold, parameters, validation_result = selected
    test_scores = sigmoid(features[test] @ parameters[:-1] + parameters[-1])
    report = {"sourceModel": source["modelVersion"], "method": "class-balanced L2 logistic regression",
              "trainingRows": int(len(train_labels)), "oldGalleryRows": len(gallery),
              "newTrainingRows": int(np.sum(splits == "train")), "regularization": -negative_penalty,
              "threshold": threshold, "validation": validation_result,
              "test": counts(test_scores, labels[test], threshold),
              "note": "Whole-photo PPT labels were used only for single-person images. Candidate is not deployed."}
    candidate = {"modelVersion": "headwear-linear-20261215-candidate", "featureModel": source["featureModel"],
                 "featureDimension": 576, "weights": parameters[:-1].tolist(), "bias": float(parameters[-1]),
                 "passThreshold": threshold, "training": report}
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "headwear-linear-candidate.json").write_text(
        json.dumps(candidate, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    (args.output / "headwear-linear-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
