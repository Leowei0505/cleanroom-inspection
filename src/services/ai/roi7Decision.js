import { APP_VERSION } from '../../config/appVersion.js'

const groups = [
  ['hood', '頭套', ['hood']],
  ['mask', '口罩', ['mask']],
  ['suit', '無塵衣', ['fullSuit']],
  ['gloves', '手套', ['rightHand', 'leftHand']],
  ['shoes', '鞋套', ['rightFoot', 'leftFoot']],
]
const regionIds = groups.flatMap(([, , ids]) => ids)
const statusOf = value => ['PASS', 'NG'].includes(value) ? value : 'UNKNOWN'
const passed = status => status === 'UNKNOWN' ? undefined : status === 'PASS'

export function roi7Decision(verdict) {
  const regions = {}
  const rois = []
  const handRoiLocalization = { directRoiIds: [], poseFallbackRoiIds: [], reviewRoiIds: [] }
  regionIds.forEach((id, i) => {
    const crop = verdict.crops[i]
    const status = crop ? statusOf(verdict.labels[i]) : 'UNKNOWN'
    regions[id] = { status, passed: passed(status), crop }
    if (crop) rois.push({ ...crop, id, status })
    if (id.endsWith('Hand')) {
      const key = !crop ? 'reviewRoiIds' : crop.estimated ? 'poseFallbackRoiIds' : 'directRoiIds'
      handRoiLocalization[key].push(id)
    }
  })
  const items = {}
  for (const [key, name, ids] of groups) {
    const states = ids.map(id => regions[id].status)
    const status = states.includes('NG') ? 'NG' : states.includes('UNKNOWN') ? 'UNKNOWN' : 'PASS'
    items[key] = {
      status, passed: passed(status), method: 'roi7', roiIds: ids,
      regions: Object.fromEntries(ids.map(id => [id, regions[id]])),
      reason: status === 'NG' ? name + '未符合規範' : status === 'UNKNOWN' ? name + '需要人工確認' : '',
    }
  }
  const status = statusOf(verdict.decision)
  return {
    source: 'ai', method: 'roi7', decisionMode: 'roi7', modelVersion: `ROI7 ${APP_VERSION}`,
    classifierMethod: `ROI7 ${APP_VERSION}`, status, overallStatus: status, passed: passed(status),
    items, regions, handRoiLocalization, roi7: { rois, verdict },
    ngReason: Object.values(items).filter(i => i.status === 'NG').map(i => i.reason).join('；') || null,
    overallReason: status === 'UNKNOWN' ? '尚有項目需要人工確認' : '',
    inferenceTime: verdict.elapsedMs, timings: { endToEndMs: verdict.elapsedMs },
  }
}
