<template>
  <section class="page-view statistics-view" aria-labelledby="statistics-title">
    <header class="statistics-header">
      <div class="statistics-heading">
        <p class="eyebrow">{{ $tr("STATISTICS OVERVIEW") }}</p>
        <h1 id="statistics-title">{{ $tr("統計總覽") }}</h1>
      </div>

      <div class="statistics-period" :aria-label="$tr(&quot;統計期間篩選&quot;)">
        <div class="statistics-period__presets" role="group" :aria-label="$tr(&quot;快速選擇期間&quot;)">
          <button
            v-for="option in periodOptions"
            :key="option.value"
            class="statistics-period__button"
            :class="{ 'is-active': selectedPeriod === option.value }"
            type="button"
            :aria-pressed="selectedPeriod === option.value"
            @click="selectPeriod(option.value)"
          >
            {{ $tr((option.label)) }}
          </button>
        </div>
        <div v-if="selectedPeriod === 'custom'" class="statistics-period__custom">
          <label>
            <span>{{ $tr("開始") }}</span>
            <input v-model="customStartDate" type="date" @change="loadCustomPeriod" />
          </label>
          <span class="statistics-period__separator">～</span>
          <label>
            <span>{{ $tr("結束") }}</span>
            <input v-model="customEndDate" type="date" @change="loadCustomPeriod" />
          </label>
        </div>
        <p class="statistics-period__range">{{ $tr((periodLabel)) }}</p>
        <p v-if="validationMessage" class="statistics-message statistics-message--error" role="alert">
          {{ $tr((validationMessage)) }}
        </p>
      </div>
    </header>

    <div class="statistics-summary" :aria-label="$tr(&quot;檢查統計摘要&quot;)">
      <article class="statistics-summary-card">
        <span class="statistics-summary-card__label">{{ $tr("總檢查筆數") }}</span>
        <strong class="statistics-summary-card__value">{{ $tr((summary.total)) }}</strong>
        <span class="statistics-summary-card__note">{{ $tr("目前統計期間") }}</span>
      </article>
      <article class="statistics-summary-card statistics-summary-card--passed">
        <span class="statistics-summary-card__label">{{ $tr("通過筆數") }}</span>
        <strong class="statistics-summary-card__value">{{ $tr((summary.passed)) }}</strong>
        <span class="statistics-summary-card__note">{{ $tr("檢查結果通過") }}</span>
      </article>
      <article class="statistics-summary-card statistics-summary-card--failed">
        <span class="statistics-summary-card__label">{{ $tr("未通過筆數") }}</span>
        <strong class="statistics-summary-card__value">{{ $tr((summary.failed)) }}</strong>
        <span class="statistics-summary-card__note">{{ $tr("需要留意的紀錄") }}</span>
      </article>
      <article class="statistics-summary-card statistics-summary-card--review">
        <span class="statistics-summary-card__label">{{ $tr("待複核筆數") }}</span>
        <strong class="statistics-summary-card__value">{{ $tr((summary.review)) }}</strong>
        <span class="statistics-summary-card__note">{{ $tr("已列入總筆數，尚未計入通過率") }}</span>
      </article>
      <article class="statistics-summary-card">
        <span class="statistics-summary-card__label">{{ $tr("通過率") }}</span>
        <strong class="statistics-summary-card__value">{{ $tr((summary.passRate === null ? '—' : summary.passRate)) }}<small v-if="summary.passRate !== null">%</small></strong>
        <span class="statistics-summary-card__note">PASS / (PASS + NG)</span>
      </article>
    </div>

    <div class="statistics-panels">
      <section class="statistics-panel statistics-panel--reasons" aria-labelledby="ng-statistics-title">
        <header class="statistics-panel__header">
          <div>
            <p class="section-kicker">{{ $tr("FAILURE BREAKDOWN") }}</p>
            <h2 id="ng-statistics-title">{{ $tr("NG 原因統計") }}</h2>
          </div>
          <span class="statistics-panel__caption">{{ $tr("依未通過項目計數") }}</span>
        </header>

        <p v-if="errorMessage" class="statistics-empty statistics-empty--error" role="alert">
          {{ $tr((errorMessage)) }}
        </p>
        <div v-else class="statistics-reason-list" :aria-busy="loading">
          <div v-for="item in ngItems" :key="item.key" class="statistics-reason-row">
            <span class="statistics-reason-row__label">{{ $tr((item.label)) }}</span>
            <div class="statistics-reason-row__track" aria-hidden="true">
              <span :style="{ width: `${item.width}%` }"></span>
            </div>
            <strong class="statistics-reason-row__count">{{ $tr((item.count)) }}</strong>
          </div>
          <p v-if="loading" class="statistics-loading">{{ $tr("正在讀取統計資料…") }}</p>
        </div>
      </section>

      <section class="statistics-panel statistics-panel--reviews" aria-labelledby="review-statistics-title">
        <header class="statistics-panel__header">
          <div>
            <p class="section-kicker">{{ $tr("REVIEW BREAKDOWN") }}</p>
            <h2 id="review-statistics-title">{{ $tr("待複核項目統計") }}</h2>
          </div>
          <span class="statistics-panel__caption">{{ $tr("依待複核項目計數") }}</span>
        </header>

        <p v-if="errorMessage" class="statistics-empty statistics-empty--error" role="alert">
          {{ $tr((errorMessage)) }}
        </p>
        <div v-else class="statistics-reason-list" :aria-busy="loading">
          <div v-for="item in reviewItems" :key="item.key" class="statistics-reason-row statistics-reason-row--review">
            <span class="statistics-reason-row__label">{{ $tr((item.label)) }}</span>
            <div class="statistics-reason-row__track" aria-hidden="true">
              <span :style="{ width: `${item.width}%` }"></span>
            </div>
            <strong class="statistics-reason-row__count">{{ $tr((item.count)) }}</strong>
          </div>
          <p v-if="loading" class="statistics-loading">{{ $tr("正在讀取統計資料…") }}</p>
        </div>
      </section>

      <section class="statistics-panel statistics-panel--recent" aria-labelledby="recent-failures-title">
        <header class="statistics-panel__header">
          <div>
            <p class="section-kicker">{{ $tr("RECENT FAILED CHECKS") }}</p>
            <h2 id="recent-failures-title">{{ $tr("最近未通過紀錄") }}</h2>
          </div>
          <span class="statistics-panel__caption">{{ $tr("最多顯示 5 筆") }}</span>
        </header>

        <p v-if="errorMessage" class="statistics-empty statistics-empty--error" role="alert">
          {{ $tr((errorMessage)) }}
        </p>
        <div v-else-if="loading" class="statistics-empty" aria-live="polite">{{ $tr("正在讀取紀錄…") }}</div>
        <div v-else-if="recentFailures.length === 0" class="statistics-empty">
          {{ $tr("目前期間沒有未通過紀錄") }}
        </div>
        <div v-else class="statistics-failure-list">
          <RouterLink
            v-for="record in recentFailures"
            :key="record.id"
            class="statistics-failure-row"
            :to="`/history/${record.id}`"
          >
            <time class="statistics-failure-row__time" :datetime="record.inspectTime">
              {{ $tr((formatInspectionTime(record.inspectTime))) }}
            </time>
            <span class="statistics-failure-row__operator">{{ $tr((formatOperatorNo(record.operatorNo))) }}</span>
            <span class="statistics-failure-row__reason">{{ $tr((record.ngReason)) }}</span>
            <span class="statistics-failure-row__arrow" aria-hidden="true">→</span>
          </RouterLink>
        </div>
      </section>
      <section class="statistics-panel statistics-panel--recent-review" aria-labelledby="recent-reviews-title">
        <header class="statistics-panel__header">
          <div>
            <p class="section-kicker">{{ $tr("RECENT REVIEWS") }}</p>
            <h2 id="recent-reviews-title">{{ $tr("最近含待複核項目的紀錄") }}</h2>
          </div>
          <span class="statistics-panel__caption">{{ $tr("最多顯示 5 筆") }}</span>
        </header>

        <p v-if="errorMessage" class="statistics-empty statistics-empty--error" role="alert">
          {{ $tr((errorMessage)) }}
        </p>
        <div v-else-if="loading" class="statistics-empty" aria-live="polite">{{ $tr("正在讀取紀錄…") }}</div>
        <div v-else-if="recentReviews.length === 0" class="statistics-empty">
          {{ $tr("目前期間沒有待複核紀錄") }}
        </div>
        <div v-else class="statistics-failure-list">
          <RouterLink
            v-for="record in recentReviews"
            :key="record.id"
            class="statistics-failure-row statistics-failure-row--review"
            :to="`/history/${record.id}`"
          >
            <time class="statistics-failure-row__time" :datetime="record.inspectTime">
              {{ $tr((formatInspectionTime(record.inspectTime))) }}
            </time>
            <span class="statistics-failure-row__operator">{{ $tr((formatOperatorNo(record.operatorNo))) }}</span>
            <span class="statistics-failure-row__reason">{{ $tr((record.reviewReason)) }}</span>
            <span class="statistics-failure-row__arrow" aria-hidden="true">→</span>
          </RouterLink>
        </div>
      </section>
      <section class="statistics-panel statistics-panel--trend" aria-labelledby="daily-trend-title">
        <header class="statistics-panel__header">
          <div>
            <p class="section-kicker">{{ $tr("DAILY INSPECTION TREND") }}</p>
            <h2 id="daily-trend-title">{{ $tr("每日檢查結果") }}</h2>
          </div>
          <div class="statistics-chart-legend">
            <span><i class="statistics-chart-legend__pass"></i>{{ $tr('通過') }}</span>
            <span><i class="statistics-chart-legend__ng"></i>{{ $tr('未通過') }}</span>
            <span><i class="statistics-chart-legend__review"></i>{{ $tr('待複核') }}</span>
          </div>
        </header>
        <div v-if="errorMessage" class="statistics-empty statistics-empty--error" role="alert">{{ $tr((errorMessage)) }}</div>
        <div v-else-if="loading" class="statistics-empty" aria-live="polite">{{ $tr("正在讀取統計資料…") }}</div>
        <div v-else-if="dailyTrend.length === 0" class="statistics-empty">{{ $tr("目前期間沒有檢查紀錄") }}</div>
        <div v-else-if="selectedTrendDay" class="statistics-daily-detail">
          <header class="statistics-daily-detail__header">
            <div>
              <strong>{{ formatDate(selectedTrendDay.date) }} · {{ $tr("當日結果分佈") }}</strong>
              <small>{{ $tr("每日檢查結果") }} {{ $tr((selectedTrendDay.total)) }} {{ $tr("筆") }}</small>
            </div>
            <button class="statistics-daily-detail__back" type="button" @click="selectedTrendDate = ''">{{ $tr("返回每日長條圖") }}</button>
          </header>
          <div class="statistics-daily-detail__content">
            <div class="statistics-daily-pie" role="img" :aria-label="selectedTrendPieAriaLabel" :style="{ background: selectedTrendPieGradient }">
              <div class="statistics-daily-pie__center">
                <strong>{{ selectedTrendDay.total }}</strong>
                <span>{{ $tr("筆檢查") }}</span>
              </div>
            </div>
            <div class="statistics-daily-pie__legend">
              <div v-for="slice in selectedTrendSlices" :key="slice.key" class="statistics-daily-pie__row">
                <i :style="{ background: slice.color }" aria-hidden="true"></i>
                <span>{{ $tr((slice.label)) }}</span>
                <strong>{{ slice.count }}</strong>
                <small>{{ slice.percent }}%</small>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="statistics-chart" :style="{ '--trend-count': Math.max(1, dailyTrendItems.length), '--tick-count': chartTicks.length - 1 }">
          <div class="statistics-chart__axis" aria-hidden="true">
            <span v-for="(tick, index) in chartTicks" :key="tick" :style="{ top: 'calc(4px + ' + index * 100 / (chartTicks.length - 1) + '%)' }">{{ tick }}</span>
          </div>
          <div class="statistics-chart__scroll" tabindex="0" :aria-label="$tr('每日檢查結果')">
          <div class="statistics-trend-list statistics-trend-list--columns">
          <button
            v-for="day in dailyTrendItems"
            :key="day.date"
            class="statistics-trend-row"
            :class="{ 'is-active': selectedTrendDate === day.date || (rangeStart === day.date && rangeEnd === day.date) }"
            type="button"
            :aria-pressed="selectedTrendDate === day.date || (rangeStart === day.date && rangeEnd === day.date)"
            @click="selectTrendDay(day.date)"
          >
            <div class="statistics-trend-track" :style="{ '--passed-share': `${day.passedWidth}%`, '--failed-share': `${day.failedWidth}%`, '--review-share': `${day.reviewWidth}%` }" :aria-label="$tr((`通過 ${day.passed}、未通過 ${day.failed}、待複核 ${day.review}`))">
              <span class="statistics-trend-track__passed"></span>
              <span class="statistics-trend-track__failed"></span>
              <span class="statistics-trend-track__review"></span>
            </div>
            <strong>{{ $tr((day.total)) }}</strong>
            <time :datetime="day.date" :title="formatDate(day.date)">{{ formatChartDate(day.date) }}</time>
            <small>{{ $tr("通過") }} {{ $tr((day.passed)) }} {{ $tr("· 未通過") }} {{ $tr((day.failed)) }} {{ $tr("· 待複核") }} {{ $tr((day.review)) }}</small>
          </button>
          </div>
          </div>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { getStatisticsData } from '../services/statisticsService'
