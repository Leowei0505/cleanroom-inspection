import { POSE_CONFIG } from './poseService.js'

export const ROI_CONFIG = Object.freeze({
  headWidthScale: 0.52,
  headHeightScale: 0.7,
  headTopScale: 0.27,
  headBottomCenterScale: 0.42,
  chestHorizontalMarginScale: 0.1,
  chestTopMarginScale: 0.04,
  chestBottomMarginScale: 0.05,
  handDistalScale: 0.34,
  handProximalScale: 0.08,
  handPaddingScale: 0.12,
  footPaddingScale: 0.11,
})

const REQUIRED_LANDMARKS = Object.freeze([
  'nose',
  'leftShoulder', 'rightShoulder',
  'leftWrist', 'rightWrist',
  'leftHip', 'rightHip',
  'leftAnkle', 'rightAnkle',
  'leftHeel', 'rightHeel',
  'leftFootIndex', 'rightFootIndex',
])

const manualRois = [
  { id: 'head', label: '頭部', x: 0.35, y: 0.15, width: 0.3, height: 0.22 },
  { id: 'chest', label: '胸口', x: 0.29, y: 0.31, width: 0.42, height: 0.38 },
  // LEFT/RIGHT are the photographed person's sides, never the viewer's mirrored sides.
  { id: 'rightHand', label: '右手', x: 0.25, y: 0.54, width: 0.15, height: 0.18 },
  { id: 'leftHand', label: '左手', x: 0.6, y: 0.54, width: 0.15, height: 0.18 },
  { id: 'rightFoot', label: '右腳', x: 0.35, y: 0.82, width: 0.15, height: 0.17 },
  { id: 'leftFoot', label: '左腳', x: 0.5, y: 0.82, width: 0.15, height: 0.17 },
]

export function getManualRois() {
  return manualRois.map(normalizeRoi)
}

export function validateCompleteBody(landmarks) {
  if (!landmarks) return { valid: false, reason: 'no_person', missing: [] }

  const missing = REQUIRED_LANDMARKS.filter((name) => {
    const landmark = landmarks[name]
    return !landmark || landmark.visibility <= POSE_CONFIG.visibilityThreshold
  })
  if (missing.length) return { valid: false, reason: 'low_visibility', missing }

  const headLandmarks = ['nose', 'leftEye', 'rightEye', 'leftEar', 'rightEar']
    .map((name) => landmarks[name])
    .filter((landmark) => landmark && landmark.visibility > POSE_CONFIG.visibilityThreshold)
  if (headLandmarks.some(({ y }) => y <= POSE_CONFIG.topBoundaryMargin)) {
    return { valid: false, reason: 'incomplete_body', missing: ['head_boundary'] }
  }

  const footLandmarks = [
    landmarks.leftHeel, landmarks.rightHeel,
    landmarks.leftFootIndex, landmarks.rightFootIndex,
  ]
  if (footLandmarks.some(({ y }) => y >= 1 - POSE_CONFIG.bottomBoundaryMargin)) {
    return { valid: false, reason: 'incomplete_body', missing: ['foot_boundary'] }
  }

  return { valid: true, reason: null, missing: [] }
}

export function normalizeRoi(roi = {}) {
  const width = clampUnit(roi.width)
  const height = clampUnit(roi.height)

  return {
    id: String(roi.id ?? ''),
    label: String(roi.label ?? ''),
    x: clampUnit(roi.x, 1 - width),
    y: clampUnit(roi.y, 1 - height),
    width,
    height,
  }
}

export function clampRoi(roi = {}) {
  return normalizeRoi(roi)
}

export function createHeadRoiFromPose(landmarks, shoulderWidth = getShoulderWidth(landmarks)) {
  const faceLandmarks = ['leftEye', 'rightEye', 'leftEar', 'rightEar', 'nose']
    .map((name) => landmarks[name])
    .filter(isVisible)
  const faceCenter = averagePoint(faceLandmarks)
  const centerX = faceCenter?.x ?? midpoint(landmarks.leftShoulder.x, landmarks.rightShoulder.x)
  const centerY = landmarks.nose.y
  const width = shoulderWidth * ROI_CONFIG.headWidthScale
  const height = shoulderWidth * ROI_CONFIG.headHeightScale
  const top = Math.min(centerY - shoulderWidth * ROI_CONFIG.headTopScale, centerY - height * ROI_CONFIG.headBottomCenterScale)
  return makeRoi('head', 'HEAD', centerX - width / 2, top, width, height)
}

