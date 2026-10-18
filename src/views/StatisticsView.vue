<template>
  <section class="page-view statistics-view" aria-labelledby="statistics-title">
    <header class="statistics-header">
      <div class="statistics-heading">
        <p class="eyebrow">STATISTICS OVERVIEW</p>
        <h1 id="statistics-title">統計總覽</h1>
      </div>

      <div class="statistics-period" aria-label="統計期間篩選">
        <div class="statistics-period__presets" role="group" aria-label="快速選擇期間">
          <button
            v-for="option in periodOptions"
            :key="option.value"
            class="statistics-period__button"
            :class="{ 'is-active': selectedPeriod === option.value }"
            type="button"
            :aria-pressed="selectedPeriod === option.value"
            @click="selectPeriod(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
        <div v-if="selectedPeriod === 'custom'" class="statistics-period__custom">
          <label>
            <span>開始</span>
            <input v-model="customStartDate" type="date" @change="loadCustomPeriod" />
          </label>
          <span class="statistics-period__separator">～</span>
          <label>
            <span>結束</span>
            <input v-model="customEndDate" type="date" @change="loadCustomPeriod" />
          </label>
        </div>
        <p class="statistics-period__range">{{ periodLabel }}</p>
        <p v-if="validationMessage" class="statistics-message statistics-message--error" role="alert">
          {{ validationMessage }}
        </p>
      </div>
    </header>

    <div class="statistics-summary" aria-label="檢查統計摘要">
      <article class="statistics-summary-card">
        <span class="statistics-summary-card__label">總檢查筆數</span>
        <strong class="statistics-summary-card__value">{{ summary.total }}</strong>
        <span class="statistics-summary-card__note">目前統計期間</span>
      </article>
      <article class="statistics-summary-card statistics-summary-card--passed">
        <span class="statistics-summary-card__label">通過筆數</span>
        <strong class="statistics-summary-card__value">{{ summary.passed }}</strong>
        <span class="statistics-summary-card__note">檢查結果通過</span>
      </article>
      <article class="statistics-summary-card statistics-summary-card--failed">
        <span class="statistics-summary-card__label">未通過筆數</span>
        <strong class="statistics-summary-card__value">{{ summary.failed }}</strong>
        <span class="statistics-summary-card__note">需要留意的紀錄</span>
      </article>
      <article class="statistics-summary-card statistics-summary-card--unknown">
        <span class="statistics-summary-card__label">無法判定筆數</span>
        <strong class="statistics-summary-card__value">{{ summary.unknown }}</strong>
        <span class="statistics-summary-card__note">不計入通過率</span>
      </article>
      <article class="statistics-summary-card">
        <span class="statistics-summary-card__label">通過率</span>
        <strong class="statistics-summary-card__value">{{ summary.passRate === null ? '—' : summary.passRate }}<small v-if="summary.passRate !== null">%</small></strong>
        <span class="statistics-summary-card__note">PASS / (PASS + NG)</span>
      </article>
    </div>

    <div class="statistics-panels">
      <section class="statistics-panel statistics-panel--reasons" aria-labelledby="ng-statistics-title">
        <header class="statistics-panel__header">
          <div>
            <p class="section-kicker">FAILURE BREAKDOWN</p>
            <h2 id="ng-statistics-title">NG 原因統計</h2>
          </div>
          <span class="statistics-panel__caption">依未通過項目計數</span>
        </header>

        <p v-if="errorMessage" class="statistics-empty statistics-empty--error" role="alert">
          {{ errorMessage }}
        </p>
        <div v-else class="statistics-reason-list" :aria-busy="loading">
          <div v-for="item in ngItems" :key="item.key" class="statistics-reason-row">
            <span class="statistics-reason-row__label">{{ item.label }}</span>
            <div class="statistics-reason-row__track" aria-hidden="true">
              <span :style="{ width: `${item.width}%` }"></span>
            </div>
            <strong class="statistics-reason-row__count">{{ item.count }}</strong>
          </div>
          <p v-if="loading" class="statistics-loading">正在讀取統計資料…</p>
        </div>
      </section>

      <section class="statistics-panel statistics-panel--recent" aria-labelledby="recent-failures-title">
        <header class="statistics-panel__header">
          <div>
            <p class="section-kicker">RECENT FAILED CHECKS</p>
            <h2 id="recent-failures-title">最近未通過紀錄</h2>
          </div>
          <span class="statistics-panel__caption">最多顯示 5 筆</span>
        </header>

        <p v-if="errorMessage" class="statistics-empty statistics-empty--error" role="alert">
          {{ errorMessage }}
        </p>
        <div v-else-if="loading" class="statistics-empty" aria-live="polite">正在讀取紀錄…</div>
        <div v-else-if="recentFailures.length === 0" class="statistics-empty">
          目前期間沒有未通過紀錄
        </div>
        <div v-else class="statistics-failure-list">
          <RouterLink
            v-for="record in recentFailures"
            :key="record.id"
            class="statistics-failure-row"
            :to="`/history/${record.id}`"
          >
            <time class="statistics-failure-row__time" :datetime="record.inspectTime">
              {{ formatInspectionTime(record.inspectTime) }}
            </time>
            <span class="statistics-failure-row__operator">{{ formatOperatorNo(record.operatorNo) }}</span>
            <span class="statistics-failure-row__reason">{{ record.ngReason }}</span>
            <span class="statistics-failure-row__arrow" aria-hidden="true">→</span>
          </RouterLink>
        </div>
      </section>
      <section class="statistics-panel statistics-panel--trend" aria-labelledby="daily-trend-title">
        <header class="statistics-panel__header">
          <div>
            <p class="section-kicker">DAILY INSPECTION TREND</p>
            <h2 id="daily-trend-title">每日檢查結果</h2>
          </div>
          <span class="statistics-panel__caption">PASS · NG · UNKNOWN</span>
        </header>
        <div v-if="errorMessage" class="statistics-empty statistics-empty--error" role="alert">{{ errorMessage }}</div>
        <div v-else-if="loading" class="statistics-empty" aria-live="polite">正在讀取統計資料…</div>
        <div v-else-if="dailyTrend.length === 0" class="statistics-empty">目前期間沒有檢查紀錄</div>
        <div v-else class="statistics-trend-list">
          <div v-for="day in dailyTrendItems" :key="day.date" class="statistics-trend-row">
            <time :datetime="day.date">{{ formatDate(day.date) }}</time>
            <div class="statistics-trend-track" :aria-label="`PASS ${day.passed}、NG ${day.failed}、無法判定 ${day.unknown}`">
              <span class="statistics-trend-track__passed" :style="{ width: `${day.passedWidth}%` }"></span>
              <span class="statistics-trend-track__failed" :style="{ width: `${day.failedWidth}%` }"></span>
              <span class="statistics-trend-track__unknown" :style="{ width: `${day.unknownWidth}%` }"></span>
            </div>
            <strong>{{ day.total }}</strong>
            <small>通過 {{ day.passed }} · 未通過 {{ day.failed }} · 無法判定 {{ day.unknown }}</small>
          </div>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { getStatisticsData } from '../services/statisticsService'
import { formatOperatorNo } from '../utils/operatorFormat'
import '../assets/styles/StatisticsView.css'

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

const selectedPeriod = ref('today')
const customStartDate = ref('')
const customEndDate = ref('')
const rangeStart = ref('')
const rangeEnd = ref('')
const summary = ref({ total: 0, passed: 0, failed: 0, unknown: 0, passRate: null })
const ngStatistics = ref({ hood: 0, mask: 0, suit: 0, gloves: 0, shoes: 0 })
const recentFailures = ref([])
const dailyTrend = ref([])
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
const dailyTrendItems = computed(() => {
  const maximum = Math.max(0, ...dailyTrend.value.map(({ total }) => Number(total) || 0))
  return dailyTrend.value.map((day) => ({
    ...day,
    passedWidth: maximum ? day.passed / maximum * 100 : 0,
    failedWidth: maximum ? day.failed / maximum * 100 : 0,
    unknownWidth: maximum ? day.unknown / maximum * 100 : 0,
  }))
})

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
    recentFailures.value = result.recentFailedInspections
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

onMounted(() => {
  const range = getPresetRange('today')
  refreshStatistics(range.startDate, range.endDate)
})
</script>
