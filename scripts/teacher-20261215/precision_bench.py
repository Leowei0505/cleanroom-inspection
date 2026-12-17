"""Local five-item predictor. Use only locally generated trusted weights."""
import os,time,pickle,sys
os.environ['HF_HUB_OFFLINE']='1'
from precision_train import *
from precision_policy import geometry,decide
class Inspector:
    def __init__(self):
        self.pose=Pose()
        self.models={}
        self.used={}
        for item in ITEMS:
            with (OUT/'candidate'/(item+'.pkl')).open('rb') as f:
                self.models[item]=pickle.load(f)
            name=self.models[item][0]
            self.used.setdefault(name,[]).extend(PARTS[item])
        self.encoders={name:Encoder(name) for name in self.used}
    def inspect(self,path, *, check_visibility=False):
        start=time.perf_counter()
        im=cv2.imdecode(np.frombuffer(path,dtype=np.uint8),cv2.IMREAD_COLOR) if isinstance(path,bytes) else load(path)
        if im is None:raise ValueError('Bad image')
        p=self.pose(im)
        patches,boxes=crop(im,p)
        localized=time.perf_counter()
        geometry_data=geometry(patches)
        views={k:cv2.flip(im,1) if k.endswith('R') else im for k,im in patches.items()}
        colors=np.stack([signals(views[k]) for k in keys])[None]
        feat={}
        for name,ks in self.used.items():
            values=self.encoders[name]([views[k] for k in ks])
            a=np.zeros((1,len(keys),values.shape[1]),dtype='float32')
            a[0,[keys.index(k) for k in ks]]=values
            feat[name]=a
        predictions={}
        for item,(name,mode,t,model) in self.models.items():
            margin=float(predict(model,feat[name],colors)[0])-t
            predictions[item]='合格' if decide(item,margin,geometry_data) else 'NG'
        predictions['整體']='合格' if all(v=='合格' for v in predictions.values()) else 'NG'
        if check_visibility:
            for j,side in enumerate('LR'):
                shoe=patches['shoe'+side]
                hue,sat,value=cv2.split(cv2.cvtColor(shoe,cv2.COLOR_BGR2HSV))
                coverage=((hue>85)&(hue<133)&(sat>60)&(value>38)).mean()
                foot=p[[27+j,29+j,31+j]]
                reliable=(foot[:,2]>=.3)&(foot[:,0]>=0)&(foot[:,0]<im.shape[1])&(foot[:,1]>=0)&(foot[:,1]<im.shape[0])
                supported=p[25+j,2]>.5 and coverage>=.05 and p[25+j,1]<p[27+j,1]<im.shape[0]
                if (reliable.sum()<2 and not supported) or coverage<.025:
                    predictions['鞋套']='待確認'
                    predictions['整體']='NG' if any(predictions[k]=='NG' for k in ITEMS) else '待確認'
                    break
        return predictions,localized-start,time.perf_counter()-start
def bench():
    start=time.perf_counter()
    engine=Inspector()
    init=time.perf_counter()-start
    print('load',init,engine.used,flush=True)
    if len(sys.argv)>1:
        for path in sys.argv[1:]:print(engine.inspect(Path(path)))
        return
    rows=[['頁碼','原圖','解碼定位裁切秒','總秒',*ITEMS,'整體']]
    for r in read(OUT/'補強標註.csv')[::5]:
        data,prep,total=engine.inspect(DATA/'原始照片'/r[1])
        rows.append([r[0],r[1],prep,total,*data.values()])
        if len(rows)%30==2:print(len(rows)-1,total,flush=True)
    engine.pose.det.close()
    save('全圖辨識計時.csv',rows)
    t=np.array([r[3] for r in rows[1:]])
    assert len(t)==136 and np.all(t>0)
    (OUT/'latency.json').write_text(json.dumps(dict(load=init,images=len(t),mean=t.mean(),p95=np.percentile(t,95),maximum=t.max(),over=int(sum(t>=2)),encoders=engine.used),indent=2))
    print('N, average, p95, max, >=2s:',len(t),t.mean(),np.percentile(t,95),t.max(),sum(t>=2))
if __name__=='__main__':bench()
