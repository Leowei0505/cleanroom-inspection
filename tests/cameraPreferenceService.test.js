import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeCaptureDelay,
  nextCaptureDelay,
  readCaptureDelayPreference,
  writeCaptureDelayPreference,
} from '../src/services/cameraPreferenceService.js'

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial))
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
  }
}

test('capture delay preference restores supported values and safely falls back to immediate', () => {
  const storage = createStorage({ 'cleanroom.camera.captureDelay': '5' })
  assert.equal(readCaptureDelayPreference(storage), 5)
  assert.equal(readCaptureDelayPreference(createStorage()), 0)
  assert.equal(readCaptureDelayPreference(createStorage({ 'cleanroom.camera.captureDelay': '7' })), 0)
  assert.equal(normalizeCaptureDelay('10'), 10)
})

test('quick capture delay cycles through 3, 5 and 10 seconds, starting at 3 seconds', () => {
  assert.deepEqual([0, 3, 5, 10].map(nextCaptureDelay), [3, 5, 10, 3])
})

test('capture delay preference persists changes', () => {
  const storage = createStorage()
  assert.equal(writeCaptureDelayPreference(3, storage), true)
  assert.equal(readCaptureDelayPreference(storage), 3)
})
