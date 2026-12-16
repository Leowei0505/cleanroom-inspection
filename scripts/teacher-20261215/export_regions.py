"""Export source photos and project Pose ROIs into a reviewable folder."""
import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import mediapipe as mp
from mediapipe.tasks import python
from mediapipe.tasks.python import vision
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
NAMES = 'nose leftEye rightEye leftEar rightEar mouthLeft mouthRight leftShoulder rightShoulder leftElbow rightElbow leftWrist rightWrist leftPinky rightPinky leftIndex rightIndex leftThumb rightThumb leftHip rightHip leftKnee rightKnee leftAnkle rightAnkle leftHeel rightHeel leftFootIndex rightFootIndex'.split()
INDICES = [0, 2, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]
REGIONS = {'head': ('頭部', 'hood'), 'hood': ('頭套', 'hood'), 'mask': ('口罩', 'mask'),
           'chest': ('胸部', 'suit'), 'fullSuit': ('無塵衣', 'suit'), 'upperGarment': ('上身', 'suit'),
           'lowerGarment': ('下身', 'suit'), 'collar': ('領口', 'suit'), 'zipper': ('前襟', 'suit'),
           'leftSleeve': ('左袖', 'suit'), 'rightSleeve': ('右袖', 'suit'),
           'leftHand': ('左手', 'gloves'), 'rightHand': ('右手', 'gloves'),
           'leftFoot': ('左腳', 'shoes'), 'rightFoot': ('右腳', 'shoes')}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dataset', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    manifest = json.loads((args.dataset / 'manifest.json').read_text(encoding='utf-8'))
    args.output.mkdir(parents=True, exist_ok=False)
    originals = args.output / '原始照片'
    originals.mkdir()
    options = vision.PoseLandmarkerOptions(
        base_options=python.BaseOptions(model_asset_path=str(ROOT / 'public/models/pose_landmarker_lite.task')),
        running_mode=vision.RunningMode.IMAGE, num_poses=4)
    poses, failures = [], []
    with vision.PoseLandmarker.create_from_options(options) as detector:
        for record in manifest['photos']:
            path = args.dataset / record['split'] / 'images' / record['photo']
            (originals / path.name).write_bytes(path.read_bytes())
            with Image.open(path) as source:
                image = ImageOps.exif_transpose(source).convert('RGB')
            image.thumbnail((1024, 1024))
            try:
                result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=__import__('numpy').asarray(image)))
                if not result.pose_landmarks:
                    failures.append({'photo': path.name, 'reason': 'no_pose'})
                for index, landmarks in enumerate(result.pose_landmarks):
                    points = {name: {'x': landmarks[i].x, 'y': landmarks[i].y, 'visibility': landmarks[i].visibility or 0} for name, i in zip(NAMES, INDICES)}
                    poses.append({'photo': path.name, 'person': index, 'personCount': len(result.pose_landmarks),
                                  'width': ImageOps.exif_transpose(Image.open(path)).width,
                                  'height': ImageOps.exif_transpose(Image.open(path)).height,
                                  'landmarks': points, 'labels': record['manualLabels'], 'split': record['split'],
                                  'sourceDeck': record['sourceDeck'], 'sourceSlide': record['sourceSlide']})
            except Exception as exc:
                failures.append({'photo': path.name, 'reason': str(exc)})
    with tempfile.TemporaryDirectory() as temporary:
        data = Path(temporary) / 'poses.json'
        data.write_text(json.dumps(poses), encoding='utf-8')
        completed = subprocess.run(['node', str(Path(__file__).with_name('pose_rois.mjs')), str(data)], capture_output=True, check=True, encoding='utf-8')
    resolved = json.loads(completed.stdout)
    index_rows = []
    for row in resolved:
        if row.get('error'):
            failures.append({'photo': row['photo'], 'reason': row['error']})
            continue
        with Image.open(originals / row['photo']) as source:
            image = ImageOps.exif_transpose(source).convert('RGB')
        for roi in row['rois']:
            if roi['id'] not in REGIONS:
                continue
            label, category = REGIONS[roi['id']]
            verdict = row['labels'][category]
            folder = args.output / '訓練區域' / label / ('合格' if verdict == 'PASS' else 'NG')
            folder.mkdir(parents=True, exist_ok=True)
            x, y, w, h = (roi[k] for k in ('x', 'y', 'width', 'height'))
            box = (max(0, round(x*image.width)), max(0, round(y*image.height)),
                   min(image.width, round((x+w)*image.width)), min(image.height, round((y+h)*image.height)))
            if box[2]-box[0] < 8 or box[3]-box[1] < 8:
                continue
            name = f"{Path(row['photo']).stem}-p{row['person']+1}-{roi['id']}.jpg"
            image.crop(box).save(folder / name, quality=95)
            index_rows.append({'file': str((folder / name).relative_to(args.output)), 'source': row['photo'],
                               'region': roi['id'], 'photoLabel': verdict, 'split': row['split'],
                               'personCountDetected': row['personCount'], 'labelScope': 'whole_photo',
                               'pixelBounds': box, 'sourceDeck': row['sourceDeck'], 'sourceSlide': row['sourceSlide']})
    (args.output / '裁切索引.json').write_text(json.dumps(index_rows, ensure_ascii=False, indent=2), encoding='utf-8')
    (args.output / '定位異常.json').write_text(json.dumps(failures, ensure_ascii=False, indent=2), encoding='utf-8')
    (args.output / '使用說明.txt').write_text('原始照片依來源保留。訓練區域依專案 Pose ROI 規則裁切，NG／合格取自 PPT 照片判讀。\n衣服子區域沿用整件無塵衣標籤，手腳沿用整張照片的對應項目標籤。多人照片與左右部位可能需要人工確認。索引保留原始分組，訓練時應維持分組以避免照片洩漏。\n', encoding='utf-8')
    print(f'photos={len(manifest["photos"])} poses={len(poses)} crops={len(index_rows)} issues={len(failures)}')


if __name__ == '__main__':
    main()
