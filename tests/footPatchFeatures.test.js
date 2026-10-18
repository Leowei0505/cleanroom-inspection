import test from 'node:test'
import assert from 'node:assert/strict'
import { compareFootPatchFeatures } from '../src/services/ai/localPatchComparison.js'

const makePatches = (channel) => Array.from({ length: 49 }, (_, index) => {
  const vector = Array(40).fill(0)
  vector[channel] = 1
  return { x: index % 7, y: Math.floor(index / 7), vector }
})

test('Foot Patch comparison is reusable and keeps left and right banks independent', () => {
  const leftBank = { roi_type: 'leftFoot', sources: [{ patches: makePatches(0) }] }
  const rightBank = { roi_type: 'rightFoot', sources: [{ patches: makePatches(1) }] }
  const query = { layer: 'features.6', map: [14, 14, 40], grid: [7, 7], patches: makePatches(0) }
  const left = compareFootPatchFeatures(query, leftBank)
  const right = compareFootPatchFeatures(query, rightBank)
  assert.equal(left.available, true)
  assert.equal(left.referenceSourceCount, 1)
  assert.equal(left.spatial.topKPatchAnomaly, 0)
  assert.equal(right.available, true)
  assert.equal(right.spatial.topKPatchAnomaly, 1)
})
