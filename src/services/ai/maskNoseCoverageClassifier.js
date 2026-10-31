import { analyzeMaskCoverageGeometry } from './maskCoverageGeometryExperiment.js'
import { inferMobileNetEmbeddingFromImage } from './mobilenetFeatureService.js'

const MOBILENET_MODEL_VERSION = 'torchvision-mobilenet_v3_small-imagenet1k_v1-features-onnx-v1'
const MOBILENET_VECTOR_SIZE = 576

export const MASK_NOSE_COVERAGE_MODEL_VERSION = 'mask-nose-coverage-lr-poc-v2'
const MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/mask-nose-coverage-linear-poc-v2.json`
export const MASK_MOUTH_COVERAGE_MODEL_VERSION = 'mask-mouth-coverage-v1'
const MOUTH_MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/${MASK_MOUTH_COVERAGE_MODEL_VERSION}.json`
let modelPromise = null
let mouthModelPromise = null

export async function classifyMaskMouthCoverageRoi({ image, pixelBounds, cropMetrics } = {}) {
  const startedAt = globalThis.performance?.now?.() ?? Date.now()
  let status = 'NG'
  let score = null
  let reason = '口罩 ROI 無法分析，依二分規則列為未通過。'
  try {
    if (!image || (image.naturalWidth || image.videoWidth || image.width) < 8
      || (image.naturalHeight || image.videoHeight || image.height) < 8) throw new Error('mask_roi_unavailable')
    const [feature, model] = await Promise.all([
      inferMobileNetEmbeddingFromImage(image, { includeLocalFeatures: false }),
      loadMaskMouthCoverageModel(),
    ])
    score = predictMaskMouthCoverage(model, feature.embedding)
    status = score >= model.passThreshold ? 'PASS' : 'NG'
    reason = status === 'PASS'
      ? '口罩覆蓋嘴部；鼻子露出可接受。'
      : '未確認口罩覆蓋嘴部，判定未通過。'
  } catch (error) {
    reason = error?.message || reason
  }
  const inferenceMs = round((globalThis.performance?.now?.() ?? Date.now()) - startedAt)
  return {
    status, reason, score, threshold: mouthModelPromise ? (await mouthModelPromise).passThreshold : null, rejectBelow: null,
    method: MASK_MOUTH_COVERAGE_MODEL_VERSION,
    classifierMethod: 'Pose 臉部 ROI + MobileNet 嘴部覆蓋分類器（鼻子露出可接受）',
    thresholdVersion: MASK_MOUTH_COVERAGE_MODEL_VERSION,
    calibrationStatus: 'small_dataset_leave_one_photo_out',
    comparisonMethod: 'mouth_coverage_binary_classifier',
    inferenceMs, inferenceDetailMs: inferenceMs, reviewRequired: false,
    analysisEvidence: { noseCoverageClassifier: {
      status, scope: 'mask_present_and_mouth_covered_nose_may_be_exposed', reason,
      implementationStatus: 'IMPLEMENTED', modelVersion: MASK_MOUTH_COVERAGE_MODEL_VERSION,
      score: score === null ? null : round(score, 6), threshold: mouthModelPromise ? (await mouthModelPromise).passThreshold : null,
      roiBounds: { pixels: pixelBounds }, cropMetrics, reasonCode: status === 'PASS' ? 'mouth_covered' : 'mouth_not_confirmed',
    } },
  }
}

async function loadMaskMouthCoverageModel() {
  if (!mouthModelPromise) {
    mouthModelPromise = fetch(MOUTH_MODEL_URL, { cache: 'force-cache' }).then(async (response) => {
      if (!response.ok) throw new Error(`口罩嘴部覆蓋模型無法載入（HTTP ${response.status}）。`)
      const model = await response.json()
      validateMaskMouthCoverageModel(model)
      return model
    }).catch((error) => {
      mouthModelPromise = null
      throw error
    })
  }
  return mouthModelPromise
}

export function predictMaskMouthCoverage(model, embedding) {
  if (!(Array.isArray(embedding) || embedding instanceof Float32Array)
    || embedding.length !== 576 || !Array.from(embedding).every(Number.isFinite)) return 0
  let logit = model.bias
  for (let index = 0; index < model.featureDimension; index += 1) logit += model.weights[index] * embedding[index]
  return 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, logit))))
}

