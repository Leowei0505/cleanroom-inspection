from pathlib import Path
import csv,requests,random,concurrent.futures,io,hashlib
from PIL import Image,ImageDraw
w=Path(__file__).resolve().parent;d=w.parent/'依版本/V4.8/ROI7_48'
def read(p):return csv.reader(p.open(encoding='utf-8-sig'))
old=[r for f in d.rglob('sources.csv') for r in read(f)]
used={r[4] for r in old};meta={r[0]:r for r in read(d/'meta') if 'by/2.0' in r[4]}
a=[r for r in read(d/'box') if r[2]=='/m/09j5n' and r[0] in meta and '1' not in r[8:]]
random.Random(4971).shuffle(a);jobs=[]
for r in a:
 k=r[0];m=meta[k];x,X,y,Y=map(float,r[4:8])
 if not m[5] or m[5] in used or min(X-x,Y-y)<.05:continue
 used.add(m[5]);jobs.append((len(jobs),k,x,X,y,Y))
 if len(jobs)>=100:break
print(len(jobs))
def get(job):
 i,k,x,X,y,Y=job;p=w/f'shoes/{i}.png'
 try:
  if not p.exists():
   r=requests.get('https://open-images-dataset.s3.amazonaws.com/validation/'+k+'.jpg',timeout=12);r.raise_for_status()
   a=Image.open(io.BytesIO(r.content)).convert('RGB');u,v=a.size
   a.crop((x*u,y*v,X*u,Y*v)).save(p)
  return [i,k,*meta[k][3:8],x,X,y,Y,hashlib.sha256(p.read_bytes()).hexdigest()]
 except Exception as e:print(i,str(e)[:60])
(w/'shoes').mkdir(exist_ok=True)
with concurrent.futures.ThreadPoolExecutor(10) as pool:res=list(filter(None,pool.map(get,jobs)))
csv.writer((w/'sources.csv').open('w',encoding='utf-8-sig',newline='')).writerows(res)
im=Image.new('RGB',(900,100*((len(jobs)+9)//10)));draw=ImageDraw.Draw(im)
for i,*_ in res:
 x=i%10*90;y=i//10*100;im.paste(Image.open(w/f'shoes/{i}.png').resize((88,83)),(x,y));draw.text((x,y+83),str(i))
im.save(w/'audit.jpg');print(len(res))
