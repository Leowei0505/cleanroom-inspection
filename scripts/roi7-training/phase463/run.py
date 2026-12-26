"""Run from repo root after 4622. All crops and reports stay on the desktop."""
import csv,json,hashlib,time
from pathlib import Path
import torch, torchvision as tv, numpy as np, torch.nn.functional as F
from PIL import Image
from sklearn.linear_model import LogisticRegression
from collections import Counter
d=Path.home()/'Desktop'
out=d/'ROI7_463'
out.mkdir(exist_ok=True)
root=d/'第四階段_4.1-4.3_ROI7檢查'
def read(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.reader(f))[1:]
def write(p,header,rows):
    with p.open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows([header.split(),*rows])
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
files=[root/'ROI.csv',d/'第四階段_4.4_PASS特徵庫'/'明細.csv',d/'ROI7_4622'/'結構分數.csv',d/'ROI7_4622'/'逐張比較.csv',d/'ROI7_462'/'4553'/'結果.json',d/'ROI7_4621'/'Hand_male_both_sides.jpg']
roi,detail,structure,prev=map(read,files[:4])
base=json.loads(files[4].read_text(encoding='utf8'))
truth={r[0]:r[1] for r in prev}
old={r[0]:r[4] for r in prev}
keys=sorted(truth)
groups={r[0]:r[4] for r in detail}
paths={(r[0],int(r[1][:2])):root/'01_逐張七框'/r[0]/r[1] for r in roi}
shape={(r[0],int(r[1])):list(map(float,r[7:11])) for r in structure}
prior={(r[0],int(r[1])):r[5] for r in structure}
labels={(r[0],int(r[1][:2])):r[3] for r in roi}
assert len(paths)==952 and len(keys)==136 and len(set(groups.values()))==25
datahash=hashlib.sha256(''.join(map(digest,files+list(paths.values()))).encode()).hexdigest()
plans={'A':('手套跨組分類',False,False),'B':('手套結構複查',True,False),'C':('七框跨組校正',True,True)}
# Each signature includes code, data, and method. Completed runs remain immutable.
sig=hashlib.sha256((datahash+digest(Path(__file__))).encode()).hexdigest()[:12]
run=out/sig
run.mkdir(exist_ok=True)
history=[p.read_text(encoding='utf8') for p in out.glob('*/*實驗報告.md')]
print('prior reports',len(history),sig,flush=True)
if all((run/(n+'實驗報告.md')).exists() for n in plans) and (run/'總表.csv').exists():quit()
torch.set_num_threads(4)
torch.set_grad_enabled(False)
net=tv.models.mobilenet_v3_small(weights='IMAGENET1K_V1').features.eval()
tf=tv.transforms.Compose([tv.transforms.Resize((224,224)),tv.transforms.ToTensor(),tv.transforms.Normalize([.485,.456,.406],[.229,.224,.225])])
def load(p):
    with Image.open(p) as im:return tf(im.convert('RGB'))
def feat(x):
    a=net[:5](x)
    b=net[5:9](a)
    c=net[9:](b)
    return F.normalize(torch.cat([F.normalize(u.mean((2,3))) for u in (a,b,c)],1))
