const APPROVED_HEADWEAR = 'CLEANROOM_HEADWEAR'
const ALLOWED_HAIR = new Set(['NONE', 'SIDEBURNS_ONLY'])

export function evaluateHeadwearEvidence({ headwearType = '', hairExposure = '' } = {}) {
  if (headwearType === 'ORDINARY_HAT' || headwearType === 'NONE' || hairExposure === 'OTHER_HAIR') {
    return { status: 'NG', reason: headwearType === 'ORDINARY_HAT' ? '一般帽不符合要求。' : headwearType === 'NONE' ? '沒有無塵帽或頭罩。' : '鬢角以外的頭髮露出。' }
  }
  if (headwearType === APPROVED_HEADWEAR && ALLOWED_HAIR.has(hairExposure)) {
    return { status: 'PASS', reason: hairExposure === 'SIDEBURNS_ONLY' ? '頭套合格，僅鬢角露出。' : '頭套合格，沒有頭髮露出。' }
  }
  return { status: 'UNKNOWN', reason: '頭套種類或頭髮遮覆證據不足。' }
}
