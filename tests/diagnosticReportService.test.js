import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createDiagnosticReport,
  getLatestDiagnosticReport,
  recordDiagnosticDecision,
  setLatestDiagnosticReport,
} from '../src/services/diagnostics/diagnosticReportService.js'

test('creates a parseable diagnostic JSON with normalized and pixel ROI bounds, no photo data, and explicit not_run fields', () => {
  const report = createDiagnosticReport({
    image: { width: 1200, height: 800, source: 'camera-capture', previewUrl: 'data:image/jpeg;base64,secret' },
    pose: { detected: true, rawLandmarks: [{ visibility: 0.9 }, { visibility: 0.2 }], inferenceMs: 14, validation: { valid: true } },
    roiSet: { mainRois: [{ id: 'head', x: 0.1, y: 0.2, width: 0.3, height: 0.4 }], subRois: { hood: { roi: { id: 'hood', x: 0.2, y: 0.1, width: 0.2, height: 0.2 } }, mask: { status: 'unavailable', reason: 'landmark_missing' } } },
    timings: { poseWallMs: 18, roiGenerationMs: 2 }, photoDecodeMs: 4,
  })
  const serialized = JSON.stringify(report)
  const parsed = JSON.parse(serialized)
  assert.equal(parsed.reportVersion, '1.0.0')
  assert.equal(parsed.rois.main[0].pixels.x, 120)
  assert.equal(parsed.rois.main[0].pixels.height, 320)
  assert.equal(parsed.rois.sub[1].validity, 'unavailable')
  assert.equal(parsed.featureAnalysis.status, 'not_run')
  assert.equal(parsed.validation.status, 'not_run')
  assert.equal(serialized.includes('secret'), false)
})

test('converts non-finite report values to null and never replaces an AI report with manual simulation', () => {
  const report = setLatestDiagnosticReport(createDiagnosticReport({ image: { width: Infinity, height: 2 }, pose: { inferenceMs: NaN } }))
  assert.equal(report.photo.imageWidth, null)
  assert.equal(report.pose.inferenceMs, null)
  recordDiagnosticDecision({ source: 'manual_simulation', overallStatus: 'PASS' })
  assert.equal(getLatestDiagnosticReport().decision.overall, 'UNKNOWN')
})

test('keeps raw and effective zipper statuses, threshold changes, and ROI crop metrics in exported diagnostics', () => {
  setLatestDiagnosticReport(createDiagnosticReport({ image: { width: 1000, height: 1000 } }))
  const report = recordDiagnosticDecision({
    source: 'ai', decisionMode: 'demo', overallStatus: 'NG',
    items: { suit: { status: 'NG', regions: { fullSuit: { score: 0.58, threshold: 0.65, status: 'NG' }, zipper: { score: 0.76, threshold: 0.70, previousThreshold: 0.70, rawStatus: 'PASS', effectiveStatus: 'UNKNOWN', status: 'UNKNOWN', cropMetrics: { widthPx: 45, heightPx: 270, percentOfPhotoArea: 1.2 } } } } },
    regions: { leftFoot: { score: 0.64, threshold: 0.70, status: 'NG', cropMetrics: { widthPx: 80, heightPx: 150 }, footPatchAnomaly: { available: true, spatial: { topKPatchAnomaly: 0.64 }, appliedToDecision: false } }, rightFoot: { score: 0.63, threshold: 0.75, previousThreshold: 0.62, rejectBelow: 0.62, status: 'UNKNOWN' } },
  })
  assert.equal(report.decision.items.suit.regions.zipper.score, 0.76)
  assert.equal(report.decision.items.suit.regions.zipper.rawStatus, 'PASS')
  assert.equal(report.decision.items.suit.regions.zipper.effectiveStatus, 'UNKNOWN')
  assert.equal(report.decision.items.suit.regions.zipper.cropMetrics.widthPx, 45)
  assert.equal(report.decision.regions.rightFoot.previousThreshold, 0.62)
  assert.equal(report.decision.regions.rightFoot.threshold, 0.75)
  assert.equal(report.decision.regions.leftFoot.footPatchAnomaly.spatial.topKPatchAnomaly, 0.64)
  assert.equal(report.decision.regions.leftFoot.footPatchAnomaly.appliedToDecision, false)
})
