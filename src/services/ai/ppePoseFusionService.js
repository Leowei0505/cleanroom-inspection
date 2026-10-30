import { applyInspectionRuleEngine } from './inspectionDecisionService.js'
import { PPE_SPATIAL_EXPERIMENT_CONFIG } from '../../config/yoloPoseExperiment.js'

const GLOVE_CLASS_ID = 0
const MASK_CLASS_ID = 4
const MATCH_EPSILON = 0.000001

export function associatePpeDetectionsToPose(detections = [], roiSet, imageWidth, imageHeight) {
  const rois = {
    leftHand: toPixelRoi(roiSet?.leftHand, imageWidth, imageHeight),
    rightHand: toPixelRoi(roiSet?.rightHand, imageWidth, imageHeight),
    mask: toPixelRoi(roiSet?.subRois?.mask?.roi, imageWidth, imageHeight),
  }
  const associations = []
  const gloves = detections.map((detection, index) => ({ detection, index }))
    .filter(({ detection }) => detection.classId === GLOVE_CLASS_ID)
  const glovePairs = gloves.flatMap(({ detection, index }) => ['leftHand', 'rightHand']
    .map((regionId) => ({ detection, detectionIndex: index, regionId, ...scoreDetectionToRoi(detection, rois[regionId]) }))
    .filter((candidate) => candidate.score > 0))
    .sort((a, b) => b.score - a.score)
  const assignedDetections = new Set()
  const assignedRegions = new Set()
  for (const candidate of glovePairs) {
    if (assignedDetections.has(candidate.detectionIndex) || assignedRegions.has(candidate.regionId)) continue
    const competing = glovePairs.find((other) => other.detectionIndex === candidate.detectionIndex
      && other.regionId !== candidate.regionId && !assignedRegions.has(other.regionId))
    if (competing && Math.abs(competing.score - candidate.score) < MATCH_EPSILON) continue
    associations.push(association(candidate, 'matched_to_pose_region'))
    assignedDetections.add(candidate.detectionIndex)
    assignedRegions.add(candidate.regionId)
  }
  gloves.forEach(({ detection, index }) => {
    if (!assignedDetections.has(index)) associations.push({ detectionIndex: index, classId: detection.classId, className: detection.className, regionId: null, score: 0, status: 'unassociated', reason: 'glove_box_outside_or_ambiguous_hand_roi' })
  })

  detections.forEach((detection, index) => {
    if (detection.classId !== MASK_CLASS_ID) return
    const match = scoreDetectionToRoi(detection, rois.mask)
    associations.push(match.score > 0
      ? association({ detection, detectionIndex: index, regionId: 'mask', ...match }, 'matched_to_pose_region')
      : { detectionIndex: index, classId: detection.classId, className: detection.className, regionId: null, score: 0, status: 'unassociated', reason: 'mask_box_outside_face_roi' })
  })
  return {
    associations,
    unassociatedDetections: detections.map((detection, index) => ({ detection, index }))
      .filter(({ detection }) => ![GLOVE_CLASS_ID, MASK_CLASS_ID].includes(detection.classId))
      .map(({ detection, index }) => ({ detectionIndex: index, classId: detection.classId, className: detection.className, status: 'diagnostic_only', reason: classReason(detection.classId) })),
    matchedRegions: Object.fromEntries(['leftHand', 'rightHand', 'mask'].map((regionId) => [
      regionId,
      associations.find((entry) => entry.regionId === regionId && entry.status === 'matched_to_pose_region') || null,
    ])),
    roiPixels: rois,
  }
}

