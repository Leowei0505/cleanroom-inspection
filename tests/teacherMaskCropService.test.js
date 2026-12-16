import test from 'node:test'
import assert from 'node:assert/strict'
import { getTeacherMaskRoi } from '../src/services/ai/teacherMaskCropService.js'

test('runtime mask crop matches the eye and nose crop used for training', () => {
  const roi = getTeacherMaskRoi({
    nose: { x: 0.5, y: 0.4, visibility: 0.9 },
    leftEye: { x: 0.45, y: 0.35, visibility: 0.9 },
    rightEye: { x: 0.55, y: 0.35, visibility: 0.9 },
  }, 1000, 1000)
  assert.deepEqual(roi, { x: 0.395, y: 0.358, width: 0.21, height: 0.12 })
})

test('runtime mask crop requires reliable face points', () => {
  const landmarks = {
    nose: { x: 0.5, y: 0.4, visibility: 0.4 },
    leftEye: { x: 0.45, y: 0.35, visibility: 0.9 },
    rightEye: { x: 0.55, y: 0.35, visibility: 0.9 },
  }
  assert.equal(getTeacherMaskRoi(landmarks, 1000, 1000), null)
})
