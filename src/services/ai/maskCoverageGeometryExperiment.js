const MASK_CLASS_ID = 4

export const MASK_COVERAGE_GEOMETRY_CONFIG = Object.freeze({
  minimumDetectionConfidence: 0.5,
  minimumDetectionInsideFaceRatio: 0.35,
  minimumLandmarkConfidence: 0.5,
  pointMarginFaceWidth: 0.03,
  clearNoseExposureFaceHeight: 0.08,
})

export function analyzeMaskCoverageGeometry({ detections = [], detectionAvailable = true, landmarks, faceRoi, imageWidth, imageHeight, config = {} }) {
  const thresholds = { ...MASK_COVERAGE_GEOMETRY_CONFIG, ...config }
  if (detectionAvailable === false) return unknown('mask_detector_inference_error')
  const face = toPixelBox(faceRoi, imageWidth, imageHeight)
  if (!face || !Number.isFinite(imageWidth) || !Number.isFinite(imageHeight)) return unknown('face_roi_invalid')

  const candidates = detections
    .filter((detection) => detection.classId === MASK_CLASS_ID && Number.isFinite(detection.confidence)
      && detection.confidence >= thresholds.minimumDetectionConfidence)
    .map((detection) => ({ detection, metrics: boxInsideRatio(detection, face) }))
    .filter(({ detection, metrics }) => pointInBox(center(detection), face)
      && metrics.detectionInsideFaceRatio >= thresholds.minimumDetectionInsideFaceRatio)
    .sort((a, b) => b.detection.confidence - a.detection.confidence)

  if (!candidates.length) {
    const hasMaskDetection = detections.some((detection) => detection.classId === MASK_CLASS_ID)
    return unknown(hasMaskDetection ? 'mask_detection_not_associated_to_face' : 'mask_detection_missing', {
      maskPresence: hasMaskDetection ? 'CANDIDATE_UNASSOCIATED' : 'UNKNOWN',
    })
  }

  const { detection, metrics } = candidates[0]
  const points = ['nose', 'mouthLeft', 'mouthRight'].map((name) => ({ name, ...toPixelLandmark(landmarks?.[name], imageWidth, imageHeight) }))
  if (points.some((point) => !point.valid || point.confidence < thresholds.minimumLandmarkConfidence)) {
    return unknown('required_face_landmarks_unreliable', {
      maskPresence: 'CANDIDATE', detection, metrics, landmarks: points,
    })
  }

  const margin = face.width * thresholds.pointMarginFaceWidth
  const pointCoverage = Object.fromEntries(points.map((point) => [
    point.name,
    point.name === 'nose'
      ? pointStrictlyInBox(point, detection)
      : pointInBox(point, detection, margin),
  ]))
  const mouthCovered = pointCoverage.mouthLeft && pointCoverage.mouthRight
  const noseCovered = pointCoverage.nose
  let status = 'UNKNOWN'
  let reasonCode = 'mask_box_coverage_ambiguous'
  if (noseCovered && mouthCovered) {
    status = 'PASS_CANDIDATE'
    reasonCode = 'mask_box_contains_nose_and_mouth_landmarks'
  } else if (mouthCovered && points[0].y < detection.y - face.height * thresholds.clearNoseExposureFaceHeight) {
    status = 'NG_CANDIDATE'
    reasonCode = 'mask_box_covers_mouth_but_is_clearly_below_nose'
  }

  return {
    status,
    reasonCode,
    implementationStatus: 'EXPERIMENT_ONLY',
    maskPresence: 'CANDIDATE',
    noseCovered: noseCovered ? 'PASS_CANDIDATE' : status === 'NG_CANDIDATE' ? 'NG_CANDIDATE' : 'UNKNOWN',
    mouthCovered: mouthCovered ? 'PASS_CANDIDATE' : 'UNKNOWN',
    detection: { ...detection },
    detectionAssociation: metrics,
    landmarks: points.map(({ name, x, y, confidence }) => ({ name, x, y, confidence })),
    pointCoverage,
    thresholds,
  }
}

function unknown(reasonCode, extra = {}) {
  return {
    status: 'UNKNOWN', reasonCode, implementationStatus: 'EXPERIMENT_ONLY',
    maskPresence: 'UNKNOWN', noseCovered: 'UNKNOWN', mouthCovered: 'UNKNOWN', ...extra,
  }
}

function toPixelBox(roi, width, height) {
  if (!roi || ![roi.x, roi.y, roi.width, roi.height].every(Number.isFinite)
    || !Number.isFinite(width) || !Number.isFinite(height) || roi.width <= 0 || roi.height <= 0) return null
  return { x: roi.x * width, y: roi.y * height, width: roi.width * width, height: roi.height * height }
}

function toPixelLandmark(landmark, width, height) {
  const confidence = Math.min(landmark?.visibility ?? 1, landmark?.presence ?? 1)
  const valid = Number.isFinite(landmark?.x) && Number.isFinite(landmark?.y)
    && landmark.x >= 0 && landmark.x <= 1 && landmark.y >= 0 && landmark.y <= 1
  return { x: (landmark?.x ?? 0) * width, y: (landmark?.y ?? 0) * height, confidence, valid }
}

function center(box) { return { x: box.x + box.width / 2, y: box.y + box.height / 2 } }

function pointInBox(point, box, margin = 0) {
  return point.x >= box.x - margin && point.x <= box.x + box.width + margin
    && point.y >= box.y - margin && point.y <= box.y + box.height + margin
}

function pointStrictlyInBox(point, box) {
  return point.x > box.x && point.x < box.x + box.width
    && point.y > box.y && point.y < box.y + box.height
}

function boxInsideRatio(box, container) {
  const left = Math.max(box.x, container.x)
  const top = Math.max(box.y, container.y)
  const right = Math.min(box.x + box.width, container.x + container.width)
  const bottom = Math.min(box.y + box.height, container.y + container.height)
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top)
  return { intersectionOverDetection: intersection / Math.max(1, box.width * box.height), detectionInsideFaceRatio: intersection / Math.max(1, box.width * box.height) }
}
