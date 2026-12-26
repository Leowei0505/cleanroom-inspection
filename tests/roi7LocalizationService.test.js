import test from 'node:test'
import assert from 'node:assert/strict'
import { fillMissingHandRoiByPose, fillMissingHandRoiBySymmetry, fillMissingShoeRoiByPose, fillMissingShoeRoiBySymmetry } from '../src/services/ai/roi7LocalizationService.js'

function resultWithHands(handRight, handLeft) {
  return {
    sourceSize: { width: 1000, height: 800 },
    personBox: { x: 0.2, y: 0.1, width: 0.6, height: 0.8 },
    boxes: [
      null,
      null,
      null,
      handRight ? { id: 'hand_right', x: 0.3, y: 0.4, width: 0.08, height: 0.1, confidence: 0.83 } : null,
      handLeft ? { id: 'hand_left', x: 0.62, y: 0.4, width: 0.08, height: 0.1, confidence: 0.91 } : null,
      null,
      null,
    ],
  }
}

test('mirrors one detected hand ROI over the Pose shoulder centerline and marks it as estimated', () => {
  const result = fillMissingHandRoiBySymmetry(resultWithHands(true, false), {
    leftShoulder: { x: 0.42, visibility: 0.9 },
    rightShoulder: { x: 0.58, visibility: 0.95 },
  })

  const estimated = result.boxes.find((box) => box?.id === 'hand_left')
  assert.ok(estimated)
  assert.equal(estimated.estimated, true)
  assert.equal(estimated.source, 'bilateral_symmetry_estimate')
  assert.equal(estimated.estimatedFrom, 'hand_right')
  assert.equal(estimated.confidence, null)
  assert.equal(estimated.sourceConfidence, 0.83)
  assert.equal(estimated.symmetryAxisSource, 'pose_shoulders')
  assert.ok(Math.abs(estimated.x - 0.62) < 1e-9)
  assert.ok(Math.abs(estimated.y - 0.4) < 1e-9)
  assert.ok(Math.abs(estimated.width - 0.08) < 1e-9)
  assert.ok(Math.abs(estimated.height - 0.1) < 1e-9)
})

test('uses Pose hips or the person box center if shoulders are unavailable', () => {
  const fromHips = fillMissingHandRoiBySymmetry(resultWithHands(false, true), {
    leftHip: { x: 0.44, visibility: 0.9 },
    rightHip: { x: 0.56, visibility: 0.9 },
  })
  assert.equal(fromHips.boxes.find((box) => box?.id === 'hand_right').symmetryAxisSource, 'pose_hips')

  const fromPerson = fillMissingHandRoiBySymmetry(resultWithHands(false, true))
  assert.equal(fromPerson.boxes.find((box) => box?.id === 'hand_right').symmetryAxisSource, 'person_box_center')
})

test('estimates both missing glove ROIs independently from Pose wrist and hand landmarks', () => {
  const result = {
    sourceSize: { width: 1000, height: 800 },
    personBox: { x: 0.2, y: 0.05, width: 0.6, height: 0.92 },
    boxes: [null, null, null, null, null, null, null],
  }
  const localized = fillMissingHandRoiByPose(result, {
    leftShoulder: { x: 0.6, y: 0.25, visibility: 0.95 },
    rightShoulder: { x: 0.4, y: 0.25, visibility: 0.95 },
    leftElbow: { x: 0.64, y: 0.4, visibility: 0.9 },
    rightElbow: { x: 0.36, y: 0.4, visibility: 0.9 },
    leftWrist: { x: 0.65, y: 0.5, visibility: 0.9 },
    rightWrist: { x: 0.35, y: 0.5, visibility: 0.9 },
    leftIndex: { x: 0.63, y: 0.55, visibility: 0.88 },
    rightIndex: { x: 0.37, y: 0.55, visibility: 0.88 },
    leftPinky: { x: 0.66, y: 0.56, visibility: 0.84 },
    rightPinky: { x: 0.34, y: 0.56, visibility: 0.84 },
    leftThumb: { x: 0.67, y: 0.53, visibility: 0.82 },
    rightThumb: { x: 0.33, y: 0.53, visibility: 0.82 },
  })

  for (const id of ['hand_right', 'hand_left']) {
    const estimated = localized.boxes.find((box) => box?.id === id)
    assert.ok(estimated)
    assert.equal(estimated.estimated, true)
    assert.equal(estimated.source, 'pose_hand_landmarks_estimate')
    assert.equal(estimated.estimatedPair, 'hand')
    assert.equal(estimated.confidence, null)
    assert.ok(estimated.width > 0 && estimated.height > 0)
  }
  assert.deepEqual(localized.poseHandFallback.estimatedSides, ['hand_right', 'hand_left'])
})

