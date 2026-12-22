import { runInspectionDecision } from './ai/inspectionDecisionService.js'
import { evaluateDemoScore, evaluateFullSuitEvidence, getDemoThresholdConfig, DEMO_THRESHOLD_VERSION } from '../config/demoThresholds.js'
import { compareEmbeddingToDemoReferences, loadPackagedDemoRegionFeatures, loadPackagedFootPatchBank } from './ai/referenceSimilarityService.js'
import { compareFootPatchFeatures, inferMobileNetEmbeddingFromImage } from './ai/mobilenetFeatureService.js'
import { getNgTestImage, getPassTestImage } from './imageSourceService.js'
import { FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT, FOOT_DECISION_METHOD_HYBRID_EXPERIMENT, FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT, FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT, FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER, FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, getFootDecisionMethod } from '../config/footDecisionMethod.js'
import { classifyFootwearEmbedding } from './ai/footwearClassifierService.js'
import { analyzeFootwearHybrid, fuseFootwearHybridEvidence } from './ai/footwearHybridAnalysis.js'
import { detectPpeShoes, associateSafetyShoesToFeet, YOLO_PPE_CLASSES, YOLO_PPE_MODEL_VERSION, YOLO_PPE_MODEL_SHA256, YOLO_PPE_SHOE_CLASS_ID, YOLO_PPE_CONFIG } from './ai/yoloPpeDetectionService.js'
import { detectCleanroomShoes, detectCleanroomShoesV3, classifyCleanroomShoeV3Foot, mapFootCropDetectionToSource, expandFootRoi, detectionCenterInRoi, CLEANROOM_SHOE_YOLO_CLASSES, CLEANROOM_SHOE_YOLO_VERSION, CLEANROOM_SHOE_YOLO_SHA256, CLEANROOM_SHOE_YOLO_CONFIG, CLEANROOM_SHOE_YOLO_V3_VERSION, CLEANROOM_SHOE_YOLO_V3_SHA256 } from './ai/cleanroomShoeYoloService.js'
import { cropRoiImage, getRoiPixelBounds } from './ai/roiCropService.js'
import { classifyMaskMouthCoverageRoi } from './ai/maskNoseCoverageClassifier.js'
import { classifyHeadwearRoi } from './ai/headwearClassifierService.js'
import { classifyGloveRoi } from './ai/gloveClassifierService.js'
import { detectYolo11nHands, replaceHandRoisWithYoloDetections, YOLO11N_HAND_LOCALIZER_VERSION } from './ai/yolo11nHandLocalizationService.js'
import { classifyFootwearRoiImage } from './ai/footwearRoiClassifierService.js'
import { FOOTWEAR_ROI_NG_THRESHOLD, FOOTWEAR_ROI_PASS_THRESHOLD } from './ai/footwearRoiClassifierMath.js'
import { classifyCleanroomGarmentRoi } from './ai/cleanroomGarmentClassifierService.js'
import { classifyCurrentPptRegion, evaluateTeacherRegions } from './ai/teacherRegionEvaluationService.js'
import { evaluateGarmentParts } from './ai/garmentPartsPreviewService.js'
import { addDetectedFootRois, needsFootRecovery, recoverPoseFeet, recoverShoePixels, lowerLegSearch } from './ai/footRoiFallbackService.js'

