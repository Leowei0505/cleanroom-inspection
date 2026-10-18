# Vendor reference video workflow (development only)

This workflow converts the vendor's PASS-only 360 video into reviewed stills and a compact, precomputed feature manifest. The video, extracted stills, and the processing UI are not part of the on-device inspection flow. Only `public/reference/vendor_pass_front.multiref.json` is consumed at runtime.

## 1. Put the source video in place

Keep the vendor-approved video outside the project, at:

```text
%USERPROFILE%\Desktop\cleanroom-archive\phase5-evidence\reference-sources\vendor_pass_360.mp4
```

The source video must stay outside `public/`. Vite copies only `public/` into `dist/`.

## 2. Extract candidate frames

Use Python 3.10+ on Windows and install the development-only tools once:

```powershell
python -m pip install imageio-ffmpeg numpy Pillow
python scripts/extract-vendor-reference-frames.py
```

Set `CLEANROOM_ARCHIVE_DIR` to the `phase5-evidence` directory when using another location.

The script reads duration, FPS, rotation and decoded resolution from FFmpeg, samples every 0.25 seconds by default, scores sharpness, and flags near-duplicate samples. It writes candidates, `metadata.json`, and `contact-sheet.jpg` under the external `reference-sources/vendor_pass_360_frames/` directory. Nothing is copied into `public/`.

Thresholds are review aids, not quality labels. Tune them only after inspecting the contact sheet; a rejected/duplicate frame can still be reviewed manually, but should not be selected unless it is genuinely useful and clear.

## 3. Confirm angle and select frames

In the inspection page, expand **開發工具：確認影片正面影格並建立多參考特徵**. Choose the generated `metadata.json` and the extracted frames folder. Review the thumbnails and set each `view` to `front`, `left_side`, `right_side`, `back`, or `unknown`. Leave ambiguous turns as `unknown`. Only select a small number of clear, representative `front` frames (typically 3–6); selecting a side/back/unknown frame is disabled in the UI. Download the reviewed index to retain the human review decisions.

The app processes only selected front files. It runs the existing Pose model, checks the front-facing landmarks, builds Dynamic ROIs, and validates each ROI independently. Unreliable hand/foot regions are skipped without dropping otherwise useful ROIs. The source front photograph remains the primary reference. The app reports Pose failures and per-frame ROI exclusions.

## 4. Generate precomputed embeddings

Click **建立 N 幀正面參考** after choosing the index and folder. The development tool uses the bundled, pretrained torchvision MobileNetV3-Small ImageNet-1K weights and the existing ONNX Runtime Web WASM SIMD inference path. The original vendor front photo and every accepted video ROI use the exact same model and preprocessing version. Each entry records source file, frame ID, video timestamp, ROI type, model/preprocessing versions, dimension, source SHA-256, and normalized embedding.

Download `vendor_pass_front.multiref.json`. Copy that file to:

```text
public/reference/vendor_pass_front.multiref.json
```

Then build the app. The runtime reads this small vector-only manifest; it does not download or analyze the source video, run Pose on reference images, or infer reference embeddings. If the file is absent, the UI clearly reports that multi-reference data is not loaded and keeps the original single-reference experiment.

## 5. Compare and interpret

The debug panel reports Single cosine, Max cosine, Top-3 Mean cosine, reference counts, the closest reference frame/timestamp, and per-ROI inference/comparison times. With one reference, Max and Top-K naturally fall back to the single result. The current ROI is inferred once; additional comparisons are only vector dot products.

Similarity is feature closeness, not a PASS probability. Max over more references can increase false-accept risk. Head ROI similarity does not separately validate the hat or mask; chest ROI similarity does not establish zipper closure. Future `headHat`, `headMask`, `zipper`, and `fullSuit` ROIs remain TODO. No acceptance threshold is configured.

## 6. Test in iPad Safari

Build and serve the app over HTTPS using the project's iPad workflow. On the iPad, check that the packaged multi-reference manifest and MobileNet model load from local assets, run the existing front-photo experiment, and record cold start separately from warm capture-to-result timing. Do not use the extraction UI on the inspection device. A desktop browser run does not establish iPad Safari timing or offline behavior.

The original front image self-comparison is a pipeline check only. External unlabelled photos are exploratory. The three vendor-approved PASS images plus video frames do not establish recognition/false-accept rates; independent labelled PASS and NG evaluation data is still required.
