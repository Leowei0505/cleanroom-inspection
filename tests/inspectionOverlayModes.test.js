import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_INSPECTION_OVERLAY_MODE, getInspectionOverlayLayers, INSPECTION_OVERLAY_MODES } from '../src/config/inspectionOverlayModes.js'

test('inspection overlays expose three exclusive developer views with parts selected by default', () => {
  assert.deepEqual(INSPECTION_OVERLAY_MODES.map(({ id }) => id), ['skeleton', 'parts', 'ppe'])
  assert.equal(DEFAULT_INSPECTION_OVERLAY_MODE, 'parts')
  assert.equal(getInspectionOverlayLayers('skeleton').person, true)
  assert.equal(getInspectionOverlayLayers('skeleton').ppe, false)
  assert.equal(getInspectionOverlayLayers('parts').candidates, false)
  assert.equal(getInspectionOverlayLayers('parts').fused, false)
  assert.equal(getInspectionOverlayLayers('parts').baseline, false)
  assert.equal(getInspectionOverlayLayers('parts').manualTargets, false)
  assert.equal(getInspectionOverlayLayers('parts', true).candidates, true)
  assert.equal(getInspectionOverlayLayers('parts', true).baseline, true)
  assert.equal(getInspectionOverlayLayers('parts', true).manualTargets, true)
  assert.equal(getInspectionOverlayLayers('skeleton').baseline, false)
  assert.equal(getInspectionOverlayLayers('ppe').manualTargets, false)
  assert.equal(getInspectionOverlayLayers('ppe').ppe, true)
  assert.equal(getInspectionOverlayLayers('ppe').candidates, true)
})
