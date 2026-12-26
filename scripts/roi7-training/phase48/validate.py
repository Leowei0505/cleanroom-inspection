from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "phase47all"))
from model import *

D = d / "ROI7_48"
model = np.load(out / "heads.npz")["DEPLOY"]
guard = np.load(D / "4.8.5-aug.npy")
chosen = [
    [0, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13],
    [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
    [0, 1, 2, 3, 4, 6, 7, 9, 10, 11, 12, 13, 14],
    [0, 2, 4, 8, 9, 10, 11, 14],
    [0, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14],
]
tab = []
for c, ns in enumerate(chosen):
    for n in ns:
        file = ("jackets" if c == 2 else "holdout") + f"/{c}-{n}.png"
        x = [rgb(D / file)] * 7
        x[2 if c != 2 else 1] = np.full((32, 32, 3), [193, 190, 173], dtype=np.uint8)
        v = emb(x)
        labels, _ = classify(x, model, [False] * 7, v)
        g = (guard[:, :-1] * v).sum(1) + guard[:, -1]
        for i in [[0], [1], [2], [3, 4], [5, 6]][c]:
            tab.append(
                [
                    file,
                    i + 1,
                    labels[i],
                    "NG" if g[i] < np.log(0.25 / 0.75) else labels[i],
                ]
            )
csv.writer(open(D / "holdout.csv", "w", encoding="utf-8-sig", newline="")).writerows(
    tab
)
msg = ""
for i in range(1, 8):
    a = [r for r in tab if r[1] == i]
    msg += f'{i:02} 舊 {sum(r[2]=="NG" for r in a)}/{len(a)}，新 {sum(r[3]=="NG" for r in a)}/{len(a)}\n\n'
msg += "未參與訓練的作者，獨立裁切。同一手或鞋圖測雙輸出，不視為兩個獨立樣本。未涵蓋廠商特殊違規、全身定位或場地變化。"
print(msg)
(D / "4.8.6-holdout.md").write_text(msg, encoding="utf8")
