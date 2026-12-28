import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { APP_VERSION } from '../../config/appVersion.js'

const REPORT_VERSION = '1.4.0'
let latestReport = null

export function createDiagnosticReport({ image, pose, roiSet, timings = {}, decision = null, cameraPositioning = null, ppeDetection = null, photoDecodeMs = null } = {}) {
  const now = new Date()
  const width = finiteOrNull(image?.width)
  const height = finiteOrNull(image?.height)
  const poseLandmarks = pose?.rawLandmarks || pose?.landmarks?.[0] || pose?.landmarks || []
  const landmarkValues = Array.isArray(poseLandmarks) ? poseLandmarks : Object.values(poseLandmarks || {}).filter(Boolean)
  const visibleLandmarks = landmarkValues.length
    ? landmarkValues.filter((point) => finiteOrNull(point?.visibility ?? point?.presence) !== null && (point.visibility ?? point.presence) >= 0.5).length
    : null
  const mainRois = (roiSet?.mainRois || []).map((roi) => serializeRoi(roi, width, height))
  const subRois = Object.entries(roiSet?.subRois || {}).map(([key, entry]) => entry?.roi
    ? serializeRoi({ ...entry.roi, key }, width, height, entry)
    : { id: key, normalized: null, pixels: null, validity: 'unavailable', qualityWarning: entry?.reason || null })
  const runtime = globalThis.ort?.env?.wasm ? 'onnxruntime-web' : 'onnxruntime-web (runtime status unavailable)'

  return cleanJson({
    reportVersion: REPORT_VERSION,
    generatedAt: now.toISOString(),
    system: {
      appVersion: APP_VERSION,
      platform: Capacitor.getPlatform(),
      browserWebView: globalThis.navigator?.userAgent || null,
      modelVersion: 'MobileNetV3-Small (project asset version not declared)',
      modelRuntime: runtime,
      referenceVersion: null,
      personModelVersion: cameraPositioning?.modelVersion || null,
      ppeModelVersion: ppeDetection?.modelVersion || null,
    },
    photo: {
      imageWidth: width,
      imageHeight: height,
      inferenceWidth: finiteOrNull(image?.inferenceWidth || image?.drawable?.width),
      inferenceHeight: finiteOrNull(image?.inferenceHeight || image?.drawable?.height),
      coordinateTransform: image?.coordinateTransform || null,
      orientation: width && height ? (width >= height ? 'landscape' : 'portrait') : null,
      imageSource: image?.source || null,
      captureTimestamp: image?.capturedAt || (image?.source === 'camera-capture' ? now.toISOString() : null),
    },
    pose: {
      success: pose?.detected ?? null,
      coordinateSystem: pose?.coordinateSystem || null,
      sourceSize: pose?.sourceSize || null,
      inferenceSize: pose?.inferenceSize || null,
      canonicalSourceSize: pose?.canonicalSourceSize || null,
      analysisInputSize: pose?.analysisInputSize || null,
      analysisToSourceTransform: pose?.analysisToSourceTransform || null,
      completeBody: pose?.validation?.valid ?? (pose?.detected ? true : null),
      landmarkReliability: visibleLandmarks === null ? null : { visibleLandmarkCount: visibleLandmarks, totalLandmarkCount: landmarkValues.length, visibilityThreshold: 0.5 },
      inferenceMs: finiteOrNull(pose?.inferenceMs),
      wallMs: finiteOrNull(timings.poseWallMs),
      initializationMs: finiteOrNull(timings.poseInitializationMs),
      failureReasons: [pose?.reason, pose?.validation?.reason, pose?.error?.message, pose?.segmentationMaskError].filter(Boolean),
    },
    rois: { main: mainRois, sub: subRois, quality: roiSet?.quality || null },
    roiGeometry: {
      sourceSize: roiSet?.sourceSize || { width, height },
      analysisMain: mainRois,
      analysisSub: subRois,
      displayMain: (roiSet?.displayRois || []).map((roi) => serializeRoi(roi, width, height)),
      displaySub: Object.entries(roiSet?.displaySubRois || {}).map(([key, entry]) => entry?.displayRoi
        ? serializeRoi({ ...entry.displayRoi, key }, width, height, entry)
        : { id: key, normalized: null, pixels: null, validity: 'unavailable', qualityWarning: entry?.reason || null, quality: entry?.quality || null }),
      displayQuality: roiSet?.displayQuality || null,
    },
    cameraPositioning: cameraPositioning ? cleanJson(cameraPositioning) : { status: 'not_run' },
    ppeDetection: ppeDetection ? serializePpeDetection(ppeDetection) : { status: 'not_run' },
    spatialComparison: { status: 'not_run', diagnosticOnly: true },
    wearEvidenceRuleExperiment: { status: 'not_run' },
    featureAnalysis: {
      status: 'not_run',
      method: null,
      regions: null,
      patchBank: { status: 'not_run', anomalyScore: null, comparisonStatistics: null, experimentalThreshold: null, source: null, version: null },
    },
    validation: { status: 'not_run', testType: null, referenceGroups: null, evaluatedSamples: null, perSampleScores: null, comparisonStatistics: null, warnings: [], executionMs: null },
    stageTimings: decision?.timings ? cleanJson(decision.timings) : { status: 'not_run' },
    decision: decision ? serializeDecision(decision) : {
      source: 'not_implemented', method: 'not_implemented', thresholdSource: null,
      decisionMode: null, classifierMethod: null, thresholdVersion: null, referenceVersion: null, thresholds: null,
      hood: 'UNKNOWN', mask: 'UNKNOWN', suit: 'UNKNOWN', leftGlove: 'UNKNOWN', rightGlove: 'UNKNOWN',
      leftShoe: 'UNKNOWN', rightShoe: 'UNKNOWN', overall: 'UNKNOWN', reasons: [],
    },
    performance: {
      photoDecodeMs: finiteOrNull(photoDecodeMs), poseMs: finiteOrNull(timings.poseWallMs),
      poseSegmentationMaskCopyMs: finiteOrNull(timings.poseSegmentationMaskCopyMs),
      roiGenerationMs: finiteOrNull(timings.roiGenerationMs), roiCropMs: finiteOrNull(decision?.timings?.totalRoiCropMs),
      mobilenetInferenceMs: sumRegionField(decision?.regions, 'inferenceDetailMs') ?? finiteOrNull(decision?.timings?.mobileNetInferenceMs),
      similarityMs: sumRegionField(decision?.regions, 'similarityMs') ?? finiteOrNull(decision?.timings?.similarityMs),
      patchAnalysisMs: finiteOrNull(decision?.timings?.patchAnalysisMs), ruleEngineMs: finiteOrNull(decision?.timings?.ruleEngineMs),
      segmentationPixelAnalysisMs: sumRegionEvidenceTiming(decision?.regions, 'pixelAnalysisMs'),
      fusionMs: sumRegionEvidenceTiming(decision?.regions, 'fusionMs'),
      uiUpdateMs: finiteOrNull(decision?.timings?.uiUpdateMs), totalProcessingMs: finiteOrNull(decision?.timings?.endToEndMs),
      coldStartMs: finiteOrNull(timings.coldStartMs), warmInferenceMs: finiteOrNull(timings.warmInferenceMs),
      cameraPreviewFps: finiteOrNull(cameraPositioning?.previewFps),
      personYoloInferenceMs: finiteOrNull(cameraPositioning?.personYoloInferenceMs),
      livePoseInferenceMs: finiteOrNull(cameraPositioning?.poseInferenceMs),
      ppeYoloInferenceMs: finiteOrNull(ppeDetection?.inferenceMs),
      ppeYoloPreprocessingMs: finiteOrNull(ppeDetection?.preprocessMs),
      ppeYoloTotalMs: finiteOrNull(ppeDetection?.totalMs),
    },
  })
}

