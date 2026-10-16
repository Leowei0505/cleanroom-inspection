import { getInspections } from './database'

const CHECK_ITEMS = [
  { key: 'hood', column: 'hood_passed', label: '無塵帽' },
  { key: 'mask', column: 'mask_passed', label: '口罩' },
  { key: 'suit', column: 'suit_passed', label: '無塵衣' },
  { key: 'gloves', column: 'gloves_passed', label: '手套' },
  { key: 'shoes', column: 'shoes_passed', label: '無塵鞋' },
]

function createSummary(records) {
  const passed = records.filter((record) => Number(record.passed) === 1).length
  const total = records.length
  return {
    total,
    passed,
    failed: total - passed,
    passRate: total === 0 ? 0 : Number(((passed / total) * 100).toFixed(1)),
  }
}

function createNgStatistics(records) {
  return CHECK_ITEMS.reduce((counts, item) => {
    counts[item.key] = records.filter((record) => Number(record[item.column]) === 0).length
    return counts
  }, {})
}

function getFailedItems(record) {
  return CHECK_ITEMS
    .filter((item) => Number(record[item.column]) === 0)
    .map((item) => item.label)
}

function createRecentFailedInspections(records, limit = 5) {
  return records
    .filter((record) => Number(record.passed) === 0)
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
          : (record.ng_reason || '檢查未通過'),
      }
    })
}

async function getRecords(startDate, endDate) {
  return getInspections({ startDate, endDate })
}

export async function getStatisticsSummary(startDate, endDate) {
  return createSummary(await getRecords(startDate, endDate))
}

export async function getNgStatistics(startDate, endDate) {
  return createNgStatistics(await getRecords(startDate, endDate))
}

export async function getRecentFailedInspections(startDate, endDate, limit = 5) {
  return createRecentFailedInspections(await getRecords(startDate, endDate), limit)
}

export async function getStatisticsData(startDate, endDate) {
  const records = await getRecords(startDate, endDate)
  return {
    summary: createSummary(records),
    ngStatistics: createNgStatistics(records),
    recentFailedInspections: createRecentFailedInspections(records),
  }
}
