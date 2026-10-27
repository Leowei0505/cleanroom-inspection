import test from 'node:test'
import assert from 'node:assert/strict'
import { applyPpePoseFusion, associatePpeDetectionsToPose } from '../src/services/ai/ppePoseFusionService.js'

const roiSet = {
  leftHand: { x: 0.1, y: 0.2, width: 0.2, height: 0.2 },
  rightHand: { x: 0.7, y: 0.2, width: 0.2, height: 0.2 },
  subRois: { mask: { roi: { x: 0.4, y: 0.1, width: 0.2, height: 0.12 } } },
}

test('PPE assignment is spatial, one-to-one for hands, and maps mask only to the face ROI', () => {
  const detections = [
    { classId: 0, className: 'Gloves', confidence: 0.9, x: 12, y: 22, width: 12, height: 12 },
    { classId: 0, className: 'Gloves', confidence: 0.8, x: 14, y: 24, width: 10, height: 10 },
    { classId: 4, className: 'mask', confidence: 0.88, x: 42, y: 12, width: 10, height: 7 },
    { classId: 3, className: 'helmet', confidence: 0.99, x: 0, y: 0, width: 20, height: 20 },
  ]
  const result = associatePpeDetectionsToPose(detections, roiSet, 100, 100)
  assert.equal(result.matchedRegions.leftHand.detectionIndex, 0)
  assert.equal(result.matchedRegions.rightHand, null)
  assert.equal(result.matchedRegions.mask.detectionIndex, 2)
  assert.equal(result.associations.filter((entry) => entry.regionId === 'leftHand' || entry.regionId === 'rightHand').length, 1)
  assert.equal(result.unassociatedDetections[0].reason, 'helmet 不等同無塵帽')
})

function baseDecision({ mask = 'PASS', leftHand = 'PASS', rightHand = 'PASS' } = {}) {
  const make = (status) => ({ status, passed: status === 'PASS' ? true : status === 'NG' ? false : undefined, reason: status === 'NG' ? '既有基準判定 NG' : '' })
  const regions = { hood: make('PASS'), mask: make(mask), fullSuit: make('PASS'), zipper: make('PASS'), leftHand: make(leftHand), rightHand: make(rightHand), leftFoot: make('PASS'), rightFoot: make('PASS') }
  const items = {
    hood: make('PASS'), mask: make(mask), suit: make('PASS'),
    gloves: { ...make(leftHand === 'NG' || rightHand === 'NG' ? 'NG' : leftHand === 'PASS' && rightHand === 'PASS' ? 'PASS' : 'UNKNOWN'), regions: { leftHand: regions.leftHand, rightHand: regions.rightHand } },
    shoes: make('PASS'),
  }
  return { source: 'ai', overallStatus: 'PASS', status: 'PASS', items, regions, timings: {} }
}

const available = (detections) => ({ available: true, modelVersion: 'ppe-six-test', modelSha256: 'hash', classNames: ['Gloves', 'Vest', 'goggles', 'helmet', 'mask', 'safety_shoe'], detections, preprocessMs: 2, inferenceMs: 30, totalMs: 35 })
const handBox = { classId: 0, className: 'Gloves', confidence: 0.9, x: 12, y: 22, width: 12, height: 12 }

test('detector presence alone cannot create PASS; baseline and associated box must agree', () => {
  const assoc = associatePpeDetectionsToPose([handBox], roiSet, 100, 100)
  const unknownBase = baseDecision({ leftHand: 'UNKNOWN' })
  const result = applyPpePoseFusion(unknownBase, available([handBox]), assoc)
  assert.equal(result.regions.leftHand.status, 'UNKNOWN')
  assert.equal(result.decisionMode, 'teacher_yolo_pose_experiment')
})

test('missing detector evidence does not itself create NG and makes baseline PASS require review', () => {
  const empty = associatePpeDetectionsToPose([], roiSet, 100, 100)
  const result = applyPpePoseFusion(baseDecision(), available([]), empty)
  assert.equal(result.regions.leftHand.status, 'UNKNOWN')
  assert.equal(result.items.gloves.status, 'UNKNOWN')
  assert.equal(result.items.shoes.status, 'PASS')
  assert.equal(result.overallStatus, 'UNKNOWN')
})

test('associated detector evidence conflicting with existing NG becomes REVIEW, not PASS', () => {
  const assoc = associatePpeDetectionsToPose([handBox], roiSet, 100, 100)
  const result = applyPpePoseFusion(baseDecision({ leftHand: 'NG' }), available([handBox]), assoc)
  assert.equal(result.regions.leftHand.status, 'UNKNOWN')
  assert.equal(result.regions.leftHand.analysisEvidence.teacherYoloPose.reasonCode, 'evidence_conflict')
  assert.equal(result.yoloPoseFusion.inferenceState, 'detections')
})

test('independent baseline NG remains NG when detector returns no matching box', () => {
  const result = applyPpePoseFusion(baseDecision({ leftHand: 'NG' }), available([]), associatePpeDetectionsToPose([], roiSet, 100, 100))
  assert.equal(result.regions.leftHand.status, 'NG')
  assert.equal(result.items.gloves.status, 'NG')
})
