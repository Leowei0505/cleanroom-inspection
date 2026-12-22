// Stage 1 taxonomy. Display boxes map to existing source ROIs until Stage 3 redefines crop geometry.
export const DEBUG_JUDGMENT_ITEM_DEFINITIONS = Object.freeze([
  { key: 'hood', index: '01', label: '無塵帽', roiIds: ['hood'] },
  { key: 'mask', index: '02', label: '口罩', roiIds: ['mask'] },
  { key: 'suit', index: '03', label: '無塵衣', roiIds: ['suit'] },
  { key: 'gloves', index: '04', label: '手套', roiIds: ['leftHand', 'rightHand'], note: '左右手各一框' },
  { key: 'shoes', index: '05', label: '無塵鞋', roiIds: ['leftFoot', 'rightFoot'], note: '左右腳各一框' },
])

export const DEBUG_JUDGMENT_ROI_DEFINITIONS = Object.freeze([
  { id: 'hood', itemKey: 'hood', statusRegionId: 'hood', label: '01', targetScope: '頭頂至額頭上緣，不含口罩與臉部', sourceIds: ['cap', 'hood', 'head'] },
  { id: 'mask', itemKey: 'mask', statusRegionId: 'mask', label: '02', targetScope: '鼻樑、口鼻、下巴與兩側臉頰，不含眼睛與帽子', sourceIds: ['mask'] },
  { id: 'suit', itemKey: 'suit', label: '03', targetScope: '肩部、軀幹與袖子至袖口，不含頭部、手、褲子與鞋套', sourceIds: ['fullSuit', 'body', 'upperGarment', 'chest'] },
  { id: 'leftHand', itemKey: 'gloves', statusRegionId: 'leftHand', label: '04L', targetScope: '左手指尖至手腕袖口', sourceIds: ['leftHand', 'handL'] },
  { id: 'rightHand', itemKey: 'gloves', statusRegionId: 'rightHand', label: '04R', targetScope: '右手指尖至手腕袖口', sourceIds: ['rightHand', 'handR'] },
  { id: 'leftFoot', itemKey: 'shoes', statusRegionId: 'leftFoot', label: '05L', targetScope: '左腳踝以下至鞋底的完整鞋套，不含地面', sourceIds: ['leftFoot', 'shoeL'] },
  { id: 'rightFoot', itemKey: 'shoes', statusRegionId: 'rightFoot', label: '05R', targetScope: '右腳踝以下至鞋底的完整鞋套，不含地面', sourceIds: ['rightFoot', 'shoeR'] },
])

export function buildDebugJudgmentRois(sourceRois = [], itemStatuses = {}, regionStatuses = {}) {
  const roisById = new Map(sourceRois.map((roi) => [roi.id, roi]))

  return DEBUG_JUDGMENT_ROI_DEFINITIONS.flatMap((definition) => {
    const sourceRoi = definition.sourceIds.map((id) => roisById.get(id)).find(Boolean)
    if (!sourceRoi) return []
    const { sourceIds, ...metadata } = definition
    const regionStatus = definition.statusRegionId
      ? regionStatuses?.[definition.statusRegionId]?.status || regionStatuses?.[definition.statusRegionId]
      : null
    return [{
      ...sourceRoi,
      ...metadata,
      sourceRoiId: sourceRoi.id,
      status: regionStatus || itemStatuses[definition.itemKey] || sourceRoi.status || 'UNKNOWN',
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
      reviewRequired: status === 'UNKNOWN',
      roiId: definition.roiIds.find((id) => availableRoiIds.has(id)) || null,
    }
  })
}
