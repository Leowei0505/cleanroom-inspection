import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createDiagnosticReport,
  copyLatestDiagnosticReport,
  exportLatestDiagnosticReport,
  getLatestDiagnosticReport,
  recordDiagnosticDecision,
  recordDiagnosticSpatialComparison,
  setLatestDiagnosticReport,
} from '../src/services/diagnostics/diagnosticReportService.js'

test('creates a parseable diagnostic JSON with normalized and pixel ROI bounds, no photo data, and explicit not_run fields', () => {
  const report = createDiagnosticReport({
    image: { width: 1200, height: 800, source: 'camera-capture', previewUrl: 'data:image/jpeg;base64,secret' },
    pose: { detected: true, rawLandmarks: [{ visibility: 0.9 }, { visibility: 0.2 }], inferenceMs: 14, validation: { valid: true }, segmentationMaskError: 'mask unavailable' },
    roiSet: { mainRois: [{ id: 'head', x: 0.1, y: 0.2, width: 0.3, height: 0.4 }], subRois: { hood: { roi: { id: 'hood', x: 0.2, y: 0.1, width: 0.2, height: 0.2 } }, mask: { status: 'unavailable', reason: 'landmark_missing' } } },
    timings: { poseWallMs: 18, roiGenerationMs: 2 }, photoDecodeMs: 4,
  })
  const serialized = JSON.stringify(report)
  const parsed = JSON.parse(serialized)
  assert.equal(parsed.reportVersion, '1.4.0')
  assert.equal(parsed.rois.main[0].pixels.x, 120)
  assert.equal(parsed.rois.main[0].pixels.height, 320)
  assert.equal(parsed.rois.sub[1].validity, 'unavailable')
  assert.deepEqual(parsed.pose.failureReasons, ['mask unavailable'])
  assert.equal(parsed.featureAnalysis.status, 'not_run')
  assert.equal(parsed.validation.status, 'not_run')
  assert.equal(serialized.includes('secret'), false)
})

test('keeps per-stage work times in the diagnostic JSON', () => {
  setLatestDiagnosticReport(createDiagnosticReport({ image: { width: 128, height: 256 } }))
  const timings = {
    modelPreparationMs: 43.5,
    personDetectionMs: 18.2,
    poseWallMs: 120.4,
    poseInferenceMs: 91.7,
    roiLocalizationMs: 22.1,
    classifierInferenceMs: 48.9,
    captureToResultMs: 523.6,
  }
  const report = recordDiagnosticDecision({ source: 'ai', overallStatus: 'UNKNOWN', items: {}, regions: {}, timings })
  assert.deepEqual(report.stageTimings, timings)
  assert.equal(report.performance.poseInferenceMs, 91.7)
  assert.equal(report.performance.classifierInferenceMs, 48.9)
})

test('stores experimental wear-rule evidence beside the diagnostic without changing the baseline decision', () => {
  setLatestDiagnosticReport(createDiagnosticReport({ image: { width: 100, height: 100 } }))
  const experimental = { overallStatus: 'UNKNOWN', rules: { mask: {
    status: 'UNKNOWN', implementationStatus: 'NOT_IMPLEMENTED',
    observedEvidence: { maskCoverageGeometry: { status: 'PASS_CANDIDATE', reasonCode: 'candidate_only' } },
  } } }
  const report = recordDiagnosticDecision({ source: 'ai', overallStatus: 'PASS', status: 'PASS', items: {}, regions: {} }, {}, experimental)
  assert.equal(report.decision.overall, 'PASS')
  assert.equal(report.wearEvidenceRuleExperiment.overallStatus, 'UNKNOWN')
  assert.equal(report.wearEvidenceRuleExperiment.rules.mask.implementationStatus, 'NOT_IMPLEMENTED')
  assert.equal(report.wearEvidenceRuleExperiment.rules.mask.observedEvidence.maskCoverageGeometry.status, 'PASS_CANDIDATE')
})

test('exports both display and analysis ROI layers with their quality evidence', () => {
  const quality = { valid: true, clipped: false, overlapWarning: true, qualityScore: 0.87, reasonCode: 'ok', landmarksUsed: ['leftWrist'] }
  const report = createDiagnosticReport({
    image: { width: 800, height: 1400 },
    roiSet: {
      sourceSize: { width: 800, height: 1400 },
      mainRois: [{ id: 'leftHand', x: 0.2, y: 0.3, width: 0.1, height: 0.1, quality }],
      displayRois: [{ id: 'leftHand', x: 0.21, y: 0.31, width: 0.08, height: 0.08, quality }],
      subRois: { zipper: { status: 'unavailable', reason: 'landmarks_insufficient', quality } },
      displaySubRois: { zipper: { status: 'unavailable', reason: 'landmarks_insufficient', quality } },
      quality: { valid: true }, displayQuality: { valid: false, warnings: [] },
    },
  })
  assert.deepEqual(report.roiGeometry.analysisMain[0].normalized, { x: 0.2, y: 0.3, width: 0.1, height: 0.1 })
  assert.deepEqual(report.roiGeometry.displayMain[0].normalized, { x: 0.21, y: 0.31, width: 0.08, height: 0.08 })
  assert.equal(report.roiGeometry.analysisMain[0].quality.reasonCode, 'ok')
  assert.equal(report.roiGeometry.displaySub[0].quality.overlapWarning, true)
  assert.deepEqual(report.roiGeometry.displayQuality, { valid: false, warnings: [] })
})

