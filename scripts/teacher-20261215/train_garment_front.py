"""Crop and train the garment front from the original PPT photo labels."""
import argparse
import json
from pathlib import Path

import mediapipe as mp
import numpy as np
import onnxruntime as ort
from mediapipe.tasks import python
from mediapipe.tasks.python import vision
from PIL import Image, ImageOps

from train_region_crops import FEATURE_MODEL, embedding, fit, sigmoid, tally

PROJECT = Path(__file__).resolve().parents[2]


GEOMETRIES = {'long': (.34, .25, 1.4), 'chest': (.50, .32, .65)}


def front_bounds(points, width, height, geometry):
    left, right = points
    span = abs(left.x - right.x) * width
    if span < 12 or min(left.visibility or 0, right.visibility or 0) < .5:
        return None
    cx = (left.x + right.x) * width / 2
    cy = (left.y + right.y) * height / 2
    half, top, bottom = GEOMETRIES[geometry]
    box = (max(0, round(cx - half*span)), max(0, round(cy - top*span)),
           min(width, round(cx + half*span)), min(height, round(cy + bottom*span)))
    return box if min(box[2]-box[0], box[3]-box[1]) >= 8 else None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--geometry', choices=GEOMETRIES, default='chest')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    rows = json.loads((args.folder/'裁切索引.json').read_text(encoding='utf-8'))
    manifest = json.loads((Path.home()/'Downloads/cleanroom-2026-12-15-labeled-split/manifest.json').read_text(encoding='utf-8'))
    records = {r['photo']: r for r in manifest['photos']}
    options = vision.PoseLandmarkerOptions(base_options=python.BaseOptions(
        model_asset_path=str(PROJECT/'public/models/pose_landmarker_lite.task')),
        running_mode=vision.RunningMode.IMAGE, num_poses=4)
    crops, skipped, seen = [], [], set()
    with vision.PoseLandmarker.create_from_options(options) as detector:
        for row in (r for r in rows if r['region']=='fullSuit'):
            name = row['source']
            record = records[name]
            if name in seen: continue
            seen.add(name)
            if record['personCount'] != 1:
                skipped.append({'source':name,'reason':'multiple_people'}); continue
            with Image.open(args.folder/'原始照片'/name) as source:
                image = ImageOps.exif_transpose(source).convert('RGB')
            small = image.copy(); small.thumbnail((1024,1024))
            poses = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB,data=np.asarray(small))).pose_landmarks
            if len(poses) != 1:
                skipped.append({'source':name,'reason':'pose_count','count':len(poses)}); continue
            box = front_bounds((poses[0][11],poses[0][12]),image.width,image.height,args.geometry)
            if not box:
                skipped.append({'source':name,'reason':'shoulder_visibility'}); continue
            label = row['photoLabel']
            dest = args.output/('合格' if label=='PASS' else 'NG')/(Path(name).stem+'.jpg')
            dest.parent.mkdir(exist_ok=True)
            image.crop(box).save(dest,quality=96)
            crops.append({'source':name,'file':str(dest.relative_to(args.output)), 'label':label,
                          'group':record['captureGroup'],'split':record['split'],'bounds':box,'note':row['pptNote']})
    (args.output/'裁切索引.json').write_text(json.dumps(crops,ensure_ascii=False,indent=2),encoding='utf-8')
    (args.output/'略過照片.json').write_text(json.dumps(skipped,ensure_ascii=False,indent=2),encoding='utf-8')
    session_options=ort.SessionOptions(); session_options.intra_op_num_threads=2
    session=ort.InferenceSession(str(FEATURE_MODEL),sess_options=session_options,providers=['CPUExecutionProvider'])
    x=np.stack([embedding(session,args.output/r['file']) for r in crops]).astype(np.float64)
    y=np.asarray([r['label']=='PASS' for r in crops],dtype=np.float64)
    split=np.asarray([r['split'] for r in crops]); groups=np.asarray([r['group'] for r in crops])
    train,val,test=(split==s for s in ('train','validation','test'))
    if any(len(set(y[mask])) < 2 for mask in (train,val,test)):
        raise ValueError('Each split needs PASS and NG; inspect the crop index.')
    if any(set(groups[a]) & set(groups[b]) for a,b in ((train,val),(train,test),(val,test))):
        raise ValueError('Capture groups overlap between splits.')
    choices=[]
    for penalty in (.0001,.001,.01,.1,1.):
        model=fit(x[train],y[train],penalty,np.zeros(577))
        scores=sigmoid(x[val]@model[:-1]+model[-1])
        for threshold in sorted(set([0.,1.]+scores.tolist()+[float(np.nextafter(s,1)) for s in scores])):
            m=tally(scores,y[val],threshold)
            objective=m['passCorrect']/sum(y[val]==1)+m['ngCorrect']/sum(y[val]==0)-.5*m['ngAccepted']/sum(y[val]==0)
            choices.append((objective,-m['ngAccepted'],m['passCorrect'],-penalty,threshold,model,m))
    _,_,_,penalty,threshold,model,validation=max(choices,key=lambda c:c[:4])
    metrics={'counts':{s:{label:sum(r['split']==s and r['label']==label for r in crops) for label in ('PASS','NG')}
                       for s in ('train','validation','test')},'validation':validation,
             'test':tally(sigmoid(x[test]@model[:-1]+model[-1]),y[test],threshold),
             'threshold':float(threshold),'regularization':-penalty,'skipped':len(skipped)}
    artifact={'schemaVersion':1,'region':'garmentFront','featureModel':FEATURE_MODEL.name,'featureDimension':576,
              'weights':model[:-1].tolist(),'bias':float(model[-1]),'passThreshold':float(threshold),'geometry':args.geometry,'training':metrics}
    (args.output/'garmentFront-candidate.json').write_text(json.dumps(artifact,ensure_ascii=False),encoding='utf-8')
    (args.output/'report.json').write_text(json.dumps(metrics,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(metrics,ensure_ascii=True,indent=2))


if __name__=='__main__': main()
