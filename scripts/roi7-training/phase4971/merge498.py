"""Build the WebView model from the two archived classifiers, sharing MobileNet."""
from pathlib import Path

import onnx

root = Path(__file__).resolve().parents[3]
models = root / "public/models"
base = onnx.load(models / "roi7-classifier-48.onnx")
candidate = onnx.compose.add_prefix(
    onnx.load(Path(__file__).with_name("roi4971.onnx")), "new_"
)
# Both exports normalize the same concatenated features before the first head.
features = "/Div_5_output_0"
assert any(features in node.output for node in base.graph.node)
last = next(i for i, node in enumerate(candidate.graph.node)
            if "new_" + features in node.output)
tail = list(candidate.graph.node)[last + 1:]
aliases = {"new_" + features: features, "new_hist": "hist"}
for node in tail:
    for i, key in enumerate(node.input):
        node.input[i] = aliases.get(key, key)
needed = {key for node in tail for key in node.input}
base.graph.initializer.extend(x for x in candidate.graph.initializer if x.name in needed)
base.graph.node.extend(tail)
hist = next(x for x in candidate.graph.input if x.name == "new_hist")
hist.name = "hist"
base.graph.input.append(hist)
base.graph.output.append(candidate.graph.output[0])
onnx.checker.check_model(base)
onnx.save(base, models / "roi7-classifier-498.onnx")
