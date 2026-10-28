import { createPoseLandmarkDiagnostics, detectPose } from '../../src/services/ai/poseService.js'
import { createInspectionRoiSetFromPose, createLegacyInspectionRoiSetFromPose, createMultiPointPoseCandidateRois, validateCompleteBody } from '../../src/services/ai/roiService.js'
import { detectPeople, PERSON_MODEL_VERSION } from '../../src/services/ai/personDetectionService.js'
import { comparePpePoseRoiMethods } from '../../src/services/ai/ppePoseFusionService.js'
import { YOLO_PPE_CLASSES, YOLO_PPE_CONFIG, YOLO_PPE_MODEL_SHA256, YOLO_PPE_MODEL_URL, YOLO_PPE_MODEL_VERSION, detectYoloPpeModel } from '../../src/services/ai/yoloPpeDetectionService.js'
import { runInspection, DEMO_REFERENCE_VERSION } from '../../src/services/inspectionService.js'
import { MOBILENET_MODEL_VERSION, MOBILENET_PREPROCESS_VERSION } from '../../src/services/ai/mobilenetFeatureService.js'
import { DEMO_THRESHOLD_VERSION, getDemoThresholdConfig } from '../../src/config/demoThresholds.js'
import { getFootDecisionMethod } from '../../src/config/footDecisionMethod.js'
import { MASK_NOSE_COVERAGE_MODEL_VERSION } from '../../src/services/ai/maskNoseCoverageClassifier.js'

const ANALYSIS_PIPELINE_VERSION = 'samples-shared-inspection-v8-mask-nose-coverage-v2'

const status = document.querySelector('#status')
const runtimeConfiguration = JSON.stringify({
  pipeline: ANALYSIS_PIPELINE_VERSION,
  poseModel: 'pose_landmarker_lite.task',
  mobileNet: MOBILENET_MODEL_VERSION,
  preprocessing: MOBILENET_PREPROCESS_VERSION,
  maskModel: MASK_NOSE_COVERAGE_MODEL_VERSION,
  thresholds: DEMO_THRESHOLD_VERSION,
  references: DEMO_REFERENCE_VERSION,
  footDecisionMethod: getFootDecisionMethod(),
  regionThresholds: getDemoThresholdConfig(),
  photoSpatialModels: { person: PERSON_MODEL_VERSION, ppe: YOLO_PPE_MODEL_VERSION },
})

const request = async (url, options) => {
  const response = await fetch(url, options)
  if (!response.ok) throw new Error(`${url} HTTP ${response.status}`)
  return response.json()
}