export function comparePpePoseRoiMethods({ detections = [], personDetections = [], legacyRoiSet, poseCandidateRoiSet, landmarks, personModelAvailable = true, imageWidth, imageHeight, personMask = null } = {}) {
  const startedAt = performance.now()
  const A = associatePpeDetectionsToPose(detections, legacyRoiSet, imageWidth, imageHeight)
  const B = associatePpeDetectionsToPose(detections, poseCandidateRoiSet, imageWidth, imageHeight)
  const C = associatePpeDetectionsSpatially(detections, poseCandidateRoiSet, personDetections, landmarks, {
    personModelAvailable, imageWidth, imageHeight,
  })
  return {
    version: 'pose-ppe-spatial-comparison-v1',
    diagnosticOnly: true,
    coordinateSpace: 'oriented-source-pixels',
    imageWidth, imageHeight,
    A: { method: 'legacy_pose_roi_existing_association', ...A, foregroundRatio: measureForegroundRatios(legacyRoiSet?.mainRois, personMask, imageWidth, imageHeight) },
    B: { method: 'multipoint_pose_roi_existing_association', ...B, foregroundRatio: measureForegroundRatios(poseCandidateRoiSet?.candidateRois?.map(({ analysisBounds }) => analysisBounds).filter(Boolean), personMask, imageWidth, imageHeight) },
    C: { method: 'multipoint_roi_spatial_association', ...C, foregroundRatio: measureForegroundRatios(poseCandidateRoiSet?.candidateRois?.map(({ analysisBounds }) => analysisBounds).filter(Boolean), personMask, imageWidth, imageHeight) },
    timings: { comparisonMs: roundMs(performance.now() - startedAt) },
  }
}

