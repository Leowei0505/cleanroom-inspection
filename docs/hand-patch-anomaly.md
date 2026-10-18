# Hand Patch Anomaly PoC

This is a development-only hand ROI anomaly experiment. It does not set a PASS/NG threshold and is not connected to the formal inspection result.

## Packaged reference bank

- Runtime: ONNX Runtime Web WASM SIMD, using the existing local MobileNetV3-Small ONNX model exported from `torchvision MobileNet_V3_Small_Weights.IMAGENET1K_V1`.
- Feature map: `features.6`, 14×14×40. A fixed 2×2 average pool produces 49 normalized 40-dimensional patch vectors per hand ROI.
- The generated `public/reference/vendor_pass_hand.patchbank.json` contains independent left and right banks: 196 patches per hand from four front-facing PASS sources. That is one vendor front still plus three selected vendor video frames per hand. No left/right mixing or mirroring is used. Each bank is capped at 256 patches.
- Current file size: about 336 KB. The app loads the packaged JSON and local model once; comparison reuses the loaded model and bank. The selected frames and source metadata are documented in the bank manifest.

## Rebuilding the bank

Use the inspection page's collapsed **Hand Patch Anomaly** development panel. Load the local vendor frames, build the bank, and save the downloaded `vendor_pass_hand.patchbank.json` into `public/reference/`. The builder uses the current front reference manifest plus the selected video frame files. It reruns Pose for those development-only source frames, keeps left/right sources separate, validates dimensions and unit vectors, and rejects unreliable hand ROIs rather than inventing coordinates. The normal in-app path reads the packaged bank and does not rerun Pose over reference sources.

## Comparison

For each reliable current hand ROI, MobileNet's real spatial feature map is converted to the same normalized 7×7 patches. The PoC reports 1 − cosine distance using either the full per-hand bank or spatially restricted candidates, with mean, top-5, and max aggregation. These are feature distances, not NG probabilities. A high max match can hide local differences; a high anomaly distance can also result from pose, crop, background, scale, or illumination changes.

The six-region SSIM and MobileNet comparison remains separate. HEAD is a whole head ROI and does not independently verify a hat or mask. CHEST appearance does not prove a hidden zipper is closed. Future `headHat`, `headMask`, and `zipper` sub-ROIs may be evaluated separately. Do not infer wear compliance from these scores.

## Browser observations (desktop Chrome, warm model)

These are single-machine development observations, not device guarantees:

- Bank build from four sources: Pose 1321.2 ms, ROI crop 56.2 ms, MobileNet inference 224.1 ms, patch conversion 15.8 ms, total 1764.7 ms. This includes the development bank-generation work and is not the inspection path.
- Packaged vendor front self-comparison: all six SSIM scores were 1.0000; all six 576D MobileNet single cosine scores were 1.000000. Both hand banks returned zero patch distance for mean, top-5, and max. This validates the data path only.
- Existing bare-hand image `public/test-images/ng_001.jpg`: the development-only hand ROI fallback produced left/right global patch mean distances 0.258848 / 0.191703 and top-5 0.475195 / 0.473010. Spatially restricted means were 0.337499 / 0.216466 and top-5 0.679470 / 0.549227. This is one exploratory sample, not evidence for a threshold or accuracy. It did not pass complete-body validation; formal inspection remains unchanged.
- Three paired comparison runs on the same decoded vendor image and shared Pose/ROIs reported Patch distance 11.4 ms and aggregation 0.3 ms on average. The combined comparison totals varied (263.6 ms without the bank and 253.5 ms with it in this run), so the apparent −10.1 ms difference is timing noise and must not be read as a speed-up. Shared Pose was 120.0 ms; image decode 10.6 ms; ROI construction 0.3 ms. These are comparison-only timings, not capture-to-result latency.
- iPad Safari and native Android/iOS performance have not been tested. The browser session was desktop Chrome.

## Validation limits

The reference set contains only vendor-approved PASS material and there is no labeled NG set. No accuracy, false acceptance, or false rejection rate has been measured; do not define a similarity cutoff from these examples. Lighting, camera distance, body appearance, pose, and ROI alignment still need a controlled evaluation set. A complete offline/cold-start and end-to-end under-2-second claim also requires testing on the target tablets. The packaged model, ONNX runtime WASM, reference manifests, and patch bank are local application assets; the PoC does not call a cloud inference API.

## Android emulator validation build

The hand Patch Leave-One-Out / Group Holdout tools are hidden in the normal production APK. To inspect and run them on an Android emulator, use the separate validation mode:

```powershell
npm run build:android:validation
npx cap run android --target emulator-5554
```

This mode includes only the three selected vendor video frames and the two labelled NG hand images required for the experiment. It does not change formal PASS/NG logic. A normal `npm run build` continues to hide these tools and excludes these validation-only images.
