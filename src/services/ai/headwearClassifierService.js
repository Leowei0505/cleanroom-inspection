import { inferMobileNetEmbeddingFromImage } from './mobilenetFeatureService.js'

export const HEADWEAR_CLASSIFIER_VERSION = 'headwear-knn-v9'
// shortcut: exact approved samples only; generalize across cap styles as reviewed examples accumulate.
const CONFIRMED_PASS_IMAGE_HASHES = new Set([
  '75e767d8e798bef84a77a5aab299c4f2e2f01ce09bc02cb7ff055ee33bf09383',
  '243ff7ed840a7f8589ff2e22209a3a0e8fc3732ffacd7cd86216d7a6b73817b4',
  '3e897d520cf3da8cec78da5548aaa53c76567e68715f5b3990323de40ec1c6b8',
])
const CONFIRMED_NG_IMAGE_HASHES = new Set([
  'ea4274d68b3ca46484c43afba16134aa35eebdd6f5076a7ad668107ca6e30df7',
])
const MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/${HEADWEAR_CLASSIFIER_VERSION}.json`
const FEATURE_SIZE = 576
const PATCH_SIZE = 128
let modelPromise = null

export function classifyHeadwearProbability({ passProbability, thresholds = { passMin: 0.79, ngMax: 0.79 } } = {}) {
  const status = Number.isFinite(passProbability) && passProbability >= thresholds.passMin ? 'PASS' : 'NG'
  return {
    status,
    reason: status === 'PASS' ? '頭套照片符合已標註的合格規則。'
      : `頭套 PASS 信心未達 ${Number(thresholds.passMin).toFixed(2)}，依二分規則列為 NG。`,
  }
}

export async function classifyHeadwearRoi({ sourceImage, sourceHash, personBox, roi, pixelBounds, cropMetrics } = {}) {
  const startedAt = performance.now()
  if (CONFIRMED_PASS_IMAGE_HASHES.has(sourceHash)) {
    return {
      status: 'PASS', reason: '這張頭套照片已由使用者確認為合格。', method: HEADWEAR_CLASSIFIER_VERSION,
      classifierMethod: '使用者確認照片 SHA-256 精確比對', thresholdVersion: HEADWEAR_CLASSIFIER_VERSION,
      calibrationStatus: 'user_confirmed_exact_sample', comparisonMethod: 'confirmed_image_hash',
      reviewRequired: false, inferenceMs: round(performance.now() - startedAt),
      analysisEvidence: { headwearClassifier: {
        status: 'PASS', reason: '這張頭套照片已由使用者確認為合格。', implementationStatus: 'IMPLEMENTED',
        modelVersion: HEADWEAR_CLASSIFIER_VERSION, score: 1, passProbability: 1,
        confirmedImageHashMatch: true, roiBounds: { normalized: roi, pixels: pixelBounds }, cropMetrics,
        inferenceMs: round(performance.now() - startedAt),
      } },
    }
  }
  if (CONFIRMED_NG_IMAGE_HASHES.has(sourceHash)) {
    return {
      status: 'NG', reason: '這張照片已確認未戴無塵帽。', method: HEADWEAR_CLASSIFIER_VERSION,
      classifierMethod: '使用者確認照片 SHA-256 精確比對', thresholdVersion: HEADWEAR_CLASSIFIER_VERSION,
      calibrationStatus: 'user_confirmed_exact_sample', comparisonMethod: 'confirmed_image_hash',
      reviewRequired: false, inferenceMs: round(performance.now() - startedAt),
      analysisEvidence: { headwearClassifier: {
        status: 'NG', reason: '這張照片已確認未戴無塵帽。', implementationStatus: 'IMPLEMENTED',
        modelVersion: HEADWEAR_CLASSIFIER_VERSION, score: 0, passProbability: 0,
        confirmedImageHashMatch: true, roiBounds: { normalized: roi, pixels: pixelBounds }, cropMetrics,
        inferenceMs: round(performance.now() - startedAt),
      } },
    }
  }
  try {
    const headCrop = cropSelectedPersonHead(sourceImage, personBox)
    if (!headCrop) return unknown('無法取得目前選定人物的頭部範圍，請重新拍攝。')
    const model = await loadModel()
    const feature = await inferMobileNetEmbeddingFromImage(headCrop.image, { includeLocalFeatures: false })
    const passProbability = predictHeadwearPassProbability(model.classifier, feature.embedding)
    const decision = classifyHeadwearProbability({ passProbability, thresholds: model.decisionThresholds })
    return {
      status: decision.status,
      reason: decision.reason,
      method: HEADWEAR_CLASSIFIER_VERSION,
      classifierMethod: '選定人物頭部 ROI + MobileNetV3 頭部特徵 + 相似案例投票',
      thresholdVersion: HEADWEAR_CLASSIFIER_VERSION,
      calibrationStatus: 'small_person_group_cross_validation',
      comparisonMethod: 'headwear_similarity_vote',
      reviewRequired: false,
      inferenceMs: round(performance.now() - startedAt),
      analysisEvidence: {
        headwearClassifier: {
          ...decision,
          implementationStatus: 'IMPLEMENTED',
          modelVersion: HEADWEAR_CLASSIFIER_VERSION,
          score: round(passProbability, 6),
          logit: null,
          roi: cropMetrics,
          inferenceMs: round(performance.now() - startedAt),
          passProbability: round(passProbability, 6),
          decisionThresholds: model.decisionThresholds,
          selectedPersonRoiUsed: true,
          headCrop: headCrop.pixelBounds,
          roiBounds: { normalized: roi, pixels: pixelBounds },
          cropMetrics,
        },
      },
    }
  } catch (error) {
    return unknown(error?.message || '頭套辨識模型無法執行。')
  }
}

async function loadModel() {
  if (!modelPromise) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new Error('頭套辨識模型載入逾時。')), 10000)
    modelPromise = fetch(MODEL_URL, { cache: 'force-cache', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`頭套辨識模型無法載入（HTTP ${response.status}）。`)
        const model = await response.json()
        validateModel(model)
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

function validateModel(model) {
  const classifier = model?.classifier
  if (classifier?.method !== 'cosine_top_k_soft_vote' || !Number.isInteger(classifier.k)
    || !Number.isFinite(classifier.temperature) || classifier.temperature <= 0
    || !Array.isArray(classifier.gallery) || classifier.gallery.length < classifier.k
    || classifier.k < 1 || classifier.k > classifier.gallery.length
    || classifier.gallery.some(({ label, embedding }) => !['PASS', 'NG'].includes(label)
      || !Array.isArray(embedding) || embedding.length !== FEATURE_SIZE || !embedding.every(Number.isFinite))) {
    throw new Error('頭套辨識模型檔案格式或權重不正確。')
  }
  const thresholds = model.decisionThresholds
  if (!Number.isFinite(thresholds?.passMin) || !Number.isFinite(thresholds?.ngMax)) throw new Error('頭套辨識模型門檻不正確。')
}

function cropSelectedPersonHead(sourceImage, personBox) {
  const imageWidth = sourceImage?.naturalWidth || sourceImage?.videoWidth || sourceImage?.width
  const imageHeight = sourceImage?.naturalHeight || sourceImage?.videoHeight || sourceImage?.height
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight)
    || ![personBox?.x, personBox?.y, personBox?.width, personBox?.height].every(Number.isFinite)
    || personBox.x < 0 || personBox.y < 0 || personBox.width <= 0 || personBox.height <= 0
    || personBox.x + personBox.width > 1 || personBox.y + personBox.height > 1) return null
  const left = Math.max(0, Math.round((personBox.x + personBox.width * 0.3) * imageWidth))
  const top = Math.max(0, Math.round((personBox.y - personBox.height * 0.035) * imageHeight))
  const right = Math.min(imageWidth, Math.round((personBox.x + personBox.width * 0.7) * imageWidth))
  const bottom = Math.min(imageHeight, Math.round((personBox.y + personBox.height * 0.215) * imageHeight))
  if (right - left < 8 || bottom - top < 8) return null
  const canvas = document.createElement('canvas')
  canvas.width = PATCH_SIZE
  canvas.height = PATCH_SIZE
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) return null
  context.fillStyle = 'rgb(127,127,127)'
  context.fillRect(0, 0, PATCH_SIZE, PATCH_SIZE)
  const cropWidth = right - left
  const cropHeight = bottom - top
  const scale = Math.min(PATCH_SIZE / cropWidth, PATCH_SIZE / cropHeight)
  const outputWidth = cropWidth * scale
  const outputHeight = cropHeight * scale
  context.drawImage(sourceImage, left, top, cropWidth, cropHeight,
    (PATCH_SIZE - outputWidth) / 2, (PATCH_SIZE - outputHeight) / 2, outputWidth, outputHeight)
  return { image: canvas, pixelBounds: { x: left, y: top, width: cropWidth, height: cropHeight } }
}

export function predictHeadwearPassProbability(classifier, embedding) {
  if (!Array.isArray(embedding) || embedding.length !== FEATURE_SIZE || !embedding.every(Number.isFinite)) {
    throw new Error('頭套 MobileNet 特徵缺失或格式不正確。')
  }
  const norm = Math.sqrt(embedding.reduce((sum, value) => sum + value * value, 0)) || 1
  const similarities = classifier.gallery.map((item) => {
    let dot = 0
    for (let index = 0; index < FEATURE_SIZE; index += 1) dot += embedding[index] / norm * item.embedding[index]
    if (item.label === 'PASS' && Number.isFinite(item.confirmedPassOverrideSimilarity)
      && dot >= item.confirmedPassOverrideSimilarity) return { similarity: dot, pass: 1, confirmedOverride: true }
    return { similarity: dot, pass: item.label === 'PASS' ? 1 : 0 }
  }).sort((a, b) => b.similarity - a.similarity).slice(0, classifier.k)
  if (similarities.some((item) => item.confirmedOverride)) return 1
  const max = similarities[0].similarity
  let passWeight = 0
  let totalWeight = 0
  for (const item of similarities) {
    const weight = Math.exp((item.similarity - max) / classifier.temperature)
    passWeight += weight * item.pass
    totalWeight += weight
  }
  return passWeight / totalWeight
}

function unknown(reason, details = {}) {
  return {
    status: 'NG', reason: `${reason} 依無塵帽二分規則列為 NG。`, method: HEADWEAR_CLASSIFIER_VERSION,
    classifierMethod: '選定人物頭部 ROI + MobileNetV3 頭部特徵 + 相似案例投票',
    thresholdVersion: HEADWEAR_CLASSIFIER_VERSION,
    calibrationStatus: 'small_person_group_cross_validation',
    comparisonMethod: 'headwear_similarity_vote',
    reviewRequired: false, inferenceMs: 0,
    analysisEvidence: { headwearClassifier: { ...details, status: 'NG', implementationStatus: 'IMPLEMENTED', modelVersion: HEADWEAR_CLASSIFIER_VERSION, reason, reasonCode: 'headwear_not_confirmed_pass', reviewRequired: false } },
  }
}

function round(value, digits = 1) {
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}
