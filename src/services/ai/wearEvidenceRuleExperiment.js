const RULES = Object.freeze({
  hood: {
    label: '頭套', requiredEvidence: ['valid_head_roi', 'headwear_present', 'required_hair_coverage'],
    evidenceMethod: ['pose_roi_quality', 'mobilenet_similarity_diagnostic_only'],
    implementationStatus: 'NOT_IMPLEMENTED',
    passEvidence: [], ngEvidence: [],
    unknownReason: '現有特徵相似度不能確認頭套覆蓋範圍或頭髮是否符合要求。',
  },
  mask: {
    label: '口罩', requiredEvidence: ['valid_face_roi', 'mask_present_at_face', 'nose_covered', 'mouth_covered'],
    evidenceMethod: ['teacher_ppe_mask_detection', 'pose_face_roi_spatial_association'],
    implementationStatus: 'NOT_IMPLEMENTED',
    passEvidence: [], ngEvidence: [],
    unknownReason: '鼻部遮覆已接入 v2 分類器；完整口罩規則仍缺少嘴部遮覆驗證。',
  },
  garment: {
    label: '無塵衣', requiredEvidence: ['valid_garment_roi', 'approved_garment_coverage', 'applicable_collar_closure'],
    evidenceMethod: ['pose_garment_roi_quality', 'mobilenet_pass_reference_similarity'],
    implementationStatus: 'NOT_IMPLEMENTED',
    passEvidence: [], ngEvidence: [],
    unknownReason: '現有相似度不能確認衣物包覆、衣型或領口扣合。',
  },
  zipper: {
    label: '拉鍊／衣襟', requiredEvidence: ['valid_closure_roi', 'applicability_confirmed', 'fastener_closed'],
    evidenceMethod: ['pose_zipper_roi_quality', 'mobilenet_roi_similarity_diagnostic_only'],
    implementationStatus: 'NOT_IMPLEMENTED',
    passEvidence: [], ngEvidence: [],
    unknownReason: '現有拉鍊 ROI 與 Cosine 分數不能辨識拉鍊、扣子或衣襟是否閉合。',
  },
  leftGlove: {
    label: '左手套', requiredEvidence: ['valid_left_hand_roi', 'glove_present', 'hand_and_cuff_covered'],
    evidenceMethod: ['teacher_ppe_glove_detection', 'left_hand_spatial_association', 'mobilenet_similarity_diagnostic_only'],
    implementationStatus: 'NOT_IMPLEMENTED',
    passEvidence: [], ngEvidence: [],
    unknownReason: '現有模型可提供手套偵測候選，未驗證手掌及袖口覆蓋狀態。',
  },
  rightGlove: {
    label: '右手套', requiredEvidence: ['valid_right_hand_roi', 'glove_present', 'hand_and_cuff_covered'],
    evidenceMethod: ['teacher_ppe_glove_detection', 'right_hand_spatial_association', 'mobilenet_similarity_diagnostic_only'],
    implementationStatus: 'NOT_IMPLEMENTED',
    passEvidence: [], ngEvidence: [],
    unknownReason: '現有模型可提供手套偵測候選，未驗證手掌及袖口覆蓋狀態。',
  },
  leftShoe: {
    label: '左鞋', requiredEvidence: ['valid_left_foot_roi', 'approved_shoe_type', 'correct_wearing'],
    evidenceMethod: ['cleanroom_shoe_yolo_detection', 'mobilenet_similarity_diagnostic_only'],
    implementationStatus: 'NOT_IMPLEMENTED',
    passEvidence: [], ngEvidence: [],
    unknownReason: '鞋類模型的類別偵測不能確認鞋子穿戴方式符合完整現場標準。',
  },
  rightShoe: {
    label: '右鞋', requiredEvidence: ['valid_right_foot_roi', 'approved_shoe_type', 'correct_wearing'],
    evidenceMethod: ['cleanroom_shoe_yolo_detection', 'mobilenet_similarity_diagnostic_only'],
    implementationStatus: 'NOT_IMPLEMENTED',
    passEvidence: [], ngEvidence: [],
    unknownReason: '鞋類模型的類別偵測不能確認鞋子穿戴方式符合完整現場標準。',
  },
})

const REGION_BY_RULE = Object.freeze({
  hood: 'hood', mask: 'mask', garment: 'fullSuit', zipper: 'zipper',
  leftGlove: 'leftHand', rightGlove: 'rightHand', leftShoe: 'leftFoot', rightShoe: 'rightFoot',
})
const ITEM_RULES = Object.freeze({
  hood: ['hood'], mask: ['mask'], garment: ['garment'], zipper: ['zipper'],
  gloves: ['leftGlove', 'rightGlove'], shoes: ['leftShoe', 'rightShoe'],
})

