import { runInspectionDecision } from './ai/inspectionDecisionService.js'
import { evaluateDemoScore, evaluateFullSuitEvidence, getDemoThresholdConfig, DEMO_THRESHOLD_VERSION } from '../config/demoThresholds.js'
import { compareEmbeddingToDemoReferences, loadPackagedDemoRegionFeatures, loadPackagedFootPatchBank } from './ai/referenceSimilarityService.js'
import { compareFootPatchFeatures, inferMobileNetEmbeddingFromImage } from './ai/mobilenetFeatureService.js'
import { getNgTestImage, getPassTestImage } from './imageSourceService.js'
import { FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT, FOOT_DECISION_METHOD_HYBRID_EXPERIMENT, FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT, FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT, FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, getFootDecisionMethod } from '../config/footDecisionMethod.js'
import { classifyFootwearEmbedding } from './ai/footwearClassifierService.js'
import { analyzeFootwearHybrid, fuseFootwearHybridEvidence } from './ai/footwearHybridAnalysis.js'
import { detectPpeShoes, associateSafetyShoesToFeet, YOLO_PPE_CLASSES, YOLO_PPE_MODEL_VERSION, YOLO_PPE_MODEL_SHA256, YOLO_PPE_SHOE_CLASS_ID, YOLO_PPE_CONFIG } from './ai/yoloPpeDetectionService.js'
import { detectCleanroomShoes, detectCleanroomShoesV3, classifyCleanroomShoeV3Foot, CLEANROOM_SHOE_YOLO_CLASSES, CLEANROOM_SHOE_YOLO_VERSION, CLEANROOM_SHOE_YOLO_SHA256, CLEANROOM_SHOE_YOLO_CONFIG, CLEANROOM_SHOE_YOLO_V3_VERSION, CLEANROOM_SHOE_YOLO_V3_SHA256 } from './ai/cleanroomShoeYoloService.js'
import { getRoiPixelBounds } from './ai/roiCropService.js'
import { classifyMaskNoseCoverage } from './ai/maskNoseCoverageClassifier.js'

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
  const { sourceBlob, includeFootPatchDiagnostics = false, footwearHybrid = null, maskNoseCoverageExperiment = false, ...decisionOptions } = options
  const sourceHash = await hashBlob(sourceBlob)
  const footDecisionMethod = getFootDecisionMethod()
  const thresholds = getDemoThresholdConfig()
  let maskEmbedding = null
  const isYoloExperiment = [FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT].includes(footDecisionMethod)
  const footwearYoloPromise = isYoloExperiment
    ? ([FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT].includes(footDecisionMethod)
      ? (footDecisionMethod === FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT ? detectCleanroomShoesV3(image) : detectCleanroomShoes(image))
      : detectPpeShoes(image)).then((detection) => {
      const width = image?.naturalWidth || image?.videoWidth || image?.width
      const height = image?.naturalHeight || image?.videoHeight || image?.height
      const roiPixels = (id) => {
        const entry = roiSet?.mainRois?.find((roi) => (roi?.roi?.id || roi?.id) === id)
        const roi = entry?.roi || entry
        try { return roi ? getRoiPixelBounds(roi, width, height) : null } catch { return null }
      }
      return {
        ...detection,
        associations: associateSafetyShoesToFeet(detection.safetyShoeDetections, roiPixels('leftFoot'), roiPixels('rightFoot')),
      }
    })
    : null
  const adapters = Object.fromEntries(regionIds.map((regionId) => [regionId, (input) => classifyDemoRegion(
    regionId, input, sourceHash, includeFootPatchDiagnostics, footDecisionMethod, footwearHybrid, footwearYoloPromise,
    regionId === 'mask' && maskNoseCoverageExperiment ? (embedding) => { maskEmbedding = embedding } : null,
  )]))
  const result = await runInspectionDecision({ image, roiSet, ...decisionOptions, adapters: { ...adapters, ...decisionOptions.adapters } })
  if (maskNoseCoverageExperiment) {
    const maskRegion = result.regions?.mask
    const roiAvailable = Boolean(maskRegion?.roiIds?.length && maskRegion?.cropMetrics?.widthPx >= 8 && maskRegion?.cropMetrics?.heightPx >= 8)
    const maskRoi = roiSet?.subRois?.mask?.roi || null
    let maskPixelBounds = null
    try {
      const imageWidth = image?.naturalWidth || image?.videoWidth || image?.width
      const imageHeight = image?.naturalHeight || image?.videoHeight || image?.height
      if (maskRoi && imageWidth > 0 && imageHeight > 0) maskPixelBounds = getRoiPixelBounds(maskRoi, imageWidth, imageHeight)
    } catch { /* preserve the normalized ROI when pixel conversion is unavailable */ }
    const noseCoverage = maskEmbedding
      ? await classifyMaskNoseCoverage(maskEmbedding, { roiAvailable, cropMetrics: maskRegion?.cropMetrics || null })
      : { status: 'UNKNOWN', scope: 'nose_coverage_only', implementationStatus: 'EXPERIMENT_ONLY', modelVersion: 'mask-nose-coverage-lr-poc-v2', score: null, logit: null, rejectBand: null, roi: maskRegion?.cropMetrics || null, inferenceMs: 0, reasonCode: 'mask_embedding_unavailable', reason: maskRegion?.reason || '無法取得口罩 ROI 的 MobileNet 特徵。' }
    noseCoverage.roiBounds = { normalized: maskRoi, pixels: maskPixelBounds }
    maskRegion.analysisEvidence = {
      ...(maskRegion.analysisEvidence || {}),
      noseCoverageClassifier: noseCoverage,
    }
    result.timings.maskNoseClassifierMs = noseCoverage.inferenceMs
  }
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

