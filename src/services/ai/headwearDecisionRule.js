const APPROVED_HEADWEAR = 'CLEANROOM_HEADWEAR'
const ALLOWED_HAIR = new Set(['NONE', 'SIDEBURNS_ONLY', 'OTHER_HAIR'])

export function evaluateHeadwearEvidence({ headwearType = '', hairExposure = '' } = {}) {
  if (headwearType === 'ORDINARY_HAT' || headwearType === 'NONE') {
    return { status: 'NG', reason: headwearType === 'ORDINARY_HAT' ? '一般帽不符合要求。' : '沒有無塵帽或頭罩。' }
  }
  if (headwearType === APPROVED_HEADWEAR && ALLOWED_HAIR.has(hairExposure)) {
    return { status: 'PASS', reason: hairExposure === 'NONE' ? '已戴合格無塵帽；頭髮露出不影響判定。' : '已戴合格無塵帽；頭髮露出可接受。' }
  }
  return { status: 'UNKNOWN', reason: '頭套種類或頭髮遮覆證據不足。' }
}
