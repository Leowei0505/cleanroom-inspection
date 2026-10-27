import test from 'node:test'
import assert from 'node:assert/strict'
import { getRoiCalibrationTargets } from '../src/config/roiCalibrationTargets.js'

test('manual ROI targets are exposed only for the three exact calibrated photo hashes', () => {
  const targets = getRoiCalibrationTargets('7a31b1b704a99df653b2c364f27e6c9156cf776c6c62d23b71a0d8eb1bde9720')
  assert.equal(targets.length, 8)
  assert.ok(targets.every(({ x, y, width, height }) => [x, y, width, height].every(Number.isFinite)))
  assert.deepEqual(getRoiCalibrationTargets('unknown-photo-hash'), [])
})
