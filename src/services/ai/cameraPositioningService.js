import { createInspectionRoiSetFromPose, validatePoseAnchor } from './roiService.js'

export const CAMERA_POSITIONING_CONFIG = Object.freeze({
  detectionIntervalMs: 250,
  poseIntervalMs: 500,
  poseMaxAgeMs: 750,
  minimumPersonConfidence: 0.25,
  minimumPersonHeightToGuide: 0.72,
  maximumPersonHeightToGuide: 1.05,
  horizontalCenterTolerance: 0.1,
  verticalCenterTolerance: 0.08,
  landmarkBoxTolerance: 0.08,
  boxSmoothingAlpha: 0.65,
  stableFramesRequired: 5,
  stableCenterJitter: 0.025,
  personSwitchIouThreshold: 0.15,
  personSwitchCenterTolerance: 0.08,
})

export function isPoseFreshForPerson(pose, personBox, now = performance.now(), config = CAMERA_POSITIONING_CONFIG) {
  if (!pose?.detected || !Number.isFinite(pose.timestamp) || !pose.frameId || !pose.personBox) return false
  if (now < pose.timestamp || now - pose.timestamp > config.poseMaxAgeMs) return false
  return isSameTrackedPerson(personBox, pose.personBox, config)
}

export function isSameTrackedPerson(current, previous, config = CAMERA_POSITIONING_CONFIG) {
  if (!current || !previous) return false
  const currentCenter = { x: current.x + current.width / 2, y: current.y + current.height / 2 }
  const previousCenter = { x: previous.x + previous.width / 2, y: previous.y + previous.height / 2 }
  const centerDistance = Math.hypot(currentCenter.x - previousCenter.x, currentCenter.y - previousCenter.y)
  return intersectionOverUnion(current, previous) >= config.personSwitchIouThreshold
    || centerDistance <= config.personSwitchCenterTolerance
}

export function smoothPersonDetection(current, previous = null, alpha = CAMERA_POSITIONING_CONFIG.boxSmoothingAlpha) {
  if (!current) return null
  if (!previous || previous.classId !== current.classId) return { ...current }
  const weight = Math.max(0, Math.min(1, alpha))
  return Object.fromEntries(Object.entries(current).map(([key, value]) => [
    key,
    typeof value === 'number' && typeof previous[key] === 'number'
      ? previous[key] * (1 - weight) + value * weight
      : value,
  ]))
}

// shortcut: catches hands held across the chest and very wide stances; expand after reviewing more bad-pose photos.
export function validateInspectionPosture(landmarks) {
  const { leftShoulder, rightShoulder, leftWrist, rightWrist, leftHip, rightHip, leftAnkle, rightAnkle } = landmarks || {}
  const points = [leftShoulder, rightShoulder, leftWrist, rightWrist, leftHip, rightHip, leftAnkle, rightAnkle]
  if (points.some((point) => !Number.isFinite(point?.x) || !Number.isFinite(point?.y) || point.visibility < 0.5)) {
    return { valid: true }
  }

  const shoulderDirection = leftShoulder.x - rightShoulder.x
  const wristDirection = leftWrist.x - rightWrist.x
  const hipY = (leftHip.y + rightHip.y) / 2
  const shoulderLeft = Math.min(leftShoulder.x, rightShoulder.x)
  const shoulderRight = Math.max(leftShoulder.x, rightShoulder.x)
  const shoulderWidth = shoulderRight - shoulderLeft
  // Hands held forward can project inside the torso without crossing.
  // Require the wrists to reverse their left/right order by a meaningful distance.
  const crossedWrists = shoulderDirection * wristDirection < 0
    && Math.abs(wristDirection) > shoulderWidth * 0.12
    && Math.max(leftWrist.y, rightWrist.y) < hipY
  if (crossedWrists) {
    return { valid: false, reason: 'arms_crossed' }
  }

  const ankleWidth = Math.abs(leftAnkle.x - rightAnkle.x)
  if (shoulderWidth > 0 && ankleWidth / shoulderWidth > 1.7) {
    return { valid: false, reason: 'stance_too_wide' }
  }
  return { valid: true }
}