test('Pose hand fallback fills a missing side without replacing a direct glove box', () => {
  const result = resultWithHands(true, false)
  const localized = fillMissingHandRoiByPose(result, {
    leftShoulder: { x: 0.58, y: 0.25, visibility: 0.95 },
    rightShoulder: { x: 0.42, y: 0.25, visibility: 0.95 },
    leftElbow: { x: 0.65, y: 0.4, visibility: 0.9 },
    leftWrist: { x: 0.66, y: 0.5, visibility: 0.9 },
    leftIndex: { x: 0.64, y: 0.55, visibility: 0.88 },
    leftPinky: { x: 0.68, y: 0.56, visibility: 0.84 },
  })

  assert.equal(localized.boxes.find((box) => box?.id === 'hand_right').confidence, 0.83)
  assert.equal(localized.boxes.find((box) => box?.id === 'hand_left').source, 'pose_hand_landmarks_estimate')
})

test('uses reliable Pose elbow-to-wrist direction when glove detail landmarks are unavailable', () => {
  const result = {
    sourceSize: { width: 1000, height: 800 },
    personBox: { x: 0.2, y: 0.05, width: 0.6, height: 0.92 },
    boxes: [null, null, null, null, null, null, null],
  }
  const localized = fillMissingHandRoiByPose(result, {
    leftShoulder: { x: 0.6, y: 0.25, visibility: 0.95 },
    rightShoulder: { x: 0.4, y: 0.25, visibility: 0.95 },
    leftElbow: { x: 0.65, y: 0.4, visibility: 0.9 },
    leftWrist: { x: 0.66, y: 0.5, visibility: 0.9 },
    rightElbow: { x: 0.35, y: 0.4, visibility: 0.9 },
    rightWrist: { x: 0.34, y: 0.5, visibility: 0.9 },
  })

  assert.deepEqual(localized.poseHandFallback.estimatedSides, ['hand_right', 'hand_left'])
  for (const id of ['hand_right', 'hand_left']) {
    assert.equal(localized.boxes.find((box) => box?.id === id).source, 'pose_hand_landmarks_estimate')
  }
})

test('Pose hand fallback leaves a missing side empty when its wrist and hand evidence are unreliable', () => {
  const result = resultWithHands(false, false)
  const localized = fillMissingHandRoiByPose(result, {
    leftWrist: { x: 0.6, y: 0.5, visibility: 0.2 },
    rightWrist: { x: 0.4, y: 0.5, visibility: 0.2 },
  })

  assert.equal(localized.boxes.some((box) => box?.estimated), false)
  assert.equal(localized.poseHandFallback, undefined)
})

