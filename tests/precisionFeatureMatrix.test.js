import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPrecisionFeatureMatrix } from '../src/services/ai/precisionFeatureMatrix.js'

test('precision vectors interleave each ROI visual features with its normalized color features', () => {
  const actual = buildPrecisionFeatureMatrix(
    ['left', 'right'],
    0.5,
    { left: [3, 4], right: [0, 1] },
    { left: [0, 2], right: [3, 4] },
  )
  const raw = [3, 4, 0, 0.5, 0, 1, 0.3, 0.4]
  const magnitude = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0))
  assert.equal(actual.length, raw.length)
  actual.forEach((value, index) => assert.ok(Math.abs(value - raw[index] / magnitude) < 1e-6))
})

test('zero color weight keeps the same feature layout and finite unit vector', () => {
  const actual = buildPrecisionFeatureMatrix(
    ['left', 'right'],
    0,
    { left: [3, 4], right: [0, 1] },
    { left: [0, 2], right: [3, 4] },
  )
  assert.equal(actual.length, 8)
  assert.ok(Math.abs(Math.hypot(...actual) - 1) < 1e-6)
  assert.equal(actual[2], 0)
  assert.equal(actual[3], 0)
  assert.equal(actual[6], 0)
  assert.equal(actual[7], 0)
})
