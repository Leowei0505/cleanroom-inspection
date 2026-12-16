"""Train separate garment front/collar classifiers and normal references for body/waist."""
import argparse
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort

from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid, tally


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--folder',type=Path,required=True)
    args=parser.parse_args()
    rows=json.loads((args.folder/'index.json').read_text(encoding='utf-8'))
    options=ort.SessionOptions(); options.intra_op_num_threads=2
    session=ort.InferenceSession(str(FEATURE_MODEL),sess_options=options,providers=['CPUExecutionProvider'])
    report={'type':{'status':'unverified','reason':'No confirmed one-piece and two-piece labels for both classes.'},'parts':{}}
    audit=[]
    for r in rows:
        labels={'front':r['suitLabel'], 'collar':None, 'body':None, 'waist':None}
        if r['suitLabel']=='PASS':
            labels.update(collar='PASS',body='PASS',waist='PASS')
        elif '領口敞開' in r['note']:
            labels['collar']='NG'
        audit.append({'source':r['source'],'group':r['group'],'split':r['split'],'labels':labels,'note':r['note']})
    (args.folder/'part-labels.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2),encoding='utf-8')
    for part in ('front','collar','body','waist'):
        selected=[r for r in rows if part in r['files']]
        # PPT notes identify front defects. Only explicitly open necklines label collar NG.
        if part=='collar':
            selected=[r for r in selected if r['suitLabel']=='PASS' or '領口敞開' in r['note']]
        if part in ('body','waist'):
            selected=[r for r in selected if r['suitLabel']=='PASS']
        x=np.stack([embedding(session,args.folder/r['files'][part]) for r in selected]).astype(np.float64)
        y=np.asarray([r['suitLabel']=='PASS' for r in selected],dtype=float)
        split=np.asarray([r['split'] for r in selected]); train,val,test=(split==s for s in ('train','validation','test'))
        counts={s:int(sum(split==s)) for s in ('train','validation','test')}
        if part in ('body','waist'):
            center=x[train].mean(axis=0); center/=np.linalg.norm(center)
            threshold=float(np.quantile(x[val]@center,.05))
            result={'status':'positive_reference_only','counts':counts,'threshold':threshold,
                    'testWithinReference':int(sum(x[test]@center>=threshold)),
                    'limitation':'No independently labeled coverage defects; similarity is not a PASS decision.'}
            artifact={'region':part,'reference':center.tolist(),'training':result}
        else:
            choices=[]
            for penalty in (.0001,.001,.01,.1,1.):
                p=fit(x[train],y[train],penalty,np.zeros(577))
                if p is None: continue
                scores=sigmoid(x[val]@p[:-1]+p[-1])
                for t in sorted(set([0.,1.]+scores.tolist()+[float(np.nextafter(s,1)) for s in scores])):
                    m=tally(scores,y[val],t)
                    objective=m['passCorrect']/max(1,sum(y[val]==1))+m['ngCorrect']/max(1,sum(y[val]==0))-m['ngAccepted']/max(1,sum(y[val]==0))
                    choices.append((objective,-m['ngAccepted'],m['passCorrect'],-penalty,t,p,m))
            _,_,_,penalty,t,p,m=max(choices,key=lambda v:v[:4])
            result={'status':'candidate','counts':counts,'validation':m,'threshold':float(t),'penalty':-penalty,
                    'test':tally(sigmoid(x[test]@p[:-1]+p[-1]),y[test],t)}
            artifact={'region':part,'featureDimension':576,'weights':p[:-1].tolist(),'bias':float(p[-1]),'passThreshold':float(t),'training':result}
        report['parts'][part]=result
        (args.folder/(part+'-model.json')).write_text(json.dumps(artifact,ensure_ascii=False),encoding='utf-8')
    (args.folder/'training-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(report,ensure_ascii=True,indent=2))


if __name__=='__main__': main()
