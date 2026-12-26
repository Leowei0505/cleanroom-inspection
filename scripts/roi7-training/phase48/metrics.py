from pathlib import Path
import json, re, csv, numpy as np, sys

d = Path.home() / "Desktop"
root = d / "ROI7_48"
truth = {}
for row in list(
    csv.reader((d / "第四階段_4.1-4.3_ROI7檢查/ROI.csv").open(encoding="utf-8-sig"))
)[1:]:
    truth.setdefault(row[0], {})[int(row[1][:2])] = row[3]
name = sys.argv[1]
lines = (root / (name + ".txt")).read_text(encoding="utf-8-sig")
rows = []
for k, t, p in re.findall(r"(\d{8}-\d{6}) 裝置判定耗時 (\d+) ms .*?(\[.*?\])", lines):
    pred = json.loads(p)
    assert len(pred) == 8
    expected = [truth[k][i] for i in range(1, 8)]
    rows.append([k, int(t), *pred, sum(a != b for a, b in zip(pred[1:], expected))])
if name == "android":
    assert len(rows) == len(set(r[0] for r in rows)) == 136
with (root / (name + ".csv")).open("w", encoding="utf-8-sig", newline="") as f:
    csv.writer(f).writerows(
        [
            [
                "照片",
                "毫秒",
                "整張",
                "帽",
                "口罩",
                "衣",
                "右手",
                "左手",
                "右鞋",
                "左鞋",
                "不符框數",
            ],
            *rows,
        ]
    )
t = np.array([r[1] for r in rows])
msg = f"共 {len(t)} 張，首張 {t[0]} ms，平均 {t.mean():.1f} ms，P95 {np.percentile(t,95):.1f} ms，最大 {max(t)} ms，2 秒內 {sum(t<=2000)} 張。七項與標籤不符 {sum(r[-1] for r in rows)} 框。"
print(msg)
(root / ("4.8.7-" + name + ".md")).write_text(
    msg
    + "\n\nAndroid API 37 唯讀模擬器，飛航模式，使用 APK 相簿輸入。由前端影像就緒至七項結果，含定位、裁切與分類，不含開啟 App、選取模式後預載、相機存檔、解碼及畫面繪製。",
    encoding="utf8",
)