export function setLatestDiagnosticReport(report) {
  latestReport = cleanJson(report)
  return getLatestDiagnosticReport()
}

export function getLatestDiagnosticReport() {
  return latestReport ? cleanJson(latestReport) : null
}

export function recordDiagnosticDecision(decision, timings = {}, wearEvidenceRules = null) {
  if (!latestReport || decision?.source === 'manual_simulation') return getLatestDiagnosticReport()
  latestReport.decision = serializeDecision(decision)
  latestReport.stageTimings = cleanJson(decision?.timings || {})
  latestReport.wearEvidenceRuleExperiment = wearEvidenceRules ? cleanJson(wearEvidenceRules) : { status: 'not_run' }
  if (decision?.decisionMode === 'teacher_yolo_pose_experiment') {
    latestReport.system.personModelVersion = decision.yoloPoseFusion?.personModelVersion || latestReport.cameraPositioning?.modelVersion || null
    latestReport.system.ppeModelVersion = decision.yoloPoseFusion?.modelVersion || null
    latestReport.ppeDetection = serializePpeDetection(decision.yoloPoseFusion)
  }
  if (decision?.decisionMode === 'demo') {
    latestReport.system.modelVersion = 'torchvision MobileNetV3-Small ImageNet-1K · 576-D ONNX'
    latestReport.system.referenceVersion = decision.referenceVersion || null
  }
  latestReport.performance = cleanJson({
    ...latestReport.performance,
    roiCropMs: finiteOrNull(decision?.timings?.totalRoiCropMs),
    mobilenetInferenceMs: sumRegionField(decision?.regions, 'inferenceDetailMs') ?? finiteOrNull(decision?.timings?.mobileNetInferenceMs),
    similarityMs: sumRegionField(decision?.regions, 'similarityMs') ?? finiteOrNull(decision?.timings?.similarityMs),
    patchAnalysisMs: finiteOrNull(decision?.timings?.patchAnalysisMs),
    segmentationPixelAnalysisMs: sumRegionEvidenceTiming(decision?.regions, 'pixelAnalysisMs'),
    fusionMs: sumRegionEvidenceTiming(decision?.regions, 'fusionMs'),
    ruleEngineMs: finiteOrNull(decision?.timings?.ruleEngineMs),
    uiUpdateMs: finiteOrNull(timings.uiUpdateMs),
    totalProcessingMs: finiteOrNull(timings.totalProcessingMs ?? decision?.timings?.endToEndMs),
    captureToResultMs: finiteOrNull(decision?.timings?.captureToResultMs ?? timings.totalProcessingMs),
    modelPreparationMs: finiteOrNull(decision?.timings?.modelPreparationMs),
    personDetectionMs: finiteOrNull(decision?.timings?.personDetectionMs),
    poseInferenceMs: finiteOrNull(decision?.timings?.poseInferenceMs),
    roiLocalizationMs: finiteOrNull(decision?.timings?.roiLocalizationMs),
    roiGeometryMs: finiteOrNull(decision?.timings?.roiGeometryMs),
    classifierInferenceMs: finiteOrNull(decision?.timings?.classifierInferenceMs),
    ppeYoloInferenceMs: finiteOrNull(decision?.yoloPoseFusion?.timings?.inferenceMs),
    ppeYoloPreprocessingMs: finiteOrNull(decision?.yoloPoseFusion?.timings?.preprocessMs),
    ppeYoloTotalMs: finiteOrNull(decision?.yoloPoseFusion?.timings?.totalMs),
    cameraPreviewFps: finiteOrNull(latestReport.cameraPositioning?.previewFps),
    personYoloInferenceMs: finiteOrNull(latestReport.cameraPositioning?.personYoloInferenceMs),
    livePoseInferenceMs: finiteOrNull(latestReport.cameraPositioning?.poseInferenceMs),
  })
  latestReport.generatedAt = new Date().toISOString()
  return getLatestDiagnosticReport()
}

