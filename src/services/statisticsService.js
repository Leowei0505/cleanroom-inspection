import { getInspections } from './database.js'
import {
  createDailyTrend,
  createNgStatistics,
  createRecentFailedInspections,
  createRecentReviewInspections,
  createReviewStatistics,
  createStatisticsSummary,
} from '../utils/inspectionStatistics.js'

async function getRecords(startDate, endDate) {
  return getInspections({ startDate, endDate })
}

export async function getStatisticsSummary(startDate, endDate) {
  return createStatisticsSummary(await getRecords(startDate, endDate))
}

export async function getNgStatistics(startDate, endDate) {
  return createNgStatistics(await getRecords(startDate, endDate))
}

export async function getRecentFailedInspections(startDate, endDate, limit = 5) {
  return createRecentFailedInspections(await getRecords(startDate, endDate), limit)
}

export async function getRecentReviewInspections(startDate, endDate, limit = 5) {
  return createRecentReviewInspections(await getRecords(startDate, endDate), limit)
}

export async function getStatisticsData(startDate, endDate) {
  const records = await getRecords(startDate, endDate)
  return {
    summary: createStatisticsSummary(records),
    ngStatistics: createNgStatistics(records),
    reviewStatistics: createReviewStatistics(records),
    recentFailedInspections: createRecentFailedInspections(records),
    recentReviewInspections: createRecentReviewInspections(records),
    dailyTrend: createDailyTrend(records),
  }
}
