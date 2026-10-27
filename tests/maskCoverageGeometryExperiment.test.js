import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeMaskCoverageGeometry } from '../src/services/ai/maskCoverageGeometryExperiment.js'

const faceRoi = { x: 0.3, y: 0.2, width: 0.4, height: 0.4 }
const landmarks = {
  nose: { x: 0.5, y: 0.34, visibility: 0.99, presence: 0.99 },
  mouthLeft: { x: 0.46, y: 0.4, visibility: 0.99, presence: 0.99 },
  mouthRight: { x: 0.54, y: 0.4, visibility: 0.99, presence: 0.99 },
}
const imageWidth = 1000
const imageHeight = 1000

test('mask detector box containing nose and both mouth landmarks yields a PASS candidate only', () => {
  const result = analyzeMaskCoverageGeometry({
    detections: [{ classId: 4, confidence: 0.9, x: 420, y: 320, width: 160, height: 130 }],
    landmarks, faceRoi, imageWidth, imageHeight,
  })
  assert.equal(result.status, 'PASS_CANDIDATE')
  assert.equal(result.implementationStatus, 'EXPERIMENT_ONLY')
})

test('mask box clearly below nose while covering mouth yields a conservative NG candidate', () => {
  const result = analyzeMaskCoverageGeometry({
    detections: [{ classId: 4, confidence: 0.9, x: 420, y: 380, width: 160, height: 80 }],
    landmarks, faceRoi, imageWidth, imageHeight,
  })
  assert.equal(result.status, 'NG_CANDIDATE')
  assert.equal(result.reasonCode, 'mask_box_covers_mouth_but_is_clearly_below_nose')
})

test('nose point on or outside the detector-box edge is not counted as covered', () => {
  const result = analyzeMaskCoverageGeometry({
    detections: [{ classId: 4, confidence: 0.9, x: 420, y: 340, width: 160, height: 110 }],
    landmarks, faceRoi, imageWidth, imageHeight,
  })
  assert.equal(result.noseCovered, 'UNKNOWN')
  assert.equal(result.status, 'UNKNOWN')
})

test('missing or background-only mask detections remain UNKNOWN', () => {
  for (const detections of [[], [{ classId: 4, confidence: 0.95, x: 800, y: 20, width: 100, height: 70 }]]) {
    const result = analyzeMaskCoverageGeometry({ detections, landmarks, faceRoi, imageWidth, imageHeight })
    assert.equal(result.status, 'UNKNOWN')
  }
})

test('distinguishes detector failure from a successful zero-detection result', () => {
  const result = analyzeMaskCoverageGeometry({
    detections: [], detectionAvailable: false, landmarks, faceRoi, imageWidth, imageHeight,
  })
  assert.equal(result.status, 'UNKNOWN')
  assert.equal(result.reasonCode, 'mask_detector_inference_error')
})

test('missing mouth landmarks remain UNKNOWN instead of inferring mouth coverage', () => {
  const result = analyzeMaskCoverageGeometry({
    detections: [{ classId: 4, confidence: 0.9, x: 420, y: 320, width: 160, height: 130 }],
    landmarks: { nose: landmarks.nose }, faceRoi, imageWidth, imageHeight,
  })
  assert.equal(result.status, 'UNKNOWN')
  assert.equal(result.reasonCode, 'required_face_landmarks_unreliable')
})
