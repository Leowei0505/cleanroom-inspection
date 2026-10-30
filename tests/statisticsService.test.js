import assert from 'node:assert/strict'
import test from 'node:test'
import { createDailyTrend, createNgStatistics, createRecentFailedInspections, createStatisticsSummary } from '../src/utils/inspectionStatistics.js'

test('statistics report only PASS and NG, counting legacy UNKNOWN inspections as NG', () => {
  const records = [
    { overall_status: 'NG', hood_status: 'NG', mask_status: 'PASS', suit_status: 'PASS', gloves_status: 'NG', shoes_status: 'PASS', inspect_time: '2026-10-17 09:00:00' },
    { overall_status: 'PASS', hood_status: 'PASS', mask_status: 'PASS', suit_status: 'PASS', gloves_status: 'PASS', shoes_status: 'PASS', inspect_time: '2026-10-17 10:00:00' },
    { overall_status: 'UNKNOWN', hood_status: 'PASS', mask_status: 'UNKNOWN', suit_status: 'PASS', gloves_status: 'PASS', shoes_status: 'UNKNOWN', inspect_time: '2026-10-18 11:00:00' },
  ]

  assert.deepEqual(createStatisticsSummary(records), { total: 3, passed: 1, failed: 2, passRate: 33.3 })
  assert.deepEqual(createNgStatistics(records), { hood: 1, mask: 1, suit: 0, gloves: 1, shoes: 1 })
  assert.deepEqual(createRecentFailedInspections(records).map(({ ngReason }) => ngReason), [
    '無塵帽、手套未通過',
    '口罩、無塵鞋未通過',
  ])
  assert.deepEqual(createDailyTrend(records), [
    { date: '2026-10-17', total: 2, passed: 1, failed: 1 },
    { date: '2026-10-18', total: 1, passed: 0, failed: 1 },
  ])
})

test('legacy UNKNOWN inspections count as NG for the pass rate', () => {
  assert.deepEqual(createStatisticsSummary([{ overall_status: 'UNKNOWN' }]), {
    total: 1, passed: 0, failed: 1, passRate: 0,
  })
})

test('legacy boolean records retain their saved PASS and NG values without guessing missing item failures', () => {
  const records = [{ passed: 0, hood_passed: 1, mask_passed: 1, suit_passed: 0, gloves_passed: 1, shoes_passed: 1 }]
  assert.deepEqual(createStatisticsSummary(records), { total: 1, passed: 0, failed: 1, passRate: 0 })
  assert.deepEqual(createNgStatistics(records), { hood: 0, mask: 0, suit: 1, gloves: 0, shoes: 0 })
})
