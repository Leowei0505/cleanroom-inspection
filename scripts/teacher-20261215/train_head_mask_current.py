"""Train hood and mask candidates using only the current original-PPT crop set."""
import argparse
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort

from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid, tally


def pick_model(x_train, y_train, x_val, y_val):
    choices = []
    for penalty in (.0001, .001, .01, .1, 1.0):
        model = fit(x_train, y_train, penalty, np.zeros(577))
        scores = sigmoid(x_val @ model[:-1] + model[-1])
        for threshold in sorted(set([0., 1.] + scores.tolist() + [float(np.nextafter(s, 1)) for s in scores])):
            result = tally(scores, y_val, threshold)
            positives = max(1, int(sum(y_val == 1)))
            negatives = max(1, int(sum(y_val == 0)))
            objective = result['passCorrect']/positives + result['ngCorrect']/negatives - .5*result['ngAccepted']/negatives
            choices.append((objective, -result['ngAccepted'], result['passCorrect'], -penalty, threshold, model))
    return max(choices, key=lambda row: row[:4])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--regions', nargs='+', choices=('hood','mask'), default=('hood','mask'))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    rows = json.loads((args.folder/'裁切索引.json').read_text(encoding='utf-8'))
    original = json.loads((Path.home()/'Downloads/cleanroom-2026-12-15-labeled-split/manifest.json').read_text(encoding='utf-8'))
    groups = {r['photo']:r['captureGroup'] for r in original['photos']}
    options = ort.SessionOptions(); options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(FEATURE_MODEL), sess_options=options, providers=['CPUExecutionProvider'])
    report = {'sourcePpt':'2026-12-15 整理檢查服裝儀容分析報告.pptx',
              'sourcePhotos':136, 'priorPpeTrainingPhotosUsed':0,
              'baseFeatureModel':FEATURE_MODEL.name,
              'splitAdjustment':'Move complete capture group batch-11 from validation to training; hold test fixed',
              'regions':{}}
    for region in args.regions:
        selected = [r for r in rows if r['region']==region]
        x = np.stack([embedding(session,args.folder/r['file']) for r in selected]).astype(np.float64)
        y = np.asarray([r['photoLabel']=='PASS' for r in selected],dtype=np.float64)
        split = np.asarray(['train' if groups[r['source']]=='batch-11' else r['split'] for r in selected])
        group = np.asarray([groups[r['source']] for r in selected])
        train,val,test = (split==name for name in ('train','validation','test'))
        if region=='hood':
            chosen = pick_model(x[train],y[train],x[val],y[val])
            _,_,_,neg_penalty,threshold,params = chosen
            calibration = 'validation'
        else:
            # Use capture-group holdouts for NG, and require at least 90% PASS recall
            # on validation. The lone test NG is never used to set this threshold.
            penalties = (.0001,.001,.01,.1,1.0)
            choices=[]
            for penalty in penalties:
                holdout=[]
                for batch in sorted(set(group[train])):
                    held = train & (group==batch)
                    fit_ids = train & (group!=batch)
                    if len(set(y[fit_ids]))<2: continue
                    p = fit(x[fit_ids],y[fit_ids],penalty,np.zeros(577))
                    holdout.extend((float(s),float(label)) for s,label in zip(sigmoid(x[held]@p[:-1]+p[-1]),y[held]))
                if not holdout: continue
                scores=np.asarray([v[0] for v in holdout]); truth=np.asarray([v[1] for v in holdout])
                full_model=fit(x[train],y[train],penalty,np.zeros(577))
                val_scores=sigmoid(x[val]@full_model[:-1]+full_model[-1])
                for candidate in sorted(set([0.,1.]+scores.tolist()+[float(np.nextafter(s,1)) for s in scores])):
                    result=tally(scores,truth,candidate)
                    val_result=tally(val_scores,y[val],candidate)
                    if val_result['passCorrect'] < int(np.ceil(.9*sum(y[val]==1))):
                        continue
                    positives=max(1,int(sum(truth==1))); negatives=max(1,int(sum(truth==0)))
                    objective=result['passCorrect']/positives+result['ngCorrect']/negatives-.5*result['ngAccepted']/negatives
                    choices.append((objective,-result['ngAccepted'],result['passCorrect'],-penalty,candidate,result,val_result,full_model))
            _,_,_,neg_penalty,threshold,holdout_result,validation_result,params=max(choices,key=lambda row:row[:4])
            calibration='capture-group holdouts and 90% validation PASS recall'
        result={'train':{'PASS':int(sum(y[train]==1)),'NG':int(sum(y[train]==0))},
                'validation':tally(sigmoid(x[val]@params[:-1]+params[-1]),y[val],threshold),
                'test':tally(sigmoid(x[test]@params[:-1]+params[-1]),y[test],threshold),
                'threshold':float(threshold),'regularization':-neg_penalty,'calibration':calibration,
                'trainGroups':len(set(group[train])),'testGroups':len(set(group[test]))}
        if region=='mask': result['trainGroupHoldout']=holdout_result
        report['regions'][region]=result
        artifact={'schemaVersion':1,'region':region,'featureModel':FEATURE_MODEL.name,
                  'featureDimension':576,'weights':params[:-1].tolist(),
                  'bias':float(params[-1]),'passThreshold':float(threshold),
                  'deploymentStatus':'experiment','training':result}
        (args.output/f'{region}-candidate.json').write_text(json.dumps(artifact,ensure_ascii=False),encoding='utf-8')
    (args.output/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(report,ensure_ascii=False,indent=2))


if __name__=='__main__': main()
