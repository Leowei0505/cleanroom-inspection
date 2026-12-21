<template>
  <section class="page-view detail-view record-detail">
    <RouterLink class="back-link" to="/history">{{ $tr('← 返回歷史紀錄') }}</RouterLink>
    <template v-if="entry">
      <header class="page-heading record-detail__heading">
        <div>
          <p class="eyebrow">{{ $tr('RECORD DETAILS') }}</p>
          <h1>{{ $tr('檢查紀錄') }}</h1>
          <p>{{ $tr((entry.inspection_code)) }} · {{ $tr((entry.inspect_time)) }}</p>
        </div>
        <span class="record-detail__operator">{{ $tr('操作員編號') }} {{ $tr((formatOperatorNo(entry.operator_no))) }}</span>
      </header>
      <div class="record-detail__layout">
        <section class="panel record-detail__photo" aria-labelledby="detail-evidence-title">
          <h2 id="detail-evidence-title">{{ $tr('檢查照片') }}</h2>
          <div v-if="photoSource && !imageUnavailable" class="record-detail__image-wrap">
            <div class="record-detail__image" :style="photoStageStyle">
              <img :src="photoSource" :alt="$tr('檢查照片')" @load="updatePhotoSize" @error="imageUnavailable = true">
              <RoiOverlay
                v-if="failedRois.length"
                :rois="failedRois"
                :image-width="photoWidth"
                :image-height="photoHeight"
                :show-labels="true"
                layer="formal"
              />
            </div>
            <p v-if="failedRois.length" class="record-detail__overlay-note">{{ $tr('紅框標示未通過部位') }}</p>
            <p v-if="unmarkedFailedItems.length" class="record-detail__overlay-note record-detail__overlay-note--warning">
              {{ $tr('部分未通過項目沒有可用定位框，請參照右側項目') }}
            </p>
            <div v-if="overallStatus === 'NG' && failedItems.length" class="record-detail__failed-areas" :aria-label="$tr('未通過部位')">
              <strong>{{ $tr('未通過部位') }}</strong>
              <span v-for="item in failedItems" :key="item.key" class="record-detail__failed-chip">{{ $tr(item.label) }}</span>
            </div>
          </div>
          <div v-else class="detail-evidence__empty">
            <strong>{{ $tr((imageUnavailable ? '尚未放入測試圖片' : '尚未附上照片')) }}</strong>
          </div>
        </section>
        <section class="panel record-detail__results" aria-labelledby="detail-results-title">
          <h2 id="detail-results-title">{{ $tr('檢查項目') }}</h2>
          <div class="record-detail__verdict" :class="'record-detail__verdict--' + overallStatus.toLowerCase()">
            <span class="record-detail__symbol" aria-hidden="true">{{ overallStatus === 'PASS' ? '✓' : overallStatus === 'NG' ? '×' : '?' }}</span>
            <div><strong>{{ $tr((overallStatus === 'PASS' ? '合格' : statusLabel(overallStatus))) }}</strong>
              <small>{{ overallStatus }}</small></div>
          </div>
          <div class="record-detail__items">
            <div v-for="(item, index) in itemResults" :key="item.label" class="record-detail__item">
              <span class="record-detail__index">{{ String(index + 1).padStart(2, '0') }}</span>
              <div><strong>{{ $tr((item.label)) }}</strong><small>{{ $tr((statusLabel(item.status))) }}</small></div>
              <span class="record-detail__status" :class="'record-detail__status--' + item.status.toLowerCase()" aria-hidden="true">{{ item.status === 'PASS' ? '✓' : item.status === 'NG' ? '×' : '?' }}</span>
            </div>
          </div>
          <p v-if="recordMetadata.maskNoseCoverage">{{ $tr((['mask_presence_and_mouth_coverage', 'mask_present_and_mouth_covered_nose_may_be_exposed'].includes(recordMetadata.maskNoseCoverage.scope) ? '口罩項目確認口罩配戴與嘴部遮覆；鼻子露出可接受。' : '口罩項目檢查鼻部遮覆，未檢查完整嘴部遮覆。')) }}</p>
        </section>
      </div>
    </template>
    <div v-else-if="isLoading" class="panel empty-detail"><p>{{ $tr('正在讀取檢查紀錄…') }}</p></div>
    <div v-else class="panel empty-detail">
      <h1>{{ $tr('找不到這筆紀錄') }}</h1>
      <p>{{ $tr((loadError || '此 ID 不在本機資料庫中。')) }}</p>
      <RouterLink class="button button-primary" to="/history">{{ $tr('回到歷史紀錄') }}</RouterLink>
    </div>
  </section>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { getInspectionById, inspectionItems } from '../services/database'
