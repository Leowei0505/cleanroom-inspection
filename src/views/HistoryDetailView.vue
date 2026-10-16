<template>
  <section class="page-view detail-view">
    <RouterLink class="back-link" to="/history">← 返回歷史紀錄</RouterLink>

    <template v-if="entry">
      <div class="page-heading">
        <div>
          <p class="eyebrow">RECORD DETAILS</p>
          <h1>檢查紀錄</h1>
          <p>{{ entry.inspection_code }} · {{ entry.inspect_time }}</p>
        </div>
        <b class="result-badge result-badge--large" :class="entry.passed ? 'result-badge--passed' : 'result-badge--failed'">{{ entry.passed ? '通過' : '未通過' }}</b>
      </div>

      <div class="detail-summary panel">
        <span class="section-kicker">OPERATOR</span>
        <strong>{{ formatOperatorNo(entry.operator_no) }}</strong>
        <p>操作員編號</p>
      </div>

      <div class="detail-items panel">
        <h2>檢查項目</h2>
        <div v-for="(item, index) in itemResults" :key="item.label" class="detail-item" :class="item.passed ? 'detail-item--passed' : 'detail-item--failed'">
          <span class="detail-item__index">0{{ index + 1 }}</span>
          <strong>{{ item.label }}</strong>
          <span class="detail-status" :class="item.passed ? 'detail-status--passed' : 'detail-status--failed'">{{ item.passed ? '通過' : '未通過' }}</span>
        </div>
      </div>

      <div v-if="entry.ng_reason" class="detail-ng-reason panel">
        <span class="section-kicker">NG REASON</span>
        <strong>{{ entry.ng_reason }}</strong>
      </div>

      <section class="detail-evidence panel" aria-labelledby="detail-evidence-title">
        <div class="detail-evidence__heading"><span class="section-kicker">PHOTO EVIDENCE</span><h2 id="detail-evidence-title">檢查照片</h2></div>
        <div v-if="entry.image_path && !imageUnavailable" class="detail-evidence__gallery">
          <div class="detail-evidence__photo-frame">
            <img class="detail-evidence__photo" :src="entry.image_path" :alt="`${entry.inspection_code} 檢查照片`" @error="imageUnavailable = true">
          </div>
        </div>
        <div v-else class="detail-evidence__empty">
          <span class="detail-evidence__placeholder-icon" aria-hidden="true">▧</span>
          <strong>{{ imageUnavailable ? '尚未放入測試圖片' : '尚未附上照片' }}</strong>
          <p>檢查照片會顯示於此；可將測試照片放在 public/test-images 資料夾。</p>
        </div>
      </section>
    </template>

    <div v-else-if="isLoading" class="panel empty-detail"><p>正在讀取檢查紀錄…</p></div>
    <div v-else class="panel empty-detail">
      <h1>找不到這筆紀錄</h1>
      <p>{{ loadError || '此 ID 不在本機資料庫中。' }}</p>
      <RouterLink class="button button-primary" to="/history">回到歷史紀錄</RouterLink>
    </div>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { getInspectionById, inspectionItems } from '../services/database'
import { formatOperatorNo } from '../utils/operatorFormat'
import '../assets/styles/HistoryDetailView.css'

const route = useRoute()
const entry = ref(null)
const isLoading = ref(true)
const imageUnavailable = ref(false)
const loadError = ref('')

const itemResults = computed(() => {
  if (!entry.value) return []
  const columns = ['hood_passed', 'mask_passed', 'suit_passed', 'gloves_passed', 'shoes_passed']
  return inspectionItems.map((label, index) => ({ label, passed: Boolean(entry.value[columns[index]]) }))
})

watch(() => route.params.id, loadEntry, { immediate: true })

async function loadEntry(id) {
  entry.value = null
  imageUnavailable.value = false
  loadError.value = ''
  isLoading.value = true
  try {
    entry.value = await getInspectionById(id)
  } catch (error) {
    console.error('讀取單筆檢查紀錄失敗：', error)
    loadError.value = '無法讀取本機資料庫中的檢查紀錄。'
  } finally {
    isLoading.value = false
  }
}
</script>