order=[(k,i) for k in keys for i in range(1,8)]
ext=Image.open(files[5]).convert('RGB')
w,h=ext.size
x=torch.stack([load(paths[z]) for z in order]+[tf(ext.crop((a,0,b,h))) for a,b in [(0,w//2),(w//2,w)]])
v=torch.cat([feat(t) for t in x.split(32)]).numpy()
dist=np.maximum(0,1-v@v.T)
idx={z:i for i,z in enumerate(order)}
group=np.array([groups[k] for k,i in order])
hold=sorted(set(group))
# Train binary auxiliary detector on accepted hands vs other-group footwear and external bare hands.
def evaluate(guard,allparts):
    pred={k:[base[k]['predictionByRoi'][str(i)] for i in range(1,8)] for k in keys}
    audit=[]
    for g in hold:
        train=[j for j,z in enumerate(order) if group[j]!=g and truth[z[0]]=='PASS' and labels[z]=='PASS']
        test=np.where(group==g)[0]
        assert not set(group[train]) & set(group[test])
        hand=[j for j in train if order[j][1] in (4,5)]
        shoe=[j for j in train if order[j][1] in (6,7)]
        neg=shoe+[952,953]
        clf=LogisticRegression(C=20,max_iter=500,random_state=1).fit(v[hand+neg],[1]*len(hand)+[0]*len(neg))
        query=[j for j in test if order[j][1] in (4,5)]
        for j,prob in zip(query,clf.predict_proba(v[query])[:,1]):
            k,i=order[j]
            area,solid,gap,edge=shape[k,i]
            p='PASS' if prob>=.5 else 'NG'
            if guard and area>=.2 and solid>=.85 and gap<=.15 and edge>=.2:p='NG'
            if not base[k]['directRoi'][str(i)]:p='待複核'
            pred[k][i-1]=p
            audit.append([k,i,g,len(hand),prob,.5,p])
        if not allparts:continue
        for parts in [(1,),(2,),(3,),(6,7)]:
            pool=np.array([j for j in train if order[j][1] in parts])
            mat=dist[np.ix_(pool,pool)].copy()
            mat[group[pool,None]==group[pool][None,:]]=np.inf
            cal=np.partition(mat,2,axis=1)[:,:3].mean(1)
            limit=np.quantile(cal,.99)*1.1
            for j in test:
                k,i=order[j]
                if i not in parts:continue
                val=np.partition(dist[j,pool],2)[:3].mean()
                p='PASS' if val<=limit else '待複核'
                if i==1 and pred[k][0]=='NG' and val>limit:p='NG'
                if i>=6 and base[k]['shoeBlueRatio'][str(i)]<.10:p='待複核'
                pred[k][i-1]=p
                audit.append([k,i,g,len(pool),val,limit,p])
    return pred,audit
def merge(v):return max(v,key=['PASS','待複核','NG'].index)
stats=[]
for n,(title,guard,allparts) in plans.items():
    report=run/(n+'實驗報告.md')
    if report.exists():
        stats.append(json.loads((run/(n+'.json')).read_text()))
        continue
    pred,audit=evaluate(guard,allparts)
    write(run/(n+'折內分數.csv'),'照片 ROI 排除組 參考數 分數 門檻 判定',audit)
    rows=[[k,truth[k],old[k],merge(pred[k]),*pred[k],groups[k]] for k in keys]
    write(run/(n+'逐張.csv'),'照片 人工 舊版 本版 頭套 口罩 衣服 右手 左手 右鞋 左鞋 排除組',rows)
    hp=Counter((labels[k,i],pred[k][i-1]) for k in keys for i in [4,5])
    ph=Counter((r[1],r[3]) for r in rows)
    stat=[n,ph['PASS','PASS'],ph['PASS','NG'],ph['PASS','待複核'],ph['NG','NG'],hp['PASS','NG'],hp['PASS','待複核'],hp['NG','NG'],sum(r[2]=='PASS' and r[3]!='PASS' for r in rows)]
    stats.append(stat)
    (run/(n+'.json')).write_text(json.dumps(stat))
    bad=[f"{k}　人工 {y}，輸出 {p}，"+'、'.join(f'{i:02d} {u}' for i,u in enumerate(pred[k],1) if u!='PASS') for k,y,_,p,*_ in rows if y!=p]
    misses=[f'{k} ROI{i} {pred[k][i-1]}' for k,i in labels if labels[k,i]=='NG' and pred[k][i-1]!='NG']
    ok=stat[7]==2 and stat[4]==1 and stat[1]+stat[4]>=123
    report.write_text(f"""# {n} {title}

資料與程式識別碼 {sig}。每張排除所屬拍攝組，25 組交叉驗證。MobileNetV3 Small 三層特徵，邏輯迴歸 C=20，合格手套對鞋套替代負例及同一張外部裸手圖的兩面，門檻 0.5。推估手套保留複核。
結構補強 {guard}。啟用時面積至少 20%、凸包比至少 85%、分段比例至多 15%、內部邊緣至少 20% 時追加攔截。參數參考已知錯例，不能視為盲測。
其他部位重新校正 {allparts}。啟用時用訓練組內跨組三近鄰距離第 99 百分位乘 1.1，鞋套藍色不足 10% 保持複核。未啟用時沿用先前判定。

合格照片放行 {stat[1]}，誤判 {stat[2]}，複核 {stat[3]}。真正 NG 攔下 {stat[4]}/1。合格手套誤判 {stat[5]}，複核 {stat[6]}，違規手套攔下 {stat[7]}/2。原放行轉異常 {stat[8]}。
符合本批 90% 且攔下兩手與整張的條件 {ok}。兩手同源，不能推估其他違規。未測 Android。
單項 NG 未攔下 {'、'.join(misses) or '無'}。鞋套與手套可能混淆，請查折內分數及結構條件，切勿依單張結果放寬門檻。

## 逐張差異及觸發部位

"""+'\n\n'.join(bad),encoding='utf8')
    print(stat,misses,flush=True)
write(run/'總表.csv','方案 合格放行 誤判 複核 NG攔截 手套誤判 手套複核 違規手套攔截 新退化',stats)
