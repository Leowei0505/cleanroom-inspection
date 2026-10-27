import test from 'node:test'
import assert from 'node:assert/strict'
import { createPoseLandmarkDiagnostics, normalizePoseLandmark, POSE_INSPECTION_POINT_NAMES, POSE_LANDMARK_INDEX } from '../src/services/ai/poseService.js'

test('inspection landmark ids match MediaPipe Pose 33-point indexes', () => {
  assert.deepEqual(POSE_INSPECTION_POINT_NAMES.map((name) => POSE_LANDMARK_INDEX[name]), [
    13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 25, 26, 27, 28, 29, 30, 31, 32,
  ])
  assert.equal(POSE_LANDMARK_INDEX.mouthLeft, 9)
  assert.equal(POSE_LANDMARK_INDEX.mouthRight, 10)
})

test('Pose normalization preserves optional presence and raw off-frame coordinates', () => {
  assert.deepEqual(normalizePoseLandmark({ x: -0.02, y: 1.04, visibility: 0.8, presence: 0.7 }), {
    x: -0.02, y: 1.04, z: 0, visibility: 0.8, presence: 0.7,
  })
  assert.equal(normalizePoseLandmark({ x: 0.2, y: 0.3 }).presence, null)
})

test('point diagnostics report source pixels, confidence, optional presence and invalidity without clamping', () => {
  const pose = {
    leftElbow: { x: -0.1, y: 0.5, visibility: 0.9, presence: 0.8 },
    rightElbow: { x: 0.8, y: 0.4, visibility: 0.2, presence: 0.7 },
    leftWrist: { x: 0.25, y: 0.75, visibility: 0.9, presence: 0.9 },
  }
  const diagnostics = createPoseLandmarkDiagnostics(pose, { width: 1200, height: 1800 })
  assert.deepEqual(diagnostics[0], {
    name: 'leftElbow', index: 13, normalized: { x: -0.1, y: 0.5 }, pixel: { x: -120, y: 900 },
    visibility: 0.9, presence: 0.8, inFrame: false, valid: false, reasonCode: 'landmark_out_of_frame',
  })
  assert.equal(diagnostics[1].reasonCode, 'visibility_low')
  assert.equal(diagnostics[2].pixel.x, 300)
  assert.equal(diagnostics[2].pixel.y, 1350)
  assert.equal(diagnostics[2].valid, true)
  assert.equal(diagnostics.find(({ name }) => name === 'leftThumb').reasonCode, 'landmark_missing')
})