const itemKeys = ['hood', 'mask', 'suit', 'gloves', 'shoes']
const regionIds = ['hood', 'mask', 'fullSuit', 'upperGarment', 'lowerGarment', 'collar', 'leftSleeve', 'rightSleeve', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']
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

export async function loadInspectionPreviews(image, roiSet, landmarks) {
  const [teacherRegionEvaluation, garmentPartsPreview] = await Promise.all([
    evaluateTeacherRegions(image, roiSet, landmarks),
    evaluateGarmentParts(image, landmarks),
  ])
  return { teacherRegionEvaluation, garmentPartsPreview }
}

export async function runInspection(image, roiSet, options = {}) {
  const { sourceBlob, includeFootPatchDiagnostics = false, footwearHybrid = null, deferPreviews = false, ...decisionOptions } = options
  const sourceHash = await hashBlob(sourceBlob)
  const footDecisionMethod = getFootDecisionMethod()
  const thresholds = getDemoThresholdConfig()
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
  const gloveYoloPromise = footDecisionMethod === FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT
    ? footwearYoloPromise || detectPpeShoes(image)
    : detectPpeShoes(image)
  const handRoiDetectionPromise = detectYolo11nHands(image)
  let effectiveRoiSet = roiSet
  const points = decisionOptions.landmarks || footwearHybrid?.landmarks
  let handRoiLocalization = {
    modelVersion: YOLO11N_HAND_LOCALIZER_VERSION,
    available: false,
    directRoiIds: [],
    poseFallbackRoiIds: ['leftHand', 'rightHand'].filter((id) => {
      const roi = roiSet?.mainRois?.find((entry) => entry.id === id)
      return Boolean(roi?.quality?.valid)
    }),
    reasonCode: 'hand_model_not_ready',
    inferenceMs: null,
    error: null,
  }
  try {
    const handDetection = await handRoiDetectionPromise
    const localized = replaceHandRoisWithYoloDetections(roiSet, handDetection, points, handDetection.sourceSize)
    effectiveRoiSet = localized.roiSet || effectiveRoiSet
    handRoiLocalization = {
      modelVersion: handDetection.modelVersion || YOLO11N_HAND_LOCALIZER_VERSION,
      available: Boolean(handDetection.available),
      directRoiIds: localized.directRoiIds,
      poseFallbackRoiIds: localized.poseFallbackRoiIds,
      reasonCode: localized.reasonCode,
      inferenceMs: handDetection.inferenceMs ?? null,
      error: handDetection.error || null,
    }
  } catch (error) {
    handRoiLocalization = { ...handRoiLocalization, reasonCode: 'hand_localization_failed_pose_fallback', error: error?.message || String(error) }
  }
  if (points && needsFootRecovery(roiSet)) {
    const width = image?.naturalWidth || image?.videoWidth || image?.width
    const height = image?.naturalHeight || image?.videoHeight || image?.height
    effectiveRoiSet = recoverPoseFeet(effectiveRoiSet, points, width, height)
    if (needsFootRecovery(effectiveRoiSet)) {
      try { effectiveRoiSet = recoverShoePixels(effectiveRoiSet, points, image, width, height) }
      catch { /* Canvas may be unavailable. Continue with the detector. */ }
    }
    try {
      if (needsFootRecovery(effectiveRoiSet)) {
        const detection = await gloveYoloPromise.catch(() => null)
        effectiveRoiSet = addDetectedFootRois(effectiveRoiSet, points,
          detection?.safetyShoeDetections?.filter(d => d.classId === YOLO_PPE_SHOE_CLASS_ID), width, height)
      }
      const search = needsFootRecovery(effectiveRoiSet) && lowerLegSearch(points, width, height)
      if (search) {
        const crop = cropRoiImage(image, search)
        const detected = await detectCleanroomShoesV3(crop.image)
        const mapped = (detected.targetDetections || []).map(d => mapFootCropDetectionToSource(d, crop.pixelBounds))
          .filter(Boolean).map(d => ({ ...d, context: true }))
        effectiveRoiSet = addDetectedFootRois(effectiveRoiSet, points, mapped, width, height)
      }
    } catch { /* Keep unavailable feet for review when detection fails. */ }
  }
  const adapters = Object.fromEntries(regionIds.map((regionId) => [regionId, ['hood', 'mask'].includes(regionId) ? (input) => classifyCurrentPptRegion(regionId, input.image, input.sourceImage, input.roi, decisionOptions.landmarks || footwearHybrid?.landmarks, effectiveRoiSet?.displaySubRois?.[regionId]?.displayRoi)
      : ['fullSuit', 'upperGarment', 'lowerGarment', 'collar', 'leftSleeve', 'rightSleeve'].includes(regionId) ? (input) => classifyCleanroomGarmentRoi(input.image, regionId, input.pixelBounds)
      : regionId === 'leftHand' || regionId === 'rightHand' ? (input) => classifyGloveRoi({
        ...input, roiSet: effectiveRoiSet, landmarks: decisionOptions.landmarks || footwearHybrid?.landmarks, detectionPromise: gloveYoloPromise,
      })
      : (input) => classifyDemoRegion(regionId, input, sourceHash, includeFootPatchDiagnostics, footDecisionMethod, footwearHybrid, footwearYoloPromise)]))
  const result = await runInspectionDecision({ image, ...decisionOptions, roiSet: effectiveRoiSet, landmarks: decisionOptions.landmarks || footwearHybrid?.landmarks, adapters: { ...adapters, ...decisionOptions.adapters } })
  result.timings.maskNoseClassifierMs = result.regions?.mask?.inferenceDetailMs ?? 0
  for (const regionId of regionIds) {
    const region = result.regions?.[regionId]
    const config = thresholds[regionId]
    if (regionId === 'mask' || regionId === 'hood' || regionId === 'leftHand' || regionId === 'rightHand' || !region || !config || Number.isFinite(region.threshold)) continue
    region.threshold = config.threshold
    region.thresholdVersion = config.thresholdVersion
    region.calibrationStatus = config.calibrationStatus
    region.comparisonMethod = config.comparisonMethod
    region.classifierMethod = DEMO_CLASSIFIER_METHOD
    if (region.method === 'not_implemented') region.method = 'mobilenet_max_cosine_demo'
  }
  return {
    ...result,
    recoveredRoiSet: effectiveRoiSet !== roiSet ? effectiveRoiSet : null,
    handRoiLocalization,
    ...(deferPreviews ? {} : await loadInspectionPreviews(image, effectiveRoiSet, points)),
    footDecisionMethod,
    decisionMode: 'demo',
    classifierMethod: footDecisionMethod === FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER
      ? `${DEMO_CLASSIFIER_METHOD}; shoes: Pose ROI ResNet18 direct classifier; mask: current PPT MobileNetV3 linear classifier`
      : `${DEMO_CLASSIFIER_METHOD}; mask: current PPT MobileNetV3 linear classifier`,
    thresholdVersion: DEMO_THRESHOLD_VERSION,
    referenceVersion: DEMO_REFERENCE_VERSION,
    thresholds: Object.fromEntries(Object.entries(thresholds).map(([id, config]) => [id, id === 'mask' ? {
      threshold: result.regions?.mask?.threshold ?? null,
      rejectBelow: result.regions?.mask?.rejectBelow ?? null,
      thresholdVersion: result.regions?.mask?.thresholdVersion || null,
      calibrationStatus: result.regions?.mask?.calibrationStatus || null,
      comparisonMethod: result.regions?.mask?.comparisonMethod || 'mask_presence_and_mouth_coverage',
    } : id === 'hood' ? {
      threshold: null,
      calibrationStatus: 'evidence_model_pending',
      comparisonMethod: 'headwear_type_and_hair_exposure',
      rejectBelow: null,
    } : ['leftFoot', 'rightFoot'].includes(id) && footDecisionMethod === FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER ? {
      threshold: result.regions?.[id]?.threshold ?? FOOTWEAR_ROI_PASS_THRESHOLD,
      rejectBelow: result.regions?.[id]?.rejectBelow ?? FOOTWEAR_ROI_NG_THRESHOLD,
      calibrationStatus: result.regions?.[id]?.calibrationStatus || 'limited_data_binary_ng_fallback',
      comparisonMethod: 'supervised_foot_roi_classification',
    } : {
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

async function classifyDemoRegion(regionId, { image, sourceImage, roi, pixelBounds, sourceSize, cropMetrics }, sourceHashToExclude = null, includeFootPatchDiagnostics = false, footDecisionMethod = 'cosine', footwearHybrid = null, footwearYoloPromise = null) {
  const isFoot = regionId === 'leftFoot' || regionId === 'rightFoot'
  if (isFoot && footDecisionMethod === FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER) {
    return classifyFootwearRoiImage(image, pixelBounds)
  }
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
    let detection = yolo.associations?.[regionId]?.[0] || null
    let roiFallback = null
    let contextualCrop = null
    if (isV3Model && !detection && yolo.available && pixelBounds?.width >= 8 && pixelBounds?.height >= 8) {
      const expandedRoi = expandFootRoi(roi)
      contextualCrop = expandedRoi && sourceImage ? cropRoiImage(sourceImage, expandedRoi) : null
      roiFallback = contextualCrop
        ? await detectCleanroomShoesV3(contextualCrop.image)
        : { available: false, targetDetections: [], error: '無法建立腳部近景裁切。' }
      const mappedDetection = (roiFallback.targetDetections || [])
        .map((candidate) => mapFootCropDetectionToSource(candidate, contextualCrop.pixelBounds))
        .find((candidate) => detectionCenterInRoi(candidate, pixelBounds))
      if (mappedDetection) detection = { ...mappedDetection, association: { method: 'per_foot_context_roi_fallback' } }
    }
    let roiClassifier = null
    if (isV3Model && yolo.available) {
      try { roiClassifier = await classifyFootwearEmbedding(feature.embedding, pixelBounds, 'v2') } catch { /* keep the YOLO result and request review if it missed */ }
    }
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
      ? classifyCleanroomShoeV3Foot({ available: yolo.available, detection, roiClassifier, pixelBounds })
      : 'UNKNOWN'
    const usableShoeRoi = pixelBounds?.width >= 8 && pixelBounds?.height >= 8
    const reason = !yolo.available
      ? `YOLO 模型無法執行：${yolo.error || '未知錯誤'}。`
      : isV3Model && experimentalStatus === 'UNKNOWN'
        ? !usableShoeRoi
          ? '腳部 ROI 像素範圍不足或無法確認，v3 不輸出候選 PASS／NG。'
          : `YOLO 未找到鞋框，MobileNet 腳部 ROI 信心 ${Number.isFinite(roiClassifier?.passProbability) ? roiClassifier.passProbability.toFixed(3) : '無法取得'} 未達 PASS 門檻，請人工確認。`
      : isV3Model && experimentalStatus === 'PASS'
        ? detection
          ? '有效腳部 ROI 中由 YOLO 找到原廠目標鞋型；列為候選通過，仍需留意模型尚未完成獨立來源驗證。'
          : `YOLO 未找到鞋框；MobileNet 腳部 ROI 信心 ${roiClassifier.passProbability.toFixed(3)} 達 PASS 門檻，列為候選通過。`
      : detection
        ? `YOLO 偵測到 ${yoloModel.targetName}，偵測類別不代表已符合原廠無塵鞋標準；保留 REVIEW。`
        : `未偵測到可關聯至此腳部 ROI 的 ${yoloModel.targetName}；不據此判 NG，保留 REVIEW。`
    return {
      status: experimentalStatus,
      score: null,
      threshold: null,
      method: isCleanroomShoeModel ? 'cleanroom_shoe_yolo_experiment' : 'teacher_yolo_ppe_shoe_experiment',
      classifierMethod: isV3Model ? `${yoloModel.version} YOLO + MobileNetV3 ROI backup (experimental, uncalibrated)` : `${yoloModel.version} YOLOv8n shoe detection only; compliance not inferred`,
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
        mobileNetRoiPassProbability: roiClassifier?.passProbability ?? null,
        mobileNetRoiPassThreshold: roiClassifier?.confidenceBand?.passAtOrAbove ?? null,
        mobileNetRoiStatus: roiClassifier?.status || null,
      },
      reviewRequired: experimentalStatus === 'UNKNOWN',
      analysisEvidence: {
        experiment: isCleanroomShoeModel ? (isV3Model ? 'cleanroom_shoe_yolo_poc_v3_detection' : 'cleanroom_shoe_yolo_poc_v2_detection') : 'teacher_ppe_six_yolo_shoe_detection_v1',
        decisionUsage: isV3Model ? 'uncalibrated_experimental_fusion; associated target detection or high-confidence MobileNet Pose foot-ROI PASS=candidate PASS; low-confidence/missed shoe=REVIEW, never NG' : 'detection_and_comparison_only; never maps detection to compliance PASS or NG',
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
          roiFallback: roiFallback ? {
            attempted: true,
            available: roiFallback.available,
            detections: roiFallback.targetDetections || [],
            cropPixelBounds: contextualCrop?.pixelBounds || null,
            confidenceThreshold: roiFallback.confidenceThreshold ?? yoloModel.config.confidenceThreshold,
            inferenceMs: roiFallback.inferenceMs ?? null,
            reasonCode: roiFallback.reasonCode || null,
          } : { attempted: false, reasonCode: yolo.associations?.[regionId]?.length ? 'full_image_detection_associated' : 'not_needed' },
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
          poseFootRoiClassifier: roiClassifier ? {
            modelVersion: roiClassifier.modelVersion,
            status: roiClassifier.status,
            passProbability: roiClassifier.passProbability,
            confidenceBand: roiClassifier.confidenceBand,
            appliedToDecision: !detection && roiClassifier.status === 'PASS',
          } : null,
          hsvEvidence,
          appliedToDecision: false,
        },
        verdict: experimentalStatus === 'UNKNOWN' ? 'REVIEW' : experimentalStatus,
        reasonCode: !yolo.available ? 'yolo_model_unavailable' : isV3Model && experimentalStatus === 'UNKNOWN' ? (usableShoeRoi ? 'target_shoe_not_detected_review' : 'foot_roi_unusable') : isV3Model ? 'target_shoe_detected_experimental_pass' : detection ? 'shoe_detected_compliance_unverified' : 'target_shoe_not_detected_review',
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
