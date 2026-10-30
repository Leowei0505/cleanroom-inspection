import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregateWearEvidenceItems, createWearEvidenceRuleExperiment, evaluateWearEvidenceRule, getWearEvidenceRuleDefinitions } from '../src/services/ai/wearEvidenceRuleExperiment.js'

const statuses = Object.fromEntries(['hood', 'mask', 'fullSuit', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']
  .map((id) => [id, { status: 'PASS', score: 0.99, threshold: 0.65, roiIds: [id] }]))
const baseline = {
  overallStatus: 'PASS', regions: statuses,
  items: { hood: { status: 'PASS' }, mask: { status: 'PASS' }, suit: { status: 'PASS' }, gloves: { status: 'PASS' }, shoes: { status: 'PASS' } },
}

test('declares the six equipment checks and preserves independent left/right results', () => {
  const result = createWearEvidenceRuleExperiment({ baseline })
  assert.deepEqual(Object.keys(result.rules), ['hood', 'mask', 'garment', 'zipper', 'leftGlove', 'rightGlove', 'leftShoe', 'rightShoe'])
  assert.deepEqual(Object.keys(result.items), ['hood', 'mask', 'garment', 'zipper', 'gloves', 'shoes'])
  assert.equal(result.rules.leftGlove.status, 'UNKNOWN')
  assert.equal(result.rules.rightGlove.status, 'UNKNOWN')
  assert.equal(result.rules.leftShoe.status, 'UNKNOWN')
  assert.equal(result.rules.rightShoe.status, 'UNKNOWN')
  assert.deepEqual(result.rules.hood.evidenceMethod, ['pose_roi_quality', 'mobilenet_similarity_diagnostic_only'])
  assert.equal(result.overallStatus, 'UNKNOWN')
  for (const rule of Object.values(result.rules)) {
    for (const field of ['requiredEvidence', 'evidenceMethod', 'implementationStatus', 'passEvidence', 'ngEvidence', 'unknownReason']) assert.ok(field in rule)
    assert.equal(rule.implementationStatus, 'NOT_IMPLEMENTED')
  }
})

test('does not turn high cosine or a missing PPE detection into confirmed PASS/NG', () => {
  const result = createWearEvidenceRuleExperiment({
    baseline,
    ppeDetection: { available: true, detections: [] },
  })
  assert.equal(result.rules.mask.status, 'UNKNOWN')
  assert.equal(result.rules.mask.observedEvidence.detector.state, 'zero_detections')
  assert.equal(result.rules.mask.observedEvidence.cosineScore, 0.99)
  assert.ok(Object.values(result.rules).every(({ status }) => status !== 'NG' && status !== 'PASS'))
})

test('records mask presence association as supporting evidence only', () => {
  const result = createWearEvidenceRuleExperiment({
    baseline,
    ppeDetection: { available: true, detections: [{ className: 'mask', confidence: 0.96 }] },
    associations: [{ regionId: 'mask', status: 'matched_to_pose_region', score: 0.9 }],
  })
  assert.equal(result.rules.mask.observedEvidence.detector.associated, true)
  assert.equal(result.rules.mask.status, 'UNKNOWN')
})

test('shows geometry candidates as evidence without promoting the mask rule to PASS or NG', () => {
  const maskCoverageGeometry = {
    status: 'PASS_CANDIDATE', reasonCode: 'mask_box_contains_nose_and_mouth_landmarks',
    noseCovered: 'PASS_CANDIDATE', mouthCovered: 'PASS_CANDIDATE',
  }
  const result = createWearEvidenceRuleExperiment({ baseline, maskCoverageGeometry })
  assert.deepEqual(result.rules.mask.observedEvidence.maskCoverageGeometry, maskCoverageGeometry)
  assert.equal(result.rules.mask.implementationStatus, 'NOT_IMPLEMENTED')
  assert.equal(result.rules.mask.status, 'UNKNOWN')
  assert.equal(result.overallStatus, 'UNKNOWN')
})

test('nose-coverage classifier result does not promote full mask compliance', () => {
  const baselineWithNoseResult = {
    ...baseline,
    regions: {
      ...baseline.regions,
      mask: { ...baseline.regions.mask, comparisonMethod: 'nose_coverage_probability', analysisEvidence: { noseCoverageClassifier: { status: 'PASS', scope: 'nose_coverage_only', implementationStatus: 'IMPLEMENTED' } } },
    },
  }
  const result = createWearEvidenceRuleExperiment({ baseline: baselineWithNoseResult })
  assert.equal(result.rules.mask.observedEvidence.noseCoverageClassifier.status, 'PASS')
  assert.equal(result.rules.mask.observedEvidence.cosineScore, null)
  assert.equal(result.rules.mask.observedEvidence.cosineThreshold, null)
  assert.equal(result.rules.mask.implementationStatus, 'NOT_IMPLEMENTED')
  assert.equal(result.rules.mask.status, 'UNKNOWN')
})

test('does not count explicitly not-applicable closure in the aggregate and does not infer N/A from missing detections', () => {
  const result = createWearEvidenceRuleExperiment({ baseline, applicability: { zipper: 'NOT_APPLICABLE' } })
  assert.equal(result.rules.zipper.applicability, 'NOT_APPLICABLE')
  assert.equal(result.rules.zipper.status, 'UNKNOWN')
  assert.equal(result.summary.notApplicableCount, 1)
  const unresolved = createWearEvidenceRuleExperiment({ baseline })
  assert.equal(unresolved.rules.zipper.applicability, 'APPLICABILITY_UNCONFIRMED')
  assert.equal(unresolved.overallStatus, 'UNKNOWN')
})

test('returns defensive rule definitions without allowing callers to mutate the registry', () => {
  const definitions = getWearEvidenceRuleDefinitions()
  definitions.mask.requiredEvidence.push('fabricated')
  assert.equal(getWearEvidenceRuleDefinitions().mask.requiredEvidence.includes('fabricated'), false)
})

test('implemented rules require all pass evidence and only explicit NG evidence can reject', () => {
  const rule = { implementationStatus: 'IMPLEMENTED', passEvidence: ['roi', 'worn'], ngEvidence: ['missing'] }
  assert.equal(evaluateWearEvidenceRule({ ...rule, evidence: { roi: true, worn: true } }).status, 'PASS')
  assert.equal(evaluateWearEvidenceRule({ ...rule, evidence: { missing: true } }).status, 'NG')
  assert.equal(evaluateWearEvidenceRule({ ...rule, evidence: { roi: true } }).status, 'UNKNOWN')
  assert.equal(evaluateWearEvidenceRule({ ...rule, evidence: { roi: true, worn: true, missing: true } }).reasonCode, 'evidence_conflict')
  assert.equal(evaluateWearEvidenceRule({ ...rule, applicability: 'APPLICABILITY_UNCONFIRMED', evidence: { missing: true } }).status, 'UNKNOWN')
})

test('six-item aggregation preserves left/right children, gives reliable NG precedence, and excludes N/A', () => {
  const rules = Object.fromEntries(['hood', 'mask', 'garment', 'zipper', 'leftGlove', 'rightGlove', 'leftShoe', 'rightShoe']
    .map((id) => [id, { status: 'PASS', applicability: 'REQUIRED' }]))
  rules.zipper = { status: 'UNKNOWN', applicability: 'NOT_APPLICABLE' }
  rules.leftGlove = { status: 'NG', applicability: 'REQUIRED' }
  const { items, overallStatus } = aggregateWearEvidenceItems(rules)
  assert.equal(items.gloves.status, 'NG')
  assert.deepEqual(items.gloves.ruleIds, ['leftGlove', 'rightGlove'])
  assert.equal(items.zipper.applicability, 'NOT_APPLICABLE')
  assert.equal(overallStatus, 'NG')
})