import { INSPECTION_RECORDS_CHANGED_EVENT } from '../services/database'
import { formatOperatorNo } from '../utils/operatorFormat'
import '../assets/styles/StatisticsView.css'
import '../assets/styles/OverviewLayout.css'

const periodOptions = [
  { label: '今天', value: 'today' },
  { label: '7 天', value: '7days' },
  { label: '30 天', value: '30days' },
  { label: '自訂', value: 'custom' },
]

const itemDefinitions = [
  { key: 'hood', label: '無塵帽' },
  { key: 'mask', label: '口罩' },
  { key: 'suit', label: '無塵衣' },
  { key: 'gloves', label: '手套' },
  { key: 'shoes', label: '無塵鞋' },
]

const selectedPeriod = ref('7days')
const customStartDate = ref('')
const customEndDate = ref('')
const rangeStart = ref('')
const rangeEnd = ref('')
const summary = ref({ total: 0, passed: 0, failed: 0, review: 0, passRate: null })
const ngStatistics = ref({ hood: 0, mask: 0, suit: 0, gloves: 0, shoes: 0 })
const reviewStatistics = ref({ hood: 0, mask: 0, suit: 0, gloves: 0, shoes: 0 })
const recentFailures = ref([])
const recentReviews = ref([])
const dailyTrend = ref([])
const selectedTrendDate = ref('')
const loading = ref(false)
const errorMessage = ref('')
const validationMessage = ref('')
let currentRequest = 0

