"""Fine-tune the teacher checkpoint for the cleanroom shoe target without resetting its six-class head."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from ultralytics import YOLO
from ultralytics.models.yolo.detect import DetectionTrainer


TEACHER_CLASSES = ["Gloves", "Vest", "goggles", "helmet", "mask", "safety_shoe"]
TRAINED_CLASSES = ["Gloves", "Vest", "goggles", "helmet", "mask", "cleanroom_shoe"]
TARGET_CLASS_ID = 5


class TrainLossOnlyTrainer(DetectionTrainer):
    """Avoid validation leakage and Ultralytics' empty-target AP crash on the available negative-only set."""

    def validate(self):
        fitness = -float(self.loss.detach().cpu().item())
        if self.best_fitness is None or self.best_fitness < fitness:
            self.best_fitness = fitness
        return {"train_loss_fitness": fitness}, fitness


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=Path.home() / "Desktop/cleanroom-training/cleanroom-shoe-yolo-v2/dataset.yaml")
    parser.add_argument("--initial-weights", type=Path, default=Path.home() / "Desktop/cleanroom-training/weights/teacher-ppe-six-best.pt")
    parser.add_argument("--project", type=Path, default=Path.home() / "Desktop/cleanroom-training/runs")
    parser.add_argument("--name", default="cleanroom-shoe-yolov8n-poc-v2")
    parser.add_argument("--epochs", type=int, default=100)
    parser.add_argument("--imgsz", type=int, default=960)
    parser.add_argument("--batch", type=int, default=2)
    parser.add_argument("--device", default="0")
    parser.add_argument("--parent-model-version", default=None)
    args = parser.parse_args()
    data = args.data.resolve()
    weights = args.initial_weights.resolve()
    project = args.project.resolve()
    if not data.is_file() or not weights.is_file():
        raise SystemExit("Dataset config or teacher checkpoint is missing.")
    if args.epochs < 1 or args.imgsz < 640 or args.batch < 1:
        raise SystemExit("epochs/batch must be positive and imgsz must be at least 640.")
    dataset_manifest = json.loads((data.parent / "manifest.json").read_text(encoding="utf-8"))
    groups = dataset_manifest["sourceGroupsBySplit"]
    pass_groups = sorted({row["sourceGroup"] for row in dataset_manifest["samples"] if row["itemLabelEvidence"] == "CONFIRMED_PASS"})
    if not pass_groups:
        raise SystemExit("No confirmed PASS source group is available.")
    if dataset_manifest["target"] != {"classId": TARGET_CLASS_ID, "className": "cleanroom_shoe"}:
        raise SystemExit("Dataset target class mapping does not match this training script.")

    model = YOLO(str(weights))
    loaded_names = [model.names[index] for index in range(len(model.names))]
    if loaded_names not in (TEACHER_CLASSES, TRAINED_CLASSES):
        raise SystemExit(f"Initial checkpoint class mapping changed: {loaded_names}")
    model.model.names = {index: value for index, value in enumerate(TRAINED_CLASSES)}
    run = model.train(
        data=str(data),
        project=str(project),
        name=args.name,
        exist_ok=False,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        device=args.device,
        workers=0,
        optimizer="AdamW",
        lr0=0.001,
        lrf=0.01,
        weight_decay=0.0005,
        warmup_epochs=3,
        hsv_h=0.015,
        hsv_s=0.35,
        hsv_v=0.25,
        fliplr=0.5,
        flipud=0.0,
        mosaic=0.5,
        close_mosaic=10,
        mixup=0.0,
        copy_paste=0.0,
        patience=0,
        val=False,
        trainer=TrainLossOnlyTrainer,
        plots=False,
        save=True,
        save_period=25,
        amp=True,
        verbose=False,
    )
    run_dir = Path(run.save_dir)
    last_pt = run_dir / "weights" / "last.pt"
    best_pt = run_dir / "weights" / "best.pt"
    if not last_pt.is_file():
        raise SystemExit(f"Training did not create last.pt: {last_pt}")
    selected_pt = best_pt if best_pt.is_file() else last_pt
    trained = YOLO(str(selected_pt))
    trained.model.names = {index: value for index, value in enumerate(TRAINED_CLASSES)}
    onnx_path = Path(trained.export(format="onnx", imgsz=args.imgsz, opset=12, dynamic=False, simplify=True, device="cpu", half=False, nms=False))
    report = {
        "schemaVersion": 2,
        "modelVersion": args.name,
        "status": "EXPERIMENTAL_UNVALIDATED",
        "sourceCheckpoint": str(weights),
        "sourceCheckpointSha256": sha256(weights),
        "parentModelVersion": args.parent_model_version,
        "startingClassNames": loaded_names,
        "teacherClasses": TEACHER_CLASSES,
        "trainedClasses": TRAINED_CLASSES,
        "targetClass": {"id": TARGET_CLASS_ID, "name": "cleanroom_shoe"},
        "headStrategy": "six-class shape preserved; teacher class 5 (safety_shoe) repurposed as cleanroom_shoe",
        "training": {
            "epochsRequested": args.epochs,
            "imageSize": args.imgsz,
            "batch": args.batch,
            "device": args.device,
            "sourceGroups": groups["train"],
            "confirmedPassSourceGroups": pass_groups,
            "confirmedPassGroupCount": len(pass_groups),
            "negativeOnlyRegressionGroups": groups["known-ng"],
        "validation": "disabled; best checkpoint is selected by training-loss fitness only, regression set is evaluated after training",
            "independentPassValidationAvailable": False,
            "reasonUnvalidated": "Only one confirmed PASS source group and one added negative catalog source group exist; no independent PASS test source is available.",
        },
        "artifacts": {
            "runDirectory": str(run_dir),
            "trainedWeights": str(selected_pt),
            "trainedWeightsSha256": sha256(selected_pt),
            "lastCheckpoint": str(last_pt),
            "lastCheckpointSha256": sha256(last_pt),
            "onnx": str(onnx_path),
            "onnxBytes": onnx_path.stat().st_size,
            "onnxSha256": sha256(onnx_path),
        },
    }
    report_path = run_dir / "phase5-cleanroom-shoe-training.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"report": str(report_path), "status": report["status"], "weights": report["artifacts"]["trainedWeights"], "onnx": report["artifacts"]["onnx"], "independentPassValidationAvailable": False}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
