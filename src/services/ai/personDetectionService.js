import { detectYoloPpeModel } from './yoloPpeDetectionService.js'

export const PERSON_MODEL_VERSION = 'yolov8n-coco-person-v8.3.0'
export const PERSON_MODEL_SHA256 = '56cc5e39c415bde9b4b594fe458d1becbd5ed2081feca409b677c47ea9f7a3e3'
export const PERSON_MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/person.onnx`
export const PERSON_MODEL_CONFIG = Object.freeze({ inputSize: 320, confidenceThreshold: 0.25, nmsIouThreshold: 0.45 })
export const PERSON_CLASS_NAMES = Object.freeze([
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat', 'traffic light',
  'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat', 'dog', 'horse', 'sheep', 'cow',
  'elephant', 'bear', 'zebra', 'giraffe', 'backpack', 'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee',
  'skis', 'snowboard', 'sports ball', 'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard',
  'tennis racket', 'bottle', 'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple',
  'sandwich', 'orange', 'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair', 'couch',
  'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse', 'remote', 'keyboard',
  'cell phone', 'microwave', 'oven', 'toaster', 'sink', 'refrigerator', 'book', 'clock', 'vase',
  'scissors', 'teddy bear', 'hair drier', 'toothbrush',
])

export const PERSON_DETECTOR_CONFIG = Object.freeze({
  modelVersion: PERSON_MODEL_VERSION,
  modelUrl: PERSON_MODEL_URL,
  modelSha256: PERSON_MODEL_SHA256,
  classNames: PERSON_CLASS_NAMES,
  targetClassId: 0,
  config: PERSON_MODEL_CONFIG,
})

export async function detectPeople(image) {
  const result = await detectYoloPpeModel(image, PERSON_DETECTOR_CONFIG)
  return {
    ...result,
    modelPurpose: 'person_localization_only',
    personCount: (result.detections || []).filter((detection) => detection.classId === 0).length,
    personDetections: (result.detections || []).filter((detection) => detection.classId === 0),
  }
}

/**
 * Select one inspection subject from full-person detections. The largest box is
 * treated as the foreground subject. Near-equal boxes prefer the one closer to
 * the image center, then the higher-confidence detection.
 */
export function selectPrimaryPersonDetection(detections = [], sourceSize = {}) {
  const width = Number(sourceSize.width)
  const height = Number(sourceSize.height)
  if (!Array.isArray(detections) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null

  const valid = detections.filter((detection) => detection?.classId === 0
    && [detection.x, detection.y, detection.width, detection.height, detection.confidence].every(Number.isFinite)
    && detection.width > 0 && detection.height > 0)
  if (!valid.length) return null

  const imageArea = width * height
  const centerDistance = (detection) => Math.hypot(
    (detection.x + detection.width / 2) / width - 0.5,
    (detection.y + detection.height / 2) / height - 0.5,
  )
  const largestArea = Math.max(...valid.map((detection) => detection.width * detection.height))
  const nearLargest = valid.filter((detection) => largestArea - detection.width * detection.height <= imageArea * 0.015)
  return [...nearLargest].sort((a, b) => {
    const centerDelta = centerDistance(a) - centerDistance(b)
    if (Math.abs(centerDelta) > 1e-6) return centerDelta
    const areaDelta = (b.width * b.height) - (a.width * a.height)
    if (areaDelta) return areaDelta
    return b.confidence - a.confidence
  })[0]
}