export function associatePpeDetectionsSpatially(detections = [], roiSet, personDetections = [], landmarks = {}, options = {}) {
  const config = { ...PPE_SPATIAL_EXPERIMENT_CONFIG, ...options }
  const imageWidth = Number(options.imageWidth) || 0
  const imageHeight = Number(options.imageHeight) || 0
  const personUsable = options.personModelAvailable && personDetections.length === 1
  const targets = {
    leftHand: roiSet?.candidateRois?.find(({ id }) => id === 'leftHand'),
    rightHand: roiSet?.candidateRois?.find(({ id }) => id === 'rightHand'),
    mask: roiSet?.candidateRois?.find(({ id }) => id === 'mask'),
  }
  const metrics = []
  const makeMetric = (detection, detectionIndex, regionId) => {
    const candidate = targets[regionId]
    const roi = candidate?.analysisBounds
    if (!candidate?.available || !roi || !imageWidth || !imageHeight) {
      return { detectionIndex, regionId, eligible: false, score: 0, reasonCode: 'pose_roi_unavailable' }
    }
    const roiPx = toPixelRoi(roi, imageWidth, imageHeight)
    const overlap = overlapArea(detection, roiPx)
    const boxArea = Math.max(1, detection.width * detection.height)
    const roiArea = Math.max(1, roiPx.width * roiPx.height)
    const detectionContainment = overlap / boxArea
    const roiContainment = overlap / roiArea
    const centerDistance = normalizedCenterDistance(detection, roiPx)
    const poseQuality = Number(candidate.quality?.qualityScore ?? roi.quality?.qualityScore) || 0
    const personContainment = personUsable ? overlapWithPerson(detection, personDetections[0]) / boxArea : null
    const confidence = Number(detection.confidence) || 0
    const score = 0.45 * detectionContainment
      + 0.2 * roiContainment
      + 0.25 * Math.max(0, 1 - centerDistance)
      + 0.1 * confidence
    const reasonCode = !personUsable ? (options.personModelAvailable ? 'person_count_not_one' : 'person_model_unavailable')
      : poseQuality < config.minimumPoseQuality ? 'pose_quality_low'
        : personContainment < config.minimumPersonContainment ? 'outside_person_box'
          : detectionContainment < config.minimumDetectionContainment ? 'detection_not_primarily_inside_roi'
            : centerDistance > config.maximumNormalizedCenterDistance ? 'center_too_far_from_pose_region'
              : 'spatial_match_candidate'
    const eligible = reasonCode === 'spatial_match_candidate'
    const metricsEntry = {
      detectionIndex, regionId, eligible, score: roundMetric(score), confidence,
      detectionContainment: roundMetric(detectionContainment), roiContainment: roundMetric(roiContainment),
      normalizedCenterDistance: roundMetric(centerDistance), personContainment: personContainment === null ? null : roundMetric(personContainment),
      poseQuality: roundMetric(poseQuality), reasonCode,
    }
    metrics.push(metricsEntry)
    return metricsEntry
  }

  const gloves = detections.map((detection, index) => ({ detection, index }))
    .filter(({ detection }) => detection.classId === GLOVE_CLASS_ID)
  const gloveEdges = gloves.flatMap(({ detection, index }) => ['leftHand', 'rightHand']
    .map((regionId) => ({ detection, ...makeMetric(detection, index, regionId) })))
  const selectedGloves = chooseOneToOneGloves(gloveEdges, config.assignmentMargin)
  const associations = selectedGloves.matches.map(({ detection, detectionIndex, regionId, score, ...details }) => ({
    detectionIndex, classId: detection.classId, className: detection.className, regionId, score: roundMetric(score),
    status: 'matched_to_pose_region', reasonCode: 'spatially_associated', metrics: details,
  }))
  for (const { detection, index } of gloves) {
    if (associations.some(({ detectionIndex }) => detectionIndex === index)) continue
    const edges = gloveEdges.filter(({ detectionIndex }) => detectionIndex === index)
    const ambiguous = selectedGloves.ambiguousDetectionIndices.includes(index)
    associations.push({ detectionIndex: index, classId: detection.classId, className: detection.className, regionId: null, score: 0,
      status: ambiguous ? 'review' : 'unassociated', reasonCode: ambiguous ? 'bilateral_assignment_ambiguous' : (edges.find(({ eligible }) => eligible)?.reasonCode || edges[0]?.reasonCode || 'no_pose_roi_candidate') })
  }

  const masks = detections.map((detection, index) => ({ detection, index })).filter(({ detection }) => detection.classId === MASK_CLASS_ID)
  const maskCandidates = masks.map(({ detection, index }) => ({ detection, ...makeMetric(detection, index, 'mask') })).filter(({ eligible }) => eligible)
    .sort((a, b) => b.score - a.score)
  const maskAmbiguous = maskCandidates.length > 1 && maskCandidates[0].score - maskCandidates[1].score < config.assignmentMargin
  if (maskCandidates.length && !maskAmbiguous) {
    const { detection, detectionIndex, score, ...details } = maskCandidates[0]
    associations.push({ detectionIndex, classId: detection.classId, className: detection.className, regionId: 'mask', score: roundMetric(score), status: 'matched_to_pose_region', reasonCode: 'spatially_associated', metrics: details })
  }
  for (const { detection, index } of masks) {
    if (associations.some(({ detectionIndex }) => detectionIndex === index)) continue
    const metric = metrics.find(({ detectionIndex, regionId }) => detectionIndex === index && regionId === 'mask')
    associations.push({ detectionIndex: index, classId: detection.classId, className: detection.className, regionId: null, score: 0,
      status: maskAmbiguous && maskCandidates.some(({ detectionIndex }) => detectionIndex === index) ? 'review' : 'unassociated',
      reasonCode: maskAmbiguous ? 'mask_assignment_ambiguous' : metric?.reasonCode || 'no_pose_roi_candidate' })
  }

  const fusedAnalysisRois = Object.fromEntries(associations.filter(({ status, regionId }) => status === 'matched_to_pose_region' && regionId)
    .map(({ detectionIndex, regionId }) => [regionId, expandDetectionRoi(detections[detectionIndex], imageWidth, imageHeight, config.fusedRoiPaddingRatio)]))
  const associatedIndices = new Set(associations.filter(({ status }) => status === 'matched_to_pose_region').map(({ detectionIndex }) => detectionIndex))
  const relevantIndices = new Set(detections.map((detection, index) => [GLOVE_CLASS_ID, MASK_CLASS_ID].includes(detection.classId) ? index : -1).filter((index) => index >= 0))
  const unmatchedDetections = detections.map((detection, detectionIndex) => ({ detectionIndex, ...detection,
    reasonCode: relevantIndices.has(detectionIndex) ? (associations.find((entry) => entry.detectionIndex === detectionIndex)?.reasonCode || 'not_associated') : classReason(detection.classId),
  })).filter(({ detectionIndex }) => !associatedIndices.has(detectionIndex))
  return {
    status: Object.values(fusedAnalysisRois).length ? 'candidate_matches' : 'review',
    personDetectionState: !options.personModelAvailable ? 'model_unavailable' : personDetections.length === 1 ? 'one_person' : personDetections.length ? 'multiple_people' : 'zero_people',
    metrics, associations, fusedAnalysisRois, unmatchedDetections,
    roiPixels: Object.fromEntries(Object.entries(targets).map(([id, candidate]) => [id, candidate?.analysisBounds ? toPixelRoi(candidate.analysisBounds, imageWidth, imageHeight) : null])),
    config,
  }
}

