import { detectPeople } from './personDetectionService.js'
import { inferMobileNetEmbeddingFromImage } from './mobilenetFeatureService.js'

export const HEADWEAR_CLASSIFIER_VERSION = 'headwear-knn-v1'
const MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/${HEADWEAR_CLASSIFIER_VERSION}.json`
const FEATURE_SIZE = 576
const PATCH_SIZE = 128
let modelPromise = null

export function classifyHeadwearProbability({ passProbability, thresholds = { passMin: 0.76, ngMax: 0.65 } } = {}) {
  const status = passProbability >= thresholds.passMin ? 'PASS'
    : passProbability <= thresholds.ngMax ? 'NG' : 'UNKNOWN'
  return {
    status,
    reason: status === 'PASS' ? '頭套照片符合已標註的合格規則。'
      : status === 'NG' ? '頭套照片符合已標註的不合格規則。'
        : '頭套分數落在保留區，請人工覆核。',
  }
}

export async function classifyHeadwearRoi({ sourceImage, roi, pixelBounds, cropMetrics } = {}) {
  const startedAt = performance.now()
  try {
    const [model, personResult] = await Promise.all([loadModel(), detectPeople(sourceImage)])
    const detections = personResult.personDetections || []
    if (!personResult.available || detections.length !== 1 || detections[0].confidence < 0.5) {
      return unknown('無法可靠定位單一人物頭部，請人工覆核。', { personCount: detections.length, detectorReason: personResult.reasonCode })
    }
    const headCrop = cropPersonHead(sourceImage, detections[0])
    if (!headCrop) return unknown('頭部裁切區域無效，請重新拍攝。')
    const feature = await inferMobileNetEmbeddingFromImage(headCrop, { includeLocalFeatures: false })
    const passProbability = predictHeadwearPassProbability(model.classifier, feature.embedding)
    const decision = classifyHeadwearProbability({ passProbability, thresholds: model.decisionThresholds })
    return {
      status: decision.status,
      reason: decision.reason,
      method: HEADWEAR_CLASSIFIER_VERSION,
      classifierMethod: '人物定位 + MobileNetV3 頭部特徵 + 相似案例投票',
      thresholdVersion: HEADWEAR_CLASSIFIER_VERSION,
      calibrationStatus: 'small_person_group_cross_validation',
      comparisonMethod: 'headwear_similarity_vote',
      reviewRequired: decision.status === 'UNKNOWN',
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
          personConfidence: detections[0].confidence,
          headCrop: headCrop.headCropBounds,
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
  if (!Number.isFinite(thresholds?.passMin) || !Number.isFinite(thresholds?.ngMax)
    || thresholds.ngMax >= thresholds.passMin) throw new Error('頭套辨識模型門檻不正確。')
}

function cropPersonHead(sourceImage, person) {
  const sourceWidth = sourceImage?.naturalWidth || sourceImage?.videoWidth || sourceImage?.width
  const sourceHeight = sourceImage?.naturalHeight || sourceImage?.videoHeight || sourceImage?.height
  const personHeight = person?.height
  if (![sourceWidth, sourceHeight, person?.x, person?.y, person?.width, personHeight].every(Number.isFinite)
    || sourceWidth < 1 || sourceHeight < 1 || person.width < 1 || personHeight < 1) return null
  const left = Math.max(0, person.x + person.width * 0.3)
  const top = Math.max(0, person.y - personHeight * 0.035)
  const right = Math.min(sourceWidth, person.x + person.width * 0.7)
  const bottom = Math.min(sourceHeight, person.y + personHeight * 0.215)
  const width = right - left
  const height = bottom - top
  if (width < 8 || height < 8) return null
  const canvas = document.createElement('canvas')
  canvas.width = PATCH_SIZE
  canvas.height = PATCH_SIZE
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) return null
  context.fillStyle = 'rgb(127,127,127)'
  context.fillRect(0, 0, PATCH_SIZE, PATCH_SIZE)
  const scale = Math.min(PATCH_SIZE / width, PATCH_SIZE / height)
  const outputWidth = width * scale
  const outputHeight = height * scale
  context.drawImage(sourceImage, left, top, width, height,
    (PATCH_SIZE - outputWidth) / 2, (PATCH_SIZE - outputHeight) / 2, outputWidth, outputHeight)
  canvas.headCropBounds = { x: left, y: top, width, height }
  return canvas
}

export function predictHeadwearPassProbability(classifier, embedding) {
  if (!Array.isArray(embedding) || embedding.length !== FEATURE_SIZE || !embedding.every(Number.isFinite)) {
    throw new Error('頭套 MobileNet 特徵缺失或格式不正確。')
  }
  const norm = Math.sqrt(embedding.reduce((sum, value) => sum + value * value, 0)) || 1
  const similarities = classifier.gallery.map((item) => {
    let dot = 0
    for (let index = 0; index < FEATURE_SIZE; index += 1) dot += embedding[index] / norm * item.embedding[index]
    return { similarity: dot, pass: item.label === 'PASS' ? 1 : 0 }
  }).sort((a, b) => b.similarity - a.similarity).slice(0, classifier.k)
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
    status: 'UNKNOWN', reason, method: HEADWEAR_CLASSIFIER_VERSION,
    classifierMethod: '人物定位 + MobileNetV3 頭部特徵 + 相似案例投票',
    thresholdVersion: HEADWEAR_CLASSIFIER_VERSION,
    calibrationStatus: 'small_person_group_cross_validation',
    comparisonMethod: 'headwear_similarity_vote',
    reviewRequired: true, inferenceMs: 0,
    analysisEvidence: { headwearClassifier: { ...details, status: 'UNKNOWN', implementationStatus: 'IMPLEMENTED', modelVersion: HEADWEAR_CLASSIFIER_VERSION, reason, reasonCode: 'insufficient_headwear_evidence', reviewRequired: true } },
  }
}

function round(value, digits = 1) {
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}
