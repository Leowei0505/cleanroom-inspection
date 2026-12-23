import { detectYoloPpeModel, parseYoloV8Output } from './yoloPpeDetectionService.js'

export const YOLO11N_HAND_LOCALIZER_VERSION = 'gestify-yolo11n-hagrid-hand-locator-int8-v1'
export const YOLO11N_HAND_LOCALIZER_URL = `${import.meta.env?.BASE_URL || '/'}models/yolo11n-hand-locator-int8.onnx`
export const YOLO11N_HAND_LOCALIZER_SHA256 = 'a538d8a7ae60046d86159b45bd55f70142a1089dc12651e67f10dab87e00d34e'
export const YOLO11N_HAND_LOCALIZER_CLASSES = Object.freeze(Array.from({ length: 10 }, (_, index) => `gesture-${index}`))
export const YOLO11N_HAND_LOCALIZER_CONFIG = Object.freeze({
  inputSize: 640,
  // Low-confidence boxes were common in this generic hand-gesture model.
  // Keep the threshold conservative and let Pose fill missing sides.
  confidenceThreshold: 0.1,
  nmsIouThreshold: 0.45,
  crossClassNmsIouThreshold: 0.45,
  maximumWristDistanceInShoulderWidths: 0.8,
})

const HAND_ROI_IDS = Object.freeze(['leftHand', 'rightHand'])

export async function detectYolo11nHands(image, { confidenceThreshold = YOLO11N_HAND_LOCALIZER_CONFIG.confidenceThreshold } = {}) {
  const modelConfig = {
    modelVersion: YOLO11N_HAND_LOCALIZER_VERSION,
    modelUrl: YOLO11N_HAND_LOCALIZER_URL,
    modelSha256: YOLO11N_HAND_LOCALIZER_SHA256,
    classNames: YOLO11N_HAND_LOCALIZER_CLASSES,
    targetClassId: 0,
    config: { ...YOLO11N_HAND_LOCALIZER_CONFIG, confidenceThreshold },
  }
  const result = await detectYoloPpeModel(image, modelConfig)
  const detections = collapseGestureClassesToHands(result.detections || [], YOLO11N_HAND_LOCALIZER_CONFIG.crossClassNmsIouThreshold)
  return {
    ...result,
    modelPurpose: 'direct_hand_roi_localization_only',
    detections,
    targetDetections: detections,
  }
}

export function parseYolo11nHandOutput(output, transform, config = YOLO11N_HAND_LOCALIZER_CONFIG) {
  return collapseGestureClassesToHands(
    parseYoloV8Output(output, transform, config, YOLO11N_HAND_LOCALIZER_CLASSES),
    config.crossClassNmsIouThreshold,
  )
}

export function replaceHandRoisWithYoloDetections(roiSet, detection, landmarks, sourceSize = detection?.sourceSize || roiSet?.sourceSize) {
  if (!roiSet || !detection?.available || !Array.isArray(detection.detections) || !validImageSize(sourceSize)) {
    return {
      roiSet,
      directRoiIds: [],
      poseFallbackRoiIds: HAND_ROI_IDS.filter((id) => isUsableRoi(findRoi(roiSet, id))),
      modelAvailable: Boolean(detection?.available),
      reasonCode: detection?.available ? 'no_usable_hand_detections' : 'hand_model_unavailable',
    }
  }

  const shoulderWidth = estimateShoulderWidth(landmarks)
  const wristCandidates = HAND_ROI_IDS.flatMap((id) => {
    const side = id === 'leftHand' ? 'left' : 'right'
    const wrist = getPosePoint(landmarks, `${side}Wrist`)
    if (!isVisiblePoint(wrist) || !Number.isFinite(shoulderWidth) || shoulderWidth <= 0) return []
    return detection.detections.map((hand, index) => {
      const roi = normalizeDetection(hand, sourceSize, id)
      if (!roi) return null
      const distance = pointToRoiDistance(wrist, roi) / shoulderWidth
      if (distance > YOLO11N_HAND_LOCALIZER_CONFIG.maximumWristDistanceInShoulderWidths) return null
      return {
        id,
        roi,
        detectionIndex: index,
        distance,
        score: distance + (1 - clamp(Number(hand.confidence) || 0, 0, 1)) * 0.08,
      }
    }).filter(Boolean)
  }).sort((a, b) => a.score - b.score)

  const selected = new Map()
  const usedDetections = new Set()
  for (const candidate of wristCandidates) {
    if (selected.has(candidate.id) || usedDetections.has(candidate.detectionIndex)) continue
    selected.set(candidate.id, candidate.roi)
    usedDetections.add(candidate.detectionIndex)
  }
  if (!selected.size) {
    return {
      roiSet,
      directRoiIds: [],
      poseFallbackRoiIds: HAND_ROI_IDS.filter((id) => isUsableRoi(findRoi(roiSet, id))),
      modelAvailable: true,
      reasonCode: 'hand_detections_not_associated_to_wrists',
    }
  }

  const replacements = Object.fromEntries(selected)
  const nextRoiSet = {
    ...roiSet,
    ...replacements,
    mainRois: replaceRoiList(roiSet.mainRois, replacements),
    analysisRois: replaceRoiList(roiSet.analysisRois || roiSet.mainRois, replacements),
    displayRois: replaceRoiList(roiSet.displayRois || roiSet.mainRois, replacements),
  }
  return {
    roiSet: nextRoiSet,
    directRoiIds: HAND_ROI_IDS.filter((id) => selected.has(id)),
    poseFallbackRoiIds: HAND_ROI_IDS.filter((id) => !selected.has(id) && isUsableRoi(findRoi(roiSet, id))),
    modelAvailable: true,
    reasonCode: 'direct_hand_boxes_applied_with_pose_fallback',
  }
}