function chooseOneToOneGloves(edges, margin) {
  const usable = edges.filter(({ eligible }) => eligible)
  const assignments = [{ left: null, right: null, score: 0 }]
  const leftOptions = [null, ...usable.filter(({ regionId }) => regionId === 'leftHand')]
  const rightOptions = [null, ...usable.filter(({ regionId }) => regionId === 'rightHand')]
  for (const left of leftOptions) for (const right of rightOptions) {
    if (left && right && left.detectionIndex === right.detectionIndex) continue
    assignments.push({ left, right, score: (left?.score || 0) + (right?.score || 0) })
  }
  assignments.sort((a, b) => b.score - a.score)
  const best = assignments[0]
  const competing = assignments.find((entry) => entry.score < best.score && entry.score > 0
    && ((entry.left?.detectionIndex !== best.left?.detectionIndex) || (entry.right?.detectionIndex !== best.right?.detectionIndex)))
  const ambiguous = Boolean(competing && best.score - competing.score < margin)
  return {
    matches: ambiguous ? [] : [best.left, best.right].filter(Boolean),
    ambiguousDetectionIndices: ambiguous ? [best.left?.detectionIndex, best.right?.detectionIndex].filter(Number.isInteger) : [],
  }
}

function measureForegroundRatios(rois = [], personMask, imageWidth, imageHeight) {
  if (!personMask?.data?.length || !personMask.width || !personMask.height) return null
  return (rois || []).map((roi) => {
    const pixel = toPixelRoi(roi, imageWidth, imageHeight)
    if (!pixel) return { roiId: roi?.id || null, ratio: null, reasonCode: 'roi_unavailable' }
    let foreground = 0, samples = 0
    for (let gy = 0; gy < 12; gy += 1) for (let gx = 0; gx < 12; gx += 1) {
      const x = Math.min(personMask.width - 1, Math.max(0, Math.floor((pixel.x + (gx + 0.5) * pixel.width / 12) / imageWidth * personMask.width)))
      const y = Math.min(personMask.height - 1, Math.max(0, Math.floor((pixel.y + (gy + 0.5) * pixel.height / 12) / imageHeight * personMask.height)))
      const offset = y * personMask.width + x
      if (Number.isFinite(personMask.data[offset])) { foreground += personMask.data[offset] >= 0.5 ? 1 : 0; samples += 1 }
    }
    return { roiId: roi.id || null, ratio: samples ? roundMetric(foreground / samples) : null, source: 'mediapipe_pose_person_mask', threshold: 0.5 }
  })
}

function overlapArea(a, b) {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return width * height
}
function overlapWithPerson(detection, person) { return overlapArea(detection, person) }
function normalizedCenterDistance(detection, roi) {
  const dx = detection.x + detection.width / 2 - roi.x - roi.width / 2
  const dy = detection.y + detection.height / 2 - roi.y - roi.height / 2
  return Math.hypot(dx, dy) / Math.max(1, Math.hypot(roi.width, roi.height))
}
function expandDetectionRoi(detection, imageWidth, imageHeight, ratio) {
  const padX = detection.width * ratio, padY = detection.height * ratio
  const left = Math.max(0, detection.x - padX), top = Math.max(0, detection.y - padY)
  const right = Math.min(imageWidth, detection.x + detection.width + padX)
  const bottom = Math.min(imageHeight, detection.y + detection.height + padY)
  return { x: left, y: top, width: right - left, height: bottom - top, source: 'matched_yolo_detection', paddingRatio: ratio }
}
function roundMetric(value) { return Math.round(Math.max(0, Math.min(1, value)) * 1000) / 1000 }
function roundMs(value) { return Math.round(value * 10) / 10 }

