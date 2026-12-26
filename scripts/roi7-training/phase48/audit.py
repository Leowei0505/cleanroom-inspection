from pathlib import Path
import csv, hashlib
from zipfile import ZipFile

D = Path.home() / "Desktop/ROI7_48"


def rows(p):
    return list(csv.reader((D / p).open(encoding="utf-8-sig")))


def sha(f):
    return hashlib.sha256((D / f).read_bytes()).hexdigest()


train = {r[0] for r in rows("split.csv")}
test = {r[0] for r in rows("holdout.csv")}
assert len(train) == 119 and len(test) == 57
assert not set(map(sha, train)) & set(map(sha, test))
data = []
for group in ["", "holdout/", "jackets/"]:
    for r in rows(group + "sources.csv"):
        f = group + r[0]
        if f in train or f in test:
            data.append(["train" if f in train else "test", f, sha(f), *r[1:7]])
assert len(data) == 176
for j in (3, 4, 6):
    assert not {r[j] for r in data if r[0] == "train"} & {
        r[j] for r in data if r[0] == "test"
    }
csv.writer((D / "授權來源.csv").open("w", encoding="utf-8-sig", newline="")).writerows(
    [
        [
            "用途",
            "裁切",
            "SHA256",
            "ImageID",
            "原始連結",
            "授權",
            "作者頁",
            "作者",
            "作品名",
        ],
        *data,
    ]
)
with ZipFile(D / "ROI7-4.8-debug.apk") as z:
    for f in [
        "roi7-classifier-48.onnx",
        "roi7-yolo11n-personcrop-v3.onnx",
        "person.onnx",
        "pose_landmarker_lite.task",
    ]:
        assert (
            z.read("assets/public/models/" + f)
            == (Path("../../../public/models") / f).read_bytes()
        )
print("176 sources and APK verified")
