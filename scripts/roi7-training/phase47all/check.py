from model import *
out0=out
import model
models=dict(np.load(out/'heads.npz'))
old=json.loads((d/'ROI7_462'/'4553'/'結果.json').read_text(encoding='utf8'))
out=out0/'最終驗收'
model.out=out
out.mkdir(exist_ok=True)
def aggregate(x):return max(x,key=['PASS','待複核','NG'].index)
def metrics(name,a):
    assert len(a)==136 and set(a)==set(keys)
    flat=[];tab=[];issues=[]
    for k,row in a.items():
        lab=[truth[k,i] for i in range(7)]
        for i,(y,p) in enumerate(zip(lab,row['pred'])):
            flat.append([k,groups[k],i+1,y,p,*row['extra'][i]])
            if y!=p:issues.append(f"{k}　{i+1:02}　{y} → {p}")
    for i in range(8):
        pairs=[(truth[k,i],row['pred'][i]) if i<7 else (aggregate([truth[k,j] for j in range(7)]),aggregate(row['pred'])) for k,row in a.items()]
        counts=Counter(pairs)
        tab.append([name,str(i+1) if i<7 else '整張',sum(p==y for y,p in pairs),*[counts[y,p] for y in ('PASS','NG','待複核') for p in ('PASS','NG','待複核')]])
    write(name+'明細.csv','照片 組別 ROI 標籤 結果 區域分類分數 藍色比例 結構攔截',flat)
    ms=np.array([r['ms'] for r in a.values()])
    title='原圖讀檔至判定，含瀏覽器定位' if 'boxes' in next(iter(a.values())) else '既有裁切的合成擾動，僅測分類'
    rep=f'# {name}　{title}\n\n'
    rep+='七項依序相符張數 '+str([r[2] for r in tab[:7]])+'。整張按裁切標籤彙總，NG 優先，其次待複核。相符 '+str(tab[-1][2])+'/136。\n\n'
    rep+=f'平均 {ms.mean():.1f} ms，P95 {np.percentile(ms,95):.1f} ms，最高 {ms.max():.1f} ms。低於兩秒 {sum(ms<2000)}/136。含啟動首張 {a[keys[0]].get("cold","未測")} ms。\n\n'
    rep+='頭套與兩手僅同一張違規樣本，其他四項無廠商 NG。合成擾動未改變拍攝場地。\n\n## 不符項目\n\n'+'\n\n'.join(issues)
    (out/(name+'實驗報告.md')).write_text(rep,encoding='utf8')
    print(name,[r[2] for r in tab],tab[-1][3:],a[keys[37]]['pred'],ms.max(),flush=True)
    return tab
def stress(m,u):
    if m==0:return u
    if m==1:return cv2.convertScaleAbs(u,alpha=.76,beta=4)
    if m==2:return cv2.transform(u,np.diag(np.float32([1.15,1,.80])))
    if m==3:return cv2.transform(u,np.diag(np.float32([.82,1,1.17])))
    if m==4:return cv2.imdecode(cv2.imencode('.jpg',cv2.GaussianBlur(u,(3,3),1),[1,40])[1],1)
    if m==5:return cv2.convertScaleAbs(u,alpha=1.13,beta=8)
    return cv2.resize(u,None,fx=.55,fy=.55,interpolation=cv2.INTER_AREA)
if __name__=='__main__':
    tab=[]
    for m,n in enumerate(['裁切基線','偏暗','暖光','冷光','模糊壓縮','過曝','低解析']):
        p=out/(n+'.json')
        if p.exists():a=json.loads(p.read_text(encoding='utf8'))
        else:
            a={}
            for k in keys:
                t=time.perf_counter()
                images=[stress(m,rgb(files[k,i])) for i in range(7)]
                pred,extra=classify(images,models[groups[k]],['推估' in files[k,i].name for i in range(7)])
                a[k]=dict(pred=pred,extra=extra,ms=(time.perf_counter()-t)*1000)
            p.write_text(json.dumps(a),encoding='utf8')
        tab.extend(metrics(n,a))
    for p in out.glob('*.jsonl'):
        a={r['photo']:r for r in map(json.loads,p.read_text(encoding='utf8').splitlines())}
        if len(a)==136:
            v=metrics(p.stem,a)
            if p.stem!='full1':tab.extend(v)
    write('七項比較.csv','環境 部位 相符 合格放行 合格誤判 合格複核 違規漏放 違規攔截 違規複核 遮擋放行 遮擋誤拒 遮擋複核',tab)