export function applyPpePoseFusion(baseDecision, detection, associationResult) {
  const items = { ...baseDecision.items }
  const regions = { ...baseDecision.regions }
  const original = {
    overallStatus: baseDecision.overallStatus,
    items: Object.fromEntries(Object.entries(baseDecision.items || {}).map(([key, item]) => [key, item.status || 'UNKNOWN'])),
    regions: Object.fromEntries(['mask', 'leftHand', 'rightHand'].map((key) => [key, baseDecision.regions?.[key]?.status || 'UNKNOWN'])),
  }

  const maskMatch = associationResult?.matchedRegions?.mask
  const mask = fuseRegion(baseDecision.regions?.mask, detection, maskMatch, '口罩')
  regions.mask = mask
  items.mask = { ...baseDecision.items.mask, ...mask, regions: { mask } }

  const leftHand = fuseRegion(baseDecision.regions?.leftHand, detection, associationResult?.matchedRegions?.leftHand, '左手套')
  const rightHand = fuseRegion(baseDecision.regions?.rightHand, detection, associationResult?.matchedRegions?.rightHand, '右手套')
  regions.leftHand = leftHand
  regions.rightHand = rightHand
  items.gloves = {
    ...baseDecision.items.gloves,
    status: aggregatePair(leftHand.status, rightHand.status),
    passed: aggregatePair(leftHand.status, rightHand.status) === 'PASS' ? true : aggregatePair(leftHand.status, rightHand.status) === 'NG' ? false : undefined,
    reason: [leftHand, rightHand].filter((item) => item.status !== 'PASS').map((item) => item.reason).filter(Boolean).join('；'),
    regions: { leftHand, rightHand },
  }

  const overall = applyInspectionRuleEngine(items)
  return {
    ...baseDecision,
    status: overall.status,
    overallStatus: overall.status,
    overallReason: overall.reason,
    ngReason: overall.status === 'NG' ? overall.reason : null,
    passed: overall.status === 'PASS' ? true : overall.status === 'NG' ? false : undefined,
    items,
    regions,
    decisionMode: 'teacher_yolo_pose_experiment',
    method: 'teacher_yolo_pose_fusion_v1',
    baselineDecision: original,
    yoloPoseFusion: {
      status: overall.status === 'UNKNOWN' ? 'REVIEW' : overall.status,
      available: Boolean(detection?.available),
      modelVersion: detection?.modelVersion || null,
      modelSha256: detection?.modelSha256 || null,
      classNames: detection?.classNames || null,
      inputName: detection?.inputName || null,
      inputShape: detection?.inputShape || null,
      outputName: detection?.outputName || null,
      outputShape: detection?.outputShape || null,
      confidenceThreshold: detection?.confidenceThreshold ?? null,
      nmsIouThreshold: detection?.nmsIouThreshold ?? null,
      sourceSize: detection?.sourceSize || null,
      letterbox: detection?.letterbox || null,
      inferenceState: detection?.available ? (detection.detections?.length ? 'detections' : 'zero_detections') : 'inference_error',
      error: detection?.error || null,
      detections: detection?.detections || [],
      associations: associationResult?.associations || [],
      diagnosticOnlyDetections: associationResult?.unassociatedDetections || [],
      roiPixels: associationResult?.roiPixels || null,
      timings: { preprocessMs: detection?.preprocessMs ?? null, inferenceMs: detection?.inferenceMs ?? null, totalMs: detection?.totalMs ?? null },
      baseline: original,
    },
  }
}

