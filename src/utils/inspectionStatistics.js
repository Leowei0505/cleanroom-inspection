import { getInspectionItemStatuses, getOverallInspectionStatus } from '../services/inspectionPersistenceGuard.js'
import { decodeInspectionRecordMetadata } from '../services/demoRecordMetadata.js'

const CHECK_ITEMS = [
  { key: 'hood', label: '無塵帽' },
  { key: 'mask', label: '口罩' },
  { key: 'suit', label: '無塵衣' },
  { key: 'gloves', label: '手套' },
  { key: 'shoes', label: '無塵鞋' },
]

export function createStatisticsSummary(records) {
  const statuses = records.map(getOverallInspectionStatus)
  const passed = statuses.filter((status) => status === 'PASS').length
  const failed = statuses.filter((status) => status === 'NG').length
  const unknown = statuses.filter((status) => status === 'UNKNOWN').length
  const completed = passed + failed
  return {
    total: records.length,
    passed,
    failed,
    unknown,
    passRate: completed === 0 ? null : Number(((passed / completed) * 100).toFixed(1)),
  }
}

export function createNgStatistics(records) {
  return CHECK_ITEMS.reduce((counts, item) => {
    counts[item.key] = records.filter((record) => getInspectionItemStatuses(record)[item.key] === 'NG').length
    return counts
  }, {})
}

function getFailedItems(record) {
  const statuses = getInspectionItemStatuses(record)
  return CHECK_ITEMS.filter((item) => statuses[item.key] === 'NG').map((item) => item.label)
}

export function createRecentFailedInspections(records, limit = 5) {
  return records
    .filter((record) => getOverallInspectionStatus(record) === 'NG')
    .slice(0, Math.max(0, Number(limit) || 0))
    .map((record) => {
      const failedItems = getFailedItems(record)
      return {
        id: record.id,
        inspectionCode: record.inspection_code,
        operatorNo: record.operator_no,
        inspectTime: record.inspect_time,
        ngReason: failedItems.length > 0
          ? `${failedItems.join('、')}未通過`
          : (decodeInspectionRecordMetadata(record.ng_reason).ngReason || '檢查未通過'),
      }
    })
}

export function createDailyTrend(records) {
  const days = new Map()
  for (const record of records) {
    const date = String(record.inspect_time || '').slice(0, 10)
    if (!date) continue
    const day = days.get(date) || { date, total: 0, passed: 0, failed: 0, unknown: 0 }
    const status = getOverallInspectionStatus(record)
    day.total += 1
    if (status === 'PASS') day.passed += 1
    else if (status === 'NG') day.failed += 1
    else day.unknown += 1
    days.set(date, day)
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
}
