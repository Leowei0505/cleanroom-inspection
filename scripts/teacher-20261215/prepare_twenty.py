"""Prepare review-only crops from the original PPT and the local source photos."""
import hashlib, csv, json
from pathlib import Path
from collections import Counter
from PIL import Image, ImageOps, ImageDraw
from recrop_original_ppt import ROOT, PPT, ITEMS, Presentation, re, datetime, np

out = ROOT/'原始PPT-20區裁切覆核'
out.mkdir(exist_ok=True)
if (out/'裁切').exists(): raise FileExistsError('請先移出舊裁切，避免混用')
manifest = json.loads((Path.home()/'Downloads/cleanroom-2026-12-15-labeled-split/manifest.json').read_text('utf8'))
records = {r['photo']:r for r in manifest['photos']}
labels = {}
for i,slide in enumerate(Presentation(PPT).slides,1):
    t = [s.text.strip() for s in slide.shapes if s.has_text_frame and s.text.strip()]
    assert t[3]=='照片判讀' and len(t)==27
    name = datetime.strptime(' '.join(t[1].split()),'%Y/%m/%d %H:%M:%S').strftime('%Y%m%d-%H%M%S.jpg')
    assert name not in labels
    items = {ITEMS[t[j]]:(t[j+1],t[j+3]) for j in range(5,25,4)}
    assert len(items)==5 and all(x[0] in ('合格','NG') for x in items.values())
    labels[name]=(i,items)
assert set(labels)==set(records) and len(labels)==136
def save(name,rows):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f)
        writer.writerows(rows)
save('原始判讀.csv',[['頁碼','照片','項目','照片判讀','說明','拍攝群組','分組','舊人物框數']]+[
    [i,n,k,*items[v],records[n]['captureGroup'],records[n]['split'],records[n]['personCount']]
    for n,(i,items) in labels.items() for k,v in ITEMS.items()])
if not (out/'pose.json').exists():
    from export_regions import vision, python, mp, ROOT as project
    opts=vision.PoseLandmarkerOptions(base_options=python.BaseOptions(model_asset_path=str(project/'public/models/pose_landmarker_lite.task')),num_poses=4)
    poses={}
    with vision.PoseLandmarker.create_from_options(opts) as d:
        for n in labels:
            im=ImageOps.exif_transpose(Image.open(ROOT/'原始照片'/n)).convert('RGB')
            im.thumbnail((1024,1024))
            poses[n]=[[[k.x,k.y,k.visibility] for k in p] for p in d.detect(mp.Image(image_format=mp.ImageFormat.SRGB,data=np.asarray(im))).pose_landmarks]
    (out/'pose.json').write_text(json.dumps(poses))
