# Phase 5 cleanroom shoe YOLO inventory

Updated: 2026-10-29
Branch: `feature/foot-classifier-poc`

## Current app rule

The app now defaults to `pose-foot-roi-resnet18-v5`, which classifies each Pose-derived left/right foot ROI directly. PASS requires model confidence ≥ 0.97; lower confidence, an unusable ROI, or model failure is NG. Training adds hue, saturation, contrast, and brightness augmentation. The user-confirmed black shoe with a blue cleanroom cover is now included as PASS training data; both foot crops score above 0.999. On the 10 grouped holdout ROIs (8 PASS, 2 NG), v5 made 0 false passes and 0 false rejects. The black ordinary-shoe holdout still scores below 0.003. This is a small, previously reviewed dataset rather than independent operational validation; the black-shoe-cover example is part of training.

## Teacher model

- The APK model is `ppe-six.onnx`, SHA-256 `053f4628ae8a0b3d2c2753034048b84aa9372201c1bd5f78cbf304954e908a60`.
- A matching PyTorch checkpoint is available outside the application at `C:\Users\user\Desktop\cleanroom-training\weights\teacher-ppe-six-best.pt`, 5,625,014 bytes, SHA-256 `07172ef3ae9e256c40a1fb0ce3eefe5547d90170645aa73dded0fffc382cdb31`. This exactly matches the ONNX `source_sha256` metadata.
- Ultralytics 8.3.51 loads the checkpoint as YOLOv8n with six classes: `Gloves`, `Vest`, `goggles`, `helmet`, `mask`, `safety_shoe`; `safety_shoe` is class 5. The ONNX graph is `[1,3,640,640]` to `[1,10,8400]`.
- The checkpoint publisher declares MIT. The checkpoint was supplied under the user's model-use authorization. Preserve source and framework license notices when distributing derived weights or an app build.

## Label and image inventory

| Source | Available material | Evidence | Use in this experiment |
|---|---|---|---|
| Vendor front/side/back references | 3 photos, each 768×1024 | Vendor-confirmed complete-wear PASS; shoes are small in full-body frames | Positive training source group; hand-drawn left/right shoe boxes retained for review |
| Vendor 360 video | 7.78 seconds; 16 frames were extracted at 2 fps; 3 frames are in the current PoC | Vendor-confirmed complete-wear PASS; every frame belongs to the same source group | Sparse positive training frames only; never split across train/test |
| Desktop `shoes/` | 8 images: seven 1024×768, one 500×500; all show a HYTECH watermark and similar product-photo treatment | No source URL, exact model confirmation, or training license was found; visual similarity alone does not prove the vendor's required shoe type | `UNVERIFIED`; excluded from training and evaluation |
| `pass_001.jpg` | 283×541 | Historical whole-outfit PASS, shoe identity remains UNVERIFIED due to resolution | Excluded from shoe labels and metrics |
| `ng_no_ppe.jpg` | 720×1280 | User-confirmed no-PPE photo with ordinary footwear | Empty-target background training sample; not independent evaluation |
| Phase 5-11 black/white ordinary shoe photos | Two 1280×720 photos | User-confirmed ordinary shoes; repeatedly analyzed before this experiment | Empty-target regression evaluation only; not blind |
| Other image-category folders | `clothes` 18, `Gloves` 23, `hat` 20; `mask` absent | Folder names identify collection category, not item-level PASS/NG or training rights | Excluded from shoe training unless separately reviewed and labeled |

The current training data therefore has one confirmed PASS source group and one confirmed negative training group. The black/white ordinary-shoe regression photos are separate image groups, but they have already influenced earlier analyses and are not blind tests. There is no independent confirmed PASS group. No claim of validation accuracy or 95% performance is supported.

## Existing PoC finding

The earlier one-class PoC changed the detector head from six classes to one. Ultralytics transferred 313/355 tensors, so the class-specific `safety_shoe` head was not retained. The 30-epoch training run produced no `cleanroom_shoe` detections at confidence 0.25 on its six positive training images or the two ordinary-shoe regression images. Its validation data contained no positive targets; its zero AP metrics do not measure recognition accuracy.

## Phase 1 training plan

1. Keep the six-output YOLO head and its pretrained tensor shapes. Rename class 5 from `safety_shoe` to `cleanroom_shoe`; preserve classes 0–4 as auxiliary outputs and train only class 5 boxes. This retains the teacher's shoe weights instead of replacing the classification head.
2. Convert only the existing, human-confirmed vendor shoe boxes to class id 5. Keep all video frames in `vendor-complete-wear-source`. Use the confirmed no-PPE image as a zero-target training image. Keep the black/white shoe images out of training and report them only as known regression cases.
3. Train an experimental checkpoint outside the app, export a separate ONNX file, and retain the teacher model and all existing Cosine/v1/v2 models unchanged.
4. Evaluate teacher and trained outputs on the same photos, recording boxes and confidence. Separate train-set backtest from the known NG regression set. There is no independent PASS test available.
5. Integrate the trained model behind a separate developer-only method. A detection means a shoe-like object was found; it does not establish compliance with the vendor standard. Missing or conflicting evidence stays REVIEW/UNKNOWN.

## Missing evidence

- At least two additional, independent, vendor-confirmed PASS shoe source groups (different people or sessions) are needed to create a minimally group-separated PASS validation and test set. More groups are preferable; this is a split requirement, not a promised accuracy level.
- New ordinary-shoe NG images from varied people, shoe styles, backgrounds, distances, and lighting would improve negative coverage. Existing Phase 5-11 photos are suitable only for regression checks after prior analysis.
- For `shoes-01.jpg` through `shoes-08.jpg`, provide original source/product model and permission for model training before any of them can be treated as a confirmed target shoe.

All source images, crops, and training datasets remain outside `public/`, Android assets, and the APK. The app receives only the derived ONNX model and its metadata.
