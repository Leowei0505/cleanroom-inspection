from pathlib import Path
import csv,json,hashlib,numpy as np
from collections import Counter
home=Path.home()/'Desktop'
d=home/'ROI7_全七項驗收'/'最終驗收'
def read(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.reader(f))[1:]
def write(fn,head,rows):
    with (d/fn).open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows([head.split(),*rows])
truth={(r[0],int(r[1][:2])-1):r[3] for r in read(home/'第四階段_4.1-4.3_ROI7檢查'/'ROI.csv')}
labels={r[0]:r[1:6] for r in read(home/'第四階段_4.1-4.3_ROI7檢查'/'照片判讀.csv')}
assert len(truth)==952 and len(labels)==136
def merge(x):return max(x,key=['PASS','待複核','NG'].index)
names=['頭套','口罩','無塵衣','右手套','左手套','右鞋套','左鞋套','整張']
stats=[];times=[];mistakes=[];per=[]
for name in ['原圖全流程','混合環境全流程','裁切基線','偏暗','暖光','冷光','模糊壓縮','過曝','低解析']:
    if name.endswith('全流程'):
        rows=list(map(json.loads,(d/(name+'.jsonl')).read_text(encoding='utf8').splitlines()))
        a={r['photo']:r for r in rows}
        ms=np.array([r['ms'] for r in rows])
        times.append([name,round(ms.mean(),1),round(np.percentile(ms,95),1),round(ms.max(),1),sum(ms<2000),round(rows[0]['cold'],1)])
    else:a=json.loads((d/(name+'.json')).read_text(encoding='utf8'))
    assert set(a)==set(labels)
    tbl=[Counter() for _ in names]
    for k,r in a.items():
        target=[truth[k,i] for i in range(7)]
        pred=r['pred']
        assert len(pred)==7
        mode=['原圖','暗光','增亮','暖光','冷光','壓縮'][r.get('variation',0)] if 'boxes' in r else name
        if 'boxes' in r:per.append([name,mode,k,merge(labels[k]),merge(target),merge(pred),round(r['ms'],1),*pred])
        for j,(y,z) in enumerate(zip(target+[merge(target)],pred+[merge(pred)])):
            tbl[j][y,z]+=1
            if y!=z:mistakes.append([name,mode,k,names[j],y,z])
    for j,c in enumerate(tbl):
        stats.append([name,names[j],sum(v for (y,z),v in c.items() if y==z),*[c[y,z] for y in ('PASS','NG','待複核') for z in ('PASS','NG','待複核')]])
    print(name,[x[2] for x in stats[-8:]],stats[-1][3:])
write('各環境與七項結果.csv','測試 項目 相符數 合格放行 合格誤判 合格複核 違規漏放 違規攔截 違規複核 遮擋放行 遮擋誤拒 遮擋複核',stats)
write('端到端時間.csv','測試 平均ms P95ms 最慢ms 低於兩秒張數 含啟動首張ms',times)
write('原圖及混合逐張.csv','測試 條件 照片 廠商判讀 含遮擋規則 系統 耗時ms 頭套 口罩 無塵衣 右手套 左手套 右鞋套 左鞋套',per)
write('未相符明細.csv','測試 條件 照片 項目 目標 實際',mistakes)
for title in [times[0][0],times[1][0]]:
    print(title,Counter((r[3],r[5]) for r in per if r[0]==title))
    print([m for m in mistakes if m[0]==title][:18])
print(times)
