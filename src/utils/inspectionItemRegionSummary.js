const regionDefinitions = Object.freeze({
  gloves: [
    ['leftHand', '左手套'],
    ['rightHand', '右手套'],
  ],
  shoes: [
    ['leftFoot', '左無塵鞋'],
    ['rightFoot', '右無塵鞋'],
  ],
})

const statusLabels = Object.freeze({ PASS: '通過', NG: '未通過', UNKNOWN: '待複核' })

function statusOf(value) {
  if (typeof value === 'string' && statusLabels[value]) return value
  if (statusLabels[value?.status]) return value.status
  if (value?.passed === true) return 'PASS'
  if (value?.passed === false) return 'NG'
  return null
}

function localizationLabel(result, id) {
  const localization = result?.handRoiLocalization
  if (localization?.directRoiIds?.includes(id)) return 'YOLO 直接定位'
  if (localization?.poseFallbackRoiIds?.includes(id)) return 'Pose 推估框'
  if (localization?.reviewRoiIds?.includes(id)) return '定位不足'

  const crop = result?.items?.gloves?.regions?.[id]?.crop
    || result?.regions?.[id]?.crop
    || result?.roi7?.rois?.find((roi) => roi.id === id)
  if (crop?.estimated) return 'Pose 推估框'
  return ''
}

export function inspectionItemRegionSummary(result, key, aggregateStatus = null) {
  const definitions = regionDefinitions[key]
  if (!definitions) return ''

  const regions = definitions.map(([id, label]) => {
    const entry = result?.items?.[key]?.regions?.[id]
      || result?.regions?.[id]
      || result?.roi7?.rois?.find((roi) => roi.id === id)
    return { id, label, status: statusOf(entry) }
  })
  const hasRegionDecisions = regions.some((region) => region.status)
  if (!hasRegionDecisions) {
    const status = aggregateStatus || statusOf(result?.items?.[key])
    if (!status) return ''
    const itemLabel = key === 'gloves' ? '手套整體' : '無塵鞋整體'
    return `${itemLabel} ${statusLabels[status]} · 無左右側分項判定`
  }

  return regions.map(({ id, label, status }) => {
    const visibleStatus = status || 'UNKNOWN'
    const location = key === 'gloves' ? localizationLabel(result, id) : ''
    return `${label} ${statusLabels[visibleStatus]}${location ? `（${location}）` : ''}`
  }).join(' · ')
}
