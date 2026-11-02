import visualReviews from './codex-visual-review.json' with { type: 'json' }

export const BASIC_EQUIPMENT_STATES = Object.freeze([
  'PRESENT', 'ABSENT', 'UNABLE_TO_CONFIRM', 'PRODUCT_DISPLAY_NO_WEAR_JUDGMENT',
])

export const WEAR_CORRECTNESS_TAGS = Object.freeze([
  'CORRECT_WEAR_CANDIDATE', 'EXPOSED_SKIN_VISIBLE', 'HAIR_EXPOSED', 'UNAPPROVED_HEADWEAR_TYPE',
  'MASK_MISSING_OR_UNCOVERED', 'NON_MANUFACTURER_SPECIFIED_TYPE',
  'UNABLE_TO_CONFIRM', 'WEARING_PROCESS_FINAL_STATE_UNKNOWN',
])


const reviewedByHash = new Map(visualReviews.samples.map((review) => [review.sha256, review]))

export function getCodexVisualReview(sample) {
  if (!sample.sha256 || sample.sampleId !== sample.sha256) return null
  const review = reviewedByHash.get(sample.sha256)
  return review ? { ...structuredClone(review), provenance: visualReviews.provenance } : null
}

export function getModelSupport(sample) {
  const analysis = sample.analysis
  const supported = analysis?.status === 'ANALYZED' && analysis.fullBodyPoseCompatible === true && Boolean(analysis.result?.items)
  const missing = {
    gloves: '局部手部定位、手套存在分類與手套／手腕露膚分割',
    hat: '局部頭部定位、帽型分類、頭髮外露與口罩存在偵測',
    shoes: '局部鞋靴定位與背景分離；此批次流程尚未接入局部鞋圖分析',
    clothes: '可辨識有穿／沒穿的無塵衣分類器及不同來源的驗證資料',
  }
  return {
    status: supported ? 'CACHED_INFERENCE_AVAILABLE' : 'NOT_SUPPORTED',
    reason: supported ? '已有全身 Pose／ROI 和原廠參考相似度推論；分數不是裝備存在機率。' : '目前全身流程不適用這張照片；局部樣本保留，不因 Pose 失敗而判 NG。',
    requiredCapability: missing[sample.equipmentCategory] || '適用此視角的裝備定位與分類',
    basicSuitPresenceClassifier: 'NOT_SUPPORTED',
    analyzedAt: analysis?.analyzedAt || null,
  }
}

export function getReviewSuggestion(sample) {
  const review = getCodexVisualReview(sample)
  if (!review) return null
  const primary = { clothes: 'suit', gloves: 'gloves', hat: 'hood', mask: 'mask', shoes: 'shoes' }[review.category]
  const unapprovedHeadwear = review.hoodType === 'CAP' || /工作帽/.test(review.equipment?.hood?.evidence || '')
  const basicEquipment = Object.fromEntries(Object.entries(review.equipment).map(([key, item]) =>
    [key, ({ YES: 'PRESENT', NO: 'ABSENT', UNCERTAIN: 'UNABLE_TO_CONFIRM' })[item.present]]))
  const wearCorrectness = {}
  if (review.visibleDefects.includes('EXPOSED_SKIN')) wearCorrectness.gloves = ['EXPOSED_SKIN_VISIBLE', 'WEARING_PROCESS_FINAL_STATE_UNKNOWN']
  if (review.visibleDefects.includes('MASK_MISSING')) wearCorrectness.mask = ['MASK_MISSING_OR_UNCOVERED']
  if (unapprovedHeadwear) wearCorrectness.hood = ['UNAPPROVED_HEADWEAR_TYPE']
  if (review.visibleDefects.includes('HAIR_EXPOSED') && !(review.category === 'hat' && review.hoodType === 'CAP')) {
    wearCorrectness.hood = [...(wearCorrectness.hood || []), 'HAIR_EXPOSED']
  }
  if (review.visibleDefects.includes('ANKLE_SKIN_VISIBLE')) wearCorrectness.shoes = ['EXPOSED_SKIN_VISIBLE']
  if (review.visibleDefects.includes('NECK_SKIN_VISIBLE')) wearCorrectness.suit = ['EXPOSED_SKIN_VISIBLE']
  const type = { ONE_PIECE: '連身式', TWO_PIECE: '分件式', UNCERTAIN: '型態視角不足' }[review.suitType]
  return {
    groupId: [review.category, review.photoType, review.category === 'clothes' ? review.suitType : review.hoodType || '', ...review.visibleDefects].join('.'),
    groupLabel: review.category === 'clothes' ? '有人穿無塵衣 YES · ' + type : review.photoType === 'PRODUCT_ONLY' ? '裝備 YES · 商品單品（無人體穿戴證據）' : '裝備 YES · 局部穿戴',
    priority: review.visibleDefects.length ? 'DETAIL_CANDIDATE' : 'CANDIDATE',
    reason: unapprovedHeadwear
      ? `${review.rationale} 使用者標準：一般帽不合格；戴合格無塵帽／頭罩時，頭髮露出可接受。`
      : review.rationale,
    basicEquipment, wearCorrectness, primaryEquipment: primary,
    sourceSuggestion: review.sourceSuggestion.sourceName,
    sourceReason: '影像中的浮水印僅用作來源線索；不拿來判斷裝備存在，亦不代表訓練授權。',
  }
}
