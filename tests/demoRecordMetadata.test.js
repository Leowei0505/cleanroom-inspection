import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeInspectionRecordMetadata, encodeInspectionRecordMetadata } from '../src/services/demoRecordMetadata.js'

test('experimental YOLO/Pose result metadata survives existing record storage without schema changes', () => {
  const encoded = encodeInspectionRecordMetadata({
    decisionMode: 'teacher_yolo_pose_experiment',
    overallStatus: 'UNKNOWN',
    baselineDecision: { overallStatus: 'PASS', items: { mask: { status: 'PASS' } } },
    yoloPoseFusion: { modelVersion: 'teacher-ppe-six-v1', personModelVersion: 'yolov8n-person-v1' },
    ngReason: null,
  })
  const decoded = decodeInspectionRecordMetadata(encoded)
  assert.equal(decoded.isExperiment, true)
  assert.equal(decoded.decisionMode, 'teacher_yolo_pose_experiment')
  assert.equal(decoded.baselineStatus, 'PASS')
  assert.equal(decoded.experimentStatus, 'UNKNOWN')
  assert.equal(decoded.personModelVersion, 'yolov8n-person-v1')
  assert.deepEqual(decoded.baselineItems, { mask: { status: 'PASS' } })
})

test('nose-coverage model and scope survive storage alongside demo, experiment and plain records', () => {
  const mask = { modelVersion: 'mask-nose-coverage-lr-poc-v2', scope: 'nose_coverage_only', status: 'NG', score: 0.1, rejectBand: { ngMaxScore: 0.38, passMinScore: 0.57 } }
  for (const decisionMode of ['demo', 'teacher_yolo_pose_experiment', 'ai']) {
    const record = { decisionMode, thresholdVersion: 'phase5-demo-v2', ngReason: '口罩鼻部遮覆未通過。', regions: { mask: { analysisEvidence: { noseCoverageClassifier: mask } } } }
    const decoded = decodeInspectionRecordMetadata(encodeInspectionRecordMetadata(record))
    assert.deepEqual(decoded.maskNoseCoverage, mask)
    assert.equal(decoded.ngReason, record.ngReason)
    assert.equal(decoded.isDemo, decisionMode === 'demo')
    assert.equal(decoded.isExperiment, decisionMode === 'teacher_yolo_pose_experiment')
  }
  assert.equal(decodeInspectionRecordMetadata('[AI_DEMO:old:uncalibrated_demo] 舊紀錄').maskNoseCoverage, undefined)
  assert.equal(decodeInspectionRecordMetadata('舊紀錄').ngReason, '舊紀錄')
  assert.doesNotThrow(() => decodeInspectionRecordMetadata('[AI_MASK_NOSE:%invalid] reason'))
})
