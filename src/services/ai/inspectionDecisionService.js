import { cropRoiImage } from './roiCropService.js'

const DECISION_STATUSES = new Set(['PASS', 'NG', 'UNKNOWN'])
const REGION_IDS = Object.freeze(['hood', 'mask', 'fullSuit', 'upperGarment', 'lowerGarment', 'collar', 'leftSleeve', 'rightSleeve', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'])

const ITEM_REGION_IDS = Object.freeze({
  hood: ['hood'],
  mask: ['mask'],
  suit: ['fullSuit', 'collar', 'leftSleeve', 'rightSleeve'],
  gloves: ['leftHand', 'rightHand'],
  shoes: ['leftFoot', 'rightFoot'],
})

export const MANUAL_SIMULATION_STATUSES = Object.freeze({
  hood: 'UNKNOWN',
  mask: 'UNKNOWN',
  fullSuit: 'UNKNOWN',
  upperGarment: 'UNKNOWN',
  lowerGarment: 'UNKNOWN',
  collar: 'UNKNOWN',
  leftSleeve: 'UNKNOWN',
  rightSleeve: 'UNKNOWN',
  zipper: 'UNKNOWN',
  leftHand: 'UNKNOWN',
  rightHand: 'UNKNOWN',
  leftFoot: 'UNKNOWN',
  rightFoot: 'UNKNOWN',
})

export function createDecision({
  status = 'UNKNOWN',
  score = null,
  threshold = null,
  previousThreshold = null,
  rejectBelow = null,
  method = 'not_implemented',
  thresholdVersion = '',
  calibrationStatus = '',
  comparisonMethod = '',
  classifierMethod = '',
  referenceCount = null,
  bestReference = null,
  scoreDetails = null,
  inferenceDetailMs = null,
  similarityMs = null,
  cropMetrics = null,
  footPatchAnomaly = null,
  analysisEvidence = null,
  garmentType = 'UNKNOWN',
  garmentTypeScore = null,
  reviewRequired = false,
  reason = '',
  roiIds = [],
  inferenceMs = 0,
  cropMs = 0,
} = {}) {
  const safeStatus = DECISION_STATUSES.has(status) ? status : 'UNKNOWN'
  return {
    status: safeStatus,
    score: Number.isFinite(score) ? score : null,
    method: String(method || 'not_implemented'),
    threshold: Number.isFinite(threshold) ? threshold : null,
    previousThreshold: Number.isFinite(previousThreshold) ? previousThreshold : null,
    rejectBelow: Number.isFinite(rejectBelow) ? rejectBelow : null,
    thresholdVersion: String(thresholdVersion || ''),
    calibrationStatus: String(calibrationStatus || ''),
    comparisonMethod: String(comparisonMethod || ''),
    classifierMethod: String(classifierMethod || ''),
    referenceCount: Number.isFinite(referenceCount) ? referenceCount : null,
    bestReference,
    scoreDetails,
    inferenceDetailMs: Number.isFinite(inferenceDetailMs) ? inferenceDetailMs : null,
    similarityMs: Number.isFinite(similarityMs) ? similarityMs : null,
    cropMetrics,
    footPatchAnomaly,
    analysisEvidence,
    garmentType: ['ONE_PIECE', 'TWO_PIECE'].includes(garmentType) ? garmentType : 'UNKNOWN',
    garmentTypeScore: Number.isFinite(garmentTypeScore) ? garmentTypeScore : null,
    reviewRequired: Boolean(reviewRequired),
    reason: safeStatus === 'UNKNOWN' ? String(reason || '目前無法可靠判定。') : String(reason || ''),
    roiIds: Array.isArray(roiIds) ? roiIds.map(String) : [],
    inferenceMs: Number.isFinite(inferenceMs) && inferenceMs >= 0 ? inferenceMs : 0,
    cropMs: Number.isFinite(cropMs) && cropMs >= 0 ? cropMs : 0,
    passed: safeStatus === 'PASS' ? true : safeStatus === 'NG' ? false : undefined,
  }
}

export function applyInspectionRuleEngine(items) {
  const statuses = Object.values(items || {}).map((item) => item?.status)
  let status = 'UNKNOWN'
  if (statuses.includes('NG')) status = 'NG'
  else if (statuses.length === 5 && statuses.every((value) => value === 'PASS')) status = 'PASS'

  const reason = status === 'NG'
    ? Object.values(items).filter((item) => item.status === 'NG').map((item) => item.reason).filter(Boolean).join('；') || '至少一項已確認未通過。'
    : status === 'UNKNOWN'
      ? '尚有項目無法可靠判定，請勿視為通過。'
      : ''
  return { status, reason }
}

export function applyPostureNgToInspectionDecision(result, reason) {
  if (!result?.items?.gloves || !result?.regions) return result
  const gloveReason = `雙手交叉，不符合檢查姿勢；手套項目判 NG。${reason ? ` ${reason}` : ''}`
  const regions = { ...result.regions }
  for (const id of ['leftHand', 'rightHand']) {
    regions[id] = { ...regions[id], status: 'NG', reason: gloveReason, method: 'pose_posture_rule' }
  }
  const items = {
    ...result.items,
    gloves: {
      ...result.items.gloves,
      status: 'NG',
      passed: false,
      reason: gloveReason,
      regions: { ...result.items.gloves.regions, leftHand: regions.leftHand, rightHand: regions.rightHand },
    },
  }
  const overall = applyInspectionRuleEngine(items)
  return {
    ...result,
    items,
    regions,
    status: overall.status,
    overallStatus: overall.status,
    overallReason: overall.reason,
    passed: false,
    ngReason: overall.reason,
    postureRule: { status: 'NG', reason: gloveReason },
  }
}

export async function analyzeHood({ image, roiSet, adapters = {}, cropper = cropRoiImage } = {}) {
  return runRegionAdapter('hood', image, roiSet?.subRois?.hood, adapters, cropper)
}

export async function analyzeMask({ image, roiSet, adapters = {}, cropper = cropRoiImage } = {}) {
  return runRegionAdapter('mask', image, roiSet?.subRois?.mask, adapters, cropper)
}

export async function analyzeSuit({ image, roiSet, adapters = {}, cropper = cropRoiImage } = {}) {
  const [fullSuit, collar] = await Promise.all([
    runRegionAdapter('fullSuit', image, roiSet?.subRois?.fullSuit, adapters, cropper),
    runRegionAdapter('collar', image, roiSet?.subRois?.collar, adapters, cropper),
  ])
  const leftSleeve = createDecision({ status: 'PASS', method: 'not_applicable', reason: '左袖不列入無塵衣判定。', roiIds: ['leftSleeve'] })
  const rightSleeve = createDecision({ status: 'PASS', method: 'not_applicable', reason: '右袖不列入無塵衣判定。', roiIds: ['rightSleeve'] })
  const type = fullSuit.garmentType
  const upperGarment = type === 'ONE_PIECE'
    ? createDecision({ status: 'PASS', method: 'not_applicable', reason: '連身式無塵衣以整件衣身判斷。', roiIds: ['upperGarment'] })
    : await runRegionAdapter('upperGarment', image, roiSet?.subRois?.upperGarment, adapters, cropper)
  const lowerGarment = createDecision({
    status: 'PASS',
    method: 'not_applicable',
    reason: '褲子不列入無塵衣判定。',
    roiIds: ['lowerGarment'],
  })
  const garmentBodyDecisions = type === 'ONE_PIECE'
    ? [fullSuit]
    : type === 'TWO_PIECE' ? [upperGarment] : [fullSuit, upperGarment]
  const zipper = createDecision({ status: 'PASS', method: 'not_applicable', reason: '拉鍊／扣子不列入無塵衣判定。', roiIds: ['zipper'] })
  const combined = combineRelatedDecisions([...garmentBodyDecisions, collar], '無塵衣型態、衣身或領口未能全部確認通過。')
  return {
    ...combined,
    garmentType: type,
    garmentTypeScore: fullSuit.garmentTypeScore,
    regions: { fullSuit, upperGarment, lowerGarment, collar, leftSleeve, rightSleeve, zipper },
  }
}

export async function analyzeGlove({ image, roiSet, landmarks, adapters = {}, cropper = cropRoiImage } = {}) {
  const [leftHand, rightHand] = await Promise.all([
    runRegionAdapter('leftHand', image, findGloveRoi(roiSet, 'leftHand', landmarks), adapters, cropper),
    runRegionAdapter('rightHand', image, findGloveRoi(roiSet, 'rightHand', landmarks), adapters, cropper),
  ])
  return {
    ...combineRelatedDecisions([leftHand, rightHand], '左右手套未能全部確認通過。'),
    regions: { leftHand, rightHand },
  }
}

export async function analyzeShoe({ image, roiSet, adapters = {}, cropper = cropRoiImage } = {}) {
  const [leftFoot, rightFoot] = await Promise.all([
    runRegionAdapter('leftFoot', image, findMainRoi(roiSet, 'leftFoot'), adapters, cropper),
    runRegionAdapter('rightFoot', image, findMainRoi(roiSet, 'rightFoot'), adapters, cropper),
  ])
  return {
    ...combineRelatedDecisions([leftFoot, rightFoot], '左右無塵鞋未能全部確認通過。'),
    regions: { leftFoot, rightFoot },
  }
}

export async function runInspectionDecision({ image, roiSet, landmarks, adapters = {}, upstreamTimings = {}, cropper = cropRoiImage } = {}) {
  const startedAt = now()
  const [hood, mask, suit, gloves, shoes] = await Promise.all([
    analyzeHood({ image, roiSet, adapters, cropper }),
    analyzeMask({ image, roiSet, adapters, cropper }),
    analyzeSuit({ image, roiSet, adapters, cropper }),
    analyzeGlove({ image, roiSet, landmarks, adapters, cropper }),
    analyzeShoe({ image, roiSet, adapters, cropper }),
  ])
  const items = { hood, mask, suit, gloves, shoes }
  const ruleStartedAt = now()
  const overall = applyInspectionRuleEngine(items)
  const ruleEngineMs = elapsedSince(ruleStartedAt)
  const decisionMs = elapsedSince(startedAt)
  const regions = {
    hood: hood,
    mask,
    ...suit.regions,
    ...gloves.regions,
    ...shoes.regions,
  }
  const regionInferenceMs = Object.fromEntries(REGION_IDS.map((id) => [id, regions[id]?.inferenceMs ?? 0]))
  const regionCropMs = Object.fromEntries(REGION_IDS.map((id) => [id, regions[id]?.cropMs ?? 0]))

  return {
    source: 'ai',
    status: overall.status,
    overallStatus: overall.status,
    overallReason: overall.reason,
    passed: overall.status === 'PASS' ? true : overall.status === 'NG' ? false : undefined,
    items,
    regions,
    summary: overall.reason,
    ngReason: Object.values(items).filter((item) => item.status === 'NG').map((item) => item.reason).filter(Boolean).join('；') || null,
    inferenceTime: Object.values(regions).reduce((sum, region) => sum + (region?.inferenceMs || 0), 0),
    method: 'model_adapters',
    ...upstreamTimings,
    timings: {
      ...upstreamTimings,
      regionCropMs,
      regionInferenceMs,
      totalRoiCropMs: Object.values(regionCropMs).reduce((sum, value) => sum + value, 0),
      decisionMs,
      ruleEngineMs,
      endToEndMs: Number.isFinite(upstreamTimings.pipelineStartedAt)
        ? round(now() - upstreamTimings.pipelineStartedAt)
        : null,
      aiModelsConfigured: REGION_IDS.some((id) => typeof adapters[id] === 'function'),
    },
  }
}

export function createManualInspectionSimulation(regionStatuses = MANUAL_SIMULATION_STATUSES, roiSet = null) {
  const regions = Object.fromEntries(REGION_IDS.map((id) => [id, createDecision({
    status: regionStatuses[id] || 'UNKNOWN',
    method: 'manual_simulation',
    reason: regionStatuses[id] === 'NG' ? '手動模擬未通過（非 AI 判定）' : regionStatuses[id] === 'UNKNOWN' ? '手動設定為無法判定。' : '',
    roiIds: getRegionRoiIds(id, roiSet),
  })]))
  const items = Object.fromEntries(Object.entries(ITEM_REGION_IDS).map(([itemKey, regionIds]) => {
    const related = regionIds.map((id) => regions[id])
    return [itemKey, {
      ...combineRelatedDecisions(related, getManualItemReason(itemKey)),
      method: 'manual_simulation',
      regions: Object.fromEntries(regionIds.map((id) => [id, regions[id]])),
      roiIds: [...new Set(related.flatMap((decision) => decision.roiIds))],
      inferenceMs: 0,
    }]
  }))
  const overall = applyInspectionRuleEngine(items)
  return {
    source: 'manual_simulation',
    status: overall.status,
    overallStatus: overall.status,
    overallReason: overall.reason,
    passed: overall.status === 'PASS' ? true : overall.status === 'NG' ? false : undefined,
    items,
    regions,
    summary: '手動模擬結果，非 AI 判定；不會寫入正式檢查紀錄。',
    method: 'manual_simulation',
    timings: { decisionMs: 0, ruleEngineMs: 0, endToEndMs: 0, aiModelsConfigured: false },
  }
}

export function isPersistableInspectionDecision(result) {
  if (result?.source === 'manual_simulation' || result?.method === 'manual_simulation') return false
  const itemStatuses = Object.keys(ITEM_REGION_IDS).map((key) => result?.items?.[key]?.status)
  if (!itemStatuses.every((status) => ['PASS', 'NG', 'UNKNOWN'].includes(status))) return false
  const expectedOverall = itemStatuses.includes('NG')
    ? 'NG'
    : itemStatuses.every((status) => status === 'PASS') ? 'PASS' : 'UNKNOWN'
  return (result?.overallStatus || result?.status) === expectedOverall
}

async function runRegionAdapter(regionId, sourceImage, roiEntry, adapters, cropper) {
  const decision = await runRegionAdapterWithUnknown(regionId, sourceImage, roiEntry, adapters, cropper)
  if (decision.status !== 'UNKNOWN') return decision
  const reason = `${decision.reason || '辨識證據不足。'} 未達 PASS 條件，依二分規則列為 NG。`
  const analysisEvidence = decision.analysisEvidence
    ? Object.fromEntries(Object.entries(decision.analysisEvidence).map(([key, evidence]) => [key,
        evidence?.status === 'UNKNOWN' ? { ...evidence, status: 'NG', reason, reasonCode: 'binary_ng_fallback', reviewRequired: false } : evidence]))
    : decision.analysisEvidence
  return createDecision({ ...decision, status: 'NG', reviewRequired: false, reason, analysisEvidence })
}

async function runRegionAdapterWithUnknown(regionId, sourceImage, roiEntry, adapters, cropper) {
  const roi = roiEntry?.roi || roiEntry
  const roiId = roi?.id || regionId
  if (!sourceImage) return createDecision({ reason: '缺少檢查照片。', roiIds: [roiId] })
  if (!roi || roiEntry?.status === 'unavailable' || !isUsableRoi(roi)) {
    return createDecision({ reason: roiEntry?.reason || 'ROI 無法可靠建立。', roiIds: [roiId] })
  }
  const adapter = adapters?.[regionId]
  if (typeof adapter !== 'function') {
    return createDecision({ reason: '此部位尚未接入經驗證的辨識模型。', roiIds: [roiId] })
  }

  let cropMs = 0
  try {
    const cropStartedAt = now()
    const cropped = await cropper(sourceImage, roi)
    cropMs = elapsedSince(cropStartedAt)
    const cropMetrics = createCropMetrics(cropped.pixelBounds, cropped.sourceSize)
    if (!Number.isFinite(cropped?.pixelBounds?.width) || !Number.isFinite(cropped?.pixelBounds?.height)
      || cropped.pixelBounds.width < 8 || cropped.pixelBounds.height < 8) {
      return createDecision({
        reason: 'ROI 原始像素太少，無法可靠分析。',
        roiIds: [roiId],
        cropMs,
        cropMetrics,
      })
    }
    const inferenceStartedAt = now()
    const modelResult = await adapter({
      image: cropped.image,
      sourceImage,
      roi: { ...roi },
      pixelBounds: cropped.pixelBounds,
      sourceSize: cropped.sourceSize,
      cropMetrics,
      coordinateSystem: 'normalized-0-1',
      regionId,
    })
    const measuredInferenceMs = elapsedSince(inferenceStartedAt)
    if (!DECISION_STATUSES.has(modelResult?.status)) {
      return createDecision({
        reason: '辨識模型沒有回傳有效的 PASS／NG／UNKNOWN 狀態。',
        roiIds: [roiId],
        inferenceMs: measuredInferenceMs,
        cropMs,
      })
    }
    return createDecision({
      ...modelResult,
      cropMetrics,
      status: modelResult.status,
      method: modelResult.method || 'model_adapter',
      roiIds: modelResult.roiIds || [roiId],
      inferenceMs: Number.isFinite(modelResult.inferenceMs) ? modelResult.inferenceMs : measuredInferenceMs,
      cropMs,
    })
  } catch (error) {
    return createDecision({
      reason: error?.message || 'ROI 裁切或辨識模型執行失敗。',
      roiIds: [roiId],
      inferenceMs: 0,
      cropMs,
    })
  }
}

function createCropMetrics(pixelBounds, sourceSize) {
  const width = pixelBounds?.width
  const height = pixelBounds?.height
  const sourceWidth = sourceSize?.width
  const sourceHeight = sourceSize?.height
  if (![width, height, sourceWidth, sourceHeight].every((value) => Number.isFinite(value) && value > 0)) return null
  return {
    widthPx: width,
    heightPx: height,
    aspectRatio: round(width / height),
    percentOfPhotoArea: round((width * height) / (sourceWidth * sourceHeight) * 100),
  }
}

function combineRelatedDecisions(decisions, unknownReason) {
  const status = decisions.some(({ status: value }) => value === 'NG')
    ? 'NG'
    : decisions.length > 0 && decisions.every(({ status: value }) => value === 'PASS')
      ? 'PASS'
      : 'UNKNOWN'
  return createDecision({
    status,
    method: decisions.every(({ method }) => method === 'manual_simulation') ? 'manual_simulation' : 'rule_engine',
    reason: status === 'NG'
      ? decisions.filter(({ status: value }) => value === 'NG').map(({ reason }) => reason).filter(Boolean).join('；') || '有子區域已確認未通過。'
      : status === 'UNKNOWN' ? unknownReason : '',
    roiIds: [...new Set(decisions.flatMap(({ roiIds }) => roiIds))],
    inferenceMs: decisions.reduce((sum, decision) => sum + (decision.inferenceMs || 0), 0),
    cropMs: decisions.reduce((sum, decision) => sum + (decision.cropMs || 0), 0),
  })
}

function findMainRoi(roiSet, id) {
  const roi = roiSet?.mainRois?.find((entry) => entry.id === id)
  return roi
    ? { status: 'available', roi }
    : { status: 'unavailable', reason: roiSet?.unavailableReason || `缺少 ${id} ROI。` }
}

function findGloveRoi(roiSet, id, landmarks) {
  const hand = findMainRoi(roiSet, id)
  const side = id === 'leftHand' ? 'left' : 'right'
  const hasVisibleWrist = isPosePointVisible(landmarks?.[`${side}Wrist`])
  const hasVisibleFingers = ['Thumb', 'Index', 'Pinky'].some((name) => isPosePointVisible(landmarks?.[`${side}${name}`]))
  const sleeve = roiSet?.subRois?.[id === 'leftHand' ? 'leftSleeve' : 'rightSleeve']
  const sleeveUsable = sleeve?.status === 'available' && sleeve.roi?.quality?.valid
    && Number(sleeve.roi.quality.qualityScore) >= 0.25 && isUsableRoi(sleeve.roi)
  if (landmarks && sleeveUsable && !hasVisibleWrist && !hasVisibleFingers) return sleeve
  if (hand.roi?.quality?.valid && Number(hand.roi.quality.qualityScore) >= 0.25 && isUsableRoi(hand.roi)) return hand
  return sleeveUsable ? sleeve : hand
}

function isPosePointVisible(point) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.y) && Number(point.visibility) >= 0.5
}

function getRegionRoiIds(id, roiSet) {
  const subRoi = roiSet?.subRois?.[id]
  if (subRoi) return subRoi.roi ? [subRoi.roi.id] : [id]
  return roiSet?.mainRois?.some((roi) => roi.id === id) ? [id] : [id]
}

function getManualItemReason(itemKey) {
  return ({
    hood: '無塵帽未通過（手動模擬）',
    mask: '口罩未通過（手動模擬）',
    suit: '無塵衣未通過（手動模擬）',
    gloves: '手套未通過（手動模擬）',
    shoes: '無塵鞋未通過（手動模擬）',
  })[itemKey]
}

function isUsableRoi(roi) {
  return Number.isFinite(roi?.x) && Number.isFinite(roi?.y)
    && Number.isFinite(roi?.width) && Number.isFinite(roi?.height)
    && roi.x >= 0 && roi.y >= 0 && roi.width > 0 && roi.height > 0
    && roi.x + roi.width <= 1.000001 && roi.y + roi.height <= 1.000001
}

function now() {
  return globalThis.performance?.now?.() ?? Date.now()
}

function elapsedSince(startedAt) {
  return round(now() - startedAt)
}

function round(value) {
  return Math.round(value * 10) / 10
}