export function evaluateWearEvidenceRule({ implementationStatus = 'NOT_IMPLEMENTED', applicability = 'REQUIRED', passEvidence = [], ngEvidence = [], evidence = {} } = {}) {
  if (applicability === 'NOT_APPLICABLE') return { status: 'UNKNOWN', applicability, reasonCode: 'not_applicable' }
  if (applicability === 'APPLICABILITY_UNCONFIRMED') return { status: 'UNKNOWN', applicability, reasonCode: 'applicability_unconfirmed' }
  if (implementationStatus !== 'IMPLEMENTED') return { status: 'UNKNOWN', applicability: 'REQUIRED', reasonCode: 'not_implemented' }
  const confirmedNg = ngEvidence.some((key) => evidence[key] === true)
  const confirmedPass = passEvidence.length > 0 && passEvidence.every((key) => evidence[key] === true)
  if (confirmedNg && confirmedPass) return { status: 'UNKNOWN', applicability: 'REQUIRED', reasonCode: 'evidence_conflict' }
  if (confirmedNg) return { status: 'NG', applicability: 'REQUIRED', reasonCode: 'confirmed_ng_evidence' }
  if (confirmedPass) return { status: 'PASS', applicability: 'REQUIRED', reasonCode: 'confirmed_pass_evidence' }
  return { status: 'UNKNOWN', applicability: 'REQUIRED', reasonCode: 'required_evidence_incomplete' }
}

export function aggregateWearEvidenceItems(rules = {}) {
  const items = Object.fromEntries(Object.entries(ITEM_RULES).map(([id, ruleIds]) => {
    const required = ruleIds.map((ruleId) => rules[ruleId]).filter((rule) => rule?.applicability !== 'NOT_APPLICABLE')
    const status = required.some((rule) => rule.status === 'NG') ? 'NG'
      : required.length > 0 && required.every((rule) => rule.status === 'PASS') ? 'PASS' : 'UNKNOWN'
    return [id, { status, applicability: required.length ? 'REQUIRED' : 'NOT_APPLICABLE', ruleIds }]
  }))
  const requiredItems = Object.values(items).filter((item) => item.applicability !== 'NOT_APPLICABLE')
  const overallStatus = requiredItems.some((item) => item.status === 'NG') ? 'NG'
    : requiredItems.length > 0 && requiredItems.every((item) => item.status === 'PASS') ? 'PASS' : 'UNKNOWN'
  return { items, overallStatus }
}