export function recordDiagnosticValidation(validationReport) {
  if (!latestReport || !validationReport) return
  latestReport.validation = cleanJson({
    status: 'completed', testType: validationReport.testType || validationReport.evaluationType || 'research_validation',
    referenceGroups: validationReport.referenceGroups || validationReport.source_groups || null,
    evaluatedSamples: validationReport.evaluatedSamples ?? validationReport.evaluations?.length ?? null,
    perSampleScores: validationReport.perSampleScores || validationReport.evaluations || null,
    comparisonStatistics: validationReport.comparisonStatistics || validationReport.summaries || null,
    warnings: validationReport.warnings || [], executionMs: validationReport.executionMs ?? validationReport.total_ms ?? null,
  })
  latestReport.generatedAt = new Date().toISOString()
}

export function recordDiagnosticFeatureAnalysis(comparison) {
  if (!latestReport || !comparison) return
  latestReport.featureAnalysis = cleanJson({
    status: 'completed',
    method: 'experimental_reference_comparison',
    regions: (comparison.results || []).map((region) => ({
      roiId: region.id || region.roiId || null,
      ssim: finiteOrNull(region.ssim),
      singleCosine: finiteOrNull(region.singleCosine),
      maxCosine: finiteOrNull(region.maxCosine),
      topKMeanCosine: finiteOrNull(region.topKMeanCosine),
      referenceCount: finiteOrNull(region.multiReferenceCount ?? comparison.referenceCount),
      bestReferenceId: region.maximumReference?.frame_id || null,
      inferenceMs: finiteOrNull(region.inferenceMs),
      preprocessingMs: finiteOrNull(region.preprocessingMs),
      patchBank: region.handPatchAnomaly ? {
        anomalyScore: finiteOrNull(region.handPatchAnomaly.spatial?.topKPatchAnomaly ?? region.handPatchAnomaly.global?.topKPatchAnomaly),
        comparisonStatistics: region.handPatchAnomaly,
        experimentalThreshold: null,
        source: region.handPatchBankSource || null,
        version: null,
      } : { status: 'not_run', anomalyScore: null, comparisonStatistics: null, experimentalThreshold: null, source: null, version: null },
    })),
    timings: comparison.timings || null,
  })
  latestReport.performance = cleanJson({
    ...latestReport.performance,
    mobilenetInferenceMs: finiteOrNull(comparison.timings?.mobileNetInferenceMs),
    similarityMs: finiteOrNull(comparison.timings?.mobileNetCosineMs),
    patchAnalysisMs: finiteOrNull(comparison.timings?.handPatchDistanceMs),
  })
  latestReport.generatedAt = new Date().toISOString()
}