async function classifyDemoRegion(regionId, { image, pixelBounds, sourceSize, cropMetrics }, sourceHashToExclude = null, includeFootPatchDiagnostics = false, footDecisionMethod = 'cosine', footwearHybrid = null, footwearYoloPromise = null, featureEmbeddingSink = null) {
  const thresholds = getDemoThresholdConfig()
  const threshold = thresholds[regionId]
  if (!threshold) return { status: 'UNKNOWN', reason: `缺少 ${regionId} 的 Demo 門檻設定。` }

  let feature = null
  if (regionId === 'mask' && typeof featureEmbeddingSink === 'function') {
    try {
      feature = await inferMobileNetEmbeddingFromImage(image)
      featureEmbeddingSink(feature.embedding)
    } catch {
      // The baseline adapter below retains its own existing error handling.
    }
  }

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
  feature = feature || await inferMobileNetEmbeddingFromImage(image, {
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

  if (isFoot && footDecisionMethod === FOOT_DECISION_METHOD_HYBRID_EXPERIMENT) {
    const pixelStartedAt = performance.now()
    let rgba
    try {
      rgba = image?.getContext?.('2d', { willReadFrequently: true })?.getImageData?.(0, 0, image.width, image.height)?.data
    } catch { /* unreadable pixels remain UNKNOWN in the experiment */ }
    const analysisEvidence = analyzeFootwearHybrid({
      rgba,
      width: image?.width,
      height: image?.height,
      pixelBounds,
      sourceSize,
      personMask: footwearHybrid?.personMask,
      personMaskError: footwearHybrid?.personMaskError,
      landmarks: footwearHybrid?.landmarks,
      regionId,
      cosineScore: comparison.score,
      cosineThreshold: threshold.threshold,
    })
    analysisEvidence.timings = { pixelAnalysisMs: roundMs(performance.now() - pixelStartedAt) }
    const fusionStartedAt = performance.now()
    const fusion = fuseFootwearHybridEvidence(analysisEvidence)
    analysisEvidence.timings.fusionMs = roundMs(performance.now() - fusionStartedAt)
    Object.assign(analysisEvidence, {
      experimentalVerdict: fusion.verdict,
      candidateOutcome: fusion.verdict,
      reviewRequired: fusion.reviewRequired,
      reasonCode: fusion.reasonCode,
      reason: fusion.reason,
    })
    return {
      status: fusion.verdict === 'REVIEW' ? 'UNKNOWN' : fusion.verdict,
      score: comparison.score,
      threshold: threshold.threshold,
      rejectBelow: threshold.rejectBelow,
      method: 'experimental_pose_mask_hsv_cosine_v1',
      classifierMethod: 'Pose person segmentation + HSV candidate ratio + MobileNetV3-Small Max Cosine (experimental, not calibrated)',
      thresholdVersion: threshold.thresholdVersion,
      calibrationStatus: 'uncalibrated_experimental',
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
        hybridCandidateOutcome: fusion.candidateOutcome,
        hybridExperimentalVerdict: fusion.verdict,
      },
      reviewRequired: fusion.reviewRequired,
      analysisEvidence,
      reason: fusion.reason,
    }
  }

  if (isFoot && [FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT].includes(footDecisionMethod)) {
    const isCleanroomShoeModel = [FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT].includes(footDecisionMethod)
    const isV3Model = footDecisionMethod === FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT
    const yoloModel = isCleanroomShoeModel
      ? { classes: CLEANROOM_SHOE_YOLO_CLASSES, version: isV3Model ? CLEANROOM_SHOE_YOLO_V3_VERSION : CLEANROOM_SHOE_YOLO_VERSION, sha256: isV3Model ? CLEANROOM_SHOE_YOLO_V3_SHA256 : CLEANROOM_SHOE_YOLO_SHA256, config: CLEANROOM_SHOE_YOLO_CONFIG, targetName: 'cleanroom_shoe' }
      : { classes: YOLO_PPE_CLASSES, version: YOLO_PPE_MODEL_VERSION, sha256: YOLO_PPE_MODEL_SHA256, config: YOLO_PPE_CONFIG, targetName: 'safety_shoe' }
    const yolo = footwearYoloPromise ? await footwearYoloPromise : { available: false, detections: [], safetyShoeDetections: [], error: '未啟動 YOLO 鞋類推論。' }
    const detection = yolo.associations?.[regionId]?.[0] || null
    let hsvEvidence = null
    try {
      const rgba = image?.getContext?.('2d', { willReadFrequently: true })?.getImageData?.(0, 0, image.width, image.height)?.data
      hsvEvidence = analyzeFootwearHybrid({
        rgba, width: image?.width, height: image?.height, pixelBounds, sourceSize,
        personMask: footwearHybrid?.personMask,
        personMaskError: footwearHybrid?.personMaskError,
        landmarks: footwearHybrid?.landmarks,
        regionId, cosineScore: comparison.score, cosineThreshold: threshold.threshold,
      })
    } catch { /* comparison evidence remains unavailable; YOLO status stays REVIEW */ }
    const experimentalStatus = isV3Model
      ? classifyCleanroomShoeV3Foot({ available: yolo.available, detection, pixelBounds })
      : 'UNKNOWN'
    const reason = !yolo.available
      ? `YOLO 模型無法執行：${yolo.error || '未知錯誤'}。`
      : isV3Model && experimentalStatus === 'UNKNOWN'
        ? '腳部 ROI 像素範圍不足或無法確認，v3 不輸出候選 PASS／NG。'
      : isV3Model && experimentalStatus === 'NG'
        ? '有效腳部 ROI 中未找到原廠目標鞋型；v3 實驗規則暫列 NG，漏檢風險尚未校正。'
      : isV3Model && experimentalStatus === 'PASS'
        ? '有效腳部 ROI 中偵測到原廠目標鞋型；v3 實驗候選 PASS，尚未經獨立來源驗證。'
      : detection
        ? `YOLO 偵測到 ${yoloModel.targetName}，偵測類別不代表已符合原廠無塵鞋標準；保留 REVIEW。`
        : `未偵測到可關聯至此腳部 ROI 的 ${yoloModel.targetName}；不據此判 NG，保留 REVIEW。`
    return {
      status: experimentalStatus,
      score: null,
      threshold: null,
      method: isCleanroomShoeModel ? 'cleanroom_shoe_yolo_experiment' : 'teacher_yolo_ppe_shoe_experiment',
      classifierMethod: isV3Model ? `${yoloModel.version} exact-target shoe detector (experimental, uncalibrated)` : `${yoloModel.version} YOLOv8n shoe detection only; compliance not inferred`,
      thresholdVersion: yoloModel.version,
      calibrationStatus: 'unverified_detection_only',
      comparisonMethod: isCleanroomShoeModel ? 'yolov8n_cleanroom_shoe_detection' : 'yolov8n_ppe_sixclass_detection',
      inferenceMs: feature.inferenceMs,
      inferenceDetailMs: feature.inferenceMs,
      similarityMs,
      referenceCount: comparison.referenceCount,
      bestReference: comparison.bestReference,
      scoreDetails: {
        mobileNetMaxCosine: comparison.maxCosine,
        mobileNetSingleCosine: comparison.singleCosine,
        hsvPersonForegroundRatio: hsvEvidence?.personForegroundRatio ?? null,
        hsvWhiteRatioWithinPerson: hsvEvidence?.whiteRatioWithinPerson ?? null,
        yoloTargetClassName: yoloModel.targetName,
        yoloTargetConfidence: detection?.confidence ?? null,
        yoloSafetyShoeConfidence: detection?.confidence ?? null,
      },
      reviewRequired: experimentalStatus === 'UNKNOWN',
      analysisEvidence: {
        experiment: isCleanroomShoeModel ? (isV3Model ? 'cleanroom_shoe_yolo_poc_v3_detection' : 'cleanroom_shoe_yolo_poc_v2_detection') : 'teacher_ppe_six_yolo_shoe_detection_v1',
        decisionUsage: isV3Model ? 'uncalibrated_experimental_exact_target_classifier; associated target detection=PASS, no target in valid foot ROI=NG, invalid ROI/model=REVIEW; not a formal gate' : 'detection_and_comparison_only; never maps detection to compliance PASS or NG',
        model: {
          version: yolo.modelVersion || yoloModel.version,
          sha256: yolo.modelSha256 || yoloModel.sha256,
          available: yolo.available,
          inputName: yolo.inputName || null,
          inputShape: yolo.inputShape || [1, 3, yoloModel.config.inputSize, yoloModel.config.inputSize],
          outputName: yolo.outputName || null,
          outputShape: yolo.outputShape || null,
          classNames: yolo.classNames || yoloModel.classes,
          targetClassId: yolo.targetClassId ?? YOLO_PPE_SHOE_CLASS_ID,
          targetClassName: yoloModel.targetName,
        },
        detector: {
          confidenceThreshold: yolo.confidenceThreshold ?? yoloModel.config.confidenceThreshold,
          nmsIouThreshold: yolo.nmsIouThreshold ?? yoloModel.config.nmsIouThreshold,
          detections: yolo.detections || [],
          targetDetections: yolo.targetDetections || yolo.safetyShoeDetections || [],
          associatedDetection: detection,
          poseFootRoi: pixelBounds,
          association: detection?.association || null,
          roiQuality: {
            status: 'usable_crop',
            cropMetrics: cropMetrics || null,
            minimumDimensionPx: 8,
            note: 'The adapter runs after ROI validity and minimum pixel-size checks; crop quality does not prove the shoe is fully visible.',
          },
          preprocessMs: yolo.preprocessMs ?? null,
          inferenceMs: yolo.inferenceMs ?? null,
          totalMs: yolo.totalMs ?? null,
          letterbox: yolo.letterbox || null,
          error: yolo.error || null,
        },
        comparison: {
          mobileNetModel: 'MobileNetV3-Small 576-D',
          mobileNetMaxCosine: comparison.maxCosine,
          mobileNetCosineThreshold: threshold.threshold,
          mobileNetBestReference: comparison.bestReference,
          hsvEvidence,
          appliedToDecision: false,
        },
        verdict: experimentalStatus === 'UNKNOWN' ? 'REVIEW' : experimentalStatus,
        reasonCode: !yolo.available ? 'yolo_model_unavailable' : isV3Model && experimentalStatus === 'UNKNOWN' ? 'foot_roi_unusable' : isV3Model ? (detection ? 'target_shoe_detected_experimental_pass' : 'target_shoe_not_detected_experimental_ng') : detection ? 'shoe_detected_compliance_unverified' : 'target_shoe_not_detected_review',
        reason,
      },
      reason,
    }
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