export function createWearEvidenceRuleExperiment({ baseline = null, ppeDetection = null, associations = [], shoeEvidence = null, maskCoverageGeometry = null, applicability = {} } = {}) {
  const detections = ppeDetection?.detections || []
  const matched = new Map((associations || []).filter((entry) => entry.regionId && entry.status === 'matched_to_pose_region')
    .map((entry) => [entry.regionId, entry]))
  const rules = Object.fromEntries(Object.entries(RULES).map(([id, definition]) => {
    const regionId = REGION_BY_RULE[id]
    const region = baseline?.regions?.[regionId]
    const itemKey = ({ hood: 'hood', mask: 'mask', garment: 'suit', zipper: 'suit', leftGlove: 'gloves', rightGlove: 'gloves', leftShoe: 'shoes', rightShoe: 'shoes' })[id]
    const item = baseline?.items?.[itemKey]
    const applicable = applicability[id] || (id === 'zipper' ? 'APPLICABILITY_UNCONFIRMED' : 'REQUIRED')
    const detectionRegion = id === 'leftGlove' ? 'leftHand' : id === 'rightGlove' ? 'rightHand' : id === 'mask' ? 'mask' : null
    const association = detectionRegion ? matched.get(detectionRegion) || null : null
    const scopedDetections = detectionRegion
      ? (detections || []).filter((entry) => entry.className === (detectionRegion === 'mask' ? 'mask' : 'Gloves'))
      : []
    const observedEvidence = {
      roiIds: region?.roiIds || (regionId ? [regionId] : []),
      roiAvailable: Boolean(region?.roiIds?.length && (region?.cropMetrics?.widthPx == null || region.cropMetrics.widthPx >= 8)
        && (region?.cropMetrics?.heightPx == null || region.cropMetrics.heightPx >= 8)),
      roiQuality: region?.cropMetrics || null,
      baselineStatus: region?.status || item?.status || 'UNKNOWN',
      baselineMethod: region?.method || item?.method || null,
      modelVersion: region?.thresholdVersion || region?.analysisEvidence?.model?.version || null,
      cosineScore: region?.comparisonMethod !== 'nose_coverage_probability' && Number.isFinite(region?.score) ? region.score : null,
      cosineThreshold: region?.comparisonMethod !== 'nose_coverage_probability' && Number.isFinite(region?.threshold) ? region.threshold : null,
      cosineInterpretation: '相似度診斷，不是合規或違規證據。',
      detector: detectionRegion ? {
        state: ppeDetection?.available === false ? 'inference_error' : !ppeDetection ? 'not_run' : scopedDetections.length ? 'detections_available' : 'zero_detections',
        modelVersion: ppeDetection?.modelVersion || null,
        modelSha256: ppeDetection?.modelSha256 || null,
        detectionCount: scopedDetections.length,
        associated: Boolean(association),
        association,
      } : null,
      maskCoverageGeometry: id === 'mask' && maskCoverageGeometry ? { ...maskCoverageGeometry } : null,
      noseCoverageClassifier: id === 'mask' ? region?.analysisEvidence?.noseCoverageClassifier || null : null,
      shoeDetection: id === 'leftShoe' || id === 'rightShoe' ? {
        modelVersion: shoeEvidence?.modelVersion || null,
        detection: shoeEvidence?.perFoot?.[regionId] || null,
      } : null,
    }
    const decision = evaluateWearEvidenceRule({
      implementationStatus: definition.implementationStatus,
      applicability: applicable,
      passEvidence: definition.passEvidence,
      ngEvidence: definition.ngEvidence,
      evidence: {},
    })
    const isApplicable = decision.applicability !== 'NOT_APPLICABLE'
    return [id, {
      id, label: definition.label,
      status: decision.status,
      applicability: decision.applicability,
      implementationStatus: definition.implementationStatus,
      requiredEvidence: [...definition.requiredEvidence],
      evidenceMethod: [...definition.evidenceMethod],
      passEvidence: [...definition.passEvidence],
      ngEvidence: [...definition.ngEvidence],
      unknownReason: applicable === 'APPLICABILITY_UNCONFIRMED'
        ? '衣型是否需要此閉合項目尚未確認。'
        : applicable === 'NOT_APPLICABLE' ? '現場衣型設定為不適用。' : definition.unknownReason,
      observedEvidence,
      reasonCode: decision.reasonCode,
    }]
  }))

  const aggregate = aggregateWearEvidenceItems(rules)
  const { items } = aggregate
  const requiredItems = Object.values(items).filter((item) => item.applicability !== 'NOT_APPLICABLE')
  const requiredRules = Object.values(rules).filter((rule) => rule.applicability !== 'NOT_APPLICABLE')
  const status = aggregate.overallStatus
  return {
    version: 'wear-evidence-rules-v1',
    decisionMode: 'wear_evidence_rules_experiment',
    diagnosticOnly: true,
    status,
    overallStatus: status,
    reason: status === 'UNKNOWN' ? '實驗規則含未實作或證據不足的必要條件；UNKNOWN 不代表通過。' : '',
    items,
    rules,
    summary: {
      requiredItemCount: requiredItems.length,
      itemPassCount: requiredItems.filter((item) => item.status === 'PASS').length,
      itemNgCount: requiredItems.filter((item) => item.status === 'NG').length,
      itemUnknownCount: requiredItems.filter((item) => item.status === 'UNKNOWN').length,
      requiredRuleCount: requiredRules.length,
      notImplementedCount: requiredRules.filter((rule) => rule.implementationStatus === 'NOT_IMPLEMENTED').length,
      passCount: requiredRules.filter((rule) => rule.status === 'PASS').length,
      ngCount: requiredRules.filter((rule) => rule.status === 'NG').length,
      unknownCount: requiredRules.filter((rule) => rule.status === 'UNKNOWN').length,
      notApplicableCount: Object.values(rules).filter((rule) => rule.applicability === 'NOT_APPLICABLE').length,
    },
  }
}

export function getWearEvidenceRuleDefinitions() {
  return Object.fromEntries(Object.entries(RULES).map(([id, rule]) => [id, {
    ...rule,
    requiredEvidence: [...rule.requiredEvidence],
    evidenceMethod: [...rule.evidenceMethod],
    passEvidence: [...rule.passEvidence],
    ngEvidence: [...rule.ngEvidence],
  }]))
}