export function recordDiagnosticSpatialComparison(comparison, { personDetection = null, ppeDetection = null } = {}) {
  if (!latestReport || !comparison) return getLatestDiagnosticReport()
  latestReport.spatialComparison = cleanJson(comparison)
  if (ppeDetection) latestReport.ppeDetection = serializePpeDetection(ppeDetection)
  if (personDetection) {
    latestReport.system.personModelVersion = personDetection.modelVersion || null
    latestReport.performance.personYoloInferenceMs = finiteOrNull(personDetection.inferenceMs)
    latestReport.performance.personYoloTotalMs = finiteOrNull(personDetection.totalMs)
  }
  latestReport.generatedAt = new Date().toISOString()
  return getLatestDiagnosticReport()
}

export async function exportLatestDiagnosticReport() {
  const report = getLatestDiagnosticReport()
  if (!report) return { status: 'empty' }
  const now = new Date(report.generatedAt || Date.now())
  const filename = `CR-DIAG-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.json`
  const json = JSON.stringify(report, null, 2)

  if (Capacitor.isNativePlatform()) {
    const saved = await Filesystem.writeFile({ path: filename, data: json, directory: Directory.Cache, encoding: Encoding.UTF8 })
    await Share.share({ title: 'AI 分析診斷報告', text: filename, url: saved.uri, dialogTitle: '匯出 AI 診斷報告' })
    return { status: 'shared', filename }
  }

  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  try {
    // Browser file downloads are user initiated and avoid Web Share permission failures.
    anchor.click()
  } finally {
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return { status: 'downloaded', filename }
}

export async function copyLatestDiagnosticReport() {
  const report = getLatestDiagnosticReport()
  if (!report) return { status: 'empty' }
  if (typeof globalThis.navigator?.clipboard?.writeText !== 'function') {
    throw new Error('此瀏覽器不支援複製文字，請改用匯出 JSON。')
  }
  await globalThis.navigator.clipboard.writeText(JSON.stringify(report, null, 2))
  return { status: 'copied' }
}

function serializeDecision(decision) {
  const items = decision?.items || {}
  const regions = decision?.regions || {}
  const itemStatus = (key) => items[key]?.status || 'UNKNOWN'
  const serializeLeaf = (item) => ({
    status: item?.status || 'UNKNOWN',
    rawStatus: item?.rawStatus || null,
    effectiveStatus: item?.effectiveStatus || item?.status || 'UNKNOWN',
    rawReason: item?.rawReason || null,
    method: item?.method || null,
    classifierMethod: item?.classifierMethod || null,
    comparisonMethod: item?.comparisonMethod || null,
    calibrationStatus: item?.calibrationStatus || null,
    thresholdVersion: item?.thresholdVersion || decision?.thresholdVersion || null,
    score: finiteOrNull(item?.score),
    threshold: finiteOrNull(item?.threshold),
    previousThreshold: finiteOrNull(item?.previousThreshold),
    rejectBelow: finiteOrNull(item?.rejectBelow),
    referenceCount: finiteOrNull(item?.referenceCount),
    bestReference: item?.bestReference || null,
    scoreDetails: item?.scoreDetails || null,
    inferenceMs: finiteOrNull(item?.inferenceMs),
    inferenceDetailMs: finiteOrNull(item?.inferenceDetailMs),
    similarityMs: finiteOrNull(item?.similarityMs),
    cropMs: finiteOrNull(item?.cropMs),
    cropMetrics: item?.cropMetrics || null,
    footPatchAnomaly: item?.footPatchAnomaly || null,
    reviewRequired: item?.reviewRequired || false,
    analysisEvidence: item?.analysisEvidence || null,
    reason: item?.reason || null,
  })
  return cleanJson({
    source: decision?.source === 'manual_simulation' ? 'manual_simulation' : decision?.source || 'ai',
    method: decision?.source === 'manual_simulation' ? 'manual_simulation' : decision?.method || null,
    decisionMode: decision?.decisionMode || null,
    baselineDecision: decision?.baselineDecision || null,
    teacherRegionEvaluation: decision?.teacherRegionEvaluation || null,
    yoloPoseFusion: decision?.yoloPoseFusion || null,
    classifierMethod: decision?.classifierMethod || null,
    thresholdVersion: decision?.thresholdVersion || null,
    referenceVersion: decision?.referenceVersion || null,
    thresholds: decision?.thresholds || null,
    thresholdSource: decision?.decisionMode === 'demo' ? 'uncalibrated_demo' : decision?.thresholdSource || null,
    hood: itemStatus('hood'), mask: itemStatus('mask'), suit: itemStatus('suit'),
    leftGlove: regions.leftHand?.status || 'UNKNOWN', rightGlove: regions.rightHand?.status || 'UNKNOWN',
    leftShoe: regions.leftFoot?.status || 'UNKNOWN', rightShoe: regions.rightFoot?.status || 'UNKNOWN',
    overall: decision?.overallStatus || decision?.status || 'UNKNOWN',
    reasons: [decision?.overallReason, ...Object.values(items).map((item) => item?.reason)].filter(Boolean),
    items: Object.fromEntries(Object.entries(items).map(([key, item]) => [key, {
      ...serializeLeaf(item),
      regions: Object.fromEntries(Object.entries(item?.regions || {}).map(([regionId, region]) => [regionId, serializeLeaf(region)])),
    }])),
    regions: Object.fromEntries(Object.entries(regions).map(([key, item]) => [key, serializeLeaf(item)])),
  })
}

function serializePpeDetection(value) {
  if (!value) return { status: 'not_run' }
  return cleanJson({
    status: value.available ? (value.detections?.length ? 'completed_with_detections' : 'completed_zero_detections') : 'inference_error',
    modelVersion: value.modelVersion || null,
    modelSha256: value.modelSha256 || null,
    inputName: value.inputName || null,
    inputShape: value.inputShape || null,
    outputName: value.outputName || null,
    outputShape: value.outputShape || null,
    classNames: value.classNames || null,
    confidenceThreshold: finiteOrNull(value.confidenceThreshold),
    nmsIouThreshold: finiteOrNull(value.nmsIouThreshold),
    detections: value.detections || [],
    reasonCode: value.reasonCode || null,
    error: value.error || null,
    preprocessMs: finiteOrNull(value.preprocessMs),
    inferenceMs: finiteOrNull(value.inferenceMs),
    totalMs: finiteOrNull(value.totalMs),
    sourceSize: value.sourceSize || null,
    inferenceSize: value.inferenceSize || null,
    coordinateTransform: value.coordinateTransform || null,
    inferencePixelDetections: value.inferencePixelDetections || null,
    letterbox: value.letterbox || null,
  })
}

function serializeRoi(roi, imageWidth, imageHeight, entry = null) {
  const x = finiteOrNull(roi?.x)
  const y = finiteOrNull(roi?.y)
  const width = finiteOrNull(roi?.width)
  const height = finiteOrNull(roi?.height)
  const valid = [x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1.000001 && y + height <= 1.000001
  return cleanJson({
    id: roi?.id || roi?.key || null,
    normalized: valid ? { x, y, width, height } : null,
    pixels: valid && imageWidth && imageHeight ? { x: Math.round(x * imageWidth), y: Math.round(y * imageHeight), width: Math.round(width * imageWidth), height: Math.round(height * imageHeight) } : null,
    width: valid ? width : null,
    height: valid ? height : null,
    validity: entry?.status === 'unavailable' ? 'unavailable' : valid ? 'valid' : 'invalid',
    qualityWarning: entry?.reason || (valid ? null : 'ROI 座標缺失或超出 normalized 範圍。'),
    quality: roi?.quality || null,
  })
}

function cleanJson(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') return /^data:image\//i.test(value) ? '[omitted]' : value
  if (Array.isArray(value)) return value.map(cleanJson)
  if (!value || typeof value !== 'object') return value ?? null
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/base64|previewurl|imageurl|drawable|embedding|heatmap|pixelsdata/i.test(key))
    .map(([key, entry]) => [key, cleanJson(entry)]))
}

function finiteOrNull(value) { return Number.isFinite(value) ? value : null }
function sumRegionField(regions, field) {
  if (!regions || typeof regions !== 'object') return null
  const values = Object.values(regions).map((entry) => entry?.[field]).filter(Number.isFinite)
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null
}
function sumRegionEvidenceTiming(regions, field) {
  if (!regions || typeof regions !== 'object') return null
  const values = Object.values(regions).map((entry) => entry?.analysisEvidence?.timings?.[field]).filter(Number.isFinite)
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null
}
function pad(value) { return String(value).padStart(2, '0') }
