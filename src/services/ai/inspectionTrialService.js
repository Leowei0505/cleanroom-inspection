// Trial results are shown beside the formal inspection for photo review.
export function createInspectionTrial(result) {
  const regions = result?.regions
  const items = result?.items
  if (!regions || !items) return null
  const type = items.suit?.garmentType
  const suitKeys = type === 'ONE_PIECE' ? ['fullSuit', 'collar']
    : type === 'TWO_PIECE' ? ['upperGarment', 'collar'] : ['fullSuit', 'upperGarment', 'collar']
  const suitParts = Object.fromEntries(suitKeys.map(key => {
    const score = regions[key]?.score
    const status = !Number.isFinite(score) ? 'UNKNOWN' : score >= .99 ? 'PASS' : score < .8 ? 'NG' : 'UNKNOWN'
    return [key, { status, score, reason: status === 'UNKNOWN' ? '衣物分數需覆核' : '' }]
  }))
  const gloveParts = Object.fromEntries(['leftHand', 'rightHand'].map(key => {
    const region = regions[key]
    const evidence = region?.analysisEvidence?.gloveClassifier
    const colorOnly = evidence?.reasonCode === 'bare_hand_without_glove'
      && !evidence?.mobileNet?.label?.includes('BARE')
    return [key, { status: colorOnly ? 'UNKNOWN' : region?.status || 'UNKNOWN',
      reason: colorOnly ? '掌指膚色疑似裸手，請覆核' : region?.reason || '' }]
  }))
  const combine = parts => {
    const statuses = Object.values(parts).map(p => p.status)
    return statuses.includes('NG') ? 'NG' : statuses.every(s => s === 'PASS') ? 'PASS' : 'UNKNOWN'
  }
  const suit = combine(suitParts)
  const gloves = combine(gloveParts)
  const statuses = [items.hood?.status, items.mask?.status, suit, gloves, items.shoes?.status]
  return { suit, gloves, overall: statuses.includes('NG') ? 'NG' : statuses.every(s => s === 'PASS') ? 'PASS' : 'UNKNOWN',
    suitParts, gloveParts }
}
