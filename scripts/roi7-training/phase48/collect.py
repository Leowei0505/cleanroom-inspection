from pathlib import Path
import csv, requests, concurrent.futures, os, random
from PIL import Image
from io import BytesIO

target = Path.home() / "Desktop/ROI7_48"
target.mkdir(exist_ok=True)
os.chdir(target)
import sys

mode = sys.argv[1] if len(sys.argv) > 1 else "train"
assert mode in ["train", "holdout", "jackets"]
base = Path.cwd()
excluded = set()
if mode != "train":
    excluded = {r[4] for r in csv.reader(open("sources.csv", encoding="utf-8-sig"))}
    Path(mode).mkdir(exist_ok=True)
    os.chdir(mode)


def get(k, v):
    k = base / k
    if not Path(k).exists():
        r = requests.get("https://storage.googleapis.com/openimages/" + v, timeout=60)
        r.raise_for_status()
        Path(k).write_bytes(r.content)
    return csv.reader(open(k, encoding="utf8"))


meta = {
    r[0]: r
    for r in get("meta", "2018_04/validation/validation-images-with-rotation.csv")
    if "by/2.0" in r[4] and r[5] not in excluded
}
cats = ["/m/04hgtk", "/m/0dzct", "/m/01n4qj", "/m/0k65p", "/m/09j5n"]
rows = list(get("box", "v5/validation-annotations-bbox.csv"))[1:]
random.Random(48 if mode == "train" else 49).shuffle(rows)
jobs = []
used = set()
for i, c in enumerate(cats):
    if mode == "jackets":
        if i != 2:
            continue
        c = "/m/032b3c"
    n = 0
    for r in rows:
        k = r[0]
        if k not in meta or k in used or r[2] != c or "1" in r[8:]:
            continue
        x, X, y, Y = map(float, r[4:8])
        if min(X - x, Y - y) < 0.08:
            continue
        used.add(k)
        jobs.append((i, n, k, x, X, y, Y))
        n += 1
        if n == (40 if mode == "train" else 15):
            break


def crop(t):
    i, n, k, x, X, y, Y = t
    try:
        p = Path(f"{i}-{n}.png")
        if i == 0:
            Y = y + 0.57 * (Y - y)
        if i == 1:
            y += 0.38 * (Y - y)
        if not p.exists():
            a = requests.get(
                "https://open-images-dataset.s3.amazonaws.com/validation/" + k + ".jpg",
                timeout=14,
            )
            a.raise_for_status()
            im = Image.open(BytesIO(a.content)).convert("RGB")
            w, h = im.size
            im.crop((x * w, y * h, X * w, Y * h)).save(p)
        Image.open(p).verify()
        return [p.name, k, *meta[k][3:8], x, X, y, Y]
    except Exception:
        return None


with concurrent.futures.ThreadPoolExecutor(8) as e:
    data = list(filter(None, e.map(crop, jobs)))
csv.writer(open("sources.csv", "w", encoding="utf-8-sig", newline="")).writerows(data)
print(len(data))
sheet = Image.new("RGB", (800, 1600))
for f, *_ in data:
    i, n = map(int, f[:-4].split("-"))
    sheet.paste(Image.open(f).resize((78, 78)), (n % 10 * 80, (4 * i + n // 10) * 80))
sheet.save("audit.jpg")