test('mirrors a single shoe-cover ROI over the Pose hip centerline', () => {
  const result = {
    sourceSize: { width: 1000, height: 800 },
    personBox: { x: 0.2, y: 0.1, width: 0.6, height: 0.8 },
    boxes: [
      null,
      null,
      null,
      null,
      null,
      { id: 'shoe_right', x: 0.32, y: 0.82, width: 0.1, height: 0.12, confidence: 0.72 },
      null,
    ],
  }
  const localized = fillMissingShoeRoiBySymmetry(result, {
    leftHip: { x: 0.45, visibility: 0.92 },
    rightHip: { x: 0.55, visibility: 0.94 },
    leftShoulder: { x: 0.4, visibility: 0.9 },
    rightShoulder: { x: 0.6, visibility: 0.9 },
  })

  const estimated = localized.boxes.find((box) => box?.id === 'shoe_left')
  assert.ok(estimated)
  assert.equal(estimated.estimated, true)
  assert.equal(estimated.estimatedPair, 'shoe')
  assert.equal(estimated.estimatedFrom, 'shoe_right')
  assert.equal(estimated.symmetryAxisSource, 'pose_hips')
  assert.ok(Math.abs(estimated.x - 0.58) < 1e-9)
  assert.ok(Math.abs(estimated.y - 0.82) < 1e-9)
  assert.ok(Math.abs(estimated.width - 0.1) < 1e-9)
  assert.ok(Math.abs(estimated.height - 0.12) < 1e-9)
})

test('draws estimated shoe ROIs from Pose foot points when neither shoe was detected', () => {
  const result = {
    sourceSize: { width: 1000, height: 800 },
    personBox: { x: 0.2, y: 0.05, width: 0.6, height: 0.92 },
    boxes: [null, null, null, null, null, null, null],
  }
  const localized = fillMissingShoeRoiByPose(result, {
    leftShoulder: { x: 0.4, y: 0.24, visibility: 0.9 },
    rightShoulder: { x: 0.6, y: 0.24, visibility: 0.9 },
    rightAnkle: { x: 0.43, y: 0.83, visibility: 0.92 },
    rightHeel: { x: 0.42, y: 0.87, visibility: 0.86 },
    rightFootIndex: { x: 0.44, y: 0.96, visibility: 0.82 },
    leftAnkle: { x: 0.57, y: 0.83, visibility: 0.93 },
    leftHeel: { x: 0.58, y: 0.87, visibility: 0.86 },
    leftFootIndex: { x: 0.56, y: 0.96, visibility: 0.82 },
  })

  for (const id of ['shoe_right', 'shoe_left']) {
    const estimated = localized.boxes.find((box) => box?.id === id)
    assert.ok(estimated)
    assert.equal(estimated.estimated, true)
    assert.equal(estimated.source, 'pose_foot_landmarks_estimate')
    assert.equal(estimated.confidence, null)
    assert.ok(estimated.width > 0 && estimated.height > 0)
  }
  assert.deepEqual(localized.poseShoeFallback.estimatedSides, ['shoe_right', 'shoe_left'])
})

test('keeps a direct shoe ROI and does not estimate a side without reliable Pose foot points', () => {
  const result = {
    sourceSize: { width: 1000, height: 800 },
    boxes: [null, null, null, null, null,
      { id: 'shoe_right', x: 0.34, y: 0.82, width: 0.1, height: 0.14, confidence: 0.8 }, null],
  }
  const localized = fillMissingShoeRoiByPose(result, {
    leftAnkle: { x: 0.58, y: 0.83, visibility: 0.2 },
    leftHeel: { x: 0.58, y: 0.87, visibility: 0.2 },
    leftFootIndex: { x: 0.56, y: 0.96, visibility: 0.2 },
  })
  assert.equal(localized.boxes.find((box) => box?.id === 'shoe_right').confidence, 0.8)
  assert.equal(localized.boxes.find((box) => box?.id === 'shoe_left') ?? null, null)
  assert.equal(localized.poseShoeFallback, undefined)
})

test('does not invent glove boxes when both sides are missing or both sides were detected', () => {
  const missing = resultWithHands(false, false)
  assert.equal(fillMissingHandRoiBySymmetry(missing).boxes.some((box) => box?.estimated), false)

  const complete = resultWithHands(true, true)
  const returned = fillMissingHandRoiBySymmetry(complete)
  assert.equal(returned.boxes.find((box) => box?.id === 'hand_left').estimated, undefined)
  assert.equal(returned.symmetricHandFallback, undefined)
})