test('stores spatial A/B/C evidence, photo person detections, and person timing in the diagnostic JSON', () => {
  setLatestDiagnosticReport(createDiagnosticReport({ image: { width: 640, height: 960 } }))
  const comparison = { diagnosticOnly: true, coordinateSpace: 'oriented-source-pixels', A: { associations: [] }, B: { associations: [] }, C: { fusedAnalysisRois: { leftHand: { x: 1, y: 2, width: 3, height: 4 } } } }
  recordDiagnosticSpatialComparison(comparison, {
    personDetection: { modelVersion: 'person-test', inferenceMs: 11, totalMs: 17 },
    ppeDetection: { available: true, modelVersion: 'ppe-test', detections: [], inferenceMs: 19 },
  })
  const report = getLatestDiagnosticReport()
  assert.deepEqual(report.spatialComparison, comparison)
  assert.equal(report.system.personModelVersion, 'person-test')
  assert.equal(report.ppeDetection.modelVersion, 'ppe-test')
  assert.equal(report.performance.personYoloInferenceMs, 11)
  assert.equal(report.performance.personYoloTotalMs, 17)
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

test('exports hybrid shoe evidence and review timings without including the person mask', () => {
  setLatestDiagnosticReport(createDiagnosticReport({ image: { width: 1000, height: 1000 } }))
  const report = recordDiagnosticDecision({
    source: 'ai', overallStatus: 'UNKNOWN', items: {},
    regions: {
      leftFoot: {
        status: 'UNKNOWN', reviewRequired: true, reason: '白色比例與 Cosine 證據不一致。',
        score: 0.68, threshold: 0.7, scoreDetails: { maxCosine: 0.68, hybridExperimentalVerdict: 'REVIEW' },
        analysisEvidence: {
          experimentalVerdict: 'REVIEW', candidateOutcome: 'REVIEW', reasonCode: 'evidence_conflict',
          whiteEvidence: 'PASS', cosineEvidence: 'NG', whiteRatioThreshold: 0.7,
          personForegroundRatio: 0.78, whiteRatioWithinPerson: 0.74, cosineScore: 0.68, cosineThreshold: 0.7,
          timings: { pixelAnalysisMs: 1.4, fusionMs: 0.1 },
        },
      },
    },
  })
  assert.equal(report.decision.regions.leftFoot.reviewRequired, true)
  assert.equal(report.decision.regions.leftFoot.analysisEvidence.experimentalVerdict, 'REVIEW')
  assert.equal(report.decision.regions.leftFoot.analysisEvidence.whiteRatioWithinPerson, 0.74)
  assert.equal(report.decision.regions.leftFoot.scoreDetails.hybridExperimentalVerdict, 'REVIEW')
  assert.equal(report.performance.segmentationPixelAnalysisMs, 1.4)
  assert.equal(report.performance.fusionMs, 0.1)
  assert.equal(JSON.stringify(report).includes('personMask'), false)
})

test('exports teacher YOLO shoe detections, Pose association, MobileNet and HSV comparison as REVIEW evidence', () => {
  setLatestDiagnosticReport(createDiagnosticReport({ image: { width: 1280, height: 720 } }))
  const report = recordDiagnosticDecision({
    source: 'ai', overallStatus: 'UNKNOWN', items: {},
    regions: {
      rightFoot: {
        status: 'UNKNOWN', reviewRequired: true, method: 'teacher_yolo_ppe_shoe_experiment',
        reason: 'YOLO 偵測到 safety_shoe，但此類別不等同原廠無塵鞋合格；保留 REVIEW。',
        scoreDetails: { mobileNetMaxCosine: 0.71, hsvPersonForegroundRatio: 0.76, hsvWhiteRatioWithinPerson: 0.73, yoloSafetyShoeConfidence: 0.82 },
        analysisEvidence: {
          experiment: 'teacher_ppe_six_yolo_shoe_detection_v1', verdict: 'REVIEW',
          model: { version: 'ppe-six-yolov8n-a2c1a976', sha256: 'abc', inputShape: [1, 3, 640, 640], outputShape: [1, 10, 8400], classNames: ['Gloves', 'Vest', 'goggles', 'helmet', 'mask', 'safety_shoe'], safetyShoeClassId: 5 },
          detector: { safetyShoeDetections: [{ classId: 5, className: 'safety_shoe', confidence: 0.82 }], associatedDetection: { classId: 5, confidence: 0.82 }, association: { centerInside: true }, preprocessMs: 5.2, inferenceMs: 43.8, totalMs: 51.1 },
          comparison: { mobileNetMaxCosine: 0.71, hsvEvidence: { whiteRatioWithinPerson: 0.73 }, appliedToDecision: false },
        },
      },
    },
  })
  const foot = report.decision.regions.rightFoot
  assert.equal(foot.status, 'UNKNOWN')
  assert.equal(foot.reviewRequired, true)
  assert.equal(foot.analysisEvidence.verdict, 'REVIEW')
  assert.equal(foot.analysisEvidence.model.classNames[5], 'safety_shoe')
  assert.equal(foot.analysisEvidence.detector.associatedDetection.confidence, 0.82)
  assert.equal(foot.analysisEvidence.comparison.mobileNetMaxCosine, 0.71)
  assert.equal(foot.analysisEvidence.comparison.appliedToDecision, false)
})

test('preserves fine-tuned cleanroom-shoe YOLO class and detection confidence in diagnostics', () => {
  setLatestDiagnosticReport(createDiagnosticReport({ image: { width: 1280, height: 720 } }))
  const report = recordDiagnosticDecision({
    source: 'ai', overallStatus: 'UNKNOWN', items: {},
    regions: { rightFoot: {
      status: 'UNKNOWN', reviewRequired: true, method: 'cleanroom_shoe_yolo_experiment',
      analysisEvidence: {
        verdict: 'REVIEW',
        model: { version: 'cleanroom-shoe-yolov8n-poc-v2b', targetClassId: 5, targetClassName: 'cleanroom_shoe', classNames: ['Gloves', 'Vest', 'goggles', 'helmet', 'mask', 'cleanroom_shoe'] },
        detector: { associatedDetection: { classId: 5, className: 'cleanroom_shoe', confidence: 0.84 }, roiQuality: { status: 'usable_crop', cropMetrics: { widthPx: 36, heightPx: 48 } }, totalMs: 742.1 },
      },
    } },
  })
  const foot = report.decision.regions.rightFoot
  assert.equal(foot.analysisEvidence.model.targetClassName, 'cleanroom_shoe')
  assert.equal(foot.analysisEvidence.detector.associatedDetection.confidence, 0.84)
  assert.equal(foot.analysisEvidence.detector.roiQuality.status, 'usable_crop')
  assert.equal(foot.analysisEvidence.detector.roiQuality.cropMetrics.widthPx, 36)
  assert.equal(foot.status, 'UNKNOWN')
})

test('web diagnostic export uses a click-initiated file download instead of Web Share', async () => {
  setLatestDiagnosticReport(createDiagnosticReport({ image: { width: 20, height: 30 } }))
  const saved = {
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  }
  const anchor = { style: {}, clickCount: 0, click() { this.clickCount += 1 }, remove() { this.removed = true } }
  let appended = null
  let shared = false
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => anchor, body: { appendChild: (element) => { appended = element } } } })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout: (callback) => callback() } })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { share: async () => { shared = true } } })
  URL.createObjectURL = () => 'blob:diagnostic-test'
  URL.revokeObjectURL = () => {}
  try {
    const result = await exportLatestDiagnosticReport()
    assert.equal(result.status, 'downloaded')
    assert.match(anchor.download, /^CR-DIAG-.*\.json$/)
    assert.equal(anchor.href, 'blob:diagnostic-test')
    assert.equal(anchor.clickCount, 1)
    assert.equal(anchor.removed, true)
    assert.equal(appended, anchor)
    assert.equal(shared, false)
  } finally {
    for (const [key, descriptor] of Object.entries({ document: saved.document, window: saved.window, navigator: saved.navigator })) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    URL.createObjectURL = saved.createObjectURL
    URL.revokeObjectURL = saved.revokeObjectURL
  }
})

test('copying diagnostic JSON requires a user initiated clipboard API call', async () => {
  setLatestDiagnosticReport(createDiagnosticReport({ image: { width: 20, height: 30 } }))
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  let copied = ''
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (value) => { copied = value } } } })
  try {
    assert.equal((await copyLatestDiagnosticReport()).status, 'copied')
    assert.equal(JSON.parse(copied).reportVersion, '1.4.0')
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved)
    else delete globalThis.navigator
  }
})
