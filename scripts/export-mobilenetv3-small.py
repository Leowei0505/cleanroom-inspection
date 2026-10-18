"""Export the official torchvision ImageNet MobileNetV3-Small feature extractor to ONNX.

Run once from the project root after installing the tools listed in docs/mobilenetv3-small.md.
The official torchvision checkpoint is downloaded by torchvision into its normal local cache.
"""
from pathlib import Path
import hashlib
import json

import onnx
import torch
from torch import nn
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "models" / "mobilenetv3-small-imagenet1k-v1-features.onnx"


class FeatureExtractor(nn.Module):
    HAND_FEATURE_LAYER_INDEX = 6

    def __init__(self, backbone: nn.Module) -> None:
        super().__init__()
        self.features = backbone.features
        self.avgpool = backbone.avgpool

    def forward(self, image: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        value = image
        hand_feature_map = None
        for index, layer in enumerate(self.features):
            value = layer(value)
            if index == self.HAND_FEATURE_LAYER_INDEX:
                hand_feature_map = value
        pooled = torch.flatten(self.avgpool(value), 1)
        return pooled, hand_feature_map


def main() -> None:
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    weights = MobileNet_V3_Small_Weights.IMAGENET1K_V1
    backbone = mobilenet_v3_small(weights=weights).eval()
    extractor = FeatureExtractor(backbone).eval()
    sample = torch.zeros(1, 3, 224, 224, dtype=torch.float32)
    with torch.inference_mode():
        expected = extractor(sample)
    expected_global, expected_hand_map = expected
    if expected_global.shape != (1, 576) or not torch.isfinite(expected_global).all():
        raise RuntimeError(f"Unexpected MobileNet global feature output: {tuple(expected_global.shape)}")
    if expected_hand_map.shape != (1, 40, 14, 14) or not torch.isfinite(expected_hand_map).all():
        raise RuntimeError(f"Unexpected MobileNet hand feature map: {tuple(expected_hand_map.shape)}")

    torch.onnx.export(
        extractor,
        sample,
        str(OUTPUT),
        input_names=["image"],
        output_names=["features", "hand_feature_map"],
        opset_version=18,
        dynamo=False,
        do_constant_folding=True,
    )
    onnx.checker.check_model(str(OUTPUT))
    metadata = {
        "architecture": "torchvision MobileNetV3-Small",
        "weights": "MobileNet_V3_Small_Weights.IMAGENET1K_V1",
        "weightSource": weights.url,
        "torchVersion": torch.__version__,
        "torchvisionVersion": __import__("torchvision").__version__,
        "featureGraph": "torchvision features[6] spatial hand map and full features -> avgpool -> flatten",
        "input": {"name": "image", "shape": [1, 3, 224, 224], "layout": "NCHW", "dtype": "float32", "color": "RGB"},
        "preprocessing": {"resize": [224, 224], "range": [0, 1], "mean": [0.485, 0.456, 0.406], "std": [0.229, 0.224, 0.225]},
        "output": {
            "global": {"name": "features", "shape": [1, 576], "dtype": "float32", "l2NormalizedAtRuntime": True},
            "handFeatureMap": {"name": "hand_feature_map", "layer": "features.6", "shape": [1, 40, 14, 14], "layout": "NCHW", "dtype": "float32"},
        },
        "handPatchExtraction": {"pool": "average 2x2 stride 2", "grid": [7, 7], "patchesPerRoi": 49, "l2NormalizeEachPatch": True},
        "onnxOpset": 18,
        "modelFile": OUTPUT.name,
        "modelBytes": OUTPUT.stat().st_size,
        "sha256": hashlib.sha256(OUTPUT.read_bytes()).hexdigest(),
    }
    metadata_path = OUTPUT.with_suffix(".meta.json")
    metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print(f"Weights: {weights.url}")
    print(f"Architecture: torchvision MobileNetV3-Small IMAGENET1K_V1")
    print(f"Input: float32 NCHW RGB [1,3,224,224], ImageNet mean/std normalization")
    print(f"Global output: float32 [1,576] (features -> avgpool -> flatten)")
    print(f"Hand map output: float32 [1,40,14,14] from features[6]; average-pool to 7x7=49 patches")
    print(f"ONNX: {OUTPUT} ({OUTPUT.stat().st_size:,} bytes)")
    print(f"SHA-256: {metadata['sha256']}")
    print(f"Metadata: {metadata_path}")


if __name__ == "__main__":
    main()
