"""Train experimental binary classifiers from the exported 15 Pose ROI folders."""
import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from scipy.optimize import minimize

ROOT = Path(__file__).resolve().parents[2]
FEATURE_MODEL = ROOT / 'public/models/mobilenetv3-small-imagenet1k-v1-features.onnx'
MEAN = np.array([.485, .456, .406], dtype=np.float32)
STD = np.array([.229, .224, .225], dtype=np.float32)


def embedding(session, path):
    with Image.open(path) as source:
        image = ImageOps.exif_transpose(source).convert('RGB')
    scale = min(128 / image.width, 128 / image.height)
    image = image.resize((max(1, round(image.width*scale)), max(1, round(image.height*scale))), Image.Resampling.BILINEAR)
    canvas = Image.new('RGB', (128, 128), (127, 127, 127))
    canvas.paste(image, ((128-image.width)//2, (128-image.height)//2))
    pixels = np.asarray(canvas.resize((224,224), Image.Resampling.BILINEAR), dtype=np.float32)/255
    tensor = ((pixels-MEAN)/STD).transpose(2,0,1)[None]
    vector = session.run([session.get_outputs()[0].name], {session.get_inputs()[0].name:tensor})[0].reshape(-1)
    norm = float(np.linalg.norm(vector))
    if vector.shape != (576,) or norm <= 1e-12 or not np.isfinite(vector).all():
        raise ValueError(f'Invalid embedding {path}')
    return vector/norm


def sigmoid(values):
    return 1/(1+np.exp(-np.clip(values,-40,40)))


def fit(x, y, regularization, prior):
    counts = np.bincount(y.astype(int), minlength=2)
    if min(counts) == 0:
        return None
    weight = np.where(y == 1, .5/counts[1], .5/counts[0])
    def objective(p):
        z = x@p[:-1]+p[-1]
        diff = p[:-1]-prior[:-1]
        loss = float(np.sum(weight*(np.logaddexp(0,z)-y*z)) + regularization*(diff@diff)/2)
        residual = weight*(sigmoid(z)-y)
        grad = np.r_[x.T@residual + regularization*diff, residual.sum()]
        return loss, grad
    result = minimize(objective, prior.copy(), jac=True, method='L-BFGS-B', options={'maxiter':600})
    if not result.success and result.status != 1:
        raise RuntimeError(result.message)
    return result.x


def tally(scores, y, threshold):
    pred = scores >= threshold
    return {'passCorrect':int(np.sum(pred & (y==1))), 'passRejected':int(np.sum(~pred & (y==1))),
            'ngCorrect':int(np.sum(~pred & (y==0))), 'ngAccepted':int(np.sum(pred & (y==0)))}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    rows = json.loads((args.folder/'裁切索引.json').read_text(encoding='utf-8'))
    args.output.mkdir(parents=True, exist_ok=True)
    session_options = ort.SessionOptions()
    session_options.intra_op_num_threads = 2
    session = ort.InferenceSession(str(FEATURE_MODEL), sess_options=session_options, providers=['CPUExecutionProvider'])
    cache_path = args.output/'embeddings.npz'
    fingerprint = hashlib.sha256((args.folder/'裁切索引.json').read_bytes()).hexdigest()
    if cache_path.exists():
        cache = np.load(cache_path)
        if str(cache['fingerprint']) != fingerprint:
            raise ValueError('Crop index changed since embedding cache was built')
        features = cache['features']
    else:
        features = np.stack([embedding(session, args.folder/row['file']) for row in rows])
        np.savez_compressed(cache_path, features=features, fingerprint=fingerprint)
    report = {'sourceFolder':str(args.folder), 'sourceIndexSha256':fingerprint,
              'featureModel':FEATURE_MODEL.name, 'cropCount':len(rows),
              'photoCount':len({row['source'] for row in rows}), 'regions':{},
              'limitations':['Labels are PPT whole-photo item judgements. Sleeve, hand, foot and garment subregions do not have independent manual labels.',
                             '17 source photos used approximate person-box crops after Pose ROI failure.',
                             'Multiple crops from one source photo stay in the same split.']}
    for region in sorted({row['region'] for row in rows}):
        ids = [i for i,row in enumerate(rows) if row['region']==region]
        group = [rows[i] for i in ids]
        x = features[ids].astype(np.float64)
        y = np.asarray([row['photoLabel']=='PASS' for row in group], dtype=np.float64)
        split = np.asarray([row['split'] for row in group])
        train,val,test = (split==name for name in ('train','validation','test'))
        counts = {name:dict(Counter(row['photoLabel'] for row in group if row['split']==name)) for name in ('train','validation','test')}
        if len(set(y[train]))<2:
            report['regions'][region]={'status':'cannot_train_binary_without_both_classes','counts':counts}
            continue
        prior = np.zeros(577)
        if region=='mask':
            model=json.loads((ROOT/'public/models/mask-mouth-coverage-v1.json').read_text(encoding='utf-8'))
            prior=np.r_[model['weights'],model['bias']]
        choices=[]
        for regularization in (.0001,.001,.01,.1,1):
            parameters=fit(x[train],y[train],regularization,prior)
            scores=sigmoid(x[val]@parameters[:-1]+parameters[-1])
            # All choices are decided on validation. Test is read once after selection.
            thresholds=sorted(set([0.,1.] + scores.tolist() + [float(np.nextafter(v,1)) for v in scores]))
            for threshold in thresholds:
                result=tally(scores,y[val],threshold)
                p=max(1,int(np.sum(y[val]==1)))
                n=max(1,int(np.sum(y[val]==0)))
                objective=result['passCorrect']/p + result['ngCorrect']/n - .5*result['ngAccepted']/n
                choices.append((objective,-result['ngAccepted'],result['passCorrect'],-regularization,threshold,parameters,result))
        selected=max(choices,key=lambda row:row[:4])
        _,_,_,regularization,threshold,parameters,validation=selected
        result={'status':'trained_candidate','counts':counts,'regularization':-regularization,
                'threshold':float(threshold),'validation':validation,
                'test':tally(sigmoid(x[test]@parameters[:-1]+parameters[-1]),y[test],threshold)}
        report['regions'][region]=result
        candidate={'schemaVersion':1,'region':region,'featureModel':FEATURE_MODEL.name,
                   'featureDimension':576,'weights':parameters[:-1].tolist(),
                   'bias':float(parameters[-1]),'passThreshold':float(threshold),
                   'training':result,'deploymentStatus':'experiment'}
        (args.output/f'{region}-candidate.json').write_text(json.dumps(candidate,ensure_ascii=False),encoding='utf-8')
    (args.output/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'cropCount':len(rows),'regions':{name:{'status':d['status'],'test':d.get('test')} for name,d in report['regions'].items()}},ensure_ascii=False,indent=2))


if __name__=='__main__':
    main()
