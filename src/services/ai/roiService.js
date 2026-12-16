import { POSE_CONFIG } from './poseService.js'
import { ROI_CALIBRATION_EXPERIMENT_PARAMETERS, ROI_CALIBRATION_EXPERIMENT_VERSION } from '../../config/roiCalibrationExperiment.js'
import { applyRoiCalibration } from './roiCalibrationService.js'
import { COLLAR_ROI_CALIBRATION_VERSION, COLLAR_ROI_STYLES, DEFAULT_COLLAR_ROI_STYLE } from '../../config/collarRoiCalibration.js'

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
  multipoint: {
    headAlong: 0.5, headAcross: 0.2, faceAlong: 0.26, faceAcross: 0.12,
    torsoAlong: 0.08, torsoAcross: 0.17, zipperAlong: 0.08, zipperAcross: 0.07,
    handAlong: 0.08, handAcross: 0.1, upperArmAlong: 0.04, upperArmAcross: 0.11,
    forearmAlong: 0.04, forearmAcross: 0.085, upperLegAlong: 0.04, upperLegAcross: 0.16,
    lowerLegAlong: 0.04, lowerLegAcross: 0.12, footAlong: 0.11, footAcross: 0.15,
    handCuffScale: 0.12, fallbackHandLengthScale: 0.36,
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
      topMarginScale: 0.22,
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

export function validateCompleteBody(landmarks, { personBox = null } = {}) {
  if (!landmarks) return { valid: false, reason: 'no_person', missing: [] }

  const missing = REQUIRED_LANDMARKS.filter((name) => {
    const landmark = landmarks[name]
    return !landmark || landmark.visibility <= POSE_CONFIG.visibilityThreshold
  })
  if (missing.length) return { valid: false, reason: 'low_visibility', missing }

  const outsideFrame = REQUIRED_LANDMARKS.filter((name) => {
    const { x, y } = landmarks[name]
    return !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1
  })
  if (outsideFrame.length) return { valid: false, reason: 'landmark_out_of_frame', missing: outsideFrame }

  if (personBox) {
    const tolerance = 0.08
    const outsidePerson = REQUIRED_LANDMARKS.filter((name) => {
      const { x, y } = landmarks[name]
      return x < personBox.x - personBox.width * tolerance
        || x > personBox.x + personBox.width * (1 + tolerance)
        || y < personBox.y - personBox.height * tolerance
        || y > personBox.y + personBox.height * (1 + tolerance)
    })
    if (outsidePerson.length) return { valid: false, reason: 'pose_person_mismatch', missing: outsidePerson }
  }

  return { valid: true, reason: null, missing: [] }
}

// Associate a pose with a person using the torso. Limb visibility is checked per ROI.
export function validatePoseAnchor(landmarks, { personBox = null } = {}) {
  const names = ['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip']
  const missing = names.filter(name => !isVisible(landmarks?.[name])
    || !Number.isFinite(landmarks[name].x) || !Number.isFinite(landmarks[name].y)
    || landmarks[name].x < 0 || landmarks[name].x > 1 || landmarks[name].y < 0 || landmarks[name].y > 1)
  if (missing.length) return { valid: false, reason: 'torso_visibility', missing }
  if (personBox) {
    const outside = names.filter(name => {
      const { x, y } = landmarks[name]
      return x < personBox.x - personBox.width * .08 || x > personBox.x + personBox.width * 1.08
        || y < personBox.y - personBox.height * .08 || y > personBox.y + personBox.height * 1.08
    })
    if (outside.length) return { valid: false, reason: 'pose_person_mismatch', missing: outside }
  }
  return { valid: true, reason: null, missing: [] }
}

export function filterPersonDetectionsForPose(detections, landmarks, sourceSize = {}) {
  if (!Array.isArray(detections) || !Number.isFinite(sourceSize.width) || !Number.isFinite(sourceSize.height)
    || sourceSize.width < 1 || sourceSize.height < 1 || !validatePoseAnchor(landmarks).valid) return []
  return detections.filter((box) => validatePoseAnchor(landmarks, {
    personBox: {
      x: box.x / sourceSize.width,
      y: box.y / sourceSize.height,
      width: box.width / sourceSize.width,
      height: box.height / sourceSize.height,
    },
  }).valid)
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
    ...(roi.quality ? { quality: roi.quality } : {}),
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

export function createInspectionRoiSetFromPose(landmarks, sourceSize = {}, options = {}) {
  const validation = validateCompleteBody(landmarks, options)
  if (!validation.valid) {
    const anchor = validatePoseAnchor(landmarks, options)
    if (anchor.valid) return createPartialInspectionRois(landmarks, sourceSize)
    const error = new Error('無法可靠定位人物軀幹')
    error.reason = anchor.reason
    error.missing = anchor.missing
    throw error
  }

  const shoulderWidth = getShoulderWidth(landmarks)
  if (!Number.isFinite(shoulderWidth) || shoulderWidth <= 0) {
    const error = new Error('無法可靠計算肩寬')
    error.reason = 'incomplete_body'
    throw error
  }

  const roiStartedAt = now()
  const width = positiveSize(sourceSize.width)
  const height = positiveSize(sourceSize.height)
  const size = { width, height }
  const pixelLandmarks = Object.fromEntries(Object.entries(landmarks).map(([name, point]) => [
    name,
    point ? { ...point, x: point.x * width, y: point.y * height } : point,
  ]))
  const shoulderWidthPx = getShoulderWidth(pixelLandmarks)
  const mainRoiStartedAt = now()
  const displayRois = createPixelMainRois(pixelLandmarks, shoulderWidthPx, size)
  const analysisRois = displayRois.map((roi) => roi.id.endsWith('Foot')
    ? createLegacyFootAnalysisRoi(roi.id, landmarks, shoulderWidth, size)
    : expandPixelRoi(roi, size, shoulderWidthPx * 0.035, shoulderWidthPx * 0.035))

  const candidateSet = createMultiPointPoseCandidateRois(landmarks, size, { mainRois: analysisRois, subRois: {} })
  const handCandidates = Object.fromEntries(candidateSet.candidateRois
    .filter((candidate) => ['leftHand', 'rightHand'].includes(candidate.id) && candidate.available)
    .map((candidate) => [candidate.id, candidate]))
  const calibratedAnalysisRois = analysisRois.map((roi) => {
    const candidate = handCandidates[roi.id]
    if (!candidate) return roi
    const calibrated = applyRoiCalibration(candidate.analysisBounds, ROI_CALIBRATION_EXPERIMENT_PARAMETERS[roi.id === 'leftHand' ? 'leftGloveBox' : 'rightGloveBox'])
    const used = candidate.quality.landmarksUsed
    const calibratedRoi = makePixelRoi(roi.id, roi.label, calibrated.x * width, calibrated.y * height,
      (calibrated.x + calibrated.width) * width, (calibrated.y + calibrated.height) * height,
      size, used, used.map((name) => pixelLandmarks[name]).filter(Boolean), {
        fallback: candidate.quality.reasonCode === 'landmark_fallback',
        source: `calibrated-multipoint-hand-${ROI_CALIBRATION_EXPERIMENT_VERSION}`,
      })
    return { ...roi, ...calibratedRoi, calibrationVersion: ROI_CALIBRATION_EXPERIMENT_VERSION }
  })
  const mainRoiMs = elapsedSince(mainRoiStartedAt)

  const subRoiStartedAt = now()
  const displaySubRois = createPixelSubRois(pixelLandmarks, displayRois, shoulderWidthPx, size)
  const subRois = Object.fromEntries(Object.entries(displaySubRois).map(([id, entry]) => [
    id,
    entry.status === 'available'
      ? { ...entry, roi: ['leftSleeve', 'rightSleeve', 'upperGarment', 'lowerGarment'].includes(id)
          ? entry.displayRoi
          : expandPixelRoi(entry.displayRoi, size, shoulderWidthPx * 0.025, shoulderWidthPx * 0.025) }
      : entry,
  ]))
  // The collar classifier was trained with this nose/shoulder geometry.
  // Keep the display box independent and avoid expanding the inference crop.
  const trainedCollar = createTrainedCollarRoi(pixelLandmarks, shoulderWidthPx, size)
  subRois.collar = trainedCollar
    ? { ...subRois.collar, status: 'available', reason: null, roi: trainedCollar }
    : { status: 'unavailable', reason: '領口定位點不足。', displayRoi: null }
  const subRoiMs = elapsedSince(subRoiStartedAt)

  const mainRoisById = Object.fromEntries(calibratedAnalysisRois.map((roi) => [roi.id, roi]))
  const quality = inspectInspectionRoiQuality(calibratedAnalysisRois, subRois)
  const displayQuality = inspectInspectionRoiQuality(displayRois, displaySubRois)
  return {
    coordinateSystem: 'normalized-0-1',
    shoulderWidth,
    sourceSize: { width: width === 1 && height === 1 ? null : width, height: width === 1 && height === 1 ? null : height },
    ...mainRoisById,
    mainRois: calibratedAnalysisRois,
    analysisRois: calibratedAnalysisRois,
    displayRois,
    subRois,
    displaySubRois,
    quality,
    displayQuality,
    timings: {
      mainRoiMs,
      subRoiMs,
      totalRoiMs: elapsedSince(roiStartedAt),
    },
  }
}

function createPartialInspectionRois(landmarks, sourceSize) {
  const size = { width: positiveSize(sourceSize.width), height: positiveSize(sourceSize.height) }
  const points = Object.fromEntries(Object.entries(landmarks).map(([name, p]) => [name,
    p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
      && isVisible(p) ? { ...p, x: p.x * size.width, y: p.y * size.height } : null]))
  const sw = getShoulderWidth(points)
  if (!Number.isFinite(sw) || sw < 2) throw new Error('肩寬不足。')
  const mainRois = [], subRois = {}
  const add = (id, label, names, padX, padY, main = false) => {
    const used = names.filter(name => points[name])
    if (used.length !== names.length) {
      if (!main) subRois[id] = { status: 'unavailable', reason: `${label}定位點不足。`, displayRoi: null }
      return
    }
    const p = used.map(name => points[name])
    const x = extent(p, 'x'), y = extent(p, 'y')
    const roi = makePixelRoi(id, label, x.min - padX, y.min - padY, x.max + padX, y.max + padY, size, used, p)
    if (main) mainRois.push(roi)
    else subRois[id] = { status: 'available', reason: null, displayRoi: roi, roi }
  }
  const face = ['nose', 'leftEye', 'rightEye', 'leftEar', 'rightEar'].filter(name => points[name])
  if (points.nose && face.length >= 3) {
    add('head', '頭部', face, sw * .22, sw * .44, true)
    add('hood', '帽子', face, sw * .22, sw * .44)
    add('mask', '口罩', face, sw * .1, sw * .18)
  }
  const torso = ['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip']
  add('chest', '胸口', torso, sw * .16, sw * .08, true)
  add('upperGarment', '上衣', torso, sw * .16, sw * .05)
  add('zipper', '前襟', torso, sw * .09, sw * .04)
  const collar = createTrainedCollarRoi(points, sw, size)
  subRois.collar = collar
    ? { status: 'available', reason: null, displayRoi: collar, roi: collar }
    : { status: 'unavailable', reason: '領口定位點不足。', displayRoi: null }
  add('fullSuit', '無塵衣主體', [...torso, 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle'], sw * .14, sw * .12)
  add('lowerGarment', '下衣', ['leftHip', 'rightHip', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle'], sw * .12, sw * .08)
  for (const side of ['left', 'right']) {
    const label = side === 'left' ? '左' : '右'
    const wrist = `${side}Wrist`
    const fingers = ['Index', 'Pinky', 'Thumb'].map(n => `${side}${n}`).filter(n => points[n])
    if (points[wrist]) add(`${side}Hand`, `${label}手`, [wrist, ...fingers], sw * .17, sw * .17, true)
    add(`${side}Sleeve`, `${label}袖`, [`${side}Shoulder`, `${side}Elbow`, wrist], sw * .16, sw * .08)
    const ankle = `${side}Ankle`, heel = `${side}Heel`, toe = `${side}FootIndex`
    const footPoints = [ankle, ...(points[heel] ? [heel] : []), ...(points[toe] ? [toe] : [])]
    if (footPoints.length >= 2) add(`${side}Foot`, `${label}腳`, footPoints, sw * .12, sw * .12, true)
  }
  const byId = Object.fromEntries(mainRois.map(roi => [roi.id, roi]))
  return { coordinateSystem: 'normalized-0-1', sourceSize: size, shoulderWidth: getShoulderWidth(landmarks),
    ...byId, mainRois, analysisRois: mainRois, displayRois: mainRois, subRois, displaySubRois: subRois,
    quality: inspectInspectionRoiQuality(mainRois, subRois), partial: true }
}

function createTrainedCollarRoi(points, shoulderWidth, size) {
  const names = ['nose', 'leftShoulder', 'rightShoulder']
  if (!names.every(name => isVisible(points[name]) && Number.isFinite(points[name].x) && Number.isFinite(points[name].y))) return null
  const [nose, left, right] = names.map(name => points[name])
  const center = (left.x + right.x) / 2
  const shoulderY = (left.y + right.y) / 2
  const top = Math.max(nose.y + shoulderWidth * .035, shoulderY - shoulderWidth * .06)
  const bottom = shoulderY + shoulderWidth * .1
  if (bottom - top < 8) return null
  return makePixelRoi('collar', '領口／扣合區', center - shoulderWidth * .32, top,
    center + shoulderWidth * .32, bottom, size, names, [nose, left, right],
    { source: 'garment-resnet18-training-geometry' })
}

export function createMultiPointPoseCandidateRois(landmarks, sourceSize = {}, existingRoiSet = null) {
  const width = positiveSize(sourceSize.width)
  const height = positiveSize(sourceSize.height)
  const size = { width, height }
  const points = Object.fromEntries(Object.entries(landmarks || {}).map(([name, point]) => [
    name, point ? { ...point, x: point.x * width, y: point.y * height } : null,
  ]))
  const shoulderWidth = getShoulderWidth(points)
  if (!Number.isFinite(shoulderWidth) || shoulderWidth <= 0) return { available: false, reasonCode: 'invalid_shoulder_scale', candidateRois: [] }

  const candidates = []
  const add = (id, label, names, axis, padAlong, padAcross, fallback = false, geometryPoints = [], extraLandmarks = [], polygonPoints = null) => {
    const validNames = names.filter((name) => isVisible(points[name]))
    if (validNames.length < 2) {
      candidates.push({ id, label, available: false, reasonCode: 'insufficient_landmarks', landmarksUsed: validNames, polygon: [], analysisBounds: null })
      return null
    }
    const sourcePoints = validNames.map((name) => points[name])
    const polygon = orientedBounds(polygonPoints || [...sourcePoints, ...geometryPoints], axis, padAlong, padAcross)
    const bounds = extent(polygon, 'x', 'y')
    const usedLandmarks = [...new Set([...validNames, ...extraLandmarks])]
    const qualityPoints = [...sourcePoints, ...extraLandmarks.map((name) => points[name]).filter(Boolean)]
    const roi = makePixelRoi(id, label, bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, size, usedLandmarks, qualityPoints, {
      displayPolygon: polygon,
      angleRadians: Math.atan2(axis.y, axis.x),
      fallback,
      source: 'multipoint-pose-candidate',
    })
    const candidate = { id, label, available: roi.quality.valid, reasonCode: roi.quality.reasonCode, landmarksUsed: usedLandmarks, polygon, analysisBounds: roi, quality: roi.quality }
    candidates.push(candidate)
    return roi
  }
  const shoulderAxis = unitVector(points.leftShoulder, points.rightShoulder)
  const torsoAxis = unitVector(midpointPoint(points.leftShoulder, points.rightShoulder), midpointPoint(points.leftHip, points.rightHip))
  const eyeNames = ['leftEye', 'rightEye', 'leftEar', 'rightEar', 'nose']
  const scale = ROI_CONFIG.multipoint
  const head = add('head', '頭部候選', eyeNames, torsoAxis, shoulderWidth * scale.headAlong, shoulderWidth * scale.headAcross)
  const face = add('mask', '口罩候選', ['leftEye', 'rightEye', 'leftEar', 'rightEar', 'nose'], torsoAxis, shoulderWidth * scale.faceAlong, shoulderWidth * scale.faceAcross)
  const torso = add('chest', '軀幹候選', ['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip'], shoulderAxis, shoulderWidth * scale.torsoAlong, shoulderWidth * scale.torsoAcross)
  const zipperLine = [
    midpointPoint(points.leftShoulder, points.rightShoulder),
    midpointPoint(points.leftHip, points.rightHip),
  ]
  add('zipper', '衣襟候選', ['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip'], torsoAxis,
    shoulderWidth * scale.zipperAlong, shoulderWidth * scale.zipperAcross, false, [], [], zipperLine)

  const handRois = {}
  const armRois = {}
  const legRois = {}
  const footRois = {}
  for (const side of ['left', 'right']) {
    const wrist = points[`${side}Wrist`]
    const elbow = points[`${side}Elbow`]
    const handNames = [`${side}Wrist`, `${side}Thumb`, `${side}Index`, `${side}Pinky`]
    const fingers = handNames.slice(1).filter((name) => isVisible(points[name]))
    const hasElbowDirection = isVisible(wrist) && isVisible(elbow)
    const forearm = hasElbowDirection ? unitVector(elbow, wrist) : { x: 0, y: 1 }
    const palmAxis = fingers.length >= 2 && wrist
      ? unitVector(wrist, averagePoint(fingers.map((name) => points[name])))
      : forearm
    const fallbackHand = fingers.length < 2 || !hasElbowDirection
    const cuffPoint = hasElbowDirection ? {
      x: wrist.x - forearm.x * shoulderWidth * scale.handCuffScale,
      y: wrist.y - forearm.y * shoulderWidth * scale.handCuffScale,
    } : null
    const projectedPalm = fingers.length < 2 && hasElbowDirection ? {
      x: wrist.x + forearm.x * shoulderWidth * scale.fallbackHandLengthScale,
      y: wrist.y + forearm.y * shoulderWidth * scale.fallbackHandLengthScale,
    } : null
    handRois[`${side}Hand`] = add(`${side}Hand`, `${side === 'left' ? '左' : '右'}手套候選`,
      fingers.length >= 2 ? [`${side}Wrist`, ...fingers] : [`${side}Wrist`, ...(isVisible(elbow) ? [`${side}Elbow`] : [])], palmAxis,
      shoulderWidth * scale.handAlong, shoulderWidth * scale.handAcross, fallbackHand,
      [cuffPoint, projectedPalm].filter(Boolean), isVisible(elbow) ? [`${side}Elbow`] : [])
    armRois[`${side}UpperArm`] = add(`${side}UpperArm`, `${side === 'left' ? '左' : '右'}上臂候選`,
      [`${side}Shoulder`, `${side}Elbow`], unitVector(points[`${side}Shoulder`], elbow), shoulderWidth * scale.upperArmAlong, shoulderWidth * scale.upperArmAcross)
    armRois[`${side}Forearm`] = add(`${side}Forearm`, `${side === 'left' ? '左' : '右'}前臂候選`,
      [`${side}Elbow`, `${side}Wrist`], forearm, shoulderWidth * scale.forearmAlong, shoulderWidth * scale.forearmAcross)
    legRois[`${side}UpperLeg`] = add(`${side}UpperLeg`, `${side === 'left' ? '左' : '右'}大腿候選`,
      [`${side}Hip`, `${side}Knee`], unitVector(points[`${side}Hip`], points[`${side}Knee`]), shoulderWidth * scale.upperLegAlong, shoulderWidth * scale.upperLegAcross)
    const knee = points[`${side}Knee`]
    const ankle = points[`${side}Ankle`]
    legRois[`${side}LowerLeg`] = add(`${side}LowerLeg`, `${side === 'left' ? '左' : '右'}小腿候選`,
      [`${side}Knee`, `${side}Ankle`], knee && ankle ? unitVector(knee, ankle) : torsoAxis, shoulderWidth * scale.lowerLegAlong, shoulderWidth * scale.lowerLegAcross)

    const heel = points[`${side}Heel`]
    const toe = points[`${side}FootIndex`]
    const footNames = [`${side}Ankle`, `${side}Heel`, `${side}FootIndex`]
    const footAxis = heel && toe ? unitVector(heel, toe) : ankle && heel ? unitVector(heel, ankle) : torsoAxis
    const footVisible = footNames.filter((name) => isVisible(points[name]))
    footRois[`${side}FootCandidate`] = footVisible.length === 3
      ? add(`${side}FootCandidate`, `${side === 'left' ? '左' : '右'}腳掌候選`, footNames, footAxis,
        shoulderWidth * scale.footAlong, shoulderWidth * scale.footAcross)
      : addUnavailableCandidate(candidates, `${side}FootCandidate`, `${side === 'left' ? '左' : '右'}腳掌候選`, footVisible, 'foot_landmarks_incomplete')
  }

  const base = existingRoiSet || createInspectionRoiSetFromPose(landmarks, size)
  const candidateById = Object.fromEntries(candidates.filter(({ available }) => available).map(({ id, analysisBounds }) => [id, analysisBounds]))
  const mainRois = ['head', 'chest', 'leftHand', 'rightHand'].map((id) => candidateById[id]).filter(Boolean)
  for (const id of ['leftFoot', 'rightFoot']) {
    const foot = base.mainRois?.find((roi) => roi.id === id)
    if (foot) mainRois.push(foot)
  }
  const subRois = { ...base.subRois, mask: candidateById.mask
    ? { status: 'available', reason: null, roi: candidateById.mask }
    : { status: 'unavailable', reason: 'insufficient_landmarks', roi: null },
  }
  const mainById = Object.fromEntries(mainRois.map((roi) => [roi.id, roi]))
  return {
    available: Boolean(head && face && torso),
    coordinateSystem: 'normalized-0-1-of-oriented-source',
    sourceSize: size,
    candidateRois: candidates,
    head: mainById.head || null, chest: mainById.chest || null,
    leftHand: mainById.leftHand || null, rightHand: mainById.rightHand || null,
    leftFoot: mainById.leftFoot || null, rightFoot: mainById.rightFoot || null,
    mainRois, subRois,
    arms: Object.fromEntries(Object.entries(armRois).map(([id, roi]) => [id, candidates.find((candidate) => candidate.id === id)])),
    legs: Object.fromEntries(Object.entries(legRois).map(([id, roi]) => [id, candidates.find((candidate) => candidate.id === id)])),
    footCandidates: Object.fromEntries(Object.entries(footRois).map(([id, roi]) => [id, candidates.find((candidate) => candidate.id === id)])),
    existingShoeAnalysisRois: Object.fromEntries(['leftFoot', 'rightFoot'].map((id) => [id, base.mainRois?.find((roi) => roi.id === id) || null])),
    faceCandidate: candidates.find(({ id }) => id === 'mask') || null,
    torsoCandidate: candidates.find(({ id }) => id === 'chest') || null,
  }
}

function addUnavailableCandidate(candidates, id, label, landmarksUsed, reasonCode) {
  const candidate = { id, label, available: false, reasonCode, landmarksUsed, polygon: [], analysisBounds: null, quality: unavailableRoiQuality(landmarksUsed, reasonCode) }
  candidates.push(candidate)
  return candidate
}

function midpointPoint(first, second) {
  if (!first || !second) return { x: 0, y: 0, visibility: 0 }
  return { x: midpoint(first.x, second.x), y: midpoint(first.y, second.y), visibility: Math.min(first.visibility || 0, second.visibility || 0) }
}

function orientedBounds(points, axis, padAlong, padAcross) {
  const length = Math.hypot(axis.x, axis.y) || 1
  const along = { x: axis.x / length, y: axis.y / length }
  const across = { x: -along.y, y: along.x }
  const a = points.map(({ x, y }) => x * along.x + y * along.y)
  const b = points.map(({ x, y }) => x * across.x + y * across.y)
  const minA = Math.min(...a) - padAlong, maxA = Math.max(...a) + padAlong
  const minB = Math.min(...b) - padAcross, maxB = Math.max(...b) + padAcross
  return [
    { x: along.x * minA + across.x * minB, y: along.y * minA + across.y * minB },
    { x: along.x * maxA + across.x * minB, y: along.y * maxA + across.y * minB },
    { x: along.x * maxA + across.x * maxB, y: along.y * maxA + across.y * maxB },
    { x: along.x * minA + across.x * maxB, y: along.y * minA + across.y * maxB },
  ]
}

export function inspectInspectionRoiQuality(mainRois = [], subRois = {}) {
  const required = ['head', 'chest', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']
  const missing = required.filter((id) => !mainRois.some((roi) => roi.id === id && roi.width > 0 && roi.height > 0))
  const subValues = Object.values(subRois).map((entry) => entry?.roi || entry?.displayRoi).filter(Boolean)
  const allRois = [...mainRois, ...subValues]
  const invalid = allRois.filter((roi) => roi.quality?.valid === false).map((roi) => roi.id)
  const clipped = allRois.filter((roi) => roi.quality?.clipped).map((roi) => roi.id)
  const unavailable = Object.entries(subRois).filter(([, entry]) => entry?.status !== 'available' || !(entry?.roi || entry?.displayRoi))
    .map(([id]) => id)
  const warnings = [
    ...getOverlapWarnings(mainRois, 'leftHand', 'rightHand'),
    ...getOverlapWarnings(mainRois, 'leftFoot', 'rightFoot'),
  ]
  attachOverlapWarnings(allRois, warnings)
  return {
    valid: missing.length === 0 && invalid.length === 0 && unavailable.length === 0,
    missing,
    invalid: [...new Set(invalid)],
    clipped: [...new Set(clipped)],
    unavailable,
    warnings,
  }
}

// Keep the original array API for PoseOverlay and reference-image tooling.
export function createRoisFromPose(landmarks, sourceSize) {
  return createInspectionRoiSetFromPose(landmarks, sourceSize).mainRois
}

export function createLegacyInspectionRoiSetFromPose(landmarks, sourceSize = {}) {
  const shoulderWidth = getShoulderWidth(landmarks)
  const mainRois = [
    createHeadRoiFromPose(landmarks, shoulderWidth),
    createChestRoiFromPose(landmarks, shoulderWidth),
    ...createHandRoisFromPose(landmarks, shoulderWidth),
    ...createFootRoisFromPose(landmarks, shoulderWidth),
  ]
  return {
    coordinateSystem: 'normalized-0-1-of-oriented-source',
    sourceSize: { width: positiveSize(sourceSize.width), height: positiveSize(sourceSize.height) },
    ...Object.fromEntries(mainRois.map((roi) => [roi.id, roi])),
    mainRois,
    subRois: createSubRoisFromPose(landmarks, mainRois, shoulderWidth),
  }
}

function createPixelMainRois(landmarks, shoulderWidth, size) {
  const faceNames = ['leftEye', 'rightEye', 'leftEar', 'rightEar', 'nose']
  const facePoints = faceNames.map((name) => landmarks[name]).filter(isVisible)
  const faceX = extent(facePoints, 'x')
  const faceY = extent(facePoints, 'y')
  const faceHeight = Math.max(1, faceY.max - faceY.min)
  const faceWidth = Math.max(1, faceX.max - faceX.min)
  const topFacePoints = ['leftEye', 'rightEye', 'leftEar', 'rightEar'].map((name) => landmarks[name]).filter(isVisible)
  const headTop = (topFacePoints.length ? Math.min(...topFacePoints.map(({ y }) => y)) : landmarks.nose.y)
    - Math.max(faceHeight * 1.15, shoulderWidth * 0.55)
  const headBottom = Math.max(...facePoints.map(({ y }) => y)) + Math.max(faceHeight * 0.35, shoulderWidth * 0.22)
  const headWidth = Math.max(faceWidth * 1.55, shoulderWidth * 0.52)
  const headCenterX = midpoint(faceX.min, faceX.max)
  const head = makePixelRoi('head', '頭部', headCenterX - headWidth / 2, headTop, headCenterX + headWidth / 2, headBottom, size, faceNames.filter((name) => isVisible(landmarks[name])), facePoints)

  const torsoNames = ['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip']
  const torsoPoints = torsoNames.map((name) => landmarks[name]).filter(isVisible)
  const torsoX = extent(torsoPoints, 'x')
  const torsoY = extent(torsoPoints, 'y')
  const chest = makePixelRoi('chest', '胸口', torsoX.min - shoulderWidth * 0.16, torsoY.min - shoulderWidth * 0.08,
    torsoX.max + shoulderWidth * 0.16, torsoY.max + shoulderWidth * 0.08, size, torsoNames.filter((name) => isVisible(landmarks[name])), torsoPoints)

  const hands = ['left', 'right'].map((side) => {
    const wristName = `${side}Wrist`
    const elbowName = `${side}Elbow`
    const wrist = landmarks[wristName]
    const elbow = landmarks[elbowName]
    const fingers = ['Thumb', 'Index', 'Pinky'].map((part) => `${side}${part}`).filter((name) => isVisible(landmarks[name]))
    const used = [wristName, ...fingers]
    let points = [wrist, ...fingers.map((name) => landmarks[name])].filter(Boolean)
    const fallback = fingers.length < 2
    if (elbow && wrist) {
      const direction = unitVector(elbow, wrist)
      points.push({ x: wrist.x - direction.x * shoulderWidth * 0.13, y: wrist.y - direction.y * shoulderWidth * 0.13 })
      if (fallback) {
        points.push({ x: wrist.x + direction.x * shoulderWidth * 0.34, y: wrist.y + direction.y * shoulderWidth * 0.34 })
        used.push(elbowName)
      }
    }
    if (!fallback) used.push(elbowName)
    const bounds = extent(points, 'x', 'y')
    const pad = shoulderWidth * (fallback ? 0.17 : 0.1)
    return makePixelRoi(`${side}Hand`, `${side === 'left' ? '左' : '右'}手`, bounds.minX - pad, bounds.minY - pad,
      bounds.maxX + pad, bounds.maxY + pad, size, used, points, { fallback })
  })

  const feet = ['left', 'right'].map((side) => {
    const names = [`${side}Ankle`, `${side}Heel`, `${side}FootIndex`]
    const [ankle, heel, toe] = names.map((name) => landmarks[name])
    const axis = unitVector(heel, toe)
    const normal = { x: -axis.y, y: axis.x }
    const length = distance(heel, toe)
    const halfWidth = Math.max(shoulderWidth * 0.075, distance(ankle, heel) * 1.5)
    const pad = Math.max(shoulderWidth * 0.025, length * 0.05)
    const points = [
      { x: heel.x + normal.x * halfWidth, y: heel.y + normal.y * halfWidth },
      { x: heel.x - normal.x * halfWidth, y: heel.y - normal.y * halfWidth },
      { x: toe.x + normal.x * halfWidth, y: toe.y + normal.y * halfWidth },
      { x: toe.x - normal.x * halfWidth, y: toe.y - normal.y * halfWidth },
      ankle,
    ]
    const bounds = extent(points, 'x', 'y')
    return makePixelRoi(`${side}Foot`, `${side === 'left' ? '左' : '右'}腳`, bounds.minX - pad, bounds.minY - pad,
      bounds.maxX + pad, bounds.maxY + pad, size, names, [ankle, heel, toe], {
        angleRadians: Math.atan2(axis.y, axis.x),
        displayPolygon: [
          { x: heel.x - axis.x * pad + normal.x * (halfWidth + pad), y: heel.y - axis.y * pad + normal.y * (halfWidth + pad) },
          { x: toe.x + axis.x * pad + normal.x * (halfWidth + pad), y: toe.y + axis.y * pad + normal.y * (halfWidth + pad) },
          { x: toe.x + axis.x * pad - normal.x * (halfWidth + pad), y: toe.y + axis.y * pad - normal.y * (halfWidth + pad) },
          { x: heel.x - axis.x * pad - normal.x * (halfWidth + pad), y: heel.y - axis.y * pad - normal.y * (halfWidth + pad) },
        ],
      })
  })

  return [head, chest, ...hands, ...feet]
}

function createPixelSubRois(landmarks, displayRois, shoulderWidth, size) {
  const byId = Object.fromEntries(displayRois.map((roi) => [roi.id, roi]))
  const eyesAndEars = ['leftEye', 'rightEye', 'leftEar', 'rightEar'].filter((name) => isVisible(landmarks[name]))
  const faceNames = [...eyesAndEars, ...(isVisible(landmarks.nose) ? ['nose'] : [])]
  const facePoints = faceNames.map((name) => landmarks[name])
  const faceX = extent(facePoints, 'x')
  const faceY = extent(facePoints, 'y')
  const faceHeight = Math.max(1, faceY.max - faceY.min)
  const nose = landmarks.nose
  const hoodDisplay = makePixelRoi('hood', '帽子', byId.head.x * size.width, byId.head.y * size.height,
    (byId.head.x + byId.head.width) * size.width, (byId.head.y + byId.head.height) * size.height, size, faceNames, facePoints)
  const hood = faceNames.length >= 3
    ? { status: 'available', reason: null, displayRoi: hoodDisplay }
    : { status: 'unavailable', reason: '需要至少三個可見臉部關鍵點估算帽子範圍。', displayRoi: null, quality: unavailableRoiQuality(faceNames, 'landmarks_insufficient') }

  const maskDisplay = faceNames.length >= 3
    ? makePixelRoi('mask', '口罩', faceX.min - shoulderWidth * 0.08, nose.y - shoulderWidth * 0.08,
      faceX.max + shoulderWidth * 0.08, nose.y + shoulderWidth * 0.36, size, faceNames, facePoints)
    : null
  const mask = maskDisplay
    ? { status: 'available', reason: null, displayRoi: maskDisplay }
    : { status: 'unavailable', reason: '缺少足夠可見的臉部關鍵點，無法估算口罩範圍。', displayRoi: null, quality: unavailableRoiQuality(faceNames, 'landmarks_insufficient') }

  const shoulderNames = ['leftShoulder', 'rightShoulder']
  const hipNames = ['leftHip', 'rightHip']
  const shoulderPoints = shoulderNames.map((name) => landmarks[name])
  const hipPoints = hipNames.map((name) => landmarks[name])
  const shoulderCenter = midpoint(shoulderPoints[0].x, shoulderPoints[1].x)
  const hipCenter = midpoint(hipPoints[0].x, hipPoints[1].x)
  const shoulderY = midpoint(shoulderPoints[0].y, shoulderPoints[1].y)
  const hipY = midpoint(hipPoints[0].y, hipPoints[1].y)
  const zipperNames = [...shoulderNames, ...hipNames]
  const zipperWidth = shoulderWidth * 0.18
  const zipperDisplay = Math.abs(hipY - shoulderY) > shoulderWidth * 0.35
    ? makePixelRoi('zipper', '拉鍊', Math.min(shoulderCenter, hipCenter) - zipperWidth, shoulderY - shoulderWidth * 0.03,
      Math.max(shoulderCenter, hipCenter) + zipperWidth, hipY + shoulderWidth * 0.03, size, zipperNames, [...shoulderPoints, ...hipPoints], {
        centerline: { x1: shoulderCenter, y1: shoulderY, x2: hipCenter, y2: hipY },
      })
    : null
  const zipper = zipperDisplay
    ? { status: 'available', reason: null, displayRoi: zipperDisplay, centerline: zipperDisplay.quality.centerline }
    : { status: 'unavailable', reason: '肩膀與髖部的距離不足，無法估算前襟區域。', displayRoi: null, quality: unavailableRoiQuality(zipperNames, 'landmarks_insufficient') }

  const collarNames = [...shoulderNames, 'nose']
  const collarPoints = [...shoulderPoints, nose]
  const collarStyleCandidates = isVisible(nose) && shoulderPoints.every(isVisible)
    ? Object.fromEntries(Object.entries(COLLAR_ROI_STYLES).map(([style, parameters]) => {
        const width = shoulderWidth * parameters.widthScale
        const top = nose.y + (shoulderY - nose.y) * parameters.noseToShoulderRatio
        const height = shoulderWidth * parameters.heightScale
        const center = shoulderCenter + shoulderWidth * parameters.centerOffsetScale
        const roi = makePixelRoi('collar', `領口／${parameters.label}`, center - width / 2, top,
          center + width / 2, top + height, size, collarNames, collarPoints,
          { source: COLLAR_ROI_CALIBRATION_VERSION, collarStyle: style })
        return [style, roi]
      }))
    : null
  // Keep the existing analysis ROI untouched; styleCandidates are for developer overlays only.
  const collarFaceBottom = faceY.max + Math.max(faceHeight * 0.5, shoulderWidth * 0.03)
  const collarTop = Math.max(collarFaceBottom, shoulderY - shoulderWidth * 0.06)
  const collarBottom = shoulderY + shoulderWidth * 0.1
  const collarDisplay = isVisible(nose) && shoulderPoints.every(isVisible) && collarBottom > collarTop
    ? makePixelRoi('collar', '領口／扣合區', shoulderCenter - shoulderWidth * 0.32, collarTop,
      shoulderCenter + shoulderWidth * 0.32, collarBottom, size, collarNames, collarPoints)
    : null
  const collar = collarDisplay
    ? { status: 'available', reason: null, displayRoi: collarDisplay, styleCandidates: collarStyleCandidates,
        calibrationVersion: COLLAR_ROI_CALIBRATION_VERSION }
    : { status: 'unavailable', reason: '缺少鼻子或雙肩關鍵點，無法定位領口。', displayRoi: null, quality: unavailableRoiQuality(collarNames.filter((name) => isVisible(landmarks[name])), 'landmarks_insufficient') }

  const suitNames = [...shoulderNames, ...hipNames, 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle']
  const suitPoints = suitNames.map((name) => landmarks[name])
  const fullSuitDisplay = suitPoints.every(isVisible)
    ? (() => {
        const x = extent(suitPoints, 'x')
        const y = extent(suitPoints, 'y')
        return makePixelRoi('fullSuit', '無塵衣主體', x.min - shoulderWidth * 0.14, y.min - shoulderWidth * ROI_CONFIG.subRoi.fullSuit.topMarginScale,
          x.max + shoulderWidth * 0.14, y.max - shoulderWidth * 0.035, size, suitNames, suitPoints)
      })()
    : null
  const fullSuit = fullSuitDisplay
    ? { status: 'available', reason: null, displayRoi: fullSuitDisplay }
    : { status: 'unavailable', reason: '需要可見肩膀、髖部、膝蓋與腳踝才能估算衣物主體範圍。', displayRoi: null, quality: unavailableRoiQuality(suitNames.filter((name) => isVisible(landmarks[name])), 'landmarks_insufficient') }

  const sleeveRoi = (side) => {
    const names = [`${side}Shoulder`, `${side}Elbow`, `${side}Wrist`]
    const points = names.map((name) => landmarks[name])
    if (!points.every(isVisible)) {
      return { status: 'unavailable', reason: '肩膀、手肘或手腕關鍵點不足，無法完整定位袖子。', displayRoi: null,
        quality: unavailableRoiQuality(names.filter((name) => isVisible(landmarks[name])), 'landmarks_insufficient') }
    }
    const padding = shoulderWidth * 0.16
    const verticalPadding = shoulderWidth * 0.08
    const left = Math.min(...points.map(({ x }) => x)) - padding
    const right = Math.max(...points.map(({ x }) => x)) + padding
    const top = Math.min(...points.map(({ y }) => y)) - verticalPadding
    const bottom = Math.max(...points.map(({ y }) => y)) + verticalPadding
    const displayRoi = makePixelRoi(`${side}Sleeve`, `${side === 'left' ? '左' : '右'}袖`, left, top, right, bottom,
      size, names, points)
    return { status: 'available', reason: null, displayRoi }
  }
  const leftSleeve = sleeveRoi('left')
  const rightSleeve = sleeveRoi('right')

  const upperPoints = [...shoulderPoints, ...hipPoints]
  const hipYCenter = midpoint(hipPoints[0].y, hipPoints[1].y)
  const upperDisplay = upperPoints.every(isVisible)
    ? makePixelRoi('upperGarment', '上衣', Math.min(...upperPoints.map(({ x }) => x)) - shoulderWidth * 0.16,
      Math.min(...shoulderPoints.map(({ y }) => y)) - shoulderWidth * 0.05,
      Math.max(...upperPoints.map(({ x }) => x)) + shoulderWidth * 0.16,
      hipYCenter + shoulderWidth * 0.08, size, [...shoulderNames, ...hipNames], upperPoints)
    : null
  const upperGarment = upperDisplay
    ? { status: 'available', reason: null, displayRoi: upperDisplay }
    : { status: 'unavailable', reason: '肩膀或髖部關鍵點不足，無法定位上衣。', displayRoi: null,
        quality: unavailableRoiQuality([...shoulderNames, ...hipNames].filter((name) => isVisible(landmarks[name])), 'landmarks_insufficient') }

  const lowerNames = [...hipNames, 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle']
  const lowerPoints = lowerNames.map((name) => landmarks[name])
  const lowerAnchors = ['leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle'].map((name) => landmarks[name])
  const lowerDisplay = lowerPoints.every(isVisible)
    ? makePixelRoi('lowerGarment', '褲子', Math.min(...lowerPoints.map(({ x }) => x)) - shoulderWidth * 0.16,
      hipYCenter - shoulderWidth * 0.05,
      Math.max(...lowerPoints.map(({ x }) => x)) + shoulderWidth * 0.16,
      Math.max(...lowerAnchors.map(({ y }) => y)) + shoulderWidth * 0.1,
      size, lowerNames, lowerPoints)
    : null
  const lowerGarment = lowerDisplay
    ? { status: 'available', reason: null, displayRoi: lowerDisplay }
    : { status: 'unavailable', reason: '髖部、膝蓋或腳踝關鍵點不足，無法定位褲子。', displayRoi: null,
        quality: unavailableRoiQuality(lowerNames.filter((name) => isVisible(landmarks[name])), 'landmarks_insufficient') }

  return { hood, mask, collar, zipper, fullSuit, leftSleeve, rightSleeve, upperGarment, lowerGarment }
}

function createLegacyFootAnalysisRoi(id, landmarks, shoulderWidth, size) {
  const roi = createFootRoisFromPose(landmarks, shoulderWidth).find((entry) => entry.id === id)
  const names = [id.replace('Foot', 'Ankle'), id.replace('Foot', 'Heel'), id.replace('Foot', 'FootIndex')]
  const points = names.map((name) => landmarks[name]).filter(Boolean)
  return {
    ...roi,
    quality: createRoiQuality(roi, size, names, points, { source: 'legacy-foot-analysis' }),
  }
}

function expandPixelRoi(roi, size, padX, padY) {
  const expanded = makePixelRoi(roi.id, roi.label, roi.x * size.width - padX, roi.y * size.height - padY,
    (roi.x + roi.width) * size.width + padX, (roi.y + roi.height) * size.height + padY,
    size, roi.quality?.landmarksUsed || [], [], { source: 'expanded-analysis' })
  expanded.quality.qualityScore = roi.quality?.qualityScore ?? expanded.quality.qualityScore
  return expanded
}

function makePixelRoi(id, label, left, top, right, bottom, size, landmarksUsed = [], points = [], extra = {}) {
  const raw = { x: left / size.width, y: top / size.height, width: (right - left) / size.width, height: (bottom - top) / size.height }
  const roi = makeRoi(id, label, raw.x, raw.y, raw.width, raw.height)
  return {
    ...roi,
    quality: createRoiQuality(roi, size, landmarksUsed, points, extra),
  }
}

function createRoiQuality(roi, size, landmarksUsed = [], points = [], extra = {}) {
  const requested = roi.quality?.requested || { x: roi.x, y: roi.y, width: roi.width, height: roi.height }
  const requestedArea = Math.max(0, requested.width * requested.height)
  const visibleArea = Math.max(0, roi.width * roi.height)
  const clipped = Boolean(roi.quality?.clipped)
  const clippedFraction = requestedArea ? Math.max(0, Math.min(1, 1 - visibleArea / requestedArea)) : 1
  const confidences = points.map((point) => Number(point.visibility)).filter(Number.isFinite)
  const meanVisibility = confidences.length ? confidences.reduce((sum, value) => sum + value, 0) / confidences.length : 0
  const valid = roi.width > 0 && roi.height > 0 && landmarksUsed.length > 0 && !clipped
  return {
    valid,
    clipped,
    overlapWarning: false,
    qualityScore: roundQuality(meanVisibility * (1 - clippedFraction)),
    reasonCode: !valid ? (clipped ? 'roi_clipped' : 'roi_invalid') : extra.fallback ? 'landmark_fallback' : 'ok',
    landmarksUsed: [...new Set(landmarksUsed)],
    requested,
    pixelBounds: { x: Math.round(roi.x * size.width), y: Math.round(roi.y * size.height), width: Math.round(roi.width * size.width), height: Math.round(roi.height * size.height) },
    ...(extra.angleRadians !== undefined ? { angleRadians: extra.angleRadians } : {}),
    ...(extra.displayPolygon ? { displayPolygon: extra.displayPolygon.map(({ x, y }) => ({ x: clampUnit(x / size.width), y: clampUnit(y / size.height) })) } : {}),
    ...(extra.centerline ? { centerline: extra.centerline } : {}),
    ...(extra.source ? { geometrySource: extra.source } : {}),
  }
}

function unavailableRoiQuality(landmarksUsed, reasonCode) {
  return { valid: false, clipped: false, overlapWarning: false, qualityScore: 0, reasonCode, landmarksUsed: [...landmarksUsed] }
}

function attachOverlapWarnings(rois, warnings) {
  for (const roi of rois) {
    if (roi?.quality) roi.quality.overlapWarning = warnings.some(({ roiIds }) => roiIds.includes(roi.id))
  }
}

function positiveSize(value) { return Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 1 }
function extent(points, axis, secondAxis = null) {
  const xs = points.map((point) => secondAxis ? point.x : point[axis])
  const ys = secondAxis ? points.map((point) => point[secondAxis]) : null
  return secondAxis
    ? { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
    : { min: Math.min(...xs), max: Math.max(...xs) }
}
function distance(first, second) { return Math.hypot(second.x - first.x, second.y - first.y) }
function unitVector(first, second) {
  if (!first || !second) return { x: 0, y: 1 }
  const length = distance(first, second) || 1
  return { x: (second.x - first.x) / length, y: (second.y - first.y) / length }
}
function roundQuality(value) { return Math.round(Math.max(0, Math.min(1, value)) * 1000) / 1000 }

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

  const collarFaceBottom = nose ? nose.y + shoulderWidth * 0.035 : null
  const collarTop = collarFaceBottom === null ? null : Math.max(collarFaceBottom, shoulderY - shoulderWidth * 0.06)
  const collarBottom = shoulderY + shoulderWidth * 0.1
  const collar = Number.isFinite(collarTop) && collarBottom > collarTop
    ? createAvailableSubRoi('collar', 'COLLAR', shoulderCenter - shoulderWidth * 0.32, collarTop,
      shoulderWidth * 0.64, collarBottom - collarTop)
    : createUnavailableSubRoi('collar', 'COLLAR', '領口被口罩區遮蔽或臉部／肩部關鍵點不足。')

  const sleeveRoi = (side) => {
    const names = [`${side}Shoulder`, `${side}Elbow`, `${side}Wrist`]
    const points = names.map((name) => landmarks[name])
    if (!points.every(isVisible)) {
      return createUnavailableSubRoi(`${side}Sleeve`, `${side.toUpperCase()} SLEEVE`, '肩膀、手肘或手腕關鍵點不足，無法定位袖子。')
    }
    const padding = shoulderWidth * 0.16
    const verticalPadding = shoulderWidth * 0.08
    const left = Math.min(...points.map(({ x }) => x)) - padding
    const right = Math.max(...points.map(({ x }) => x)) + padding
    const top = Math.min(...points.map(({ y }) => y)) - verticalPadding
    const bottom = Math.max(...points.map(({ y }) => y)) + verticalPadding
    return createAvailableSubRoi(`${side}Sleeve`, `${side.toUpperCase()} SLEEVE`, left, top, right - left, bottom - top)
  }
  const leftSleeve = sleeveRoi('left')
  const rightSleeve = sleeveRoi('right')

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

  return { hood, mask, collar, zipper, fullSuit, leftSleeve, rightSleeve }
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
  const right = x + width
  const bottom = y + height
  const clippedLeft = Math.max(0, x)
  const clippedTop = Math.max(0, y)
  const clippedRight = Math.min(1, right)
  const clippedBottom = Math.min(1, bottom)
  return normalizeRoi({
    id, label,
    x: clippedLeft,
    y: clippedTop,
    width: Math.max(0, clippedRight - clippedLeft),
    height: Math.max(0, clippedBottom - clippedTop),
    quality: {
      clipped: x < 0 || y < 0 || right > 1 || bottom > 1,
      requested: { x, y, width, height },
    },
  })
}

function getOverlapWarnings(rois, firstId, secondId) {
  const first = rois.find((roi) => roi.id === firstId)
  const second = rois.find((roi) => roi.id === secondId)
  if (!first || !second) return []
  const width = Math.max(0, Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x))
  const height = Math.max(0, Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y))
  const intersection = width * height
  if (!intersection) return []
  const smallerArea = Math.min(first.width * first.height, second.width * second.height)
  return [{ roiIds: [firstId, secondId], intersectionOverSmallerRoi: smallerArea ? intersection / smallerArea : 0 }]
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
