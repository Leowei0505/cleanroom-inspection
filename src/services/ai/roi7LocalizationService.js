import { detectYoloPpeModel } from './yoloPpeDetectionService.js'

export const ROI7_MODEL_VERSION = 'roi7-yolo11n-personcrop-v3'
export const ROI7_MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/roi7-yolo11n-personcrop-v3.onnx`
export const ROI7_MODEL_SHA256 = '09766bd9c2c537bdead8bad916eb27113e0c7fa846a8ebee768e7f57a02d169c'
export const ROI7_CONFIG = Object.freeze({ inputSize: 640, confidenceThreshold: 0.25, nmsIouThreshold: 0.45 })
export const ROI7_PERSON_CROP_MARGIN_X = 0.23
export const ROI7_PERSON_CROP_MARGIN_Y = 0.12
export const ROI7_ITEMS = Object.freeze([
  { id: 'cap', label: '頭套', color: '#c4418e' },
  { id: 'mask', label: '口罩', color: '#1494a6' },
  { id: 'coverall', label: '無塵衣', color: '#cc9a24' },
  { id: 'hand_right', label: '右手套', color: '#2870b8' },
  { id: 'hand_left', label: '左手套', color: '#386fc4' },
  { id: 'shoe_right', label: '右鞋套', color: '#23865b' },
  { id: 'shoe_left', label: '左鞋套', color: '#2d9b6b' },
])

/**
 * Crop around the YOLO-selected primary person, run the seven-class ROI model
 * on that crop, then map detections back to the oriented source image. This
 * path intentionally performs no apparel PASS/NG classification.
 */
export async function detectRoi7ForPerson(image, personDetection, {
  personCrop = null,
  horizontalMargin = ROI7_PERSON_CROP_MARGIN_X,
  verticalMargin = ROI7_PERSON_CROP_MARGIN_Y,
  modelVersion = ROI7_MODEL_VERSION,
  modelUrl = ROI7_MODEL_URL,
  modelSha256 = ROI7_MODEL_SHA256,
} = {}) {
  const sourceSize = {
    width: image?.naturalWidth || image?.videoWidth || image?.width,
    height: image?.naturalHeight || image?.videoHeight || image?.height,
  }
  const personBox = normalizePersonBox(personDetection, sourceSize)
  if (!personBox || !sourceSize.width || !sourceSize.height) {
    return {
      available: true,
      error: null,
      reasonCode: 'primary_person_not_found',
      modelVersion,
      inferenceMs: 0,
      sourceSize,
      personBox,
      personCrop: null,
      boxes: ROI7_ITEMS.map(() => null),
      detections: [],
      excludedCandidates: [],
    }
  }

  const crop = personCrop || createPersonCrop(image, personDetection, sourceSize, horizontalMargin, verticalMargin)
  if (!crop) {
    return {
      available: true,
      error: null,
      reasonCode: 'person_crop_invalid',
      modelVersion,
      inferenceMs: 0,
      sourceSize,
      personBox,
      personCrop: null,
      boxes: ROI7_ITEMS.map(() => null),
      detections: [],
      excludedCandidates: [],
    }
  }

  const inference = await detectYoloPpeModel(crop.canvas, {
    modelVersion,
    modelUrl,
    modelSha256,
    classNames: ROI7_ITEMS.map(({ id }) => id),
    targetClassId: 0,
    config: ROI7_CONFIG,
  })
  const detections = (inference.detections || []).map((detection) => ({
    ...detection,
    x: detection.x + crop.x,
    y: detection.y + crop.y,
  }))
  const insidePrimaryCrop = (detection) => {
    const centerX = detection.x + detection.width / 2
    const centerY = detection.y + detection.height / 2
    return centerX >= crop.x && centerX <= crop.x + crop.width
      && centerY >= crop.y && centerY <= crop.y + crop.height
  }
  const scopedDetections = detections.filter(insidePrimaryCrop)
  const boxes = ROI7_ITEMS.map((item, classId) => {
    const detection = scopedDetections
      .filter((candidate) => candidate.classId === classId)
      .sort((first, second) => second.confidence - first.confidence)[0]
    if (!detection) return null
    return {
      ...item,
      confidence: detection.confidence,
      x: detection.x / sourceSize.width,
      y: detection.y / sourceSize.height,
      width: detection.width / sourceSize.width,
      height: detection.height / sourceSize.height,
    }
  })

  return {
    available: inference.available,
    error: inference.error || null,
    reasonCode: inference.reasonCode,
    modelVersion,
    inferenceMs: inference.inferenceMs ?? null,
    sourceSize,
    personBox,
    personCrop: { x: crop.x, y: crop.y, width: crop.width, height: crop.height },
    boxes,
    detections,
    excludedCandidates: detections.filter((detection) => !insidePrimaryCrop(detection)),
  }
}

/** Estimate any missing glove ROI from Pose wrist and hand landmarks. */
export function fillMissingHandRoiByPose(roiResult, poseLandmarks = null) {
  if (!roiResult?.boxes || !roiResult.sourceSize?.width || !roiResult.sourceSize?.height || !poseLandmarks) return roiResult

  const sourceWidth = roiResult.sourceSize.width
  const sourceHeight = roiResult.sourceSize.height
  const shoulders = [poseLandmarks.leftShoulder, poseLandmarks.rightShoulder]
    .filter((point) => isReliablePosePoint(point, 0.25) && isPosePointInFrame(point))
  const shoulderWidth = shoulders.length === 2
    ? Math.hypot((shoulders[1].x - shoulders[0].x) * sourceWidth, (shoulders[1].y - shoulders[0].y) * sourceHeight)
    : Math.max(24, (roiResult.personBox?.width || 0.3) * sourceWidth * 0.3)

  const estimated = []
  const boxes = ROI7_ITEMS.map((item) => {
    const existing = roiResult.boxes.find((box) => box?.id === item.id)
    if (existing || !['hand_right', 'hand_left'].includes(item.id)) return existing || null

    const side = item.id === 'hand_right' ? 'right' : 'left'
    const wristName = `${side}Wrist`
    const elbowName = `${side}Elbow`
    const handPointNames = [`${side}Index`, `${side}Pinky`, `${side}Thumb`]
    const wrist = poseLandmarks[wristName]
    const elbow = poseLandmarks[elbowName]
    const handPoints = handPointNames
      .map((name) => ({ name, point: poseLandmarks[name] }))
      .filter(({ point }) => isReliablePosePoint(point, 0.25) && isPosePointInFrame(point))
    const reliableElbow = isReliablePosePoint(elbow, 0.25) && isPosePointInFrame(elbow)
    if (!isReliablePosePoint(wrist, 0.35) || !isPosePointInFrame(wrist) || (!handPoints.length && !reliableElbow)) return null

    const points = [wrist, ...handPoints.map(({ point }) => point)]
    let pointXs = points.map((point) => point.x * sourceWidth)
    let pointYs = points.map((point) => point.y * sourceHeight)
    if (!handPoints.length && reliableElbow) {
      const wristX = wrist.x * sourceWidth
      const wristY = wrist.y * sourceHeight
      const elbowX = elbow.x * sourceWidth
      const elbowY = elbow.y * sourceHeight
      const forearmLength = Math.hypot(wristX - elbowX, wristY - elbowY)
      if (forearmLength < 2) return null
      const distalExtension = shoulderWidth * 0.12
      const centerX = wristX + ((wristX - elbowX) / forearmLength) * distalExtension
      const centerY = wristY + ((wristY - elbowY) / forearmLength) * distalExtension
      pointXs = [centerX]
      pointYs = [centerY]
    }

    const paddingX = shoulderWidth * 0.07
    const paddingY = shoulderWidth * 0.08
    const minimumWidth = Math.max(shoulderWidth * 0.31, sourceWidth * 0.018)
    const minimumHeight = Math.max(shoulderWidth * 0.44, sourceHeight * 0.025)
    let left = Math.min(...pointXs) - paddingX
    let right = Math.max(...pointXs) + paddingX
    let top = Math.min(...pointYs) - paddingY
    let bottom = Math.max(...pointYs) + paddingY
    const centerX = (left + right) / 2
    const centerY = (top + bottom) / 2
    const width = Math.max(right - left, minimumWidth)
    const height = Math.max(bottom - top, minimumHeight)
    left = Math.max(0, centerX - width / 2)
    right = Math.min(sourceWidth, centerX + width / 2)
    top = Math.max(0, centerY - height / 2)
    bottom = Math.min(sourceHeight, centerY + height / 2)
    if (right - left < 2 || bottom - top < 2) return null

    const usedLandmarks = [wristName, ...(handPoints.length ? handPoints.map(({ name }) => name) : [elbowName])]
    const usedPoints = [wrist, ...(handPoints.length ? handPoints.map(({ point }) => point) : [elbow])]
    estimated.push(item.id)
    return {
      ...item,
      x: left / sourceWidth,
      y: top / sourceHeight,
      width: (right - left) / sourceWidth,
      height: (bottom - top) / sourceHeight,
      confidence: null,
      estimated: true,
      source: 'pose_hand_landmarks_estimate',
      estimatedPair: 'hand',
      estimatedFrom: usedLandmarks,
      poseVisibility: Math.min(...usedPoints.map((point) => Number.isFinite(point.visibility) ? point.visibility : 1)),
    }
  })

  if (!estimated.length) return roiResult
  return {
    ...roiResult,
    boxes,
    poseHandFallback: { applied: true, estimatedSides: estimated },
  }
}

/** Mirror a single glove ROI across the shoulder centerline as a marked estimate. */
export function fillMissingHandRoiBySymmetry(roiResult, poseLandmarks = null) {
  return fillMissingPairRoiBySymmetry(roiResult, poseLandmarks, {
    pair: 'hand',
    ids: ['hand_right', 'hand_left'],
    centerlineOrder: ['shoulders', 'hips'],
    fallbackKey: 'symmetricHandFallback',
  })
}

/** Mirror a single shoe-cover ROI across the hip centerline as a marked estimate. */
export function fillMissingShoeRoiBySymmetry(roiResult, poseLandmarks = null) {
  return fillMissingPairRoiBySymmetry(roiResult, poseLandmarks, {
    pair: 'shoe',
    ids: ['shoe_right', 'shoe_left'],
    centerlineOrder: ['hips', 'shoulders'],
    fallbackKey: 'symmetricShoeFallback',
  })
}

/** Estimate any still-missing shoe ROI from Pose ankle, heel, and toe landmarks. */
export function fillMissingShoeRoiByPose(roiResult, poseLandmarks = null) {
  if (!roiResult?.boxes || !roiResult.sourceSize?.width || !roiResult.sourceSize?.height || !poseLandmarks) return roiResult

  const sourceWidth = roiResult.sourceSize.width
  const sourceHeight = roiResult.sourceSize.height
  const shoulders = [poseLandmarks.leftShoulder, poseLandmarks.rightShoulder]
    .filter((point) => isReliablePosePoint(point, 0.25) && isPosePointInFrame(point))
  const shoulderWidth = shoulders.length === 2
    ? Math.hypot((shoulders[1].x - shoulders[0].x) * sourceWidth, (shoulders[1].y - shoulders[0].y) * sourceHeight)
    : Math.max(24, (roiResult.personBox?.width || 0.3) * sourceWidth * 0.3)

  const estimated = []
  const boxes = ROI7_ITEMS.map((item) => {
    const existing = roiResult.boxes.find((box) => box?.id === item.id)
    if (existing || !['shoe_right', 'shoe_left'].includes(item.id)) return existing || null

    const side = item.id === 'shoe_right' ? 'right' : 'left'
    const ankleName = `${side}Ankle`
    const heelName = `${side}Heel`
    const toeName = `${side}FootIndex`
    const ankle = poseLandmarks[ankleName]
    const heel = poseLandmarks[heelName]
    const toe = poseLandmarks[toeName]
    if (!isReliablePosePoint(ankle, 0.35) || (![heel, toe].some((point) => isReliablePosePoint(point, 0.25)))) return null

    const points = [ankle, heel, toe].filter((point) => isReliablePosePoint(point, 0.25))
    const pointXs = points.map((point) => point.x * sourceWidth)
    const pointYs = points.map((point) => point.y * sourceHeight)
    const horizontalPadding = shoulderWidth * 0.14
    const verticalPaddingTop = shoulderWidth * 0.05
    const verticalPaddingBottom = shoulderWidth * 0.1
    const minWidth = Math.max(shoulderWidth * 0.28, sourceWidth * 0.018)
    const minHeight = Math.max(shoulderWidth * 0.42, sourceHeight * 0.035)

    let left = Math.min(...pointXs) - horizontalPadding
    let right = Math.max(...pointXs) + horizontalPadding
    if (right - left < minWidth) {
      const centerX = (left + right) / 2
      left = centerX - minWidth / 2
      right = centerX + minWidth / 2
    }

    let top = Math.min(...pointYs) - verticalPaddingTop
    let bottom = Math.max(...pointYs) + verticalPaddingBottom
    if (bottom - top < minHeight) bottom = top + minHeight

    left = Math.max(0, left)
    right = Math.min(sourceWidth, right)
    top = Math.max(0, top)
    bottom = Math.min(sourceHeight, bottom)
    if (right - left < 2 || bottom - top < 2) return null

    const box = {
      ...item,
      x: left / sourceWidth,
      y: top / sourceHeight,
      width: (right - left) / sourceWidth,
      height: (bottom - top) / sourceHeight,
      confidence: null,
      estimated: true,
      source: 'pose_foot_landmarks_estimate',
      estimatedPair: 'shoe',
      estimatedFrom: [ankleName, ...points.filter((point) => point !== ankle).map((point) => point === heel ? heelName : toeName)],
      poseVisibility: Math.min(...points.map((point) => point.visibility)),
    }
    estimated.push(item.id)
    return box
  })

  if (!estimated.length) return roiResult
  return {
    ...roiResult,
    boxes,
    poseShoeFallback: { applied: true, estimatedSides: estimated },
  }
}

function fillMissingPairRoiBySymmetry(roiResult, poseLandmarks, { pair, ids, centerlineOrder, fallbackKey }) {
  if (!roiResult?.boxes || !roiResult.sourceSize?.width) return roiResult
  const pairBoxes = Object.fromEntries(ids.map((id) => [id, roiResult.boxes.find((box) => box?.id === id) || null]))
  const present = ids.filter((id) => pairBoxes[id])
  if (present.length !== 1) return roiResult

  const sourceId = present[0]
  const targetId = ids.find((id) => id !== sourceId)
  const sourceBox = pairBoxes[sourceId]
  const axis = getPersonCenterline(roiResult, poseLandmarks, centerlineOrder)
  if (!axis) return roiResult

  const sourceWidth = roiResult.sourceSize.width
  const sourceLeft = sourceBox.x
  const sourceRight = sourceBox.x + sourceBox.width
  const mirroredLeft = 2 * axis.x - sourceRight
  const mirroredRight = 2 * axis.x - sourceLeft
  const clippedLeft = Math.max(0, mirroredLeft)
  const clippedRight = Math.min(1, mirroredRight)
  if (clippedRight - clippedLeft < 2 / sourceWidth) return roiResult

  const targetItem = ROI7_ITEMS.find(({ id }) => id === targetId)
  const estimatedBox = {
    ...targetItem,
    x: clippedLeft,
    y: sourceBox.y,
    width: clippedRight - clippedLeft,
    height: sourceBox.height,
    confidence: null,
    estimated: true,
    source: 'bilateral_symmetry_estimate',
    estimatedPair: pair,
    estimatedFrom: sourceId,
    estimatedFromSource: sourceBox.source || 'yolo_direct_detection',
    sourceConfidence: sourceBox.confidence ?? null,
    symmetryAxisX: axis.x,
    symmetryAxisSource: axis.source,
  }
  const boxes = ROI7_ITEMS.map((item) => item.id === targetId ? estimatedBox : roiResult.boxes.find((box) => box?.id === item.id) || null)
  return {
    ...roiResult,
    boxes,
    [fallbackKey]: {
      applied: true,
      pair,
      sourceId,
      targetId,
      symmetryAxisX: axis.x,
      symmetryAxisSource: axis.source,
    },
  }
}

function getPersonCenterline(roiResult, poseLandmarks, order = ['shoulders', 'hips']) {
  for (const segment of order) {
    const pointPrefix = segment === 'hips' ? 'Hip' : 'Shoulder'
    const axis = midpointX(poseLandmarks?.[`left${pointPrefix}`], poseLandmarks?.[`right${pointPrefix}`])
    if (axis !== null) return { x: axis, source: `pose_${segment}` }
  }
  const personBox = roiResult.personBox
  if ([personBox?.x, personBox?.width].every(Number.isFinite)) {
    return { x: personBox.x + personBox.width / 2, source: 'person_box_center' }
  }
  return null
}

function midpointX(first, second) {
  if (![first?.x, second?.x].every(Number.isFinite)) return null
  if ([first?.visibility, second?.visibility].some((value) => Number.isFinite(value) && value < 0.25)) return null
  return (first.x + second.x) / 2
}

function isReliablePosePoint(point, minimumVisibility) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.y)
    && (!Number.isFinite(point.visibility) || point.visibility >= minimumVisibility)
}

function isPosePointInFrame(point) {
  return point?.x >= 0 && point.x <= 1 && point?.y >= 0 && point.y <= 1
}

export function createPersonCrop(image, personDetection, sourceSize,
  horizontalMargin = ROI7_PERSON_CROP_MARGIN_X, verticalMargin = ROI7_PERSON_CROP_MARGIN_Y) {
  const marginX = Math.max(0, Math.min(0.25, Number(horizontalMargin) || 0))
  const marginY = Math.max(0, Math.min(0.25, Number(verticalMargin) || 0))
  const left = Math.max(0, Math.floor(personDetection.x - personDetection.width * marginX))
  const top = Math.max(0, Math.floor(personDetection.y - personDetection.height * marginY))
  const right = Math.min(sourceSize.width, Math.ceil(personDetection.x + personDetection.width * (1 + marginX)))
  const bottom = Math.min(sourceSize.height, Math.ceil(personDetection.y + personDetection.height * (1 + marginY)))
  const width = right - left
  const height = bottom - top
  if (width < 2 || height < 2) return null

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('無法建立 ROI7 主要人物裁切畫布。')
  context.drawImage(image, left, top, width, height, 0, 0, width, height)
  return { canvas, x: left, y: top, width, height }
}

function normalizePersonBox(detection, sourceSize) {
  if (!detection || !sourceSize.width || !sourceSize.height
    || ![detection.x, detection.y, detection.width, detection.height].every(Number.isFinite)
    || detection.width <= 0 || detection.height <= 0) return null
  return {
    x: detection.x / sourceSize.width,
    y: detection.y / sourceSize.height,
    width: detection.width / sourceSize.width,
    height: detection.height / sourceSize.height,
  }
}
