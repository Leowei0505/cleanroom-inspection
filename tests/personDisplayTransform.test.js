import test from 'node:test'
import assert from 'node:assert/strict'
import { getPersonDisplayTransform } from '../src/utils/personDisplayTransform.js'

test('centers and enlarges a reliably detected person while keeping padded body bounds in frame', () => {
  const transform = getPersonDisplayTransform(
    { x: 0.3, y: 0.12, width: 0.4, height: 0.76 },
    { leftWrist: { x: 0.27, y: 0.57 }, rightWrist: { x: 0.74, y: 0.58 }, leftAnkle: { x: 0.4, y: 0.89 }, rightAnkle: { x: 0.6, y: 0.9 } },
  )

  assert.ok(transform.scale > 1 && transform.scale <= 1.4)
  assert.ok(Math.abs(transform.translateX + 0.505 * transform.scale - 0.5) < 1e-9)
  assert.ok(Math.abs(transform.translateY + 0.51 * transform.scale - 0.5) < 1e-9)
})

test('leaves the image unchanged when the body bounds are already too large or unreliable', () => {
  assert.equal(getPersonDisplayTransform({ x: 0.02, y: 0.02, width: 0.96, height: 0.96 }, {}), null)
  assert.equal(getPersonDisplayTransform({ x: 0, y: 0, width: 1.1, height: 0.8 }, {}), null)
  assert.equal(getPersonDisplayTransform(null, {}), null)
})