// Convert normalized direct hand detections into the wrist-region pixel boxes
// consumed by the V4.8.2 glove head. Pose-generated hand-only boxes remain
// untouched, and only sides explicitly marked as direct YOLO detections change.
export function applyLocalizedHandsToPrecisionBoxes(boxes, roiSet, directRoiIds, width, height) {
  const nextBoxes = { ...boxes }
  const pixelKeys = { leftHand: 'wristL', rightHand: 'wristR' }
  for (const roiId of directRoiIds || []) {
    const pixelKey = pixelKeys[roiId]
    const roi = findRoi(roiSet, roiId)
    if (!pixelKey || !isUsableRoi(roi) || !validImageSize({ width, height })) continue
    const left = clamp(Math.round(roi.x * width), 0, width)
    const top = clamp(Math.round(roi.y * height), 0, height)
    const right = clamp(Math.round((roi.x + roi.width) * width), 0, width)
    const bottom = clamp(Math.round((roi.y + roi.height) * height), 0, height)
    if (right - left > 10 && bottom - top > 10) nextBoxes[pixelKey] = [left, top, right, bottom]
  }
  return nextBoxes
}

function normalizeDetection(detection, sourceSize, id) {
  const x = Number(detection?.x)
  const y = Number(detection?.y)
  const width = Number(detection?.width)
  const height = Number(detection?.height)
  if (![x, y, width, height].every(Number.isFinite) || width < 8 || height < 8) return null
  const left = clamp(x / sourceSize.width, 0, 1)
  const top = clamp(y / sourceSize.height, 0, 1)
  const right = clamp((x + width) / sourceSize.width, 0, 1)
  const bottom = clamp((y + height) / sourceSize.height, 0, 1)
  if (right - left < 0.004 || bottom - top < 0.004) return null
  return {
    id,
    label: id === 'leftHand' ? '左手' : '右手',
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    localizationSource: YOLO11N_HAND_LOCALIZER_VERSION,
    quality: {
      valid: true,
      qualityScore: 1,
      reasonCode: 'direct_yolo11n_hand_box',
      source: YOLO11N_HAND_LOCALIZER_VERSION,
      modelConfidence: Number.isFinite(Number(detection?.confidence)) ? Number(detection.confidence) : null,
      landmarksUsed: [],
      fallback: false,
    },
  }
}

function replaceRoiList(list, replacements) {
  if (!Array.isArray(list)) return []
  return list.map((roi) => replacements[roi?.id] || roi)
}

function findRoi(roiSet, id) {
  return roiSet?.mainRois?.find((roi) => roi?.id === id) || roiSet?.[id] || null
}

function estimateShoulderWidth(landmarks) {
  const left = getPosePoint(landmarks, 'leftShoulder')
  const right = getPosePoint(landmarks, 'rightShoulder')
  if (!isVisiblePoint(left) || !isVisiblePoint(right)) return null
  return Math.hypot(left.x - right.x, left.y - right.y)
}

function getPosePoint(landmarks, key) {
  if (!Array.isArray(landmarks)) return landmarks?.[key]
  const indices = { leftShoulder: 11, rightShoulder: 12, leftWrist: 15, rightWrist: 16 }
  return landmarks[indices[key]] || null
}

function pointToRoiDistance(point, roi) {
  const dx = Math.max(roi.x - point.x, 0, point.x - roi.x - roi.width)
  const dy = Math.max(roi.y - point.y, 0, point.y - roi.y - roi.height)
  return Math.hypot(dx, dy)
}

function isVisiblePoint(point) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.y) && Number(point.visibility) >= 0.25
}

function isUsableRoi(roi) {
  return Boolean(roi?.quality?.valid && Number(roi.quality.qualityScore) >= 0.25
    && Number(roi.width) > 0 && Number(roi.height) > 0)
}

function validImageSize(size) {
  return Number.isFinite(size?.width) && size.width > 0 && Number.isFinite(size?.height) && size.height > 0
}

function collapseGestureClassesToHands(detections, iouThreshold) {
  const sorted = [...detections].filter((detection) => finiteBox(detection))
    .sort((a, b) => (Number(b.confidence) || 0) - (Number(a.confidence) || 0))
  const hands = []
  for (const detection of sorted) {
    if (hands.some((existing) => intersectionOverUnion(existing, detection) >= iouThreshold)) continue
    hands.push({ ...detection, classId: 0, className: 'hand' })
  }
  return hands
}

function finiteBox(box) {
  return [box?.x, box?.y, box?.width, box?.height].every(Number.isFinite) && box.width > 0 && box.height > 0
}

function intersectionOverUnion(a, b) {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top)
  const union = a.width * a.height + b.width * b.height - intersection
  return union > 0 ? intersection / union : 0
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

