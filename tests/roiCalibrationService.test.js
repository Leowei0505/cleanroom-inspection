import test from 'node:test'
import assert from 'node:assert/strict'
import { applyRoiCalibration, calibrateRoiParameters, createCalibratedPoseCandidates, rectangleIou, ROI_CALIBRATION_TARGETS, scoreRoiCalibration } from '../src/services/ai/roiCalibrationService.js'
import { ROI_CALIBRATION_EXPERIMENT_PARAMETERS } from '../src/config/roiCalibrationExperiment.js'

test('ROI calibration measures rectangle overlap and keeps unknown geometry reviewable', () => {
  assert.equal(rectangleIou({ x: 0, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: 1, height: 1 }), 1)
  const report = scoreRoiCalibration([{ id: 'a', targets: {}, candidates: {} }])
  assert.equal(report.regions.headBox.entries[0].status, 'NEEDS_HUMAN_REVIEW')
})

test('calibration uses bounded rounds and can tighten or shift a diagnostic ROI', () => {
  const sample = { id: 'a', targets: {}, candidates: {} }
  for (const [key, spec] of Object.entries(ROI_CALIBRATION_TARGETS)) {
    sample.targets[key] = { x: 0.25, y: 0.2, width: 0.2, height: 0.3 }
    sample.candidates[spec.candidateId] = { x: 0.27, y: 0.22, width: 0.24, height: 0.34 }
  }
  const result = calibrateRoiParameters([sample], 99)
  assert.ok(result.rounds.length <= 9)
  assert.ok(Object.values(result.parameters).every(({ scaleX, scaleY, offsetX, offsetY }) => scaleX >= 0.5 && scaleX <= 1.6 && scaleY >= 0.5 && scaleY <= 1.6 && Math.abs(offsetX) <= 0.12 && Math.abs(offsetY) <= 0.12))
  const before = scoreRoiCalibration([sample]).regions.headBox.meanIou
  const after = scoreRoiCalibration([sample], result.parameters).regions.headBox.meanIou
  assert.ok(after >= before)
  assert.deepEqual(applyRoiCalibration(sample.candidates.head, result.parameters.headBox), result.rounds.at(-1).regions.headBox.entries[0].predicted)
})

test('left/right ROI assignment reports opposite-side overlap independently', () => {
  const sample = { id: 'a', targets: {}, candidates: {} }
  for (const [key, spec] of Object.entries(ROI_CALIBRATION_TARGETS)) {
    sample.targets[key] = { x: 0.1, y: 0.1, width: 0.1, height: 0.1 }
    sample.candidates[spec.candidateId] = { ...sample.targets[key] }
  }
  sample.targets.leftGloveBox = { x: 0.7, y: 0.4, width: 0.1, height: 0.1 }
  sample.targets.rightGloveBox = { x: 0.1, y: 0.4, width: 0.1, height: 0.1 }
  sample.candidates.leftHand = { ...sample.targets.rightGloveBox }
  sample.candidates.rightHand = { ...sample.targets.leftGloveBox }
  const result = scoreRoiCalibration([sample])
  assert.ok(Math.abs(result.regions.leftGloveBox.entries[0].wrongSideOverlap - 1) < 1e-12)
  assert.ok(Math.abs(result.regions.rightGloveBox.entries[0].wrongSideOverlap - 1) < 1e-12)
})

test('calibrated candidates are detached diagnostic rectangles and do not mutate source analysis ROIs', () => {
  const source = { id: 'leftHand', analysisBounds: { x: 0.4, y: 0.4, width: 0.1, height: 0.1 }, polygon: [{ x: 0.4, y: 0.4 }] }
  const original = structuredClone(source.analysisBounds)
  const output = createCalibratedPoseCandidates([source], { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }, { leftGloveBox: { scaleX: 1.2, scaleY: 1, offsetX: 0, offsetY: 0 } })
  assert.deepEqual(source.analysisBounds, original)
  assert.notDeepEqual(output[0].analysisBounds, original)
  assert.deepEqual(output[0].originalAnalysisBounds, original)
  assert.deepEqual(output[1].originalAnalysisBounds, { x: 0.1, y: 0.2, width: 0.3, height: 0.4 })
})

test('hand calibration improves mean IoU against the three user glove targets', () => {
  const samples = [
    {
      candidates: { leftHand: { x: 0.5562664375, y: 0.5412184829, width: 0.0646117014, height: 0.1055842248 }, rightHand: { x: 0.3985308537, y: 0.5501197830, width: 0.0614419976, height: 0.0988648526 } },
      targets: { leftGloveBox: { x: 0.5457627119, y: 0.5837104072, width: 0.0587570621, height: 0.1010558069 }, rightGloveBox: { x: 0.4079096045, y: 0.5927601810, width: 0.0497175141, height: 0.0920060332 } },
    },
    {
      candidates: { leftHand: { x: 0.5861163434, y: 0.5883855627, width: 0.1262115748, height: 0.0991273977 }, rightHand: { x: 0.3341982096, y: 0.5521194123, width: 0.0930248680, height: 0.0910137359 } },
      targets: { leftGloveBox: { x: 0.5991983968, y: 0.6027190332, width: 0.1002004008, height: 0.0996978852 }, rightGloveBox: { x: 0.3326653307, y: 0.5936555891, width: 0.0921843687, height: 0.0921450151 } },
    },
    {
      candidates: { leftHand: { x: 0.5807849487, y: 0.5459271231, width: 0.0579889425, height: 0.0860379085 }, rightHand: { x: 0.4203569048, y: 0.5499102672, width: 0.0536787229, height: 0.0882669899 } },
      targets: { leftGloveBox: { x: 0.5815279361, y: 0.5810397554, width: 0.0558722919, height: 0.0902140673 }, rightGloveBox: { x: 0.4287343216, y: 0.5810397554, width: 0.0456100342, height: 0.0902140673 } },
    },
  ]
  for (const [targetId, candidateId] of [['leftGloveBox', 'leftHand'], ['rightGloveBox', 'rightHand']]) {
    const parameters = ROI_CALIBRATION_EXPERIMENT_PARAMETERS[targetId]
    const before = samples.map((sample) => rectangleIou(sample.candidates[candidateId], sample.targets[targetId]))
    const after = samples.map((sample) => rectangleIou(applyRoiCalibration(sample.candidates[candidateId], parameters), sample.targets[targetId]))
    assert.ok(after.reduce((sum, value) => sum + value, 0) / after.length > 0.7, targetId)
    assert.ok(after.reduce((sum, value) => sum + value, 0) > before.reduce((sum, value) => sum + value, 0), targetId)
  }
})
