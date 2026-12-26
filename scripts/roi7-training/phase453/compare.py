from extract import *
from sklearn.metrics import roc_auc_score
z=np.load('hands.npz')
P,R,N='PASS','待複核','NG'
def merge(a):return max(a,key=[P,R,N].index)
def counts(a):return [a.count(p) for p in [P,R,N]]
def save(name,data):
 with open(name+'.csv','w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(data)
old=read('第四階段_4.5_門檻校正/嚴格候選逐框.csv')
caps={k:(p,q) for m,k,_,s,p,q in read('第四階段_4.5.2_頭套特徵強化/逐張對照.csv') if m=='B'}
truth={k:y for k,y,*_ in read('第四階段_4.5_門檻校正/逐張對照.csv')}
test=rows[150:];g=np.array([r[4] for r in rows]);ng=np.array([r[3]==N for r in test])
assert len(test)==122 and not set(g[:150])&set(g[150:]) and ng.sum()==2
summary=[['方法','複核線','NG線','AUC','正常手放行','正常手複核','正常手誤判','右NG','左NG','正常照片放行','正常照片複核','正常照片誤判','NG照片','遮擋複核']]
detail=[];photos=[]
for name,views,mirror in [('原版','01',0),('同法校正','01',0),('翻轉','01',1),('多尺度','01 11 21 31',1),('局部','02',1),('輪廓融合','01 41',1),('整框','11',1),('多尺度局部','02 12 22 32',1),('翻轉複核','01',1)]:
 def vec(j):return np.hstack([z[a+str(j)+b] for a,b in views.split()])/np.sqrt(len(views.split()))
 x=vec(0);dist=1-x@x[:150].T
 if mirror:dist=np.minimum(dist,1-x@vec(1)[:150].T)
 dist[g[:,None]==g[None,:150]]=np.inf
 s=np.sort(dist)[:,:3].mean(1)
 lo,hi=np.quantile(s[:150],[.95,.99])
 if name=='原版':
  lo,hi=.10,.115
  ref={(k,f):float(v) for k,f,h,l,v,p in old if h=='hand'}
  assert max(abs(ref[k,f]-v) for (k,f,*_),v in zip(test,s[150:]))<1e-5
 if name=='翻轉複核':lo,hi=.10,.115
 hands={};good=[];bad={}
 for (k,f,_,l,*_),v in zip(test,s[150:]):
  p=N if v>hi and '直接' in f else R if v>lo else P
  if name=='翻轉複核':
   raw=ref[k,f]
   p=N if raw>hi and '直接' in f else R if raw>lo and ('推估' in f or v>=.095) else P
  hands.setdefault(k,[]).append(p)
  if l==N:bad[f[:2]]=p
  else:good.append(p)
  detail.append([name,k,f,l,v,p])
 ok=[];rev=0
 for k,y in truth.items():
  assert len(hands[k])==2
  q=merge([caps[k][0],*hands[k],*[p for j,f,h,l,v,p in old if j==k and h not in ('cap','hand')]])
  if name=='原版':assert q==caps[k][1]
  if y==P:ok.append(q)
  if y==N:fail=q
  if y==R:rev+=q==R
  photos.append([name,k,y,merge(hands[k]),q])
 line=[name,lo,hi,roc_auc_score(ng,s[150:]),*counts(good),bad['04'],bad['05'],*counts(ok),fail,rev]
 print(*line);summary.append(line)
save('前後比較',summary);save('逐框',[['方法','照片','ROI','標籤','距離','預測'],*detail]);save('逐張',[['方法','照片','預期','手套','整體'],*photos])