export function validateMaskMouthCoverageModel(model) {
  if (model?.schemaVersion !== 'mask-mouth-coverage-linear-v1'
    || model?.modelVersion !== MASK_MOUTH_COVERAGE_MODEL_VERSION
    || model?.target !== 'mask_present_and_mouth_covered_nose_may_be_exposed'
    || model?.featureDimension !== 576 || !Array.isArray(model.weights)
    || model.weights.length !== 576 || !model.weights.every(Number.isFinite)
    || !Number.isFinite(model.bias) || !Number.isFinite(model.passThreshold)
    || model.passThreshold < 0 || model.passThreshold > 1) {
    throw new Error('口罩嘴部覆蓋模型與目前特徵版本不相容。')
  }
}

export async function classifyMaskNoseCoverageRoi({ roi, pixelBounds, cropMetrics, sourceSize, sourceImage, roiSet, landmarks, detectionPromise }) {
  const detection = await detectionPromise?.catch(() => null)
  const width = sourceSize?.width || sourceImage?.naturalWidth || sourceImage?.videoWidth || sourceImage?.width
  const height = sourceSize?.height || sourceImage?.naturalHeight || sourceImage?.videoHeight || sourceImage?.height
  const geometry = analyzeMaskCoverageGeometry({
    detections: detection?.detections || [],
    detectionAvailable: Boolean(detection?.available),
    landmarks,
    faceRoi: roiSet?.subRois?.mask?.roi || roi,
    imageWidth: width,
    imageHeight: height,
  })
  const mouthCovered = geometry.mouthCovered === 'PASS_CANDIDATE'
  const status = mouthCovered && geometry.maskPresence === 'CANDIDATE' ? 'PASS' : 'NG'
  const reason = status === 'PASS'
    ? '已確認配戴口罩且嘴部有遮住；鼻子露出依廠商規定仍可通過。'
    : geometry.reasonCode === 'mask_detection_missing' || geometry.reasonCode === 'mask_detection_not_associated_to_face'
      ? '未找到配戴於臉部的口罩，判定未通過。'
      : geometry.reasonCode === 'required_face_landmarks_unreliable'
        ? '無法確認嘴部是否被口罩遮住，依二分規則列為 NG。'
        : '口罩未遮住嘴部，判定未通過。'
  return {
    status,
    reason,
    score: null,
    threshold: null,
    rejectBelow: null,
    method: 'pose_mask_mouth_coverage_v1',
    classifierMethod: 'YOLO 口罩偵測 + Pose 嘴部遮覆規則（鼻子露出可接受）',
    thresholdVersion: 'pose-mask-mouth-coverage-v1',
    calibrationStatus: 'deterministic_geometry_not_independently_validated',
    comparisonMethod: 'mask_presence_and_mouth_coverage',
    inferenceMs: 0,
    inferenceDetailMs: 0,
    reviewRequired: false,
    analysisEvidence: { noseCoverageClassifier: {
      status, scope: 'mask_presence_and_mouth_coverage', reason, reasonCode: status === 'PASS' ? geometry.reasonCode : 'mask_compliance_ng',
      implementationStatus: 'IMPLEMENTED', modelVersion: 'pose-mask-mouth-coverage-v1', geometry,
      detectionAvailable: Boolean(detection?.available), roiBounds: { normalized: roi, pixels: pixelBounds }, cropMetrics,
    } },
  }
}

export async function loadMaskNoseCoverageModel() {
  if (!modelPromise) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new Error('口罩鼻部遮覆模型載入逾時，請確認連線後重試。')), 10000)
    modelPromise = fetch(MODEL_URL, { cache: 'force-cache', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`口罩鼻部遮覆模型無法載入（HTTP ${response.status}）。`)
        const model = await response.json()
        validateMaskNoseCoverageModel(model)
        return model
      })
      .catch((error) => {
        modelPromise = null
        throw error
      })
      .finally(() => clearTimeout(timeout))
  }
  return modelPromise
}