import { formatOperatorNo } from '../utils/operatorFormat'
import { decodeInspectionRecordMetadata } from '../services/demoRecordMetadata'
import { getInspectionPhotoSource } from '../services/inspectionPhotoStorage'
import { getInspectionItemStatuses, getOverallInspectionStatus } from '../services/inspectionPersistenceGuard.js'
import RoiOverlay from '../components/inspection/RoiOverlay.vue'
import { getFailedInspectionRois, parseInspectionRoiData } from '../utils/inspectionRoiAnnotations.js'
import '../assets/styles/HistoryDetailView.css'
import '../assets/styles/RecordDetailLayout.css'

const route = useRoute()
const entry = ref(null)
const isLoading = ref(true)
const imageUnavailable = ref(false)
const loadError = ref('')
const photoSource = ref('')
const photoSize = ref({ width: 4, height: 3 })
const savedRoiData = computed(() => parseInspectionRoiData(entry.value?.roi_json))
const photoWidth = computed(() => savedRoiData.value?.imageWidth || photoSize.value.width)
const photoHeight = computed(() => savedRoiData.value?.imageHeight || photoSize.value.height)
const photoStageStyle = computed(() => ({ '--photo-ratio': photoWidth.value / photoHeight.value }))
const itemResults = computed(() => {
  if (!entry.value) return []
  const statuses = getInspectionItemStatuses(entry.value)
  const keys = ['hood', 'mask', 'suit', 'gloves', 'shoes']
  const maskScope = recordMetadata.value.maskNoseCoverage?.scope
  const maskLabel = ['mask_presence_and_mouth_coverage', 'mask_present_and_mouth_covered_nose_may_be_exposed'].includes(maskScope) ? '口罩配戴與嘴部遮覆' : '鼻部遮覆'
  return inspectionItems.map((label, index) => ({ key: keys[index], label: keys[index] === 'mask' && maskScope ? label + '（' + maskLabel + '）' : label, status: statuses[keys[index]] || 'UNKNOWN' }))
})
const failedItems = computed(() => itemResults.value.filter(({ status }) => status === 'NG'))
const overallStatus = computed(() => getOverallInspectionStatus(entry.value || {}))
const recordMetadata = computed(() => decodeInspectionRecordMetadata(entry.value?.ng_reason))
const failedRois = computed(() => getFailedInspectionRois(itemResults.value, savedRoiData.value?.rois || []))
const markedFailedKeys = computed(() => new Set(failedRois.value.flatMap(({ itemKeys = [] }) => itemKeys)))
const unmarkedFailedItems = computed(() => failedItems.value.filter(({ key }) => !markedFailedKeys.value.has(key)))
function statusLabel(status) { return status === 'PASS' ? '通過' : status === 'NG' ? '未通過' : '無法判定' }
function updatePhotoSize(event) {
  const image = event.currentTarget
  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
    photoSize.value = { width: image.naturalWidth, height: image.naturalHeight }
  }
}
let request = 0
watch(() => route.params.id, loadEntry, { immediate: true })
async function loadEntry(id) {
  const current = ++request
  entry.value = null
  photoSource.value = ''
  photoSize.value = { width: 4, height: 3 }
  imageUnavailable.value = false
  loadError.value = ''
  isLoading.value = true
  try {
    const record = await getInspectionById(id)
    if (current !== request) return
    entry.value = record
    if (record?.image_path) {
      try {
        const source = await getInspectionPhotoSource(record.image_path)
        if (current === request) photoSource.value = source
      } catch (error) {
        if (current === request) imageUnavailable.value = true
        console.warn('讀取檢查照片失敗：', error)
      }
    }
  } catch (error) {
    if (current === request) loadError.value = '無法讀取本機資料庫中的檢查紀錄。'
    console.error('讀取單筆檢查紀錄失敗：', error)
  } finally {
    if (current === request) isLoading.value = false
  }
}
</script>
