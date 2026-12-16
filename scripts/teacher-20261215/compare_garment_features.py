"""Compare PPT garment crop features on the single-person, capture-group split."""
import argparse
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort

from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid, tally


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', type=Path, required=True)
    parser.add_argument('--front', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    front = json.loads((args.front/'裁切索引.json').read_text(encoding='utf-8'))
    rows = json.loads((args.folder/'裁切索引.json').read_text(encoding='utf-8'))
    by_region = {region: {r['source']: r for r in rows if r['region']==region}
                 for region in ('chest','collar','fullSuit','upperGarment','zipper')}
    options=ort.SessionOptions(); options.intra_op_num_threads=2
    session=ort.InferenceSession(str(FEATURE_MODEL),sess_options=options,providers=['CPUExecutionProvider'])
    sources=[r['source'] for r in front]
    bank={'front': np.stack([embedding(session,args.front/r['file']) for r in front])}
    for region, index in by_region.items():
        bank[region]=np.stack([embedding(session,args.folder/index[name]['file']) for name in sources])
    y=np.asarray([r['label']=='PASS' for r in front],dtype=float)
    split=np.asarray([r['split'] for r in front])
    train,val,test=(split==s for s in ('train','validation','test'))
    combinations=[('front',),('chest',),('collar',),('fullSuit',),('upperGarment',),('zipper',),
                  ('front','collar'),('front','chest'),('front','fullSuit'),('chest','collar')]
    findings=[]
    for parts in combinations:
        x=np.concatenate([bank[p] for p in parts],axis=1).astype(np.float64)
        for penalty in (.0001,.001,.01,.1,1.):
            p=fit(x[train],y[train],penalty,np.zeros(x.shape[1]+1))
            val_scores=sigmoid(x[val]@p[:-1]+p[-1])
            for threshold in sorted(set([0.,1.]+val_scores.tolist()+[float(np.nextafter(s,1)) for s in val_scores])):
                m=tally(val_scores,y[val],threshold)
                if m['passCorrect'] < 18: continue
                findings.append((m['ngCorrect'],-m['ngAccepted'],m['passCorrect'],-penalty,
                                 parts,threshold,p,m,x))
    findings.sort(key=lambda v:v[:4],reverse=True)
    best=findings[0]
    _,_,_,negative_penalty,parts,threshold,p,validation,x=best
    report={'parts':parts,'threshold':float(threshold),'penalty':-negative_penalty,
            'validation':validation,'test':tally(sigmoid(x[test]@p[:-1]+p[-1]),y[test],threshold),
            'rankedValidation':[{'parts':r[4], 'penalty':-r[3], 'threshold':float(r[5]),'validation':r[7]}
                                for r in findings[:10]]}
    args.output.mkdir(parents=True,exist_ok=False)
    (args.output/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    (args.output/'candidate.json').write_text(json.dumps({'schemaVersion':1,'region':'garmentComposite',
        'parts':parts,'featureDimension':len(p)-1,'weights':p[:-1].tolist(),'bias':float(p[-1]),
        'passThreshold':float(threshold),'training':report},ensure_ascii=False),encoding='utf-8')
    print(json.dumps(report,ensure_ascii=False,indent=2))


if __name__=='__main__': main()
