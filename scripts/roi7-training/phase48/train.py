import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "phase47all"))
from model import *

D = d / "ROI7_48"


def report(n, s):
    (D / (n + ".md")).write_text("# " + n + "\n\n" + s + "\n", encoding="utf8")


sources = list(csv.reader(open(D / "sources.csv", encoding="utf-8-sig")))
report(
    "4.8.1",
    "Google Open Images validation 共取得 %d 張可解碼裁切。來源、作者、CC BY 2.0、正規化範圍見 sources.csv。頭部取上段、臉取下段。公開圖只用於缺少指定裝備的代理測試。"
    % len(sources),
)
pick = [
    [
        3,
        4,
        7,
        8,
        9,
        10,
        11,
        12,
        14,
        15,
        17,
        18,
        20,
        22,
        23,
        24,
        25,
        26,
        27,
        28,
        30,
        32,
        33,
        36,
        37,
        39,
    ],
    [
        2,
        4,
        5,
        6,
        7,
        8,
        9,
        11,
        13,
        14,
        17,
        18,
        19,
        21,
        24,
        25,
        26,
        27,
        29,
        30,
        31,
        33,
        35,
        36,
        38,
    ],
    [0, 1, 2, 4, 7, 9, 10, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25],
    [0, 3, 4, 5, 7, 10, 12, 17, 18, 20, 21, 25, 26, 27, 28, 32, 33, 34, 35, 36, 38],
    [
        0,
        1,
        2,
        3,
        4,
        6,
        7,
        9,
        10,
        12,
        13,
        15,
        16,
        17,
        18,
        19,
        21,
        22,
        23,
        24,
        26,
        28,
        30,
        31,
        32,
        34,
        36,
        37,
        39,
    ],
]
byname = {r[0]: r for r in sources}
ext = []
authors = {}
seen = set()
for i, a in enumerate(pick):
    for n in a:
        f = f"{i}-{n}.png"
        r = byname[f]
        h = hashlib.sha256((D / f).read_bytes()).digest()
        if h in seen:
            continue
        seen.add(h)
        g = authors.setdefault(r[4], len(authors) % 5)
        ext.append((f, i, g))
csv.writer(open(D / "split.csv", "w", encoding="utf-8-sig", newline="")).writerows(ext)
report(
    "4.8.2",
    f"目視排除遮擋、錯標與難辨識例，依檔案去重，依作者分五折。共 {len(ext)} 張，頭、臉、衣、手、鞋 {Counter(i for _,i,_ in ext)}。手腳共用模型，不假設外部左右側別。",
)
est = {(k, int(f[:2]) - 1): s == "推估" for k, f, _, _, s, *_ in rows}
ids = sorted(files)
types = [0, 1, 2, 3, 3, 4, 4]
x = [rgb(files[z]) for z in ids] + [rgb(D / f) for f, _, _ in ext]
base = np.load(out / "heads.npz")


def embed(name, modes):
    network = (
        net
        if name == "small"
        else tv.models.efficientnet_b0(weights="IMAGENET1K_V1").features
    )
    network.eval().cuda()

    def batch(images):
        t = (
            torch.tensor(
                np.stack([cv2.resize(u, (160, 160)) for u in images]), device="cuda"
            )
            .permute(0, 3, 1, 2)
            .float()
            / 255
        )
        t = (
            t - t.new_tensor([0.485, 0.456, 0.406])[None, :, None, None]
        ) / t.new_tensor([0.229, 0.224, 0.225])[None, :, None, None]
        if name == "small":
            a = network[:5](t)
            b = network[5:9](a)
            c = network[9:](b)
        else:
            a = network[:3](t)
            b = network[3:5](a)
            c = network[5:](b)
        return (
            F.normalize(torch.cat([F.normalize(z.mean((2, 3))) for z in (a, b, c)], 1))
            .cpu()
            .numpy()
        )

    return np.stack(
        [
            np.concatenate(
                [
                    batch([lighting(u, m) for u in x[j : j + 48]])
                    for j in range(0, len(x), 48)
                ]
            )
            for m in modes
        ]
    )


