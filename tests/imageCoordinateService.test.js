import assert from 'node:assert/strict'
import test from 'node:test'
import { createImageCoordinateTransform, mapImageBoundsToSource } from '../src/services/ai/imageCoordinateService.js'

test('maps detections from a downscaled inference image to the original oriented image', () => {
  const transform = createImageCoordinateTransform(
    { width: 4032, height: 3024 },
    { width: 1600, height: 1200 },
  )
  assert.deepEqual(mapImageBoundsToSource({ x: 100, y: 200, width: 300, height: 100 }, transform), {
    x: 252, y: 504, width: 756, height: 252,
  })
})

test('records source, inference, rotation and mirror metadata after capture normalization', () => {
  const transform = createImageCoordinateTransform(
    { width: 1200, height: 1600 },
    { width: 1200, height: 1600 },
    { sourceOrientation: 'capture-canonical', captureRotationApplied: 90, captureMirrorApplied: true },
  )
  assert.equal(transform.coordinateSystem, 'oriented-source-pixels')
  assert.deepEqual(transform.sourceSize, { width: 1200, height: 1600 })
  assert.deepEqual(transform.inferenceSize, { width: 1200, height: 1600 })
  assert.equal(transform.captureRotationApplied, 90)
  assert.equal(transform.captureMirrorApplied, true)
  assert.equal(transform.sourceOrientation, 'capture-canonical')
})

test('rejects invalid image dimensions and missing transforms', () => {
  assert.throws(() => createImageCoordinateTransform({ width: 0, height: 1 }, { width: 1, height: 1 }))
  assert.throws(() => mapImageBoundsToSource({ x: 1, y: 1, width: 1, height: 1 }, null))
})
