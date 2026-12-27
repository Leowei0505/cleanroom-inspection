from run import *
from shutil import copyfile
x=np.load(z/'inputs.npy').reshape(165,7,160,160,3)
white=((x.min(4)>120)&(np.ptp(x,axis=4)<35)).mean((2,3))
q=np.load(z/'scores.npz')
def combo(s):
 p=np.argmax(np.concatenate([np.zeros((165,7,1)),s],2),2)
 p[B==1]=1
 for i in range(165):
  for j in range(7):
   if not rows[i]['after'][j] or not valid[i]:p[i,j]=B[i,j]
   elif j>=5 and B[i,j]==2 and p[i,j]==0 and white[i,j]<.4:p[i,j]=2
 return p
def overall(p):
 return np.where([bool(r['issues']) for r in rows],3,np.where((p==1).any(1),1,np.where((p==2).any(1),2,0)))
def write(path,h,r):
 with path.open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows([h,*r])
labels=opts+['重拍'];truths=overall(Y);assert np.array_equal(truths==3,~valid)
P=combo(q['cv']);D=combo(np.load(z/'onnx.npy'))
print('onnx mismatches',np.sum(D!=combo(q['replay'])))
modes={'舊版':B,'分組驗證':P,'全量回測':D}
header=['方案','整張相符','PASS正確','NG正確','待複核正確','重拍正確','NG放行','七項合計',*names]
summary=[]
for k,p in modes.items():
 d=overall(p)
 a=[k,int(sum(d==truths)),*[int(sum((d==j)&(truths==j))) for j in range(4)],int(sum((d==0)&(truths==1))),int(sum(p[valid]==Y[valid]).sum()),*(p[valid]==Y[valid]).sum(0)]
 summary.append(a);print(a,collections.Counter(d),[(i+1,labels[truths[i]],labels[d[i]]) for i in np.where(d!=truths)[0]])
print('truth',collections.Counter(truths))
write(z/'前後比較.csv',header,summary)
detail=[];items=[]
for i,r in enumerate(rows):
 file=Path(r['path']);im=ImageOps.exif_transpose(Image.open(file)).convert('RGB')
 preds=[Y,B,P,D]
 detail.append([i+1,file.name,G[i],*[labels[overall(p)[i]] for p in preds],*[' / '.join(opts[j] for j in p[i]) for p in preds]])
 for j in range(7):
  items.append([i+1,file.name,names[j],*[opts[p[i,j]] for p in preds],round(white[i,j],4),*np.round(q['cv'][i,j],4)])
 for k,p in modes.items():
  for cat,jj in [('01_誤判含單項',np.where(p[i]!=Y[i])[0] if valid[i] else []),('02_待複核含單項',np.where(p[i]==2)[0] if valid[i] else []),('03_重拍',[5,6] if i+1==140 else [0,3,4] if i+1==145 else [])]:
   parent=z/k/cat;parent.mkdir(exist_ok=True,parents=True)
   if not len(jj):continue
   dest=parent/f'{i+1:03d}_人工{labels[truths[i]]}_系統{labels[overall(p)[i]]}';dest.mkdir(exist_ok=True)
   copyfile(file,dest/'原圖.jpg');copyfile(next((t/'4.9.6_ROI7_165張/A/01_Pose_ROI_165張').glob(f'{i+1:03d}_*.jpg')),dest/'Pose_ROI.jpg')
   notes=[file.name,*r['issues']]
   for j in jj:
    b=r['after'][j];s=f'0{j+1}_{names[j]}_人工{opts[Y[i,j]]}_系統{opts[p[i,j]]}'
    if b:
     s+='_推估' if b.get('estimated') else '_直接'
     crop(i,j,im).save(dest/(s+'.png'))
    else:s+='_無框無法裁切'
    notes.append(s)
   (dest/'原因.txt').write_text('\n'.join(notes),'utf8')
write(z/'逐張比較.csv',['編號','照片','分組','人工',*modes,'人工七項',*modes.keys()],detail)
write(z/'逐項比較.csv',['編號','照片','部位','人工',*modes,'亮白比例','分組NG原始分數','分組複核原始分數'],items)
