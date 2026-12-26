from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "phase47all"))
from model import *

D = d / "ROI7_48"
guard = np.load(D / "4.8.5-aug.npy")
base = np.load(out / "heads.npz")["DEPLOY"]
est = {(k, int(f[:2]) - 1): s == "推估" for k, f, _, _, s, *_ in rows}
tab = []
for k in keys:
    ims = [rgb(files[k, i]) for i in range(7)]
    for m in range(6):
        a = [lighting(u, m) for u in ims]
        v = emb(a)
        status = [est[k, i] for i in range(7)]
        old = classify(a, base, status, v)[0]
        g = (v * guard[:, :-1]).sum(1) + guard[:, -1]
        new = [
            z if g[i] >= np.log(0.25 / 0.75) else ("待複核" if status[i] else "NG")
            for i, z in enumerate(old)
        ]
        tab.append(
            [k, m, *[sum(truth[k, i] != p[i] for i in range(7)) for p in [old, new]]]
        )
csv.writer(open(D / "lighting.csv", "w", encoding="utf-8-sig", newline="")).writerows(
    tab
)
msg = "全庫部署權重裁切重播，含訓練照片，不是獨立驗證。各場景七項全符張數（每組 136 張）\n\n"
for i, name in enumerate(["原圖", "暗光", "亮光", "暖色", "冷色", "模糊壓縮"]):
    msg += (
        name
        + "　"
        + " → ".join(
            str(sum(row[j] == 0 for row in tab if row[1] == i)) for j in [2, 3]
        )
        + "\n\n"
    )
print(msg)
(D / "4.8.5-light.md").write_text(msg, encoding="utf8")