A = embed("small", range(6))


def baseline(j, i):
    imgs = x[7 * j : 7 * j + 7] if i < 0 else [x[j]] * 7
    if i >= 0:
        imgs[2] = np.full((32, 32, 3), [193, 190, 173], dtype=np.uint8)
    return classify(
        imgs,
        base[groups[keys[j]] if i < 0 else "DEPLOY"],
        [est[keys[j], l] for l in range(7)] if i < 0 else [False] * 7,
        A[0, 7 * j : 7 * j + 7] if i < 0 else A[0, j],
    )[0]


original = np.array([baseline(j, -1) for j in range(136)]).flatten()
external = np.array(
    [
        baseline(952 + j, i if i < 4 else 5)[i if i < 4 else 5]
        for j, (_, i, _) in enumerate(ext)
    ]
)
truths = np.array([truth[z] for z in ids])


def evaluate(tag, p, e):
    counts = [int((p[i::7] == truths[i::7]).sum()) for i in range(7)]
    hits = [
        sum(e[j] == "NG" for j, (_, c, _) in enumerate(ext) if c == i) for i in range(5)
    ]
    msg = f'本地七項逐項相符 {counts}，合計 {sum(counts)}/952。公開代理 NG 各類命中 {hits}，合計 {sum(hits)}/{len(ext)}，待複核 {sum(e=="待複核")}。'
    print(tag, msg, flush=True)
    report(
        tag,
        msg
        + " 本地分類按拍攝組排除，公開資料按作者排除。基準與新增攔截器皆採同一批裁切，外部單框使用中性白平衡。",
    )
    return p, e


evaluate("4.8.3-baseline", original, external)


def run(tag, X):
    pp = original.copy()
    ee = external.copy()
    weights = []
    for i in range(5):
        pos = [
            j
            for j, (k, l) in enumerate(ids)
            if types[l] == i
            and truths[j] == "PASS"
            and all(truth[k, t] != "NG" for t in range(7))
        ]
        neg = [952 + j for j, (_, c, _) in enumerate(ext) if c == i]

        def fit(a, b):
            xx = X[:, a + b].reshape(-1, X.shape[-1])
            y = np.tile([1] * len(a) + [0] * len(b), len(X))
            return LogisticRegression(C=12, class_weight="balanced", max_iter=300).fit(
                xx, y
            )

        for g in set(groups.values()):
            test = [
                j for j, (k, l) in enumerate(ids) if types[l] == i and groups[k] == g
            ]
            clf = fit([j for j in pos if groups[ids[j][0]] != g], neg)
            for j in np.array(test)[clf.predict_proba(X[0, test])[:, 1] < 0.25]:
                pp[j] = "待複核" if est[ids[j]] else "NG"
        for g in range(5):
            test = [j for j in neg if ext[j - 952][2] == g]
            if not test:
                continue
            clf = fit(pos, [j for j in neg if j not in test])
            ee[np.array(test)[clf.predict_proba(X[0, test])[:, 1] < 0.25] - 952] = "NG"
        clf = fit(pos, neg)
        weights.append(np.r_[clf.coef_[0], clf.intercept_])
    np.save(D / (tag + ".npy"), np.array(weights)[types])
    return evaluate(tag, pp, ee)


run("4.8.3-small", A[:1])
run("4.8.4-efficientnet", embed("efficient", [0]))
p, e = run("4.8.5-aug", A)
csv.writer(open(D / "compare.csv", "w", encoding="utf-8-sig", newline="")).writerows(
    [
        ["ID", "truth", "base", "aug"],
        *zip(ids, truths, original, p),
        *zip([r[0] for r in ext], ["proxyNG"] * len(e), external, e),
    ]
)
report(
    "4.8.6",
    f'六種光照及壓縮版本同折訓練。新增錯誤 {sum((p!=truths)&(original==truths))}，代理 NG 新增攔截 {sum((e=="NG")&(external!="NG"))}。逐筆見 compare.csv。未取得外場獨立廠商標籤。',
)
