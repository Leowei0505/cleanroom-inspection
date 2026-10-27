import test from 'node:test'
import assert from 'node:assert/strict'
import { applyShoeRoiModeToCandidates, chooseShoeRoiMode } from '../src/services/ai/shoeRoiModeService.js'
import { rectangleIou } from '../src/services/ai/roiCalibrationService.js'

test('bilateral garment contrast selects compact overlays while similar tone keeps the wider target range', () => {
  const selected = chooseShoeRoiMode({ torsoLuminance: 0.72, legLuminance: [0.18, 0.2], sampleCounts: [80, 30, 31] })
  assert.equal(selected.mode, 'compact-shoe')
  assert.equal(selected.reasonCode, 'clear_bilateral_leg_torso_contrast')
  assert.equal(chooseShoeRoiMode({ torsoLuminance: 0.72, legLuminance: [0.18, 0.65], sampleCounts: [80, 30, 31] }).mode, 'existing-range')
  assert.equal(chooseShoeRoiMode({ torsoLuminance: 0.66, legLuminance: [0.49, 0.51], sampleCounts: [80, 30, 31] }).mode, 'wide-range')
})

test('ambiguous or insufficient appearance evidence preserves the existing analysis range', () => {
  assert.equal(chooseShoeRoiMode({ torsoLuminance: 0.72, legLuminance: [0.5, 0.68], sampleCounts: [80, 30, 31] }).reasonCode, 'garment_contrast_ambiguous')
  assert.equal(chooseShoeRoiMode({ torsoLuminance: 0.72, legLuminance: [0.1, 0.12], sampleCounts: [80, 8, 31] }).reasonCode, 'insufficient_person_pixels')
})

test('adaptive shoe candidates are display-only copies for both compact and fallback modes', () => {
  const candidates = [
    { id: 'leftFootCandidate', label: '左腳', analysisBounds: { x: 0.5, y: 0.8, width: 0.1, height: 0.2 } },
    { id: 'rightFootCandidate', label: '右腳', analysisBounds: { x: 0.4, y: 0.8, width: 0.1, height: 0.2 } },
  ]
  const existing = {
    leftFoot: { x: 0.49, y: 0.72, width: 0.11, height: 0.25 },
    rightFoot: { x: 0.39, y: 0.72, width: 0.11, height: 0.25 },
  }
  const fallback = applyShoeRoiModeToCandidates(candidates, { mode: 'existing-range' }, existing)
  const compact = applyShoeRoiModeToCandidates(candidates, { mode: 'compact-shoe', reasonCode: 'clear_bilateral_garment_contrast' }, existing)
  assert.deepEqual(fallback[0].analysisBounds, existing.leftFoot)
  assert.equal(fallback[0].shoeRoiMode, 'existing-range')
  assert.ok(compact[0].analysisBounds.height < candidates[0].analysisBounds.height)
  assert.equal(compact[0].shoeRoiMode, 'compact-shoe')
  assert.deepEqual(candidates[0].analysisBounds, { x: 0.5, y: 0.8, width: 0.1, height: 0.2 })
})

test('compact shoe overlay matches the third manual orange targets without mutating the source candidates', () => {
  const candidates = [
    { id: 'leftFootCandidate', analysisBounds: { x: 0.5372347448, y: 0.8172307277, width: 0.0771533163, height: 0.1732468468 } },
    { id: 'rightFootCandidate', analysisBounds: { x: 0.4489713946, y: 0.8186079174, width: 0.05949309298, height: 0.15456435098 } },
  ]
  const targets = [
    { x: 0.5313568985, y: 0.876146789, width: 0.0684150513, height: 0.1100917431 },
    { x: 0.4595210946, y: 0.873088685, width: 0.0615735462, height: 0.1039755352 },
  ]
  const output = applyShoeRoiModeToCandidates(candidates, { mode: 'compact-shoe' })
  assert.ok(rectangleIou(output[0].analysisBounds, targets[0]) > 0.99)
  assert.ok(rectangleIou(output[1].analysisBounds, targets[1]) > 0.99)
  assert.equal(candidates[0].analysisBounds.height, 0.1732468468)
})

test('wide shoe overlay matches the first two large orange ranges', () => {
  const samples = [
    {
      id: '02',
      left: { x: 0.5048845763, y: 0.7889891995, width: 0.0504470695, height: 0.1704597598 },
      right: { x: 0.4484869093, y: 0.7898096551, width: 0.0534451664, height: 0.1791787051 },
      targets: [
        { x: 0.5028248588, y: 0.7466063348, width: 0.0553672316, height: 0.2187028658 },
        { x: 0.4474576271, y: 0.7466063348, width: 0.0598870056, height: 0.2187028658 },
      ],
    },
    {
      id: '03',
      left: { x: 0.5059139879, y: 0.8090872044, width: 0.0985402501, height: 0.1767017286 },
      right: { x: 0.4215826477, y: 0.8072898565, width: 0.1165732631, height: 0.1736473802 },
      targets: [
        { x: 0.5150300601, y: 0.7915407855, width: 0.1002004008, height: 0.1933534743 },
        { x: 0.4168336673, y: 0.7915407855, width: 0.0981963928, height: 0.1933534743 },
      ],
    },
  ]
  for (const sample of samples) {
    const output = applyShoeRoiModeToCandidates([
      { id: 'leftFootCandidate', analysisBounds: sample.left },
      { id: 'rightFootCandidate', analysisBounds: sample.right },
    ], { mode: 'wide-range' })
    assert.ok(rectangleIou(output[0].analysisBounds, sample.targets[0]) > 0.70, sample.id)
    assert.ok(rectangleIou(output[1].analysisBounds, sample.targets[1]) > 0.70, sample.id)
  }
})
