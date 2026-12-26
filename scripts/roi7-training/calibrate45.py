import csv,json,torch
from pathlib import Path
from collections import Counter
d=Path(__file__).resolve().parents[3]
base=d/'第四階段_4.4_PASS特徵庫'
hands=d/'第四階段_4.4_手套特徵比較'
out=d/'第四階段_4.5_門檻校正'
out.mkdir(exist_ok=True)
def read(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.reader(f))[1:]
def save(name,rows):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(rows)
rows=read(base/'明細.csv')
hs={(r[0],r[1]):float(r[4]) for r in read(hands/'逐框比較.csv')}
assert len(hs)==122
cfg={}
detail=[]
for cat in ['cap','mask','coverall','hand','shoe']:
    bank=torch.load(hands/'hand_local.pt' if cat=='hand' else base/(cat+'.pt'),weights_only=True)
    if cat=='hand':assert bank['feature_ids']==[6]
    records=[r for r in rows if r[2]==cat]
    groups={(r[0],r[1]):r[4] for r in records if r[5]=='參考庫' and r[3]=='PASS'}
    g=[groups[tuple(k)] for k in bank['ids']]
    assert len(g)==len(groups) and not set(g)&{r[4] for r in records if r[5]=='驗證'}
    x=bank['vectors']
    dist=(1-x@x.T).masked_fill(torch.tensor([[i==j for j in g] for i in g]),torch.inf)
    scores=dist.topk(3,largest=False).values.mean(1)
    assert torch.isfinite(scores).all()
    lo,hi=torch.quantile(scores,torch.tensor([.95,.99])).tolist()
    cfg[cat]=dict(review=lo,experimental_ng=hi if cat in ('cap','hand') else None)
    for key,name,_,truth,group,role,s in records:
        if role=='參考庫':continue
        v=None if role=='待複核' else hs[key,name] if cat=='hand' else float(s)
        pred='待複核' if v is None else 'NG' if cat in ('cap','hand') and v>hi else '待複核' if v>lo else 'PASS'
        detail.append([key,name,cat,truth,v,pred])
    print(cat,round(lo,4),round(hi,4),Counter((r[3],r[5]) for r in detail if r[2]==cat))
print([r for r in detail if r[3]=='NG'])

assert len(detail)==427
def merge(items):
    return max(items,key=['PASS','待複核','NG'].index)
def photos(data):
    result=[]
    for k in sorted(set(r[0] for r in data)):
        rr=[r for r in data if r[0]==k]
        assert len(rr)==7
        result.append([k,merge([r[3] for r in rr]),merge([r[5] for r in rr])])
    return result
allresults={}
for title,limits in [('基準',{}),('保守複核',{'hand':(.10,.1687),'cap':(.21,.234)}),('嚴格候選',{'hand':(.10,.115),'cap':(.21,.215)})]:
    current=[r[:] for r in detail]
    for r in current:
        if r[2] in limits and r[4] is not None:
            lo,hi=limits[r[2]]
            r[5]='NG' if r[4]>hi else '待複核' if r[4]>lo else 'PASS'
    p=photos(current)
    print(title,Counter((r[1],r[2]) for r in p),Counter((r[3],r[5]) for r in current if r[2]=='hand'))
    save(title+'逐框.csv',[['照片','部位','類別','標籤','異常距離','實驗判定'],*current])
    allresults[title]=p
save('逐張對照.csv',[['照片','預期含遮擋',*allresults],*[r[:2]+[v[i][2] for v in allresults.values()] for i,r in enumerate(allresults['基準'])]])
(out/'離線候選.json').write_text(json.dumps(dict(baseline=cfg,review_variant=dict(hand=[.10,.1687],cap=[.21,.234]),strict_variant=dict(hand=[.10,.115],cap=[.21,.215])),indent=2))

