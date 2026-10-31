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
        <b class="result-badge result-badge--large" :class="`result-badge--${overallStatus.toLowerCase()}`">{{ statusLabel(overallStatus) }}</b>
      </div>

      <div class="detail-summary panel">
        <span class="section-kicker">OPERATOR</span>
        <strong>{{ formatOperatorNo(entry.operator_no) }}</strong>
        <p>操作員編號</p>
      </div>

      <div v-if="recordMetadata.isExperiment" class="detail-ng-reason panel">
        <span class="section-kicker">實驗模式紀錄</span>
        <strong>{{ recordMetadata.decisionMode }} · PPE {{ recordMetadata.modelVersion || '模型版本未知' }} · 人物 {{ recordMetadata.personModelVersion || '模型版本未知' }}</strong>
        <p>正式基準結果：{{ statusLabel(recordMetadata.baselineStatus || 'UNKNOWN') }}；已保存實驗結果：{{ statusLabel(recordMetadata.experimentStatus || overallStatus) }}</p>
      </div>

      <div class="detail-items panel">
        <h2>檢查項目</h2>
        <p v-if="recordMetadata.maskNoseCoverage">{{ ['mask_presence_and_mouth_coverage', 'mask_present_and_mouth_covered_nose_may_be_exposed'].includes(recordMetadata.maskNoseCoverage.scope) ? '口罩項目確認口罩配戴與嘴部遮覆；鼻子露出可接受。' : '口罩項目檢查鼻部遮覆，未檢查完整嘴部遮覆。' }} 模型／規則：{{ recordMetadata.maskNoseCoverage.modelVersion }}</p>
        <div v-for="(item, index) in itemResults" :key="item.label" class="detail-item" :class="`detail-item--${item.status.toLowerCase()}`">
          <span class="detail-item__index">0{{ index + 1 }}</span>
          <strong>{{ item.label }}</strong>
          <span class="detail-status" :class="`detail-status--${item.status.toLowerCase()}`">{{ statusLabel(item.status) }}</span>
        </div>
      </div>

      <div v-if="recordMetadata.ngReason" class="detail-ng-reason panel">
        <span class="section-kicker">NG REASON</span>
        <strong>{{ recordMetadata.ngReason }}</strong>
      </div>

      <section class="detail-evidence panel" aria-labelledby="detail-evidence-title">
        <div class="detail-evidence__heading">
          <div><span class="section-kicker">PHOTO EVIDENCE</span><h2 id="detail-evidence-title">檢查照片</h2></div>
          <label v-if="evidenceRois.length" class="detail-evidence__toggle">
            <input v-model="showEvidenceRois" type="checkbox">
            顯示辨識框線
          </label>
        </div>
        <div v-if="entry.image_path && !imageUnavailable" class="detail-evidence__gallery">
          <div class="detail-evidence__photo-frame">
            <div class="detail-evidence__photo-stage" :style="{ aspectRatio: `${photoWidth} / ${photoHeight}` }">
              <img class="detail-evidence__photo" :src="entry.image_path" :alt="`${entry.inspection_code} 檢查照片`" @load="handlePhotoLoad" @error="imageUnavailable = true">
              <RoiOverlay
                v-if="showEvidenceRois && evidenceRois.length && photoWidth && photoHeight"
                :rois="evidenceRois"
                :image-width="photoWidth"
                :image-height="photoHeight"
                :show-labels="false"
              />
            </div>
          </div>
          <p v-if="evidenceRois.length && showEvidenceRois" class="detail-evidence__legend">綠框：通過 · 紅框：未通過 · 黃框：無法判定</p>
          <p v-else-if="evidenceRois.length" class="detail-evidence__legend">已隱藏辨識框線。</p>
          <p v-else class="detail-evidence__legend">此照片沒有可用的區域框線資料。</p>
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
import { detectPose } from '../services/ai/poseService.js'
import { createInspectionRoiSetFromPose } from '../services/ai/roiService.js'
import RoiOverlay from '../components/inspection/RoiOverlay.vue'
import { createLegacyInspectionRoiAnnotations, parseInspectionRoiData } from '../utils/inspectionRoiAnnotations.js'
import { formatOperatorNo } from '../utils/operatorFormat'
import { decodeInspectionRecordMetadata } from '../services/demoRecordMetadata'
import { getInspectionItemStatuses, getOverallInspectionStatus } from '../services/inspectionPersistenceGuard.js'
import '../assets/styles/HistoryDetailView.css'

const route = useRoute()
const entry = ref(null)
const isLoading = ref(true)
const imageUnavailable = ref(false)
const showEvidenceRois = ref(true)
const loadError = ref('')
const photoSize = ref({ width: 0, height: 0 })
const recoveredRoiData = ref(null)

const itemResults = computed(() => {
  if (!entry.value) return []
  const statuses = getInspectionItemStatuses(entry.value)
  const keys = ['hood', 'mask', 'suit', 'gloves', 'shoes']
  const maskScope = recordMetadata.value.maskNoseCoverage?.scope
  const maskLabel = ['mask_presence_and_mouth_coverage', 'mask_present_and_mouth_covered_nose_may_be_exposed'].includes(maskScope) ? '口罩配戴與嘴部遮覆' : '鼻部遮覆'
  return inspectionItems.map((label, index) => ({ label: keys[index] === 'mask' && maskScope ? `${label}（${maskLabel}）` : label, status: statuses[keys[index]] }))
})
const overallStatus = computed(() => getOverallInspectionStatus(entry.value || {}))
const recordMetadata = computed(() => decodeInspectionRecordMetadata(entry.value?.ng_reason))
const savedRoiData = computed(() => parseInspectionRoiData(entry.value?.roi_json))
const evidenceRois = computed(() => savedRoiData.value?.rois || recoveredRoiData.value?.rois || [])
const photoWidth = computed(() => savedRoiData.value?.imageWidth || recoveredRoiData.value?.imageWidth || photoSize.value.width)
const photoHeight = computed(() => savedRoiData.value?.imageHeight || recoveredRoiData.value?.imageHeight || photoSize.value.height)

function statusLabel(status) { return status === 'PASS' ? '通過' : status === 'NG' ? '未通過' : '無法判定' }

watch(() => route.params.id, loadEntry, { immediate: true })

async function loadEntry(id) {
  entry.value = null
  imageUnavailable.value = false
  photoSize.value = { width: 0, height: 0 }
  recoveredRoiData.value = null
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

async function handlePhotoLoad(event) {
  const image = event.target
  photoSize.value = { width: image.naturalWidth, height: image.naturalHeight }
  recoveredRoiData.value = null
  if (savedRoiData.value || !image.naturalWidth || !image.naturalHeight) return

  const recordId = entry.value?.id
  const pose = await detectPose(image)
  if (!pose.detected || !pose.landmarks || entry.value?.id !== recordId) return
  try {
    const roiSet = createInspectionRoiSetFromPose(pose.landmarks, pose.sourceSize)
    const statuses = getInspectionItemStatuses(entry.value)
    const rois = createLegacyInspectionRoiAnnotations(roiSet, statuses)
    recoveredRoiData.value = rois.length
      ? { imageWidth: image.naturalWidth, imageHeight: image.naturalHeight, rois }
      : null
  } catch {
    recoveredRoiData.value = null
  }
}
</script>
