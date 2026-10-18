import { runInspectionDecision } from './ai/inspectionDecisionService.js'
import { evaluateDemoScore, evaluateFullSuitEvidence, getDemoThresholdConfig, DEMO_THRESHOLD_VERSION } from '../config/demoThresholds.js'
import { compareEmbeddingToDemoReferences, loadPackagedDemoRegionFeatures, loadPackagedFootPatchBank } from './ai/referenceSimilarityService.js'
import { compareFootPatchFeatures, inferMobileNetEmbeddingFromImage } from './ai/mobilenetFeatureService.js'
import { getNgTestImage, getPassTestImage } from './imageSourceService.js'
import { FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT, FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT, getFootDecisionMethod } from '../config/footDecisionMethod.js'
import { classifyFootwearEmbedding } from './ai/footwearClassifierService.js'

const itemKeys = ['hood', 'mask', 'suit', 'gloves', 'shoes']
const regionIds = ['hood', 'mask', 'fullSuit', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']
const DEMO_CLASSIFIER_METHOD = 'MobileNetV3-Small 576-D max cosine similarity to vendor PASS references'
export const DEMO_REFERENCE_VERSION = 'vendor-pass-demo-regions-v1'
let demoReferencePromise = null
let footPatchBankPromise = null

function roundMs(value) {
  return Math.round(value * 10) / 10
}

function createInspectionResult({ imagePath, failedItem = null, failedReason = null }) {
  const items = Object.fromEntries(itemKeys.map((key) => [key, {
    passed: key !== failedItem,
    reason: key === failedItem ? failedReason : null,
  }]))
  const passed = Object.values(items).every((item) => item.passed)

  return {
    source: 'manual_simulation',
    imagePath,
    passed,
    items,
    ngReason: failedReason,
    operatorNo: passed ? 0 : 1,
    inferenceTime: 0,
  }
}

export function simulatePassInspection() {
  return createInspectionResult({ imagePath: getPassTestImage() })
}

export function simulateNgInspection() {
  return createInspectionResult({
    imagePath: getNgTestImage(),
    failedItem: 'shoes',
    failedReason: '無塵鞋未通過',
  })
}

export async function runInspection(image, roiSet, options = {}) {
  const { sourceBlob, includeFootPatchDiagnostics = false, ...decisionOptions } = options
  const sourceHash = await hashBlob(sourceBlob)
  const footDecisionMethod = getFootDecisionMethod()
  const thresholds = getDemoThresholdConfig()
  const adapters = Object.fromEntries(regionIds.map((regionId) => [regionId, (input) => classifyDemoRegion(regionId, input, sourceHash, includeFootPatchDiagnostics, footDecisionMethod)]))
  const result = await runInspectionDecision({ image, roiSet, ...decisionOptions, adapters: { ...adapters, ...decisionOptions.adapters } })
  for (const regionId of regionIds) {
    const region = result.regions?.[regionId]
    const config = thresholds[regionId]
    if (!region || !config || Number.isFinite(region.threshold)) continue
    region.threshold = config.threshold
    region.thresholdVersion = config.thresholdVersion
    region.calibrationStatus = config.calibrationStatus
    region.comparisonMethod = config.comparisonMethod
    region.classifierMethod = DEMO_CLASSIFIER_METHOD
    if (region.method === 'not_implemented') region.method = 'mobilenet_max_cosine_demo'
  }
  return {
    ...result,
    footDecisionMethod,
    decisionMode: 'demo',
    classifierMethod: DEMO_CLASSIFIER_METHOD,
    thresholdVersion: DEMO_THRESHOLD_VERSION,
    referenceVersion: DEMO_REFERENCE_VERSION,
    thresholds: Object.fromEntries(Object.entries(thresholds).map(([id, config]) => [id, {
      threshold: config.threshold,
      previousThreshold: config.previousValue,
      calibrationStatus: config.calibrationStatus,
      comparisonMethod: config.comparisonMethod,
      rejectBelow: config.rejectBelow,
      previousValue: config.previousValue,
      initialValueSource: config.initialValueSource,
    }])),
    method: 'mobilenet_demo_thresholds_and_rule_engine',
  }
}

async function classifyDemoRegion(regionId, { image, pixelBounds }, sourceHashToExclude = null, includeFootPatchDiagnostics = false, footDecisionMethod = 'cosine') {
  const thresholds = getDemoThresholdConfig()
  const threshold = thresholds[regionId]
  if (!threshold) return { status: 'UNKNOWN', reason: `缺少 ${regionId} 的 Demo 門檻設定。` }

  if (!demoReferencePromise) {
    demoReferencePromise = loadPackagedDemoRegionFeatures().catch(() => null)
  }
  const manifest = await demoReferencePromise
  if (!manifest) {
    return {
      status: 'UNKNOWN',
      reason: '無法載入版本相符的廠商 PASS 標準特徵。',
      method: 'mobilenet_max_cosine_demo',
      classifierMethod: DEMO_CLASSIFIER_METHOD,
      threshold: threshold.threshold,
      thresholdVersion: threshold.thresholdVersion,
      calibrationStatus: threshold.calibrationStatus,
      comparisonMethod: threshold.comparisonMethod,
    }
  }

  const references = manifest.referenceSet?.front?.[regionId]
  if (!Array.isArray(references) || !references.length) {
    return {
      status: 'UNKNOWN',
      reason: `缺少 ${regionId} 的廠商 PASS 標準特徵。`,
      method: 'mobilenet_max_cosine_demo',
      classifierMethod: DEMO_CLASSIFIER_METHOD,
      threshold: threshold.threshold,
      thresholdVersion: threshold.thresholdVersion,
      calibrationStatus: threshold.calibrationStatus,
      comparisonMethod: threshold.comparisonMethod,
    }
  }

  const isFoot = regionId === 'leftFoot' || regionId === 'rightFoot'
  const feature = await inferMobileNetEmbeddingFromImage(image, {
    includeLocalFeatures: isFoot && includeFootPatchDiagnostics,
  })
  const similarityStartedAt = performance.now()
  const comparison = compareEmbeddingToDemoReferences(feature.embedding, references, sourceHashToExclude)
  const similarityMs = Math.round((performance.now() - similarityStartedAt) * 10) / 10
  if (!comparison.available || !Number.isFinite(comparison.score)) {
    return {
      status: 'UNKNOWN',
      reason: comparison.reason || '無法計算有效的廠商標準相似度。',
      method: 'mobilenet_max_cosine_demo',
      classifierMethod: DEMO_CLASSIFIER_METHOD,
      threshold: threshold.threshold,
      thresholdVersion: threshold.thresholdVersion,
      calibrationStatus: threshold.calibrationStatus,
      comparisonMethod: threshold.comparisonMethod,
    }
  }

  let footPatchAnomaly = null
  if (isFoot && includeFootPatchDiagnostics) {
    if (!footPatchBankPromise) footPatchBankPromise = loadPackagedFootPatchBank().catch(() => null)
    const patchBank = await footPatchBankPromise
    footPatchAnomaly = patchBank
      ? compareFootPatchFeatures(feature.handPatchFeatures, patchBank.referenceSet.front[regionId])
      : { available: false, status: 'not_run', reason: 'Foot PASS Patch Bank 未載入。' }
  }

  if (isFoot && [FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT, FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT].includes(footDecisionMethod)) {
    const classifierVersion = footDecisionMethod === FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT ? 'v2' : 'v1'
    const classifierModelVersion = `footwear-logistic-head-${classifierVersion}`
    try {
      const classifier = await classifyFootwearEmbedding(feature.embedding, pixelBounds, classifierVersion)
      return {
        status: classifier.status,
        score: classifier.passProbability,
        threshold: classifier.confidenceBand?.passAtOrAbove ?? null,
        rejectBelow: classifier.confidenceBand?.ngAtOrBelow ?? null,
        method: 'mobilenet_frozen_embedding_logistic_head_experiment',
        classifierMethod: `576-D MobileNet frozen-backbone logistic head ${classifier.modelVersion || 'v1'}`,
        thresholdVersion: classifier.modelVersion || classifierModelVersion,
        calibrationStatus: classifier.calibrationStatus || 'uncalibrated_experimental',
        comparisonMethod: 'frozen_mobilenet_embedding_l2_logistic_regression',
        inferenceMs: roundMs(feature.inferenceMs + classifier.inferenceMs),
        inferenceDetailMs: roundMs(classifier.inferenceMs),
        similarityMs,
        referenceCount: comparison.referenceCount,
        bestReference: comparison.bestReference,
        scoreDetails: {
          classifier: {
            passProbability: classifier.passProbability,
            logit: classifier.logit ?? null,
            modelVersion: classifier.modelVersion || classifierModelVersion,
            inferenceMs: roundMs(classifier.inferenceMs),
            confidenceBand: classifier.confidenceBand || null,
          },
          originalMaxCosine: comparison.score,
          originalSingleCosine: comparison.singleCosine,
          originalTopKMeanCosine: comparison.topKMeanCosine,
        },
        ...(footPatchAnomaly ? {
          footPatchAnomaly: {
            ...footPatchAnomaly,
            appliedToDecision: false,
            calibrationStatus: 'uncalibrated_demo_diagnostic_only',
            bankSource: 'vendor_pass_foot.patchbank.json',
            footPatchFeatureExtractionMs: feature.handFeatureExtractionMs,
          },
        } : {}),
        reason: classifier.reason,
      }
    } catch (error) {
      return {
        status: 'UNKNOWN',
        reason: error.message || '鞋類實驗分類頭無法使用。',
        method: 'mobilenet_frozen_embedding_logistic_head_experiment',
        classifierMethod: `576-D MobileNet frozen-backbone logistic head ${classifierVersion} (unavailable)`,
        thresholdVersion: classifierModelVersion,
        calibrationStatus: classifierVersion === 'v2' ? 'untrained_model_unavailable' : 'uncalibrated_experimental',
        comparisonMethod: 'frozen_mobilenet_embedding_l2_logistic_regression',
        scoreDetails: { originalMaxCosine: comparison.score },
      }
    }
  }

  const fullSuitEvidence = regionId === 'fullSuit'
    ? evaluateFullSuitEvidence(comparison.score, comparison.topKMeanCosine, threshold)
    : null
  const status = fullSuitEvidence?.status || evaluateDemoScore(regionId, comparison.score, threshold)
  return {
    status,
    score: comparison.score,
    threshold: threshold.threshold,
    previousThreshold: threshold.previousValue,
    rejectBelow: threshold.rejectBelow,
    method: 'mobilenet_max_cosine_demo',
    classifierMethod: DEMO_CLASSIFIER_METHOD,
    referenceVersion: manifest.manifest_version,
    thresholdVersion: threshold.thresholdVersion,
    calibrationStatus: threshold.calibrationStatus,
    comparisonMethod: threshold.comparisonMethod,
    inferenceMs: feature.inferenceMs,
    inferenceDetailMs: feature.inferenceMs,
    similarityMs,
    referenceCount: comparison.referenceCount,
    bestReference: comparison.bestReference,
    scoreDetails: {
      singleCosine: comparison.singleCosine,
      maxCosine: comparison.maxCosine,
      topKMeanCosine: comparison.topKMeanCosine,
      ...(fullSuitEvidence ? {
        fullSuitEvidence: {
          rawMaxCosineStatus: fullSuitEvidence.rawStatus,
          consensusAvailable: fullSuitEvidence.consensusAvailable,
          rule: 'PASS requires Max Cosine and existing Top-K Mean both to meet the existing FullSuit threshold; otherwise UNKNOWN when Max alone would pass.',
        },
      } : {}),
      ...(regionId === 'rightFoot' ? {
        decisionBand: {
          passAtOrAbove: threshold.threshold,
          ngBelow: threshold.rejectBelow,
          between: 'UNKNOWN',
        },
      } : {}),
    },
    ...(footPatchAnomaly ? {
      footPatchAnomaly: {
        ...footPatchAnomaly,
        appliedToDecision: false,
        calibrationStatus: 'uncalibrated_demo_diagnostic_only',
        bankSource: 'vendor_pass_foot.patchbank.json',
        footPatchFeatureExtractionMs: feature.handFeatureExtractionMs,
      },
    } : {}),
    reason: status === 'PASS' ? '' : status === 'UNKNOWN' && fullSuitEvidence?.rawStatus === 'PASS'
      ? `FullSuit Max Cosine ${comparison.score.toFixed(3)} 通過，但 Top-K Mean ${Number.isFinite(comparison.topKMeanCosine) ? comparison.topKMeanCosine.toFixed(3) : '不可用'} 未能支持同一門檻，無法確認連身衣結構。`
      : status === 'UNKNOWN'
      ? `右腳相似度 ${comparison.score.toFixed(3)} 落在已知 PASS／NG 重疊區間 ${threshold.rejectBelow.toFixed(2)}–${threshold.threshold.toFixed(2)}，保留 UNKNOWN。`
      : `MobileNet Max Cosine ${comparison.score.toFixed(3)} 低於 Demo 門檻 ${threshold.threshold.toFixed(2)}。`,
  }
}

async function hashBlob(blob) {
  if (!(blob instanceof Blob) || !globalThis.crypto?.subtle) return null
  try {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}
