"""Linear SVM heads with train-only augmentation and capture-group holdouts."""
import os
os.environ['OPENBLAS_NUM_THREADS']='1'
os.environ['MKL_NUM_THREADS']='1'
from precision_features import *
from sklearn.svm import SVC
from sklearn.model_selection import GroupKFold
from collections import Counter
from threadpoolctl import threadpool_limits
threadpool_limits(limits=1)
ITEMS=list(PARTS)
ENC=['mobile','resnet','efficient','dino']
def matrix(feat,col,regions,ratio):
    idx=[keys.index(k) for k in regions]
    a=feat[...,idx,:]
    b=norm(col[...,idx,:])
    return norm(np.concatenate((a,b*ratio),-1).reshape(*a.shape[:-2],-1))
def fit_head(x,y):
    x=x.reshape(-1,x.shape[-1])
    y=np.repeat(y,2)
    if len(np.unique(y))==1:
        # Fit anomaly reference from PASS exemplars without looking at held-out NG.
        center=norm(x.mean(0))
        sim=x@center
        sd=max(.005,sim.std())
        return center/(sd*3),-(np.quantile(sim,.025)-.35*sd)/(sd*3)
    clf=SVC(C=3,class_weight='balanced',kernel='linear').fit(x,y)
    return clf.coef_[0].astype('float32'),float(clf.intercept_[0])
def head(data,y,tr):
    w,b=fit_head(data[tr],y[tr])
    return w,b
def local_specs(item,labels):
    # Each side shares one detector. Unknown contralateral labels are ignored.
    if item=='頭套':
        return [(['fringe'],['額頭帽緣']),(['earL','earR'],['左耳','右耳'])]
    if item=='手套':
        return [(['wristL','wristR'],['左手腕','右手腕']),(['handL','handR'],['雙手袋','雙手袋'])]
    if item=='口罩':return [(['nose'],['鼻']),(['mask'],['鼻'])]
    if item=='鞋套':return [(['shoeL','shoeR'],['左鞋','右鞋'])]
    return [(['collar'],['領口']),(['placket'],['衣襟'])]
def local_fit(item,rows,feat,col,tr):
    heads=[]
    for views,tags in local_specs(item,rows):
        xs=[];ys=[]
        for k,tag in zip(views,tags):
            xx=matrix(feat,col,[k],.45)
            for i in tr:
                r=rows[i]
                if r[3]=='合格' and '膚色帶' not in r[9]:
                    xs.append(xx[i]);ys.append(1)
                elif tag in r[8] or (item=='口罩' and r[3]=='NG'):
                    xs.append(xx[i]);ys.append(0)
        w,b=fit_head(np.array(xs),np.array(ys))
        heads.append((views,w,b))
    return heads
def local_predict(heads,feat,col):
    return np.min([matrix(feat,col,[k],.45)@w+b for views,w,b in heads for k in views],axis=0)
def options(item):
    return [PARTS[item],{'頭套':['fringe','earL','earR'],'口罩':['nose'],'手套':['wristL','wristR'],'鞋套':['shoeL','shoeR'],'無塵衣':['collar','placket']}[item]]
def train_one(item,rows,f,c,tr,mode):
    y=np.array([int(r[3]=='合格') for r in rows])
    ks=options(item)[mode%2]
    ratio=[0,.45,.45][mode//2]
    x=matrix(f,c,ks,ratio)
    w,b=head(x,y,tr)
    local=local_fit(item,rows,f,c,tr) if mode>=4 else []
    style=None
    if item=='無塵衣':
        target=np.array([int(r[7]=='襯衫翻領') for r in rows])
        if len(set(target[tr]))>1:style=head(matrix(f,c,['style'],0),target,tr)
    return ks,ratio,w,b,local,style
def predict(model,f,c):
    ks,ratio,w,b,local,style=model
    score=matrix(f,c,ks,ratio)@w+b
    if local:score=.5*score+.5*local_predict(local,f,c)
    if style:
        sw,sb=style
        shirt=matrix(f,c,['style'],0)@sw+sb
        # Limit the style adjustment, never allow a style-only PASS.
        score=score+.12*np.clip(shirt,0,1)
    return score
def stats(y,p):
    return [int(((y==i)&(p==j)).sum()) for i,j in [(1,1),(1,0),(0,0),(0,1)]]
def tune(item,rows,F,c,tr,groups):
    y=np.array([int(r[3]=='合格') for r in rows])[tr]
    folds=list(GroupKFold(4).split(tr,y,groups[tr]))
    optionscores=[]
    for name,f in F.items():
        for mode in [0,1,2,3,4,5]:
            scores=np.zeros(len(tr))
            for aa,bb in folds:
                model=train_one(item,rows,f,c,tr[aa],mode)
                scores[bb]=predict(model,f[tr[bb],0],c[tr[bb],0])
            for t in [-.3,-.15,0,.15,.3]:
                tp,fn,tn,fp=stats(y,scores>=t)
                bal=(tp/max(1,tp+fn)+tn/max(1,tn+fp))/2
                optionscores.append((.55*bal+.45*(tp+tn)/len(y)-.03*abs(t),name,mode,t))
    return max(optionscores,key=lambda x:x[0]),optionscores
def run():
    allrows=read(OUT/'補強標註.csv')
    data={k:np.load(OUT/(k+'.npy')) for k in ENC+['color']}
    modeldir=OUT/'models'
    modeldir.mkdir(exist_ok=True)
    report=[['項目','合格判對','合格誤擋','NG判對','NG漏放','正確率','誤判率']]
    detail=[['頁碼','照片','項目','PPT','群組','驗證折','編碼器','模式','分數','門檻','判定','結果']]
    comp=[['項目','特徵','模式','門檻','內層選模指標']]
    import pickle
    for item in ITEMS:
        rows=[r for r in allrows if r[2]==item and r[-1]=='1']
        ids=np.array([int(r[0])-1 for r in rows])
        F={k:data[k][ids] for k in ENC}
        c=data['color'][ids]
        y=np.array([int(r[3]=='合格') for r in rows])
        groups=np.array([r[5] for r in rows])
        pred=np.full(len(y),-1)
        for fold,(tr,te) in enumerate(GroupKFold(5).split(ids,y,groups),1):
            assert not set(groups[tr])&set(groups[te])
            (_,name,mode,t),_=tune(item,rows,F,c,tr,groups)
            f=F[name]
            m=train_one(item,rows,f,c,tr,mode)
            scores=predict(m,f[te,0],c[te,0])
            pred[te]=scores>=t
            for i,s in zip(te,scores):
                detail.append([*rows[i][:4],groups[i],fold,name,mode,float(s),t,'合格' if pred[i] else 'NG','正確' if y[i]==pred[i] else '誤判'])
        assert (pred>=0).all()
        acc=(y==pred).mean()
        report.append([item,*stats(y,pred),f'{acc:.2%}',f'{1-acc:.2%}'])
        tr=np.arange(len(y))
        (_,name,mode,t),configs=tune(item,rows,F,c,tr,groups)
        comp.extend([[item,k,j,q,s] for s,k,j,q in configs])
        m=train_one(item,rows,F[name],c,tr,mode)
        with (modeldir/(item+'.pkl')).open('wb') as stream:pickle.dump((name,mode,t,m),stream)
        print(report[-1],name,mode,t,flush=True)
    save('分組交叉驗證.csv',report)
    save('逐項預測.csv',detail)
    save('選模紀錄.csv',comp)
if __name__=='__main__':run()
