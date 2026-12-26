from pathlib import Path
import numpy as np, time, onnxruntime as ort
from onnxruntime.quantization import quantize_dynamic, QuantType

D = Path.home() / "Desktop/ROI7_48"
p = "../../../public/models/roi7-classifier-48.onnx"
q = str(D / "dynamic.onnx")
quantize_dynamic(p, q, weight_type=QuantType.QUInt8)
x = np.random.default_rng(48).integers(0, 256, (7, 160, 160, 3), dtype=np.uint8)
msg = ""
opt = ort.SessionOptions()
opt.intra_op_num_threads = 1
for path in [p, q]:
    try:
        sess = ort.InferenceSession(path, opt, providers=["CPUExecutionProvider"])
        times = []
        for j in range(15):
            t = time.perf_counter()
            o = sess.run(None, {"pixels": x})
            times.append(1000 * (time.perf_counter() - t))
        msg += f"{Path(path).name} {Path(path).stat().st_size} bytes，桌機單執行緒中位數 {np.median(times[1:]):.2f} ms。\n"
        if path == p:
            ref = np.array(o)
        else:
            msg += f"最大分數偏差 {np.max(abs(ref-np.array(o))):.5f}。"
    except Exception as e:
        msg += str(e)[:300]
print(msg)
(D / "4.8.7-quant.md").write_text(
    msg
    + "\n固定亂數輸入，只測速度與數值。未驗證 WebView 算子相容性與判定一致性，APK 保留 FP32。",
    encoding="utf8",
)
