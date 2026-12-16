"""Prepare garment crops for review using the original PPT and single-person poses."""
import argparse
import json
from pathlib import Path

import mediapipe as mp
import numpy as np
from mediapipe.tasks import python
from mediapipe.tasks.python import vision
from PIL import Image, ImageDraw, ImageOps

PROJECT = Path(__file__).resolve().parents[2]


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--folder',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=False)
    rows=json.loads((args.folder/'裁切索引.json').read_text(encoding='utf-8'))
    manifest=json.loads((Path.home()/'Downloads/cleanroom-2026-12-15-labeled-split/manifest.json').read_text(encoding='utf-8'))
    records={r['photo']:r for r in manifest['photos']}
    options=vision.PoseLandmarkerOptions(base_options=python.BaseOptions(model_asset_path=str(PROJECT/'public/models/pose_landmarker_lite.task')),running_mode=vision.RunningMode.IMAGE,num_poses=4)
    output=[]; skipped=[]; seen=set()
    with vision.PoseLandmarker.create_from_options(options) as detector:
        for row in (r for r in rows if r['region']=='fullSuit'):
            name=row['source']; record=records[name]
            if name in seen: continue
            seen.add(name)
            if record['personCount']!=1:
                skipped.append({'source':name,'reason':'multiple_people'}); continue
            with Image.open(args.folder/'原始照片'/name) as source:
                image=ImageOps.exif_transpose(source).convert('RGB')
            small=image.copy(); small.thumbnail((1024,1024))
            poses=detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB,data=np.asarray(small))).pose_landmarks
            if len(poses)!=1:
                skipped.append({'source':name,'reason':'pose_count'}); continue
            points=poses[0]; w,h=image.size
            def point(i): return np.array([points[i].x*w,points[i].y*h])
            def visible(ids): return all((points[i].visibility or 0)>=.5 for i in ids)
            if not visible([11,12,23,24]):
                skipped.append({'source':name,'reason':'shoulder_hip_visibility'}); continue
            shoulders=(point(11)+point(12))/2; hips=(point(23)+point(24))/2
            span=abs(point(11)[0]-point(12)[0]); torso=hips[1]-shoulders[1]
            if span<12 or torso<12:
                skipped.append({'source':name,'reason':'invalid_geometry'}); continue
            cx,cy=shoulders; hx,hy=hips
            def box(x1,y1,x2,y2):
                return (max(0,round(x1)),max(0,round(y1)),min(w,round(x2)),min(h,round(y2)))
            boxes={
                'front':box(cx-.5*span,cy-.32*span,cx+.5*span,cy+.65*span),
                'collar':box(cx-.36*span,cy-.30*span,cx+.36*span,cy+.20*span),
                'body':box(min(cx,hx)-.38*span,cy-.08*span,max(cx,hx)+.38*span,hy+.05*span),
                'waist':box(hx-.42*span,hy-.30*torso,hx+.42*span,hy+.35*torso)}
            if visible([25,26]):
                knee_y=(point(25)[1]+point(26)[1])/2
                boxes['type']=box(min(cx,hx)-.48*span,cy-.20*span,max(cx,hx)+.48*span,knee_y+.18*span)
            files={}
            for part,bounds in boxes.items():
                if bounds[2]-bounds[0]<8 or bounds[3]-bounds[1]<8: continue
                dest=args.output/part/(Path(name).stem+'.jpg'); dest.parent.mkdir(exist_ok=True)
                image.crop(bounds).save(dest,quality=95); files[part]=str(dest.relative_to(args.output))
            output.append({'source':name,'split':record['split'],'group':record['captureGroup'],
                           'suitLabel':row['photoLabel'],'note':row['pptNote'],'files':files,
                           'type':None,'partLabels':{}})
    (args.output/'index.json').write_text(json.dumps(output,ensure_ascii=False,indent=2),encoding='utf-8')
    (args.output/'skipped.json').write_text(json.dumps(skipped,ensure_ascii=False,indent=2),encoding='utf-8')
    print('cropped',len(output),'skipped',len(skipped))


if __name__=='__main__': main()