export async function classifyMaskNoseCoverage(embedding, { roiAvailable = false, cropMetrics = null } = {}) {
  if (!roiAvailable) return unknown('mask_roi_unavailable', '口罩 ROI 無法可靠建立。', cropMetrics)
  if (!Number.isFinite(cropMetrics?.widthPx) || !Number.isFinite(cropMetrics?.heightPx)
    || cropMetrics.widthPx < 8 || cropMetrics.heightPx < 8) {
    return unknown('mask_roi_too_small', '口罩 ROI 像素不足，無法分析鼻部遮覆。', cropMetrics)
  }
  if (!(Array.isArray(embedding) || embedding instanceof Float32Array)
    || embedding.length !== MOBILENET_VECTOR_SIZE || !Array.from(embedding).every(Number.isFinite)) {
    return unknown('mobilenet_embedding_invalid', 'MobileNet 576 維特徵缺失或無效。', cropMetrics)
  }

  try {
    const model = await loadMaskNoseCoverageModel()
    const startedAt = globalThis.performance?.now?.() ?? Date.now()
    const prediction = predictMaskNoseCoverage(model, embedding)
    const inferenceMs = round((globalThis.performance?.now?.() ?? Date.now()) - startedAt)
    const { status, score, logit } = prediction
    return {
      status,
      scope: 'nose_coverage_only',
      implementationStatus: 'IMPLEMENTED',
      modelVersion: model.modelVersion,
      backboneVersion: model.backboneVersion,
      featureDimension: model.featureDimension,
      score: round(score, 8),
      logit: round(logit, 8),
      rejectBand: { ...model.rejectBand },
      roi: cropMetrics,
      inferenceMs,
      reasonCode: status === 'PASS' ? 'nose_coverage_classifier_pass'
        : status === 'NG' ? 'nose_coverage_classifier_ng' : 'nose_coverage_classifier_abstained',
      reason: status === 'PASS' ? '口罩鼻部遮覆通過。'
        : status === 'NG' ? '口罩鼻部遮覆未通過，鼻部可能外露。'
          : '分類分數落在拒判區間，鼻部遮覆無法確認。',
    }
  } catch (error) {
    return unknown('mask_nose_model_unavailable', error?.message || '鼻部遮覆分類器無法執行。', cropMetrics)
  }
}

export function predictMaskNoseCoverage(model, embedding) {
  let logit = model.bias
  for (let index = 0; index < model.featureDimension; index += 1) logit += model.weights[index] * embedding[index]
  const score = 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, logit))))
  const status = score <= model.rejectBand.ngMaxScore
    ? 'NG'
    : score >= model.rejectBand.passMinScore ? 'PASS' : 'UNKNOWN'
  return { status, score: round(score, 8), logit: round(logit, 8) }
}

export function validateMaskNoseCoverageModel(model) {
  if (model?.modelVersion !== MASK_NOSE_COVERAGE_MODEL_VERSION
    || model?.schemaVersion !== 'mask-nose-coverage-linear-v2'
    || model?.status !== 'EXPERIMENT_ONLY_DEV'
    || model?.target !== 'nose_covered'
    || model?.backboneVersion !== MOBILENET_MODEL_VERSION
    || model?.featureDimension !== MOBILENET_VECTOR_SIZE
    || !Array.isArray(model.weights) || model.weights.length !== MOBILENET_VECTOR_SIZE
    || !model.weights.every(Number.isFinite) || !Number.isFinite(model.bias)
    || !Number.isFinite(model.rejectBand?.ngMaxScore) || !Number.isFinite(model.rejectBand?.passMinScore)
    || model.rejectBand.ngMaxScore < 0 || model.rejectBand.passMinScore > 1
    || model.rejectBand.ngMaxScore >= model.rejectBand.passMinScore) {
    throw new Error('口罩鼻部遮覆分類頭與目前特徵版本不相容。')
  }
}

function unknown(reasonCode, reason, roi) {
  return {
    status: 'UNKNOWN', scope: 'nose_coverage_only', implementationStatus: 'IMPLEMENTED',
    modelVersion: MASK_NOSE_COVERAGE_MODEL_VERSION, score: null, logit: null, rejectBand: null,
    roi, inferenceMs: 0, reasonCode, reason,
  }
}

function round(value, digits = 1) {
  return Math.round(value * (10 ** digits)) / (10 ** digits)
}
