import test from 'node:test'
import assert from 'node:assert/strict'
import { getTeacherHoodRoi } from '../src/services/ai/teacherHoodCropService.js'

const eyes = { leftEye: { x: .45, y: .12, visibility: .9 }, rightEye: { x: .55, y: .12, visibility: .9 } }

test('hood padding can clip at the frame edge while retaining visible eyes', () => {
  const roi = getTeacherHoodRoi({ x: .4, y: .01, width: .2, height: .2 }, eyes, 1000, 1000)
  assert.equal(roi.y, 0)
  assert.ok(roi.x < .4 && roi.x + roi.width > .6)
  assert.ok(roi.y + roi.height > .21)
})

test('missing eyes or a head too close to the upper edge requires review', () => {
  const box = { x: .4, y: .01, width: .2, height: .2 }
  assert.equal(getTeacherHoodRoi(box, {}, 1000, 1000), null)
  assert.equal(getTeacherHoodRoi(box, { ...eyes, leftEye: { ...eyes.leftEye, y: .01 },
    rightEye: { ...eyes.rightEye, y: .01 } }, 1000, 1000), null)
})
