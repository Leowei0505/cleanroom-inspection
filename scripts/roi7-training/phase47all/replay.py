import time
start=time.perf_counter()
from model import *
import math
models=dict(np.load(out/'heads.npz'))
out=out/'最終驗收'
out.mkdir(exist_ok=True)
proc=subprocess.Popen(['node',str(Path(__file__).with_name('localize.mjs'))],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf8')
def get():
    for line in proc.stdout:
        if line.startswith('RESULT '):return line[7:].strip()
    raise RuntimeError(proc.poll())
assert get()=='ready'
def run(k,path):
    t=time.perf_counter()
    proc.stdin.write(str(path)+'\n');proc.stdin.flush()
    result=json.loads(get())
    from PIL import ImageOps
    with Image.open(path) as pic:im=np.array(ImageOps.exif_transpose(pic).convert("RGB"))
    h,w=im.shape[:2]
    boxes=result['boxes']
    if len(boxes)!=7:boxes=[None]*7
    crops=[];estimated=[]
    for b in boxes:
        if not b:
            crops.append(np.zeros((32,32,3),dtype=np.uint8));estimated.append(True);continue
        x=b['x']*w;y=b['y']*h
        crops.append(im[max(0,int(y)):math.ceil(y+b['height']*h),max(0,int(x)):math.ceil(x+b['width']*w)])
        estimated.append(bool(b.get('estimated')))
    pred,extra=classify(crops,models[groups[k] if k is not None else 'DEPLOY'],estimated)
    for i,b in enumerate(boxes):
        if not b:pred[i]='待複核'
    return dict(photo=k,ms=(time.perf_counter()-t)*1000,pred=pred,extra=extra,boxes=boxes,pose=result.get('pose'))
if sys.argv[1]=='--local':
    try:
        for file in sys.argv[2:]:
            record=run(None,Path(file).resolve())
            record['photo']=Path(file).name
            record['decision']=max(record['pred'],key=['PASS','待複核','NG'].index)
            if not record['pose'] and record['decision']=='PASS':record['decision']='待複核'
            print(json.dumps(record,ensure_ascii=False),flush=True)
    finally:
        proc.stdin.close();proc.wait(timeout=15)
    sys.exit()
name=sys.argv[1]
try:
    with (out/(name+'.jsonl')).open('x',encoding='utf8') as f:
        for index,k in enumerate(keys):
            path=src/(k+'.jpg')
            if len(sys.argv)>2:
                from PIL import ImageOps
                with Image.open(path) as img: sample=lighting(np.array(ImageOps.exif_transpose(img).convert('RGB')),(index%5+1) if sys.argv[2]=='mix' else int(sys.argv[2]))
                path=out/(name+'_test.jpg')
                Image.fromarray(sample).save(path,quality=94)
            row=run(k,path)
            if len(sys.argv)>2:row['variation']=index%5+1 if sys.argv[2]=='mix' else int(sys.argv[2])
            if k==keys[0]:row['cold']=(time.perf_counter()-start)*1000
            print(json.dumps(row,ensure_ascii=False),file=f,flush=True)
            if k==keys[0]:print(row['ms'],row['pred'],flush=True)
finally:
    proc.stdin.close();proc.wait(timeout=15)