export function createChestRoiFromPose(landmarks, shoulderWidth = getShoulderWidth(landmarks)) {
  const left = Math.min(landmarks.leftShoulder.x, landmarks.rightShoulder.x)
  const right = Math.max(landmarks.leftShoulder.x, landmarks.rightShoulder.x)
  const top = Math.min(landmarks.leftShoulder.y, landmarks.rightShoulder.y)
  const bottom = Math.max(landmarks.leftHip.y, landmarks.rightHip.y)
  const horizontalMargin = shoulderWidth * ROI_CONFIG.chestHorizontalMarginScale
  return makeRoi(
    'chest', 'CHEST',
    left - horizontalMargin,
    top - shoulderWidth * ROI_CONFIG.chestTopMarginScale,
    right - left + horizontalMargin * 2,
    bottom - top + shoulderWidth * (ROI_CONFIG.chestTopMarginScale + ROI_CONFIG.chestBottomMarginScale),
  )
}

export function createHandRoisFromPose(landmarks, shoulderWidth = getShoulderWidth(landmarks)) {
  return ['left', 'right'].map((side) => {
    const wrist = landmarks[`${side}Wrist`]
    const elbow = landmarks[`${side}Elbow`]
    const vector = elbow
      ? { x: wrist.x - elbow.x, y: wrist.y - elbow.y }
      : { x: 0, y: 1 }
    const vectorLength = Math.hypot(vector.x, vector.y) || 1
    const distalDistance = shoulderWidth * ROI_CONFIG.handDistalScale
    const proximalDistance = shoulderWidth * ROI_CONFIG.handProximalScale
    const palmTip = {
      x: wrist.x + vector.x / vectorLength * distalDistance,
      y: wrist.y + vector.y / vectorLength * distalDistance,
    }
    const cuff = {
      x: wrist.x - vector.x / vectorLength * proximalDistance,
      y: wrist.y - vector.y / vectorLength * proximalDistance,
    }
    return paddedPointRoi(`${side}Hand`, `${side.toUpperCase()} HAND`, [cuff, wrist, palmTip], shoulderWidth * ROI_CONFIG.handPaddingScale)
  })
}

export function createFootRoisFromPose(landmarks, shoulderWidth = getShoulderWidth(landmarks)) {
  return ['left', 'right'].map((side) => paddedPointRoi(
    `${side}Foot`, `${side.toUpperCase()} FOOT`,
    [landmarks[`${side}Ankle`], landmarks[`${side}Heel`], landmarks[`${side}FootIndex`]],
    shoulderWidth * ROI_CONFIG.footPaddingScale,
  ))
}

export function createRoisFromPose(landmarks) {
  const validation = validateCompleteBody(landmarks)
  if (!validation.valid) {
    const error = new Error('未偵測到完整人體')
    error.reason = validation.reason
    error.missing = validation.missing
    throw error
  }

  const shoulderWidth = getShoulderWidth(landmarks)
  if (!Number.isFinite(shoulderWidth) || shoulderWidth <= 0) {
    const error = new Error('無法可靠計算肩寬')
    error.reason = 'incomplete_body'
    throw error
  }

  return [
    createHeadRoiFromPose(landmarks, shoulderWidth),
    createChestRoiFromPose(landmarks, shoulderWidth),
    ...createHandRoisFromPose(landmarks, shoulderWidth),
    ...createFootRoisFromPose(landmarks, shoulderWidth),
  ].map(normalizeRoi)
}

export function getShoulderWidth(landmarks) {
  const left = landmarks?.leftShoulder
  const right = landmarks?.rightShoulder
  if (!left || !right) return 0
  return Math.hypot(right.x - left.x, right.y - left.y)
}

function paddedPointRoi(id, label, points, padding) {
  const validPoints = points.filter(Boolean)
  const minX = Math.min(...validPoints.map(({ x }) => x))
  const maxX = Math.max(...validPoints.map(({ x }) => x))
  const minY = Math.min(...validPoints.map(({ y }) => y))
  const maxY = Math.max(...validPoints.map(({ y }) => y))
  return makeRoi(id, label, minX - padding, minY - padding, maxX - minX + padding * 2, maxY - minY + padding * 2)
}

function makeRoi(id, label, x, y, width, height) {
  const safeWidth = clampUnit(width)
  const safeHeight = clampUnit(height)
  return normalizeRoi({ id, label, x: clampUnit(x, 1 - safeWidth), y: clampUnit(y, 1 - safeHeight), width: safeWidth, height: safeHeight })
}

function averagePoint(points) {
  if (!points.length) return null
  return {
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  }
}

function midpoint(first, second) {
  return (first + second) / 2
}

function isVisible(point) {
  return Boolean(point) && point.visibility > POSE_CONFIG.visibilityThreshold
}

function clampUnit(value, max = 1) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.min(Math.max(number, 0), max)
}
