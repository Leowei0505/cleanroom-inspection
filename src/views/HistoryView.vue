<template>
  <section class="page-view history-view">
    <div class="page-heading history-page-heading">
      <div class="history-page-heading__title">
        <p class="eyebrow">{{ $tr("INSPECTION ARCHIVE") }}</p>
        <h1>{{ $tr("歷史紀錄") }}</h1>
      </div>
      <div class="history-page-heading__controls">
        <div class="history-control-group history-control-group--status">
          <div class="filter-group" role="group" :aria-label="$tr(&quot;篩選檢查結果&quot;)">
            <button v-for="option in filters" :key="option.key" class="filter-button" :class="{ 'filter-button--selected': filter === option.key }" type="button" @click="filter = option.key">
              {{ $tr((option.label)) }}<span v-if="option.key === 'all'"> {{ $tr((allCount)) }}</span>
            </button>
          </div>
        </div>
        <div class="history-control-group history-control-group--dates">
          <div class="date-filter" role="group" :aria-label="$tr(&quot;依日期範圍篩選&quot;)">
            <label class="date-filter__field"><span>{{ $tr("開始日期") }}</span><input v-model="startDate" type="date" :aria-label="$tr(&quot;開始日期&quot;)"></label>
            <span class="date-filter__separator" aria-hidden="true">{{ $tr("至") }}</span>
            <label class="date-filter__field"><span>{{ $tr("結束日期") }}</span><input v-model="endDate" type="date" :aria-label="$tr(&quot;結束日期&quot;)"></label>
            <button v-if="startDate || endDate" class="date-filter__clear" type="button" @click="clearDateRange">{{ $tr("清除") }}</button>
          </div>
        </div>
        <div class="history-control-group history-control-group--count">
          <span class="record-count">{{ $tr("共") }} <strong>{{ $tr((entries.length)) }}</strong> {{ $tr("筆") }}</span>
        </div>
      </div>
    </div>

    <p v-if="loadError" class="history-load-error" role="alert">{{ $tr((loadError)) }}</p>
    <div class="history-table panel">
      <div class="history-row history-table__header-row"><span>{{ $tr("檢查紀錄") }}</span><span>{{ $tr("檢查時間") }}</span><span>{{ $tr("結果") }}</span><span></span></div>
      <RouterLink v-for="entry in visibleEntries" :key="entry.id" class="history-row" :class="{ 'history-row--passed': getStatus(entry) === 'PASS', 'history-row--failed': getStatus(entry) === 'NG', 'history-row--unknown': getStatus(entry) === 'UNKNOWN' }" :to="`/history/${entry.id}`">
        <span class="history-row__identity"><strong>{{ $tr((entry.inspection_code)) }}</strong><small>{{ $tr("操作員") }} {{ $tr((formatOperatorNo(entry.operator_no))) }}</small></span>
        <time>{{ $tr((entry.inspect_time)) }}</time>
        <span><b class="result-badge" :class="`result-badge--${getStatus(entry).toLowerCase()}`">{{ $tr((statusLabel(getStatus(entry)))) }}</b></span>
        <span class="history-row__open-indicator">→</span>
      </RouterLink>
      <div v-if="!isLoading && entries.length === 0" class="empty-state">{{ $tr("目前沒有符合條件的紀錄。") }}</div>
      <div v-if="isLoading" class="empty-state">{{ $tr("正在讀取本機紀錄…") }}</div>
    </div>

    <div v-if="pageCount > 1" class="history-pagination" :aria-label="$tr(&quot;歷史紀錄頁碼&quot;)">
      <span class="history-pagination__summary">{{ $tr("第") }} {{ $tr((currentPage)) }} / {{ $tr((pageCount)) }} {{ $tr("頁") }}</span>
      <button class="history-pagination__arrow" type="button" :aria-label="$tr(&quot;上一頁&quot;)" :disabled="currentPage === 1" @click="currentPage -= 1">‹</button>
      <button v-for="page in pageCount" :key="page" class="history-pagination__page" :class="{ 'history-pagination__page--active': currentPage === page }" type="button" :aria-label="$tr((`第 ${page} 頁`))" :aria-current="currentPage === page ? 'page' : undefined" @click="currentPage = page">{{ $tr((page)) }}</button>
      <button class="history-pagination__arrow" type="button" :aria-label="$tr(&quot;下一頁&quot;)" :disabled="currentPage === pageCount" @click="currentPage += 1">›</button>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getAllInspections, getFailedInspections, getPassedInspections, getUnknownInspections, INSPECTION_RECORDS_CHANGED_EVENT } from '../services/database'
import { getOverallInspectionStatus } from '../services/inspectionPersistenceGuard.js'
import { formatOperatorNo } from '../utils/operatorFormat'
import '../assets/styles/HistoryView.css'
import '../assets/styles/OverviewLayout.css'

const filter = ref('all')
const startDate = ref('')
const endDate = ref('')
const currentPage = ref(1)
const pageSize = 10
const filters = [{ key: 'all', label: '全部' }, { key: 'passed', label: '通過' }, { key: 'failed', label: '未通過' }, { key: 'unknown', label: '待複核' }]
const entries = ref([])
const allCount = ref(0)
const isLoading = ref(true)
const loadError = ref('')
let requestNumber = 0

const pageCount = computed(() => Math.ceil(entries.value.length / pageSize))
const visibleEntries = computed(() => {
  const startIndex = (currentPage.value - 1) * pageSize
  return entries.value.slice(startIndex, startIndex + pageSize)
})

watch([filter, startDate, endDate], () => {
  currentPage.value = 1
  refreshEntries()
}, { immediate: true })

onMounted(() => window.addEventListener(INSPECTION_RECORDS_CHANGED_EVENT, refreshEntries))
onBeforeUnmount(() => window.removeEventListener(INSPECTION_RECORDS_CHANGED_EVENT, refreshEntries))

async function refreshEntries() {
  const requestId = ++requestNumber
  const dateFilters = {
    ...(startDate.value ? { startDate: startDate.value } : {}),
    ...(endDate.value ? { endDate: endDate.value } : {}),
  }
  isLoading.value = true
  loadError.value = ''

  try {
    const [filtered, all] = await Promise.all([
      filter.value === 'passed'
        ? getPassedInspections(dateFilters)
        : filter.value === 'failed'
          ? getFailedInspections(dateFilters)
          : filter.value === 'unknown'
            ? getUnknownInspections(dateFilters)
            : getAllInspections(dateFilters),
      getAllInspections(dateFilters),
    ])
    if (requestId !== requestNumber) return
    entries.value = filtered
    allCount.value = all.length
    if (currentPage.value > Math.max(1, Math.ceil(filtered.length / pageSize))) currentPage.value = 1
  } catch (error) {
    console.error('讀取歷史紀錄失敗：', error)
    if (requestId === requestNumber) loadError.value = '無法讀取本機資料庫中的檢查紀錄。'
  } finally {
    if (requestId === requestNumber) isLoading.value = false
  }
}

function getStatus(entry) { return getOverallInspectionStatus(entry) }
function statusLabel(status) { return status === 'PASS' ? '通過' : status === 'NG' ? '未通過' : '待複核' }

function clearDateRange() {
  startDate.value = ''
  endDate.value = ''
}
</script>
