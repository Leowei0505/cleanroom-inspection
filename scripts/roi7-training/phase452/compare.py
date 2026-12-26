from features import *
from sklearn.cluster import KMeans
from sklearn.metrics import roc_auc_score
from threadpoolctl import threadpool_limits
threadpool_limits(1)
z=np.load('features.npz')
a,b,c=z['12'],z['4'],z['9']
x=np.hstack([a,b,c])/np.sqrt(3)
ids,_,_,y,g,role,orig=np.array(rows).T
t=np.where(role!='參考庫')[0];r=np.where(role=='參考庫')[0]
n,=np.where(y=='NG')[0]
assert len(t)==61 and n in t and not set(g[t])&set(g[r])
strict=read('第四階段_4.5_門檻校正/嚴格候選逐框.csv')
base={k:p for k,f,h,l,s,p in strict if h=='cap'}
other={k:[p for j,f,h,l,s,p in strict if j==k and h!='cap'] for k in ids[t]}
def score(m,train,test,cluster):
 dist=1-m[test]@m[train].T
 if cluster:
  labels=KMeans(4,n_init=10,random_state=42).fit_predict(m[train])
  return np.min([np.sort(dist[:,labels==i])[:,:3].mean(1) for i in range(4) if sum(labels==i)>=3],axis=0)
 return np.sort(dist)[:,:3].mean(1)
P,R,N='PASS','待複核','NG'
def count(v):return [list(v).count(i) for i in (P,R,N)]
def save(name,data):
 with open(name+'.csv','w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(data)
summary=[['方案','複核線','NG線','合格頭套放行','合格頭套複核','合格頭套誤殺','NG頭套結果','NG分數','高於NG的PASS','AUC','整體合格放行','整體合格複核','整體合格誤殺']]
detail=[['方案','照片','頭套標籤','距離','頭套結果','整體結果']]
for label,m in zip(['嚴格','4.5.1','A','B','C','D','E','F'],[a,a,a,b,c,x,x,x]):
 s=score(m,r,t,label in 'EF')
 if m is a:assert abs(s-orig[t].astype(float)).max()<1e-5
 cal=np.concatenate([score(m,r[g[r]!=j],r[g[r]==j],label in 'EF') for j in set(g[r])])
 if label=='F':
  def ratio(v,i):return v/(v+np.maximum(0,1-m[i]@m[n]))
  s=ratio(s,t)
  cal=np.concatenate([ratio(score(m,r[g[r]!=j],r[g[r]==j],True),r[g[r]==j]) for j in set(g[r])])
 lo,hi=np.quantile(cal,[.95,.99])
 if label=='嚴格':lo,hi=.21,.215
 if label=='4.5.1':lo,hi=.21,np.inf
 pred=np.where(s>hi,N,np.where(s>lo,R,P))
 if label=='嚴格':assert all(base[ids[i]]==p for i,p in zip(t,pred))
 if label=='F':pred[t==n]='排除'
 full=[]
 for i,v,p in zip(t,s,pred):
  k=ids[i];rest=[R if label!='嚴格' and h=='hand' and '推估' in f and u==N else u for j,f,h,l,_,u in strict if j==k and h!='cap'];q=max(rest+[p],key=[P,R,N].index) if p!='排除' else p
  if p=='排除':v=''
  detail.append([label,k,y[i],v,p,q])
  if all(l=='PASS' for j,f,h,l,_,_ in strict if j==k):full.append(q)
 assert len(full)==58
 neg=s[t==n][0]
 line=[label,lo,hi,*count(pred[t!=n]),pred[t==n][0],*([neg,sum(s[t!=n]>neg),roc_auc_score(y[t]==N,s)] if label!='F' else ['']*3),*count(full)]
 summary.append(line);print(*line)
save('方案比較',summary);save('逐張對照',detail)

