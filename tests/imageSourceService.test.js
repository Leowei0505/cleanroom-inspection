import assert from 'node:assert/strict'
import test from 'node:test'
import { getCameraVideoConstraints } from '../src/services/imageSourceService.js'

test('requests the same landscape camera source ratio regardless of viewport orientation', () => {
  assert.deepEqual(getCameraVideoConstraints('environment'), {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    aspectRatio: { ideal: 16 / 9 },
    resizeMode: { ideal: 'none' },
  })
  assert.deepEqual(getCameraVideoConstraints('user'), {
    facingMode: { ideal: 'user' },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    aspectRatio: { ideal: 16 / 9 },
    resizeMode: { ideal: 'none' },
  })
})
