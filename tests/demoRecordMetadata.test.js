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
