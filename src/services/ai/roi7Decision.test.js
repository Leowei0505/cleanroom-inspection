import test from 'node:test'
import assert from 'node:assert/strict'
import { roi7Decision } from './roi7Decision.js'

test('ROI7 keeps the exact crop and aggregates either side as NG', () => {
  const crops = Array.from({ length: 7 }, (_, i) => ({ pixels: { x: i } }))
  const result = roi7Decision({ crops, labels: ['PASS','PASS','PASS','NG','PASS','PASS','待複核'], decision: 'NG' })
  assert.equal(result.items.gloves.status, 'NG')
  assert.equal(result.regions.leftHand.status, 'PASS')
  assert.equal(result.items.shoes.status, 'UNKNOWN')
  assert.equal(result.roi7.rois.find(r => r.id === 'rightHand').pixels, crops[3].pixels)
  assert.equal(result.overallStatus, 'NG')
})

test('ROI7 skips missing crops and retains estimated location metadata', () => {
  const crops = Array.from({ length: 7 }, () => ({}))
  crops[3] = null
  crops[4].estimated = true
  const result = roi7Decision({ crops, labels: Array(7).fill('PASS'), decision: '待複核' })
  assert.equal(result.roi7.rois.length, 6)
  assert.equal(result.items.gloves.status, 'UNKNOWN')
  assert.equal(result.regions.rightHand.status, 'UNKNOWN')
  assert.equal(result.regions.leftHand.status, 'PASS')
  assert.deepEqual(result.handRoiLocalization.poseFallbackRoiIds, ['leftHand'])
})