export function evaluateCameraPosition({ detections = [], pose = null, guideBox, recentCenters = [], config = CAMERA_POSITIONING_CONFIG } = {}) {
  const people = detections.filter((detection) => detection.classId === 0 && detection.confidence >= config.minimumPersonConfidence)
  if (!people.length) return result('no_person', '請站入框內', 0, [], null)
  if (people.length > 1) return result('multiple_people', '一次僅限一人', 0, [], null)
  if (!guideBox?.width || !guideBox?.height) return result('guide_unavailable', '無法確認站位，請重新調整', 0, [], people[0])

  const person = people[0]
  const heightRatio = person.height / guideBox.height
  if (heightRatio < config.minimumPersonHeightToGuide) return result('too_far', '請調整拍攝距離', 0, [], person, { heightRatio })
  if (heightRatio > config.maximumPersonHeightToGuide) return result('too_close', '請調整拍攝距離', 0, [], person, { heightRatio })

  const centerX = person.x + person.width / 2
  const centerY = person.y + person.height / 2
  const horizontalError = Math.abs(centerX - (guideBox.x + guideBox.width / 2)) / guideBox.width
  const verticalError = Math.abs(centerY - (guideBox.y + guideBox.height / 2)) / guideBox.height
  if (horizontalError > config.horizontalCenterTolerance || verticalError > config.verticalCenterTolerance) {
    return result('misaligned', '請調整站位', Math.max(0, 1 - horizontalError - verticalError), [], person, { heightRatio, horizontalError, verticalError })
  }

  if (!pose?.detected || !pose.landmarks) return result('pose_insufficient', '無法確認站位，請重新調整', 0, [], person, { heightRatio })
  if (Number.isFinite(pose.timestamp) && (!pose.frameId || !isPoseFreshForPerson(pose, person, performance.now(), config))) {
    return result('pose_stale', '定位資料已過期，請保持站立等待重新定位', 0, [], person, {
      heightRatio,
      poseFrameId: pose.frameId || null,
      personFrameId: pose.personFrameId || null,
      poseAgeMs: Math.max(0, performance.now() - pose.timestamp),
    })
  }
  const body = validatePoseAnchor(pose.landmarks, { personBox: person })
  if (!body.valid) return result('body_incomplete', '請讓全身進入畫面', 0, body.missing, person, { heightRatio, poseReason: body.reason })
  const clippedFeet = ['leftHeel', 'rightHeel', 'leftFootIndex', 'rightFootIndex']
    .filter((name) => Number.isFinite(pose.landmarks[name]?.y) && pose.landmarks[name].y >= 0.97)
  if (clippedFeet.length) return result('body_incomplete', '請讓全身進入畫面', 0, clippedFeet, person, { heightRatio, poseReason: 'feet_at_frame_edge' })
  let roiSet
  try {
    roiSet = createInspectionRoiSetFromPose(pose.landmarks, pose.sourceSize, { personBox: person })
  } catch (error) {
    return result('roi_unavailable', '必要檢查區域無法建立，請調整站位', 0, error.missing || [], person, { heightRatio, roiError: error.reason || error.message })
  }
  const essentialRoiUnavailable = roiSet.quality?.unavailable?.filter((id) => ['fullSuit', 'lowerGarment'].includes(id)) || []
  const missingRois = [...essentialRoiUnavailable, ...(roiSet.quality?.missing || []), ...(roiSet.quality?.invalid || [])]
  if (missingRois.length) {
    return result('roi_unavailable', '必要檢查區域無法建立，請調整站位', 0, [...new Set(missingRois)], person, { heightRatio, roiQuality: roiSet.quality })
  }
  const landmarkOutside = ['nose', 'leftShoulder', 'rightShoulder', 'leftHip', 'rightHip'].some((name) =>
    pose.landmarks[name]?.visibility >= .5 && !insideExpandedBox(pose.landmarks[name], person, config.landmarkBoxTolerance))
  if (landmarkOutside) return result('pose_person_mismatch', '無法確認站位，請重新調整', 0, [], person, { heightRatio })

  const centers = [...recentCenters, { x: centerX, y: centerY }].slice(-config.stableFramesRequired)
  const stable = centers.length >= config.stableFramesRequired
    && range(centers.map(({ x }) => x)) <= config.stableCenterJitter
    && range(centers.map(({ y }) => y)) <= config.stableCenterJitter
  const score = Math.max(0, 1 - horizontalError - verticalError)
  return result(stable ? 'ready' : 'moving', stable ? '站位完成，可以拍照' : '請保持站立', score, [], person, {
    heightRatio, horizontalError, verticalError, stableFrameCount: centers.length, stable,
    center: { x: centerX, y: centerY },
    roiSet,
    roiQuality: roiSet.quality,
  })
}

const importantLandmarkNames = Object.freeze([
  'nose', 'leftShoulder', 'rightShoulder', 'leftWrist', 'rightWrist',
  'leftAnkle', 'rightAnkle', 'leftHeel', 'rightHeel', 'leftFootIndex', 'rightFootIndex',
])

function insideExpandedBox(point, box, tolerance) {
  if (!point || point.visibility < 0.5) return false
  return point.x >= box.x - box.width * tolerance
    && point.x <= box.x + box.width * (1 + tolerance)
    && point.y >= box.y - box.height * tolerance
    && point.y <= box.y + box.height * (1 + tolerance)
}

function result(status, message, alignmentScore, missingBodyParts, personBox, details = {}) {
  return { status, message, alignmentScore, missingBodyParts, personBox, ...details }
}

function range(values) { return values.length ? Math.max(...values) - Math.min(...values) : Infinity }

function intersectionOverUnion(a, b) {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  const intersection = width * height
  const union = a.width * a.height + b.width * b.height - intersection
  return union > 0 ? intersection / union : 0
}