poses=json.loads((out/'pose.json').read_text())
rows=[]
for n,(i,items) in labels.items():
    f=ROOT/'原始照片'/n
    rec=records[n]
    assert hashlib.sha256(f.read_bytes()).hexdigest()==rec['sha256']
    im=ImageOps.exif_transpose(Image.open(f)).convert('RGB')
    w,h=im.size
    assert len(poses[n])==1,n
    p=np.array(poses[n][0])*[w,h,1]
    xy=p[:,:2]
    def add(num,title,key,ids,center,width,height,tag):
        x,y=center
        box=[round(x-width/2),round(y-height/2),round(x+width/2),round(y+height/2)]
        b=[max(0,box[0]),max(0,box[1]),min(w,box[2]),min(h,box[3])]
        assert min(b[2]-b[0],b[3]-b[1])>=8,(n,title,b)
        label,note=items[key]
        issues=[]
        if rec['personCount']!=1: issues.append('舊紀錄多人框')
        if min(p[ids,2])<.5: issues.append('定位信心不足')
        if box!=b: issues.append('邊界截斷')
        if 11<=num<=16 and (bent or p[15+j,2]<.8): issues.append('手部位置需覆核')
        if not tag: issues.append('缺少局部標註')
        folder=f'{num:02d}_{title}'
        for sub in ['合格','NG','待確認']:
            (out/'裁切'/folder/sub).mkdir(exist_ok=True,parents=True)
        sub='待確認' if issues else tag
        file=out/'裁切'/folder/sub/f'{i:03d}_{f.name}'
        im.crop(b).save(file,quality=96)
        rows.append([i,n,folder,label,note,sub,'、'.join(issues),*b,rec['captureGroup'],rec['split'],str(file.relative_to(out))])
    eyes=(xy[2]+xy[5])/2
    e=max(12,abs(xy[2,0]-xy[5,0]))
    s=(xy[11]+xy[12])/2
    hip=(xy[23]+xy[24])/2
    span=np.linalg.norm(xy[11]-xy[12])
    e=np.clip(e,.14*span,.32*span)
    H,N=items['hood']
    good='合格' if H=='合格' else None
    add(1,'帽體','hood',[2,5],eyes-[0,.77*e],3.55*e,3.45*e,good)
    add(2,'額頭帽緣','hood',[2,5],eyes-[0,.73*e],2.85*e,1.86*e,'NG' if '前額' in N else good)
    for j,a in enumerate([7,8]):
        add(3+j,['左耳側','右耳側'][j],'hood',[a,2,5],xy[a]+[0,.23*e],1.1*e,2.06*e,good)
    depth=max(xy[0,1]-eyes[1],e*.49)
    for j,(dy,ww,hh) in enumerate([(.60,2.55,3.55),(-.32,2.24,1.94)]):
        add(5+j,['完整口罩','鼻樑與口罩上緣'][j],'mask',[0,2,5],[eyes[0],xy[0,1]+dy*depth],ww*e,hh*depth,items['mask'][0])
    G,N=items['suit']
    ok='合格' if G=='合格' else None
    add(7,'衣型','suit',[11,12,23,24],s+.48*(hip-s),1.42*span,1.55*(hip[1]-s[1]),None)
    add(8,'領口','suit',[11,12],s+[0,.015*span],.85*span,.56*span,'NG' if '領口敞開' in N else ok)
    for j,t in enumerate([.29,.82]):
        add(9+j,['胸前衣襟','腰腹衣襟'][j],'suit',[11,12,23,24],s+t*(hip-s),.56*span,.72*(hip[1]-s[1]),ok)
    for j,side in enumerate('左右'):
        wrist=xy[15+j]
        fore=xy[13+j]-wrist
        bent=fore[1]>-.20*span
        if bent:
            wrist=wrist.copy()
            wrist[1]=max(wrist[1],xy[13+j,1]+.20*span)
        elif p[15+j,2]<.8:
            wrist=wrist+[0,.14*span]
        tips=xy[[17+j,19+j,21+j]]
        palm=tips.mean(axis=0) if not bent else wrist.copy()
        if fore[1] > 0 and palm[1]>wrist[1]: palm[1]+=.17*span
        size=max(.93*span if bent or p[15+j,2]<.8 else .73*span,1.95*np.linalg.norm(tips-wrist,axis=1).max())
        G,N=items['gloves']
        add(11+j,side+'手掌','gloves',[15+j,17+j,19+j],palm,size,size,G if G=='合格' or '雙手套著袋' in N else None)
        for k,(offset,scale) in enumerate([(-.10,.56),(.01,.71)]):
            add(13+j+2*k,side+['手腕','袖口連接處'][k],'gloves',[13+j,15+j],wrist+offset*fore,(scale+.15)*span,(scale+.15)*span,None)
        ankle=xy[27+j]
        toe=xy[31+j]
        shoe=xy[[27+j,29+j,31+j]]
        G,N=items['shoes']
        add(17+j,side+'鞋面','shoes',[27+j,29+j,31+j],(shoe.min(0)+shoe.max(0))/2,
            max(.46*span,np.ptp(shoe[:,0])+.26*span),max(.72*span,np.ptp(shoe[:,1])+.24*span),
            G if G=='合格' or ('畫面右側' in N and ankle[0]>xy[28-j,0]) else None)
        add(19+j,side+'鞋套開口','shoes',[27+j,31+j],ankle+.43*(toe-ankle),.53*span,.55*span,None)
save('裁切索引.csv',[['頁碼','照片','區域','原判','原說明','局部分類','待確認原因','左','上','右','下','群組','分組','路徑']]+rows)
print(len(rows),Counter(r[5] for r in rows))
