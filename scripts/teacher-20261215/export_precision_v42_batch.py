"""Export the existing MobileNet feature extractor with a dynamic batch axis.

This script runs during model preparation. Inspection inference remains in the browser.
"""
from pathlib import Path
import hashlib
import json

import numpy as np
import onnx
import onnxruntime as ort
import torch
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small

from importlib.util import module_from_spec, spec_from_file_location


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'scripts' / 'export-mobilenetv3-small.py'
OUTPUT = ROOT / 'public' / 'models' / 'precision-v4-ppt-test' / 'mobile-batch.onnx'


def main() -> None:
    spec = spec_from_file_location('mobilenet_export', SOURCE)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    backbone = mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.IMAGENET1K_V1).eval()
    model = module.FeatureExtractor(backbone).eval()
    torch.onnx.export(
        model, torch.zeros(1, 3, 224, 224), str(OUTPUT),
        input_names=['image'], output_names=['features', 'hand_feature_map'],
        dynamic_axes={'image': {0: 'batch'}, 'features': {0: 'batch'},
                      'hand_feature_map': {0: 'batch'}},
        opset_version=18, dynamo=False, do_constant_folding=True,
    )
    onnx.checker.check_model(str(OUTPUT))
    old = ort.InferenceSession(str(ROOT / 'public/models/mobilenetv3-small-imagenet1k-v1-features.onnx'))
    new = ort.InferenceSession(str(OUTPUT))
    rng = np.random.default_rng(42)
    images = rng.standard_normal((3, 3, 224, 224)).astype(np.float32)
    batched = new.run(['features'], {'image': images})[0]
    if batched.shape != (3, 576):
        raise AssertionError(f'Unexpected batch output {batched.shape}')
    for index, image in enumerate(images):
        original = old.run(['features'], {'image': image[None]})[0][0]
        np.testing.assert_allclose(batched[index], original, rtol=1e-4, atol=1e-4)
    digest = hashlib.sha256(OUTPUT.read_bytes()).hexdigest()
    metadata = {'modelFile': OUTPUT.name, 'sha256': digest, 'modelBytes': OUTPUT.stat().st_size,
                'inputShape': ['batch', 3, 224, 224], 'featureShape': ['batch', 576],
                'reference': 'mobilenetv3-small-imagenet1k-v1-features.onnx'}
    OUTPUT.with_suffix('.meta.json').write_text(json.dumps(metadata, indent=2), encoding='utf-8')
    print(json.dumps(metadata, indent=2))


if __name__ == '__main__':
    main()