function fuseRegion(baseRegion, detection, match, label) {
  const baselineStatus = baseRegion?.status || 'UNKNOWN'
  const matched = Boolean(match)
  let status = baselineStatus
  let reasonCode = 'baseline_retained'
  let reason = baseRegion?.reason || ''
  if (baselineStatus === 'PASS' && !detection?.available) {
    status = 'UNKNOWN'; reasonCode = 'ppe_model_unavailable'; reason = `${label}模型未能執行，實驗模式保留 REVIEW。`
  } else if (baselineStatus === 'PASS' && !matched) {
    status = 'UNKNOWN'; reasonCode = detection?.detections?.length ? 'no_spatial_match' : 'no_detection'; reason = `${label}缺少相符的 YOLO 位置佐證，實驗模式保留 REVIEW。`
  } else if (baselineStatus === 'NG' && matched) {
    status = 'UNKNOWN'; reasonCode = 'evidence_conflict'; reason = `${label}基準結果與 YOLO 存在偵測互相衝突，需 REVIEW。`
  } else if (baselineStatus === 'PASS' && matched) {
    reasonCode = 'baseline_pass_with_spatial_detection'; reason = `${label}基準判定通過，且有對應部位偵測佐證。`
  } else if (baselineStatus === 'NG') {
    reasonCode = 'baseline_ng_retained'; reason = baseRegion?.reason || `${label}沿用既有判定為未通過；YOLO 漏偵本身未作為 NG 證據。`
  } else {
    status = 'UNKNOWN'; reasonCode = 'baseline_unknown'; reason = `${label}基準證據不足，實驗模式保留 REVIEW。`
  }
  return { ...baseRegion, status, passed: status === 'PASS' ? true : status === 'NG' ? false : undefined, reason, reviewRequired: status === 'UNKNOWN', rawStatus: baselineStatus, effectiveStatus: status, analysisEvidence: {
    ...(baseRegion?.analysisEvidence || {}),
    teacherYoloPose: { reasonCode, association: match || null, modelState: detection?.available ? 'available' : 'inference_error' },
  } }
}

function aggregatePair(left, right) { return left === 'NG' || right === 'NG' ? 'NG' : left === 'PASS' && right === 'PASS' ? 'PASS' : 'UNKNOWN' }

function toPixelRoi(roi, width, height) {
  if (!roi || !width || !height) return null
  return { x: roi.x * width, y: roi.y * height, width: roi.width * width, height: roi.height * height }
}

function scoreDetectionToRoi(detection, roi) {
  if (!roi) return { score: 0, iou: 0, centerInside: false }
  const centerInside = detection.x + detection.width / 2 >= roi.x
    && detection.x + detection.width / 2 <= roi.x + roi.width
    && detection.y + detection.height / 2 >= roi.y
    && detection.y + detection.height / 2 <= roi.y + roi.height
  const left = Math.max(detection.x, roi.x)
  const top = Math.max(detection.y, roi.y)
  const right = Math.min(detection.x + detection.width, roi.x + roi.width)
  const bottom = Math.min(detection.y + detection.height, roi.y + roi.height)
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top)
  const union = detection.width * detection.height + roi.width * roi.height - intersection
  const iou = union > 0 ? intersection / union : 0
  return { score: centerInside ? 1 + iou : iou, iou, centerInside }
}

function association(candidate, status) {
  return { detectionIndex: candidate.detectionIndex, classId: candidate.detection.classId, className: candidate.detection.className, confidence: candidate.detection.confidence, regionId: candidate.regionId, score: candidate.score, iou: candidate.iou, centerInside: candidate.centerInside, status, reason: status }
}

function classReason(classId) {
  return ({ 1: 'Vest 不是無塵衣類別', 2: 'goggles 不對應五項檢查', 3: 'helmet 不等同無塵帽', 5: 'safety_shoe 不等同原廠無塵鞋' })[classId] || '類別僅保存為偵測診斷'
}
