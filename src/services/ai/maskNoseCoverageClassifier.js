const MOBILENET_MODEL_VERSION = 'torchvision-mobilenet_v3_small-imagenet1k_v1-features-onnx-v1'
const MOBILENET_VECTOR_SIZE = 576

export const MASK_NOSE_COVERAGE_MODEL_VERSION = 'mask-nose-coverage-lr-poc-v2'
const MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/mask-nose-coverage-linear-poc-v2.json`
let modelPromise = null

export async function loadMaskNoseCoverageModel() {
  if (!modelPromise) {
    modelPromise = fetch(MODEL_URL, { cache: 'force-cache' })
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
      implementationStatus: 'EXPERIMENT_ONLY',
      modelVersion: model.modelVersion,
      backboneVersion: model.backboneVersion,
      featureDimension: model.featureDimension,
      score: round(score, 8),
      logit: round(logit, 8),
      rejectBand: { ...model.rejectBand },
      roi: cropMetrics,
      inferenceMs,
      reasonCode: status === 'PASS' ? 'nose_coverage_classifier_pass_candidate'
        : status === 'NG' ? 'nose_coverage_classifier_ng_candidate' : 'nose_coverage_classifier_abstained',
      reason: status === 'PASS' ? '局部分類器判斷鼻部遮覆符合候選條件；不代表完整口罩合格。'
        : status === 'NG' ? '局部分類器判斷鼻部可能外露；這只代表鼻部遮覆子項。'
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
    status: 'UNKNOWN', scope: 'nose_coverage_only', implementationStatus: 'EXPERIMENT_ONLY',
    modelVersion: MASK_NOSE_COVERAGE_MODEL_VERSION, score: null, logit: null, rejectBand: null,
    roi, inferenceMs: 0, reasonCode, reason,
  }
}

function round(value, digits = 1) {
  return Math.round(value * (10 ** digits)) / (10 ** digits)
}
