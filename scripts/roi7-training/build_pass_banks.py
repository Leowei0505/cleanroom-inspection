"""Build five PASS reference banks. No classifier thresholds are fitted here."""
import csv, datetime, sys, json
from pathlib import Path
import torch
from torchvision.models import mobilenet_v3_small, MobileNet_V3_Small_Weights
from PIL import Image

root, out = map(Path, sys.argv[1:])
out.mkdir(exist_ok=True)
torch.set_num_threads(4)
rows = list(csv.reader((root/'ROI.csv').open(encoding='utf-8-sig')))[1:]
assert len(rows)==952 and len(set((r[0],r[1][:2]) for r in rows))==952
times = sorted(set(r[0] for r in rows))
groups = {}
last = None
for key in times:
    now = datetime.datetime.strptime(key,'%Y%m%d-%H%M%S')
    if last is None or (now-last).total_seconds()>600:
        group = key
    groups[key] = group
    last = now
hold = {groups[r[0]] for r in rows if r[3]=='NG'}
rest = sorted(set(groups.values())-hold)
hold.update(rest[2::5])
weights = MobileNet_V3_Small_Weights.IMAGENET1K_V1
net = mobilenet_v3_small(weights=weights).eval()
net.classifier = torch.nn.Identity()
prep = weights.transforms()
labels = ['cap','mask','coverall','hand','hand','shoe','shoe']
report = []
summary = {}
for category in dict.fromkeys(labels):
    records = [r for r in rows if labels[int(r[1][:2])-1]==category]
    def load(r):
        with Image.open(root/'01_逐張七框'/r[0]/r[1]) as im:
            im = im.convert('RGB')
            side = max(im.size)
            square = Image.new('RGB',(side,side),(124,116,104))
            square.paste(im,((side-im.width)//2,(side-im.height)//2))
            return (torchvision_tensor(square)-mean)/std
    from torchvision.transforms import Compose, Resize, ToTensor
    torchvision_tensor = Compose([Resize((224,224)),ToTensor()])
    mean = torch.tensor(prep.mean)[:,None,None]
    std = torch.tensor(prep.std)[:,None,None]
    train = [i for i,r in enumerate(records) if r[3]=='PASS' and groups[r[0]] not in hold]
    test = [i for i,r in enumerate(records) if groups[r[0]] in hold and r[3]!='待複核']
    with torch.inference_mode():
        def features(indices):
            return torch.nn.functional.normalize(torch.cat([net(torch.stack([load(records[i]) for i in indices[j:j+32]])) for j in range(0,len(indices),32)]))
        bank = features(train)
        assert torch.isfinite(bank).all()
        torch.save(dict(vectors=bank,ids=[records[i][:2] for i in train],weights=str(weights)),out/(category+'.pt'))
        scores = (1-features(test)@bank.T).topk(3,largest=False).values.mean(1)
        assert torch.isfinite(scores).all()
        distances = dict(zip(test,scores.tolist()))
        for i,r in enumerate(records):
            report.append([r[0],r[1],category,r[3],groups[r[0]],'參考庫' if i in train else '驗證' if i in test else '待複核',distances.get(i,'')])
        summary[category]=[len(train),len(test),len(records)-len(train)-len(test)]
with (out/'明細.csv').open('w',encoding='utf-8-sig',newline='') as f:
    csv.writer(f).writerows([['照片','裁切','類別','標籤','拍攝組','用途','最近三筆平均餘弦距離'],*report])
(out/'counts.json').write_text(json.dumps(summary,indent=2))
print(summary,len(set(groups.values())),len(hold))