async function analyze(sample, runtimeFingerprint) {
  const startedAt = performance.now()
  try {
    const response = await fetch(`/__samples/image/${encodeURIComponent(sample.sampleId)}`)
    if (!response.ok) throw new Error(`無法讀取原始樣本（HTTP ${response.status}）`)
    const file = new File([await response.blob()], sample.fileName, { type: response.headers.get('content-type') || 'image/jpeg' })
    const decodedImage = await createImageBitmap(file)
    try {
      const [pose, personDetection, ppeDetection] = await Promise.all([
        detectPose(decodedImage, { includeSegmentationMasks: true }),
        detectPeople(decodedImage),
        detectYoloPpeModel(decodedImage, {
          modelVersion: YOLO_PPE_MODEL_VERSION,
          modelUrl: YOLO_PPE_MODEL_URL,
          modelSha256: YOLO_PPE_MODEL_SHA256,
          classNames: YOLO_PPE_CLASSES,
          config: YOLO_PPE_CONFIG,
        }),
      ])
      const personSegmentationMask = pose.personSegmentationMask || null
      if (!pose.detected && ['image_error', 'model_error'].includes(pose.reason)) {
        throw new Error(pose.error?.message || `Pose 分析失敗：${pose.reason}`)
      }
      let validation = { valid: false, reason: pose.reason || 'no_person', missing: [] }
      let roiSet
      if (pose.detected) {
        validation = validateCompleteBody(pose.landmarks)
        if (validation.valid) roiSet = createInspectionRoiSetFromPose(pose.landmarks, pose.sourceSize)
      }
      if (!roiSet) {
        const unavailable = (id) => ({ id, available: false, reason: validation.reason || 'pose_unavailable' })
        roiSet = {
          mainRois: [], unavailableReason: validation.reason || 'pose_unavailable',
          subRois: { hood: unavailable('hood'), mask: unavailable('mask'), fullSuit: unavailable('fullSuit'), zipper: unavailable('zipper') },
        }
      }
      const result = validation.valid ? await runInspection(decodedImage, roiSet, { sourceBlob: file }) : null
      const spatialComparison = validation.valid && roiSet
        ? (() => {
          const roiStartedAt = performance.now()
          const legacyRoiSet = createLegacyInspectionRoiSetFromPose(pose.landmarks, pose.sourceSize)
          const poseCandidateRoiSet = createMultiPointPoseCandidateRois(pose.landmarks, pose.sourceSize, roiSet)
          const roiGenerationMs = Math.round((performance.now() - roiStartedAt) * 10) / 10
          const comparison = comparePpePoseRoiMethods({
          detections: ppeDetection.detections || [],
          personDetections: personDetection.personDetections || [],
          legacyRoiSet,
          poseCandidateRoiSet,
          landmarks: pose.landmarks,
          personModelAvailable: personDetection.available,
          imageWidth: pose.sourceSize.width,
          imageHeight: pose.sourceSize.height,
          personMask: personSegmentationMask || null,
            })
          return {
            ...comparison,
            legacyRois: legacyRoiSet.mainRois,
            poseCandidateRois: poseCandidateRoiSet.candidateRois,
            poseLandmarkDiagnostics: createPoseLandmarkDiagnostics(pose.landmarks, pose.sourceSize),
            existingShoeAnalysisRois: poseCandidateRoiSet.existingShoeAnalysisRois,
            timings: { ...comparison.timings, roiGenerationMs },
          }
        })()
        : {
          version: 'pose-ppe-spatial-comparison-v1', diagnosticOnly: true, status: 'review', reasonCode: 'pose_or_roi_unavailable',
          coordinateSpace: 'oriented-source-pixels', imageWidth: pose.sourceSize?.width || sample.width, imageHeight: pose.sourceSize?.height || sample.height,
          A: null, B: null, C: null,
        }
      spatialComparison.personDetection = {
        modelVersion: personDetection.modelVersion, modelSha256: personDetection.modelSha256,
        available: personDetection.available, reasonCode: personDetection.reasonCode,
        inferenceMs: personDetection.inferenceMs, totalMs: personDetection.totalMs,
        detections: personDetection.personDetections || [],
      }
      spatialComparison.ppeDetection = {
        modelVersion: ppeDetection.modelVersion, modelSha256: ppeDetection.modelSha256,
        available: ppeDetection.available, reasonCode: ppeDetection.reasonCode,
        inferenceMs: ppeDetection.inferenceMs, totalMs: ppeDetection.totalMs,
        detections: ppeDetection.detections || [],
      }
      spatialComparison.shoeDetection = createShoeDetectionEvidence(result, roiSet)
      return {
        status: 'ANALYZED', analyzedAt: new Date().toISOString(),
        photoType: validation.valid ? 'FULL_BODY' : pose.detected ? 'INCOMPLETE_BODY' : 'DETAIL_OR_NO_POSE',
        fullBodyPoseCompatible: validation.valid,
        specializedAnalysisRequired: !validation.valid,
        source: { path: sample.relativePath, sha256: sample.sha256, width: sample.width, height: sample.height },
        runtimeFingerprint,
        model: {
          pose: 'mediapipe-pose-landmarker-lite',
          ...(result ? {
            mobileNet: MOBILENET_MODEL_VERSION,
            preprocessing: MOBILENET_PREPROCESS_VERSION,
            maskModel: MASK_NOSE_COVERAGE_MODEL_VERSION,
            footDecisionMethod: result.footDecisionMethod,
            thresholdVersion: result.thresholdVersion,
            referenceVersion: result.referenceVersion,
          } : {}),
        },
        elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
        pose: {
          detected: pose.detected, reason: pose.reason || null, inferenceMs: pose.inferenceMs, validation,
          segmentationMaskAvailable: Boolean(personSegmentationMask),
          landmarks: pose.landmarks || null,
          landmarkDiagnostics: createPoseLandmarkDiagnostics(pose.landmarks, pose.sourceSize),
          sourceSize: pose.sourceSize,
          inferenceSize: pose.inferenceSize,
        },
        roiSet,
        result,
        spatialComparison,
      }
    } finally {
      decodedImage.close()
    }
  } catch (error) {
    return {
      status: 'ANALYSIS_FAILED', analyzedAt: new Date().toISOString(),
      runtimeFingerprint,
      elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
      reason: error?.message || String(error),
    }
  }
}

function createShoeDetectionEvidence(result, roiSet) {
  const left = result?.regions?.leftFoot?.analysisEvidence
  const right = result?.regions?.rightFoot?.analysisEvidence
  const detector = left?.detector || right?.detector || null
  return {
    modelVersion: left?.model?.version || right?.model?.version || null,
    modelSha256: left?.model?.sha256 || right?.model?.sha256 || null,
    available: detector?.available ?? null,
    reasonCode: detector?.reasonCode || null,
    detections: detector?.detections || [],
    existingShoeAnalysisRois: Object.fromEntries(['leftFoot', 'rightFoot'].map((id) => [id, roiSet.mainRois?.find((roi) => roi.id === id) || null])),
    perFoot: {
      leftFoot: left ? { associatedDetection: left.detector?.associatedDetection || null, roi: left.detector?.poseFootRoi || null, reasonCode: left.reasonCode || null } : null,
      rightFoot: right ? { associatedDetection: right.detector?.associatedDetection || null, roi: right.detector?.poseFootRoi || null, reasonCode: right.reasonCode || null } : null,
    },
  }
}

try {
  const { samples, runtimeFingerprint } = await request('/__samples/start', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runtimeFingerprint: runtimeConfiguration }),
  })
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index]
    status.textContent = `分析 ${index + 1}/${samples.length}：${sample.relativePath}`
    const analysis = await analyze(sample, runtimeFingerprint)
    await request('/__samples/result', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sampleId: sample.sampleId, analysis }),
    })
  }
  const completion = await request('/__samples/done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  status.textContent = JSON.stringify(completion, null, 2)
} catch (error) {
  status.textContent = `批次流程失敗：${error?.message || String(error)}`
  await fetch('/__samples/fatal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: error?.message || String(error) }) }).catch(() => {})
}
