import { detectPose } from '../../src/services/ai/poseService.js'
import { createInspectionRoiSetFromPose, validateCompleteBody } from '../../src/services/ai/roiService.js'
import { runInspection, DEMO_REFERENCE_VERSION } from '../../src/services/inspectionService.js'
import { MOBILENET_MODEL_VERSION, MOBILENET_PREPROCESS_VERSION } from '../../src/services/ai/mobilenetFeatureService.js'
import { DEMO_THRESHOLD_VERSION, getDemoThresholdConfig } from '../../src/config/demoThresholds.js'
import { getFootDecisionMethod } from '../../src/config/footDecisionMethod.js'

const ANALYSIS_PIPELINE_VERSION = 'samples-shared-inspection-v2'

const status = document.querySelector('#status')
const runtimeConfiguration = JSON.stringify({
  pipeline: ANALYSIS_PIPELINE_VERSION,
  poseModel: 'pose_landmarker_lite.task',
  mobileNet: MOBILENET_MODEL_VERSION,
  preprocessing: MOBILENET_PREPROCESS_VERSION,
  thresholds: DEMO_THRESHOLD_VERSION,
  references: DEMO_REFERENCE_VERSION,
  footDecisionMethod: getFootDecisionMethod(),
  regionThresholds: getDemoThresholdConfig(),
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
      const pose = await detectPose(decodedImage)
      if (!pose.detected && ['image_error', 'model_error'].includes(pose.reason)) {
        throw new Error(pose.error?.message || `Pose 分析失敗：${pose.reason}`)
      }
      let validation = { valid: false, reason: pose.reason || 'no_person', missing: [] }
      let roiSet
      if (pose.detected) {
        validation = validateCompleteBody(pose.landmarks)
        if (validation.valid) roiSet = createInspectionRoiSetFromPose(pose.landmarks)
      }
      if (!roiSet) {
        const unavailable = (id) => ({ id, available: false, reason: validation.reason || 'pose_unavailable' })
        roiSet = {
          mainRois: [], unavailableReason: validation.reason || 'pose_unavailable',
          subRois: { hood: unavailable('hood'), mask: unavailable('mask'), fullSuit: unavailable('fullSuit'), zipper: unavailable('zipper') },
        }
      }
      const result = validation.valid ? await runInspection(decodedImage, roiSet, { sourceBlob: file }) : null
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
            footDecisionMethod: result.footDecisionMethod,
            thresholdVersion: result.thresholdVersion,
            referenceVersion: result.referenceVersion,
          } : {}),
        },
        elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
        pose: { detected: pose.detected, reason: pose.reason || null, inferenceMs: pose.inferenceMs, validation },
        roiSet,
        result,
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
