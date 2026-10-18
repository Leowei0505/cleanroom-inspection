import { POSE_CONFIG } from './poseService.js'

export const ROI_CONFIG = Object.freeze({
  head: {
    widthScale: 0.67,
    heightScale: 0.9,
    topScale: 0.37,
  },
  chest: {
    horizontalMarginScale: 0.2,
    topMarginScale: 0.04,
    hipInsetScale: 0.22,
  },
  hand: {
    fallbackPalmLengthScale: 0.36,
    sleeveMarginScale: 0.13,
    paddingScale: 0.13,
  },
  foot: {
    paddingScale: 0.16,
  },
  subRoi: {
    hood: {
      horizontalMarginScale: 0.12,
      topMarginScale: 0.44,
      bottomMarginScale: 0.1,
      minimumWidthScale: 0.62,
    },
    mask: {
      horizontalMarginScale: 0.1,
      topMarginScale: 0.08,
      bottomMarginScale: 0.36,
      minimumWidthScale: 0.52,
    },
    zipper: {
      widthScale: 0.22,
      topMarginScale: 0.08,
      bottomInsetScale: 0.04,
      minimumHeightScale: 0.42,
    },
    fullSuit: {
      horizontalMarginScale: 0.1,
      topMarginScale: 0.08,
      ankleInsetScale: 0.035,
    },
  },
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
  // TODO: Phase 3 may derive smaller headHat and headMask classifier ROIs here.
  const faceLandmarks = ['leftEye', 'rightEye', 'leftEar', 'rightEar', 'nose']
    .map((name) => landmarks[name])
    .filter(isVisible)
  const faceCenter = averagePoint(faceLandmarks)
  const centerX = faceCenter?.x ?? midpoint(landmarks.leftShoulder.x, landmarks.rightShoulder.x)
  const centerY = landmarks.nose.y
  const width = shoulderWidth * ROI_CONFIG.head.widthScale
  const height = shoulderWidth * ROI_CONFIG.head.heightScale
  const top = centerY - shoulderWidth * ROI_CONFIG.head.topScale
  return makeRoi('head', 'HEAD', centerX - width / 2, top, width, height)
}

export function createChestRoiFromPose(landmarks, shoulderWidth = getShoulderWidth(landmarks)) {
  // TODO: Phase 3 may derive a dedicated zipper classifier ROI from this chest region.
  const left = Math.min(landmarks.leftShoulder.x, landmarks.rightShoulder.x)
  const right = Math.max(landmarks.leftShoulder.x, landmarks.rightShoulder.x)
  const top = Math.min(landmarks.leftShoulder.y, landmarks.rightShoulder.y)
  const bottom = Math.max(landmarks.leftHip.y, landmarks.rightHip.y)
  const horizontalMargin = shoulderWidth * ROI_CONFIG.chest.horizontalMarginScale
  const topMargin = shoulderWidth * ROI_CONFIG.chest.topMarginScale
  const hipInset = shoulderWidth * ROI_CONFIG.chest.hipInsetScale
  const roiTop = top - topMargin
  const roiBottom = bottom - hipInset
  return makeRoi(
    'chest', 'CHEST',
    left - horizontalMargin,
    roiTop,
    right - left + horizontalMargin * 2,
    Math.max(0, roiBottom - roiTop),
  )
}

export function createHandRoisFromPose(landmarks, shoulderWidth = getShoulderWidth(landmarks)) {
  return ['left', 'right'].map((side) => {
    const wrist = landmarks[`${side}Wrist`]
    const elbow = landmarks[`${side}Elbow`]
    const armDirection = getArmDirection(wrist, elbow)
    const cuff = extendPoint(wrist, armDirection, -shoulderWidth * ROI_CONFIG.hand.sleeveMarginScale)
    const handLandmarks = ['Thumb', 'Index', 'Pinky']
      .map((part) => landmarks[`${side}${part}`])
      .filter(isVisible)
    const hasHandLandmarks = handLandmarks.length >= 2
    const roiPoints = hasHandLandmarks
      ? [wrist, ...handLandmarks, cuff]
      : [
          cuff,
          wrist,
          extendPoint(wrist, armDirection, shoulderWidth * ROI_CONFIG.hand.fallbackPalmLengthScale),
        ]

    return paddedPointRoi(
      `${side}Hand`, `${side.toUpperCase()} HAND`, roiPoints,
      shoulderWidth * ROI_CONFIG.hand.paddingScale,
    )
  })
}

export function createFootRoisFromPose(landmarks, shoulderWidth = getShoulderWidth(landmarks)) {
  return ['left', 'right'].map((side) => paddedPointRoi(
    `${side}Foot`, `${side.toUpperCase()} FOOT`,
    [landmarks[`${side}Ankle`], landmarks[`${side}Heel`], landmarks[`${side}FootIndex`]],
    shoulderWidth * ROI_CONFIG.foot.paddingScale,
  ))
}

export function createInspectionRoiSetFromPose(landmarks) {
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

  const roiStartedAt = now()
  const mainRoiStartedAt = now()
  const mainRois = [
    createHeadRoiFromPose(landmarks, shoulderWidth),
    createChestRoiFromPose(landmarks, shoulderWidth),
    ...createHandRoisFromPose(landmarks, shoulderWidth),
    ...createFootRoisFromPose(landmarks, shoulderWidth),
  ].map(normalizeRoi)
  const mainRoiMs = elapsedSince(mainRoiStartedAt)

  const subRoiStartedAt = now()
  const subRois = createSubRoisFromPose(landmarks, mainRois, shoulderWidth)
  const subRoiMs = elapsedSince(subRoiStartedAt)

  const mainRoisById = Object.fromEntries(mainRois.map((roi) => [roi.id, roi]))
  return {
    coordinateSystem: 'normalized-0-1',
    shoulderWidth,
    ...mainRoisById,
    mainRois,
    subRois,
    timings: {
      mainRoiMs,
      subRoiMs,
      totalRoiMs: elapsedSince(roiStartedAt),
    },
  }
}

// Keep the original array API for PoseOverlay and reference-image tooling.
export function createRoisFromPose(landmarks) {
  return createInspectionRoiSetFromPose(landmarks).mainRois
}

export function createSubRoisFromPose(landmarks, mainRois, shoulderWidth = getShoulderWidth(landmarks)) {
  const head = mainRois.find(({ id }) => id === 'head')
  const shoulderCenter = midpoint(landmarks.leftShoulder.x, landmarks.rightShoulder.x)
  const shoulderY = midpoint(landmarks.leftShoulder.y, landmarks.rightShoulder.y)
  const hipCenter = midpoint(landmarks.leftHip.x, landmarks.rightHip.x)
  const hipY = midpoint(landmarks.leftHip.y, landmarks.rightHip.y)
  const eyesAndEars = ['leftEye', 'rightEye', 'leftEar', 'rightEar']
    .map((name) => landmarks[name]).filter(isVisible)
  const nose = isVisible(landmarks.nose) ? landmarks.nose : null

  const hood = nose && eyesAndEars.length >= 2
    ? (() => {
        const headPoints = [...eyesAndEars, nose]
        const minX = Math.min(...headPoints.map(({ x }) => x))
        const maxX = Math.max(...headPoints.map(({ x }) => x))
        const top = Math.min(...eyesAndEars.map(({ y }) => y)) - shoulderWidth * ROI_CONFIG.subRoi.hood.topMarginScale
        const bottom = Math.min(
          Math.max(...headPoints.map(({ y }) => y)) + shoulderWidth * ROI_CONFIG.subRoi.hood.bottomMarginScale,
          head.y + head.height,
        )
        const width = Math.max(
          maxX - minX + shoulderWidth * ROI_CONFIG.subRoi.hood.horizontalMarginScale * 2,
          shoulderWidth * ROI_CONFIG.subRoi.hood.minimumWidthScale,
        )
        const centerX = midpoint(minX, maxX)
        return createAvailableSubRoi('hood', 'HEAD HOOD', centerX - width / 2, top, width, bottom - top)
      })()
    : createUnavailableSubRoi('hood', 'HEAD HOOD', '需要可見的鼻子及至少兩個眼睛／耳朵關鍵點，才能估算帽緣範圍。')

  const faceEdges = eyesAndEars
  const mask = nose && faceEdges.length >= 2
    ? (() => {
        const minX = Math.min(...faceEdges.map(({ x }) => x), nose.x)
        const maxX = Math.max(...faceEdges.map(({ x }) => x), nose.x)
        const width = Math.max(
          maxX - minX + shoulderWidth * ROI_CONFIG.subRoi.mask.horizontalMarginScale * 2,
          shoulderWidth * ROI_CONFIG.subRoi.mask.minimumWidthScale,
        )
        const centerX = midpoint(minX, maxX)
        const top = nose.y - shoulderWidth * ROI_CONFIG.subRoi.mask.topMarginScale
        const bottom = nose.y + shoulderWidth * ROI_CONFIG.subRoi.mask.bottomMarginScale
        return createAvailableSubRoi('mask', 'HEAD MASK', centerX - width / 2, top, width, bottom - top)
      })()
    : createUnavailableSubRoi('mask', 'HEAD MASK', '缺少可見鼻子或眼睛／耳朵關鍵點，無法估算口罩與下巴範圍。')

  const torsoHeight = hipY - shoulderY
  const zipper = Number.isFinite(torsoHeight) && torsoHeight > shoulderWidth * ROI_CONFIG.subRoi.zipper.minimumHeightScale
    ? (() => {
        const width = shoulderWidth * ROI_CONFIG.subRoi.zipper.widthScale
        const topY = shoulderY - shoulderWidth * ROI_CONFIG.subRoi.zipper.topMarginScale
        const bottomY = hipY - shoulderWidth * ROI_CONFIG.subRoi.zipper.bottomInsetScale
        const middleX = midpoint(shoulderCenter, hipCenter)
        const halfWidth = width / 2 + Math.abs(hipCenter - shoulderCenter) / 2
        const left = Math.min(shoulderCenter, hipCenter) - width / 2
        const right = Math.max(shoulderCenter, hipCenter) + width / 2
        return createAvailableSubRoi('zipper', 'ZIPPER', left, topY, right - left, bottomY - topY, {
          centerline: { x1: shoulderCenter, y1: topY, x2: hipCenter, y2: bottomY },
          centerX: middleX,
          halfWidth,
        })
      })()
    : createUnavailableSubRoi('zipper', 'ZIPPER', '肩膀與髖部的垂直距離不足，無法可靠估算前襟拉鍊範圍。')

  const suitLandmarkNames = [
    'leftShoulder', 'rightShoulder', 'leftHip', 'rightHip',
    'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle',
  ]
  const suitPoints = suitLandmarkNames.map((name) => landmarks[name])
  const fullSuit = suitPoints.every(isVisible)
    ? (() => {
        const shoulderPoints = [landmarks.leftShoulder, landmarks.rightShoulder]
        const lowerBodyPoints = [
          landmarks.leftHip, landmarks.rightHip,
          landmarks.leftKnee, landmarks.rightKnee,
          landmarks.leftAnkle, landmarks.rightAnkle,
        ]
        const left = Math.min(...suitPoints.map(({ x }) => x)) - shoulderWidth * ROI_CONFIG.subRoi.fullSuit.horizontalMarginScale
        const right = Math.max(...suitPoints.map(({ x }) => x)) + shoulderWidth * ROI_CONFIG.subRoi.fullSuit.horizontalMarginScale
        const top = Math.min(...shoulderPoints.map(({ y }) => y)) - shoulderWidth * ROI_CONFIG.subRoi.fullSuit.topMarginScale
        const bottom = Math.max(...lowerBodyPoints.map(({ y }) => y)) - shoulderWidth * ROI_CONFIG.subRoi.fullSuit.ankleInsetScale
        return createAvailableSubRoi('fullSuit', 'FULL SUIT', left, top, right - left, bottom - top)
      })()
    : createUnavailableSubRoi('fullSuit', 'FULL SUIT', '需要完整可見的肩膀、髖部、膝蓋與腳踝，才能框出連身衣下半部。')

  return { hood, mask, zipper, fullSuit }
}

function createAvailableSubRoi(id, label, x, y, width, height, metadata = {}) {
  const roi = makeRoi(id, label, x, y, width, height)
  if (roi.width <= 0 || roi.height <= 0) {
    return createUnavailableSubRoi(id, label, '關鍵點產生的 ROI 範圍無效。')
  }
  return { status: 'available', reason: null, roi, ...metadata }
}

function createUnavailableSubRoi(id, label, reason) {
  return { status: 'unavailable', reason, roi: null }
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

function getArmDirection(wrist, elbow) {
  if (!wrist || !elbow) return { x: 0, y: 1 }
  const vector = { x: wrist.x - elbow.x, y: wrist.y - elbow.y }
  const length = Math.hypot(vector.x, vector.y) || 1
  return { x: vector.x / length, y: vector.y / length }
}

function extendPoint(point, direction, distance) {
  return {
    x: point.x + direction.x * distance,
    y: point.y + direction.y * distance,
  }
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

function now() {
  return globalThis.performance?.now?.() ?? Date.now()
}

function elapsedSince(startedAt) {
  return Math.round((now() - startedAt) * 10) / 10
}
