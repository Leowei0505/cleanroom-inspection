"""Recrop mask photos around the nose, cheeks and chin from original images."""
import json
from pathlib import Path

import mediapipe as mp
import numpy as np
from mediapipe.tasks import python
from mediapipe.tasks.python import vision
from PIL import Image, ImageOps

PROJECT = Path(__file__).resolve().parents[2]
ROOT = Path(r'C:\Users\user\Desktop\無塵一新版本')
STAGE = ROOT/'口罩重新裁切第二版暫存'


def main():
    rows = json.loads((ROOT/'裁切索引.json').read_text(encoding='utf-8'))
    masks = [r for r in rows if r['region']=='mask']
    STAGE.mkdir(exist_ok=False)
    options = vision.PoseLandmarkerOptions(base_options=python.BaseOptions(
        model_asset_path=str(PROJECT/'public/models/pose_landmarker_lite.task')),
        running_mode=vision.RunningMode.IMAGE, num_poses=4)
    results, issues = [], []
    with vision.PoseLandmarker.create_from_options(options) as detector:
        for name in sorted({r['source'] for r in masks}):
            entries = [r for r in masks if r['source']==name]
            with Image.open(ROOT/'原始照片'/name) as source:
                image = ImageOps.exif_transpose(source).convert('RGB')
            small=image.copy(); small.thumbnail((1024,1024))
            detected=detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB,data=np.asarray(small))).pose_landmarks
            for index,row in enumerate(entries):
                bounds=None
                if index < len(detected):
                    points=detected[index]
                    if all((points[i].visibility or 0)>=0.5 for i in (0,2,5)):
                        nose, left, right=(points[i] for i in (0,2,5))
                        eye_span=abs(left.x-right.x)*image.width
                        eye_y=(left.y+right.y)/2*image.height
                        nose_y=nose.y*image.height
                        depth=nose_y-eye_y
                        if eye_span>=8 and depth>=3:
                            cx=(left.x+right.x)/2*image.width
                            bounds=(cx-1.05*eye_span,nose_y-.85*depth,cx+1.05*eye_span,nose_y+1.55*depth)
                if bounds is None:
                    issues.append({'photo':name,'file':row['file'],'reason':'face_landmarks_insufficient'})
                    continue
                l,t,r,b=bounds
                box=(max(0,round(l)),max(0,round(t)),min(image.width,round(r)),min(image.height,round(b)))
                if box[2]-box[0]<8 or box[3]-box[1]<8:
                    issues.append({'photo':name,'reason':'invalid_bounds'}); continue
                destination=STAGE/('合格' if row['photoLabel']=='PASS' else 'NG')/Path(row['file']).name
                destination.parent.mkdir(parents=True,exist_ok=True)
                image.crop(box).save(destination,quality=96)
                results.append({**row,'pixelBounds':box,'focus':'nose_mask_cheeks_chin',
                                'localization':'pose_eye_nose_geometry','stageFile':str(destination.relative_to(STAGE))})
    for label in ('合格','NG'): (STAGE/label).mkdir(exist_ok=True)
    (STAGE/'索引.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
    (STAGE/'定位待確認.json').write_text(json.dumps(issues,ensure_ascii=False,indent=2),encoding='utf-8')
    print(f'cropped={len(results)} expected={len(masks)} issues={len(issues)}')


if __name__=='__main__': main()
