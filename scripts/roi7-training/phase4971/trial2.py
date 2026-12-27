import sys
from pathlib import Path
w=Path(__file__).resolve().parent
sys.path.insert(0,str(w.parent/'4.9.7_七項判定'))
from run import *
keep=[0,1,2,6,7,8,9,10,11,12,13,14,15,17,18,19,20,21,22,23,24,25,29,31,32,33,34,35,36,37,38,39,40,43,44,46,47,49,50,52,53,54,56,57,58,62,63,64,65,67,68,69,71,73,74,75,76,77,79,81,82,83,84,86,87,88,89,90,91,95,96,97,98,99]
rng=np.random.default_rng(4971);rng.shuffle(keep)
src={int(r[0]):r for r in read(w/'sources.csv')}
assert len(set(src[i][4] for i in keep))==len(set(src[i][-1] for i in keep))==len(keep)
test=keep[:20];train=keep[20:]
with (w/'樣本分配.csv').open('w',encoding='utf-8-sig',newline='') as f:
 wr=csv.writer(f);wr.writerow(['用途','ID','OpenImages','來源','授權','作者網址','作者','標題','x','X','y','Y','sha256'])
 for i in range(100):wr.writerow(['保留' if i in test else '訓練' if i in train else '排除',*src[i]])
a=np.load(z/'inputs.npy').reshape(165,7,160,160,3)
imgs=np.stack([cv2.resize(np.asarray(Image.open(w/f'shoes/{i}.png').convert('RGB')),(160,160)) for i in keep])
old=np.stack([cv2.resize(np.asarray(Image.open(ext/r[0]).convert('RGB')),(160,160)) for r in extra if r[1]=='4'])
x=np.concatenate([a[:,5:].reshape(-1,160,160,3),old,imgs[20:],imgs[:20]])
net=Net().eval()
with torch.no_grad():emb=torch.cat([net(v) for v in torch.from_numpy(x).split(32)]).numpy()
def feature(im):
 hsv=cv2.cvtColor(im,cv2.COLOR_RGB2HSV)
 hist=cv2.calcHist([hsv],[0,1,2],None,[12,4,4],[0,180,0,256,0,256]).flatten()
 return np.sqrt(hist/hist.sum())
h=np.stack([feature(im) for im in x])
white=((a.min(4)>120)&(np.ptp(a,axis=4)<35)).mean((2,3))
q=np.load(z/'scores.npz')['cv']
def fuse(s):
 p=np.argmax(np.concatenate([np.zeros((165,7,1)),s],2),2)
 p[B==1]=1
 for i in range(165):
  for j in range(7):
   if not rows[i]['after'][j] or not valid[i]:p[i,j]=B[i,j]
   elif j>=5 and B[i,j]==2 and p[i,j]==0 and white[i,j]<.4:p[i,j]=2
 return p
before=fuse(q)
for name,xx in [('C',np.c_[emb,2*h]),('D',np.c_[emb,3*h])]:
 pred=q.copy()
 for group in [*sorted(set(G)),None]:
  tr=np.where(np.repeat(valid&(G!=group),2)&(Y[:,5:].flatten()!=2))[0]
  te=np.where(G==group)[0] if group else np.arange(165)
  if group:assert not set(tr//2)&set(te)
  ids=np.r_[tr,330:len(xx)-20]
  yy=np.r_[Y[:,5:].flatten()[tr],np.ones(len(ids)-len(tr))]
  clf=LogisticRegression(C=15,class_weight='balanced',max_iter=500).fit(xx[ids],yy)
  val=clf.decision_function(xx[:330]).reshape(165,2)
  if group:pred[te,5:,0]=val[te]
  else:
   np.savez(w/f'{name}.npz',weight=clf.coef_,bias=clf.intercept_,cv=pred,full=val)
   print(name,len(old),len(train),'holdout',sum(clf.predict(xx[-20:])),'cv146',pred[145,5:,0])
   print('nonshoe',np.sum(fuse(pred)[:,:5]!=before[:,:5]),'diff',[(i+1,j+1,Y[i,j],before[i,j],fuse(pred)[i,j]) for i,j in zip(*np.where(fuse(pred)!=before))])
np.save(w/'external.npy',emb[-20:])