const periodLabel = computed(() => {
  if (!rangeStart.value || !rangeEnd.value) return '請選擇統計期間'
  return `${formatDate(rangeStart.value)} ～ ${formatDate(rangeEnd.value)}`
})

const ngItems = computed(() => {
  const maximum = Math.max(0, ...itemDefinitions.map(({ key }) => Number(ngStatistics.value[key]) || 0))
  return itemDefinitions.map((item) => {
    const count = Number(ngStatistics.value[item.key]) || 0
    return { ...item, count, width: maximum === 0 ? 0 : (count / maximum) * 100 }
  })
})
const reviewItems = computed(() => {
  const maximum = Math.max(0, ...itemDefinitions.map(({ key }) => Number(reviewStatistics.value[key]) || 0))
  return itemDefinitions.map((item) => {
    const count = Number(reviewStatistics.value[item.key]) || 0
    return { ...item, count, width: maximum === 0 ? 0 : (count / maximum) * 100 }
  })
})
const chartPeak = computed(() => Math.max(1, ...dailyTrend.value.map(({ total }) => Number(total) || 0)))
const chartTickCount = computed(() => Math.min(5, chartPeak.value))
const chartStep = computed(() => Math.ceil(chartPeak.value / chartTickCount.value))
const chartMax = computed(() => chartStep.value * chartTickCount.value)
const chartTicks = computed(() => Array.from({ length: chartTickCount.value + 1 }, (_, i) => (chartTickCount.value - i) * chartStep.value))
const dailyTrendItems = computed(() => {
  const maximum = chartMax.value
  return [...dailyTrend.value].sort((a, b) => a.date.localeCompare(b.date)).map((day) => ({
    ...day,
    passedWidth: maximum ? day.passed / maximum * 100 : 0,
    failedWidth: maximum ? day.failed / maximum * 100 : 0,
    reviewWidth: maximum ? day.review / maximum * 100 : 0,
  }))
})
const selectedTrendDay = computed(() => dailyTrendItems.value.find(day => day.date === selectedTrendDate.value) || null)
const selectedTrendSlices = computed(() => {
  const day = selectedTrendDay.value
  if (!day) return []
  const rows = [
    { key: 'passed', label: '通過', count: Number(day.passed) || 0, color: '#69a88e' },
    { key: 'failed', label: '未通過', count: Number(day.failed) || 0, color: '#d27f73' },
    { key: 'review', label: '待複核', count: Number(day.review) || 0, color: '#d6a449' },
  ]
  const total = rows.reduce((sum, row) => sum + row.count, 0)
  return rows.map(row => ({ ...row, percent: total ? Math.round(row.count / total * 100) : 0 }))
})
const selectedTrendPieGradient = computed(() => {
  const total = selectedTrendSlices.value.reduce((sum, row) => sum + row.count, 0)
  if (!total) return 'conic-gradient(#dfe8e4 0% 100%)'
  let edge = 0
  const stops = selectedTrendSlices.value.filter(row => row.count > 0).map(row => {
    const start = edge
    edge += row.count / total * 100
    return `${row.color} ${start.toFixed(2)}% ${edge.toFixed(2)}%`
  })
  return `conic-gradient(${stops.join(', ')})`
})
const selectedTrendPieAriaLabel = computed(() => {
  const day = selectedTrendDay.value
  if (!day) return ''
  const counts = selectedTrendSlices.value.map(row => `${row.label} ${row.count}`).join('，')
  return `${formatDate(day.date)}，${counts}`
})

