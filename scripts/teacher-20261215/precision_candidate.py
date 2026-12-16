from precision_train import *
import pickle
from precision_policy import replay
# Exploratory fast preset after initial CV. Group-held scores are development estimates.
preset={'頭套':('efficient',5,0.),'手套':('dino',0,-.15),'無塵衣':('mobile',0,-.25),'鞋套':('efficient',4,.30),'口罩':('dino',0,.30)}
def build_final():
    detail=[['頁碼','照片','項目','PPT','群組','驗證折','編碼器','模式','分數','門檻','判定','結果']]
    directory=OUT/'candidate'
    directory.mkdir(exist_ok=True)
    for item,(name,mode,t) in preset.items():
        rows=[r for r in read(OUT/'補強標註.csv') if r[2]==item and r[-1]=='1']
        ids=np.array([int(r[0])-1 for r in rows])
        f=np.load(OUT/(name+'.npy'))[ids]
        c=np.load(OUT/'color.npy')[ids]
        groups=np.array([r[5] for r in rows])
        for fold,(tr,te) in enumerate(GroupKFold(5).split(ids,groups=groups),1):
            assert not set(groups[tr])&set(groups[te])
            m=train_one(item,rows,f,c,tr,mode)
            scores=predict(m,f[te,0],c[te,0])
            for i,s in zip(te,scores):
                label='合格' if s>=t else 'NG'
                detail.append([*rows[i][:4],groups[i],fold,name,mode,float(s),t,label,'正確' if label==rows[i][3] else '誤判'])
        model=train_one(item,rows,f,c,np.arange(len(ids)),mode)
        with (directory/(item+'.pkl')).open('wb') as file:pickle.dump((name,mode,t,model),file)
    save('候選分組預測.csv',detail)
    replay()
if __name__=='__main__':build_final()
