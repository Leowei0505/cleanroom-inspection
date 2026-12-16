import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeWristPixels } from '../src/services/ai/wristEvidenceService.js'
import { decideGloveEvidence } from '../src/services/ai/gloveClassifierService.js'

function pixels(color = [235, 235, 235, 255]) {
  const data = new Uint8ClampedArray(72 * 96 * 4)
  for (let i = 0; i < data.length; i += 4) data.set(color, i)
  return data
}

test('a continuous skin-colored cuff region is measured before a glove match', () => {
  const data = pixels()
  for (let y = 28; y < 48; y++) for (let x = 22; x < 50; x++) {
    data.set([190, 130, 105, 255], (y * 72 + x) * 4)
  }
  const wristEvidence = analyzeWristPixels(data, 72, 96)
  assert.equal(wristEvidence.coherentSkin, true)
  const decision = decideGloveEvidence({ roiAvailable: true, detectorAvailable: true,
    gloveMatched: true, wristVisible: true, visibleFingerCount: 3, wristEvidence })
  assert.equal(decision.reasonCode, 'wrist_skin_gap')
  assert.equal(decision.status, 'NG')
})

test('a contrasting rectangular cuff object requests review', () => {
  const data = pixels()
  for (let y = 32; y <= 49; y++) for (let x = 24; x <= 47; x++) {
    data.set([35, 35, 35, 255], (y * 72 + x) * 4)
  }
  const wristEvidence = analyzeWristPixels(data, 72, 96)
  assert.equal(wristEvidence.accessoryCandidate, true)
  const decision = decideGloveEvidence({ roiAvailable: true, gloveMatched: true,
    wristVisible: true, visibleFingerCount: 2, wristEvidence })
  assert.equal(decision.status, 'UNKNOWN')
  assert.equal(decision.reasonCode, 'wrist_accessory_review')
})

test('plain fabric is not flagged and an unavailable visible cuff needs review', () => {
  const evidence = analyzeWristPixels(pixels(), 72, 96)
  assert.equal(evidence.coherentSkin, false)
  assert.equal(evidence.accessoryCandidate, false)
  assert.equal(decideGloveEvidence({ roiAvailable: true, gloveMatched: true, wristVisible: true,
    visibleFingerCount: 2, wristEvidenceRequired: true }).reasonCode, 'wrist_crop_unavailable')
})