function formatChartDate(date) {
  const [, month, day] = String(date).split('-')
  return `${Number(month)}/${Number(day)}`
}

function toLocalDateInput(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function getPresetRange(period) {
  const end = new Date()
  end.setHours(0, 0, 0, 0)
  const start = new Date(end)
  if (period === '7days') start.setDate(start.getDate() - 6)
  if (period === '30days') start.setDate(start.getDate() - 29)
  return { startDate: toLocalDateInput(start), endDate: toLocalDateInput(end) }
}

function formatDate(dateString) {
  return dateString.replaceAll('-', '/')
}

function formatInspectionTime(dateTime) {
  if (!dateTime) return '—'
  const value = String(dateTime)
  const datePart = value.slice(5, 10).replace('-', '/')
  const timePart = value.slice(11, 16)
  return timePart ? `${datePart} ${timePart}` : value
}

async function refreshStatistics(startDate, endDate) {
  const requestId = ++currentRequest
  rangeStart.value = startDate
  rangeEnd.value = endDate
  loading.value = true
  errorMessage.value = ''
  validationMessage.value = ''

  try {
    const result = await getStatisticsData(startDate, endDate)
    if (requestId !== currentRequest) return
    summary.value = result.summary
    ngStatistics.value = result.ngStatistics
    reviewStatistics.value = result.reviewStatistics
    recentFailures.value = result.recentFailedInspections
    recentReviews.value = result.recentReviewInspections
    dailyTrend.value = result.dailyTrend
  } catch (error) {
    if (requestId !== currentRequest) return
    errorMessage.value = '統計資料讀取失敗，請確認本機資料庫已初始化後重新整理。'
    console.error('讀取統計總覽失敗：', error)
  } finally {
    if (requestId === currentRequest) loading.value = false
  }
}

function selectPeriod(period) {
  selectedTrendDate.value = ''
  selectedPeriod.value = period
  validationMessage.value = ''
  if (period === 'custom') {
    customStartDate.value = rangeStart.value || toLocalDateInput(new Date())
    customEndDate.value = rangeEnd.value || toLocalDateInput(new Date())
    return
  }
  const range = getPresetRange(period)
  refreshStatistics(range.startDate, range.endDate)
}

function loadCustomPeriod() {
  selectedTrendDate.value = ''
  if (!customStartDate.value || !customEndDate.value) {
    validationMessage.value = '請選擇開始日期與結束日期。'
    return
  }
  if (customStartDate.value > customEndDate.value) {
    validationMessage.value = '開始日期不可晚於結束日期。'
    return
  }
  refreshStatistics(customStartDate.value, customEndDate.value)
}

function selectTrendDay(date) {
  selectedTrendDate.value = date
}

onMounted(() => {
  const range = getPresetRange('7days')
  refreshStatistics(range.startDate, range.endDate)
  window.addEventListener(INSPECTION_RECORDS_CHANGED_EVENT, refreshCurrentStatistics)
})

onBeforeUnmount(() => window.removeEventListener(INSPECTION_RECORDS_CHANGED_EVENT, refreshCurrentStatistics))

function refreshCurrentStatistics() {
  if (rangeStart.value && rangeEnd.value) refreshStatistics(rangeStart.value, rangeEnd.value)
}
</script>
