export const DEBUG_JUDGMENT_ITEM_DEFINITIONS = Object.freeze([
  { key: 'hood', index: '01', label: '頭套', roiIds: ['hood'] },
  { key: 'mask', index: '02', label: '口罩', roiIds: ['mask'] },
  { key: 'gloves', index: '03', label: '手套', roiIds: ['leftHand', 'rightHand'], note: '左右各一框' },
  { key: 'suit', index: '04', label: '無塵衣', roiIds: ['suit'] },
  { key: 'shoes', index: '05', label: '鞋套', roiIds: ['leftFoot', 'rightFoot'] },
])

export const DEBUG_JUDGMENT_ROI_DEFINITIONS = Object.freeze([
  { id: 'hood', itemKey: 'hood', label: '01', sourceIds: ['cap', 'hood', 'head', 'fringe'] },
  { id: 'mask', itemKey: 'mask', label: '02', sourceIds: ['mask', 'nose'] },
  { id: 'leftHand', itemKey: 'gloves', label: '03L', sourceIds: ['handL', 'leftHand', 'wristL'] },
  { id: 'rightHand', itemKey: 'gloves', label: '03R', sourceIds: ['handR', 'rightHand', 'wristR'] },
  { id: 'suit', itemKey: 'suit', label: '04', sourceIds: ['body', 'fullSuit', 'chest', 'upperGarment'] },
  { id: 'leftFoot', itemKey: 'shoes', label: '05', sourceIds: ['shoeL', 'leftFoot'] },
  { id: 'rightFoot', itemKey: 'shoes', label: '05', sourceIds: ['shoeR', 'rightFoot'] },
])

export function buildDebugJudgmentRois(sourceRois = [], itemStatuses = {}) {
  const roisById = new Map(sourceRois.map((roi) => [roi.id, roi]))

  return DEBUG_JUDGMENT_ROI_DEFINITIONS.flatMap((definition) => {
    const sourceRoi = definition.sourceIds.map((id) => roisById.get(id)).find(Boolean)
    if (!sourceRoi) return []
    const { sourceIds, ...metadata } = definition
    return [{
      ...sourceRoi,
      ...metadata,
      sourceRoiId: sourceRoi.id,
      status: itemStatuses[definition.itemKey] || sourceRoi.status || 'UNKNOWN',
    }]
  })
}

export function buildDebugJudgmentItems(itemStatuses = {}, partRois = []) {
  const availableRoiIds = new Set(partRois.map(({ id }) => id))

  return DEBUG_JUDGMENT_ITEM_DEFINITIONS.map((definition) => {
    const locatedCount = definition.roiIds.filter((id) => availableRoiIds.has(id)).length
    const locationStatus = locatedCount === definition.roiIds.length
      ? '定位正常'
      : locatedCount > 0
        ? '部分定位'
        : '未定位'
    const status = itemStatuses[definition.key] || 'UNKNOWN'
    return {
      ...definition,
      status,
      locationStatus,
      completed: status === 'PASS' || status === 'NG',
      roiId: definition.roiIds.find((id) => availableRoiIds.has(id)) || null,
    }
  })
}
