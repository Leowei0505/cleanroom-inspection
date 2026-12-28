import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createInspectionExportBasename,
  createInspectionExportJson,
  createInspectionExportReadme,
  createInspectionTimingJson,
} from '../src/services/inspectionExportFormat.js'

const inspection = {
  id: 18,
  inspection_code: 'CR-20261221-0008',
  inspect_time: '2026-12-21 10:22:33',
  operator_no: 7,
  operator_name: 'Test operator',
  overall_status: 'NG',
  hood_status: 'PASS',
  mask_status: 'PASS',
  suit_status: 'PASS',
  gloves_status: 'NG',
  shoes_status: 'PASS',
  inference_time: 1374.25,
  source_type: 'ai',
  roi_json: JSON.stringify({ imageWidth: 1280, imageHeight: 960, rois: [{ id: 'formal-gloves', label: '手套', x: 0.3, y: 0.4, width: 0.2, height: 0.2, status: 'NG' }] }),
}

test('export basename pairs records by local inspection timestamp and code', () => {
  assert.equal(createInspectionExportBasename(inspection), '20261221-102233_CR-20261221-0008')
  assert.equal(createInspectionExportBasename({ id: 2, inspection_code: '中文 /? code' }), 'undated_code')
})

test('analysis JSON contains photo, item statuses, image size and saved region annotations', () => {
  const json = createInspectionExportJson(inspection, { photoFile: '20261221-102233_CR-20261221-0008.jpg', timezone: 'Asia/Taipei' })
  assert.equal(json.verdict, 'NG')
  assert.equal(json.photoAvailable, true)
  assert.equal(json.items.find(({ key }) => key === 'gloves').status, 'NG')
  assert.deepEqual(json.imageDimensions, { width: 1280, height: 960 })
  assert.equal(json.regions[0].id, 'formal-gloves')
  assert.equal(json.analysisMillis, 1374.25)
})

test('pending-review verdict and item statuses survive history export', () => {
  const json = createInspectionExportJson({
    ...inspection,
    overall_status: 'UNKNOWN',
    hood_status: 'PASS',
    mask_status: 'UNKNOWN',
    suit_status: 'PASS',
    gloves_status: 'PASS',
    shoes_status: 'PASS',
  })
  assert.equal(json.verdict, 'UNKNOWN')
  assert.equal(json.items.find(({ key }) => key === 'mask').status, 'UNKNOWN')
  assert.equal(json.items.find(({ key }) => key === 'mask').passed, null)
})

test('timing JSON does not invent stage timings that are absent from history', () => {
  const timing = createInspectionTimingJson(inspection)
  assert.equal(timing.analysisMillis, 1374.25)
  assert.equal(timing.stageTimings, null)
  assert.match(timing.note, /未保存/)
})

test('new analysis snapshots export the model evidence and recorded stage timing', () => {
  const detailedRecord = {
    ...inspection,
    analysis_json: JSON.stringify({
      modelVersion: 'V4.8.2',
      decisionMode: 'precision_v4',
      precisionV4: { evidence: { gloves: { score: 0.91 } } },
      timings: {
        modelPreparationMs: 37,
        personDetectionMs: 45,
        poseWallMs: 220,
        poseInferenceMs: 200,
        roiLocalizationMs: 16,
        classifierInferenceMs: 300,
        captureToResultMs: 940,
        endToEndMs: 780,
      },
    }),
  }
  const json = createInspectionExportJson(detailedRecord)
  const timing = createInspectionTimingJson(detailedRecord)
  assert.equal(json.modelVersion, 'V4.8.2')
  assert.equal(json.analysis.precisionV4.evidence.gloves.score, 0.91)
  assert.equal(timing.endToEndMillis, 780)
  assert.equal(timing.stageTimings.poseInferenceMs, 200)
  assert.equal(timing.stageTimings.modelPreparationMs, 37)
  assert.equal(timing.stageTimings.classifierInferenceMs, 300)
  assert.equal(timing.stageTimings.captureToResultMs, 940)
})

test('archive README summarizes missing photo records', () => {
  const readme = createInspectionExportReadme({ recordCount: 3, photoCount: 2, missingPhotoCount: 1 })
  assert.match(readme, /檢查紀錄：3 筆/)
  assert.match(readme, /照片：2 張/)
  assert.match(readme, /未附照片：1 筆/)
})
