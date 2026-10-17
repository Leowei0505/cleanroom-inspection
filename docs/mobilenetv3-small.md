# MobileNetV3-Small feature comparison

The development comparison uses torchvision `MobileNet_V3_Small_Weights.IMAGENET1K_V1` (ImageNet-1K), exported from `features -> avgpool -> flatten` to a 576-dimensional ONNX feature vector. Input is RGB float32 NCHW at 224x224, letterboxed to a square, scaled to [0,1], and normalized with ImageNet mean `[0.485, 0.456, 0.406]` and standard deviation `[0.229, 0.224, 0.225]`. Feature vectors are L2 normalized before cosine comparison.

## Rebuild the checked-in ONNX model

Python 3.11 is supported by the tested conversion script. Install PyTorch, torchvision, ONNX and its exporter helper in a development environment, then run:

```powershell
python -m pip install torch torchvision onnx onnxscript
python scripts/export-mobilenetv3-small.py
npm install
npm run build
```

Torchvision downloads its official ImageNet checkpoint from the URL encoded by `IMAGENET1K_V1`; export is a development-time action. Runtime inference uses the local `onnxruntime-web` WASM SIMD runtime and a local ONNX file; there is no CDN or cloud inference. The ONNX model is kept in `public/models/` and packaged with the app. The reference feature cache is keyed by model/preprocessing version and source-photo hash.

Model initialization and reference feature preparation are reported separately from warm inspection inference. The reference vector is cached in local storage after the first successful initialization. No cosine score is interpreted as PASS/NG.

## Validation limits

ImageNet features are not trained for cleanroom gowning. A high or low cosine score is not a compliance probability; appearance, person, pose, lighting and background may influence it. HEAD does not independently validate hat/mask, and CHEST does not validate a concealed zipper. Independent PASS/NG cases are required to estimate recognition or false-positive rates. Desktop browser timings do not establish iPad Safari or packaged Android/iOS performance.
