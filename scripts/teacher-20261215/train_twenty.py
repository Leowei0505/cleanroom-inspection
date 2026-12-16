"""Offline candidates only. Keep the supplied capture splits intact."""
from pathlib import Path
import csv, json
from collections import Counter
import numpy as np
import onnxruntime as ort
from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid, tally

root=Path.home()/'Desktop/無塵一新版本/原始PPT-20區裁切覆核'
out=root/'候選模型-v1'
out.mkdir(exist_ok=True)
with (root/'裁切索引.csv').open(encoding='utf-8-sig') as f:
    rows=list(csv.DictReader(f))
assert len(rows)==2720
groups={}
regions={}
for r in rows:
    g=r['群組']
    assert groups.setdefault(g,r['分組'])==r['分組']
    k=r['區域'][:2]
    regions.setdefault(k,{})
    if r['局部分類'] in ('合格','NG'):
        assert r['原判']==r['局部分類']
        regions[k][r['照片']]=r
opts=ort.SessionOptions()
opts.intra_op_num_threads=2
session=ort.InferenceSession(str(FEATURE_MODEL),sess_options=opts,providers=['CPUExecutionProvider'])
vectors={}
report={}
results=[['區域','頁碼','原圖','群組','局部分類','預測','合格分數','門檻','一致']]
for k,data in sorted(regions.items()):
    counts=Counter((r['分組'],r['局部分類']) for r in data.values())
    report[k]={'counts':{'/'.join(pair):count for pair,count in counts.items()}}
    if not all(counts[s,c] for s in ('train','validation','test') for c in ('合格','NG')):
        report[k]['status']='缺少分組內的合格或NG樣本'
        continue
    vectors[k]={n:embedding(session,root/r['路徑']) for n,r in data.items()}
assert regions['05'].keys()==regions['06'].keys()
vectors['05+06']={n:np.concatenate([vectors[k][n] for k in ('05','06')])/np.sqrt(2) for n in vectors['05']}
for k,v in vectors.items():
    data=[regions[k[:2]][n] for n in v]
    x=np.stack(list(v.values())).astype(float)
    y=np.array([int(r['局部分類']=='合格') for r in data])
    tr,va,te=[np.array([r['分組']==s for r in data]) for s in ('train','validation','test')]
    p=fit(x[tr],y[tr],.001,np.zeros(x.shape[1]+1))
    scores=sigmoid(x@p[:-1]+p[-1])
    def objective(t):
        ok=scores[va]>=t
        passed=y[va]==1
        return (round(ok[passed].mean()+(~ok[~passed]).mean(),10),-ok[~passed].sum(),-abs(t-.5))
    t=float(max(np.arange(1,100)/100,key=objective))
    model=dict(region=k,features=FEATURE_MODEL.name,weights=p[:-1].tolist(),bias=float(p[-1]),threshold=t,
               fusion='concat / sqrt(2)' if '+' in k else 'single',penalty=.001)
    path=out/(k+'.json')
    path.write_text(json.dumps(model))
    check=json.loads(path.read_text())
    assert np.allclose(scores,sigmoid(x@check['weights']+check['bias']))
    report.setdefault(k,{}) .update(threshold=t,validation=tally(scores[va],y[va],t),test=tally(scores[te],y[te],t))
    print(k,t,report[k]['test'])
    for i in np.flatnonzero(te):
        r=data[i]
        pred='合格' if scores[i]>=t else 'NG'
        results.append([k,r['頁碼'],r['照片'],r['群組'],r['局部分類'],pred,scores[i],t,'是' if pred==r['局部分類'] else '否'])
(out/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
with (out/'測試明細.csv').open('w',newline='',encoding='utf-8-sig') as f:
    csv.writer(f).writerows(results)
