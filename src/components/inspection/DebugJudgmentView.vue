<template>
  <main class="debug-judgment-view">
    <header class="debug-judgment-header">
      <div>
        <div class="debug-judgment-breadcrumb">
          <span>{{ $tr("穿戴檢查") }}</span>
          <span>DEBUG / {{ $tr("判定檢視") }}</span>
        </div>
        <h1>{{ $tr("Debug 判定部位定位") }}</h1>
        <p>{{ $tr("預設只看本次判定裁切，點選項目後再檢視部位細節。") }}</p>
      </div>
      <div class="debug-judgment-header__tools">
        <span class="debug-analysis-state"><i aria-hidden="true"></i>{{ $tr("分析完成") }}</span>
        <button type="button" class="debug-return-button" @click="emit('return-formal')">{{ $tr("正式檢視") }}</button>
      </div>
    </header>

    <div class="debug-judgment-grid">
      <section class="debug-photo-card" :aria-label="$tr('檢查照片')">
        <div class="debug-photo-card__heading">
          <div class="debug-mode-tabs" role="tablist" :aria-label="$tr('影像檢視模式')">
            <button
              v-for="tab in tabs"
              :key="tab.id"
              type="button"
              role="tab"
              :aria-selected="activeMode === tab.id"
              :class="{ 'debug-mode-tabs__tab--active': activeMode === tab.id }"
              @click="emit('mode-change', tab.id)"
            >{{ $tr(tab.label) }}</button>
          </div>
          <span class="debug-photo-card__hint">{{ $tr(activeModeHint) }}</span>
        </div>
        <div v-if="activeMode === 'ppe' && handCandidateState" class="debug-hand-candidate-control">
          <label><input v-model="showHandCandidates" type="checkbox"> {{ $tr("顯示手部低分候選") }}</label>
          <span v-if="handCandidateState.status === 'loading'">{{ $tr("低分候選載入中") }}</span>
          <span v-else-if="handCandidateState.status === 'error'">{{ $tr("低分候選載入失敗") }}</span>
          <span v-else>{{ $tr("橘色虛線為低分候選，不影響正式判定") }} · 0.03–&lt;0.10 · {{ handCandidateState.candidates.length }}</span>
        </div>

        <div ref="photoViewport" class="debug-photo-viewport">
          <div v-if="imageUrl" class="debug-photo-content" :style="photoContentStyle">
            <img :src="imageUrl" :width="imageWidth" :height="imageHeight" :alt="$tr('穿戴檢查照片')">
            <RoiOverlay
              v-if="activeMode === 'parts' && partRois.length"
              :rois="partRois"
              :image-width="imageWidth"
              :image-height="imageHeight"
              :show-labels="true"
              :compact-labels="true"
              :selected-roi-id="selectedRoi?.id || null"
              :interactive="true"
              layer="debug-main"
              @select="emit('select-roi', $event)"
            />
            <PoseOverlay
              v-if="activeMode === 'skeleton' && pose?.landmarks"
              :landmarks="pose.landmarks"
              :raw-landmarks="pose.rawLandmarks"
              :visibility-threshold="visibilityThreshold"
            />
            <DetectionOverlay
              v-if="activeMode === 'ppe' && (comparison || calibrationRois.length || detections.length)"
              :source-width="imageWidth"
              :source-height="imageHeight"
              :pose="pose"
              :detections="detections"
              :associations="associations"
              :comparison="comparison"
              :layers="comparisonLayers"
              :baseline-rois="baselineRois"
              :manual-targets="manualTargets"
              :calibration-rois="calibrationRois"
            />
            <svg
              v-if="activeMode === 'ppe' && showHandCandidates && handCandidateState?.status === 'ready' && handCandidateState.sourceSize"
              class="debug-hand-candidate-overlay"
              :viewBox="`0 0 ${handCandidateState.sourceSize.width} ${handCandidateState.sourceSize.height}`"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <g v-for="(box, index) in handCandidateState.candidates" :key="index">
                <rect :x="box.x" :y="box.y" :width="box.width" :height="box.height" vector-effect="non-scaling-stroke" />
                <text
                  :x="box.x + 3"
                  :y="Math.max(handCandidateFontSize, box.y - 3)"
                  :style="{ fontSize: handCandidateFontSize + 'px' }"
                >{{ $tr(box.side === 'leftHand' ? '左手' : '右手') }} {{ box.confidence.toFixed(2) }}</text>
              </g>
            </svg>
            <div v-if="activeMode === 'parts' && !partRois.length" class="debug-photo-empty-state">
              {{ $tr("目前沒有可顯示的判定框") }}
            </div>
            <div v-if="activeMode === 'skeleton' && !pose?.landmarks" class="debug-photo-empty-state">
              {{ $tr("人體骨架資料尚未產生") }}
            </div>
            <div v-if="activeMode === 'ppe' && !comparison && !calibrationRois.length && !detections.length && !handCandidateState" class="debug-photo-empty-state">
              {{ $tr("比較候選框尚未產生") }}
            </div>
          </div>
          <div v-else class="debug-photo-empty-state debug-photo-empty-state--viewport">
            {{ $tr("目前沒有檢查照片") }}
          </div>
        </div>

        <p class="debug-photo-card__caption" role="note">{{ $tr(activeModeCaption) }}</p>
      </section>

      <aside class="debug-results-card" :aria-label="$tr('判定項目')">
        <header class="debug-results-card__heading">
          <h2>{{ $tr("判定項目") }}</h2>
          <span>{{ completedCount }} / {{ itemRows.length }} {{ $tr("完成") }}</span>
        </header>
        <div class="debug-results-columns" aria-hidden="true">
          <span>{{ $tr("檢查項目") }}</span>
          <span>{{ $tr("定位狀態") }}</span>
          <span>{{ $tr("穿戴判定") }}</span>
        </div>
        <ol class="debug-results-list">
          <li v-for="row in itemRows" :key="row.key">
            <button
              type="button"
              class="debug-result-row"
              :class="[
                `debug-result-row--${row.status.toLowerCase()}`,
                { 'debug-result-row--selected': selectedItem?.key === row.key },
              ]"
              :aria-pressed="selectedItem?.key === row.key"
              @click="emit('select-item', row.key)"
            >
              <span class="debug-result-row__item">
                <b>{{ row.index }}</b>
                <span>{{ $tr(row.label) }}<small v-if="row.note">{{ $tr(row.note) }}</small></span>
              </span>
              <span class="debug-result-row__location">
                {{ $tr(row.locationStatus) }}
                <small v-if="row.key === 'gloves'" class="debug-hand-source-summary">
                  {{ $tr("左手") }} · {{ $tr(handLocalizationSource('leftHand')) }}<br>
                  {{ $tr("右手") }} · {{ $tr(handLocalizationSource('rightHand')) }}
                </small>
              </span>
              <span class="debug-status-pill" :class="`debug-status-pill--${row.status.toLowerCase()}`">{{ $tr(statusLabel(row.status)) }}</span>
            </button>
          </li>
        </ol>
        <div class="debug-overall-result" :class="`debug-overall-result--${overallStatus.toLowerCase()}`" role="status" aria-live="polite">
          <span>{{ overallStatus === 'PASS' ? '✓' : overallStatus === 'NG' ? '×' : '?' }}</span>
          <div><strong>{{ $tr(overallLabel) }}</strong><small>{{ $tr(overallStatus) }} · {{ completedCount }} / {{ itemRows.length }} {{ $tr("項完成") }}</small></div>
        </div>
      </aside>

      <section class="debug-selection-card" :aria-label="$tr('目前選取')">
        <div class="debug-selection-card__main">
          <div class="debug-section-heading">
            <span>{{ $tr("目前選取") }}</span>
            <strong>{{ selectedItem ? `${selectedItem.index} ${$tr(selectedItem.label)}` : $tr("尚未選取") }}</strong>
          </div>
          <div class="debug-selection-card__states">
            <span><i class="debug-state-dot debug-state-dot--ready"></i>{{ $tr("定位") }} {{ $tr(selectedItem?.locationStatus || "尚未定位") }}</span>
            <span class="debug-selection-card__decision" :class="`debug-selection-card__decision--${selectedItem?.status?.toLowerCase() || 'unknown'}`">
              {{ $tr("判定") }} {{ $tr(statusLabel(selectedItem?.status || 'UNKNOWN')) }}
            </span>
          </div>
          <div v-if="selectedItem?.key === 'gloves'" class="debug-hand-source-details" :aria-label="$tr('ROI 來源')">
            <span class="debug-hand-source-details__heading">{{ $tr("ROI 來源") }}</span>
            <span
              v-for="hand in handRoiIds"
              :key="hand.id"
              class="debug-hand-source-tag"
              :class="handLocalizationClass(hand.id)"
            >{{ $tr(hand.label) }} · {{ $tr(handLocalizationSource(hand.id)) }}</span>
          </div>
          <small class="debug-selection-card__coordinates">{{ $tr("ROI 座標") }} · {{ coordinateLabel }}</small>
        </div>
        <div class="debug-crop-preview">
          <div class="debug-section-heading"><span>{{ $tr("本次實際裁切") }}</span></div>
          <img v-if="selectedRoiPreview" :src="selectedRoiPreview" :alt="$tr('目前選取部位的實際裁切')">
          <div v-else class="debug-crop-preview__empty">{{ $tr("選取照片框線查看裁切") }}</div>
        </div>
        <div class="debug-position-state"><i aria-hidden="true"></i>{{ $tr("人體定位") }} {{ $tr(positionStatusLabel) }}</div>
      </section>

      <p class="debug-comparison-note">{{ $tr("骨架與校正前後候選框集中在「比較」頁，不與主判定框同時疊圖。") }}</p>
    </div>

    <footer class="debug-judgment-actions">
      <button type="button" class="debug-action-button" @click="emit('retake')">{{ $tr("再檢查一張") }}</button>
      <button v-if="canConfirm" type="button" class="debug-action-button debug-action-button--primary" :disabled="saving" @click="emit('confirm')">
        {{ $tr(saving ? "儲存中…" : "確認結果") }}
      </button>
    </footer>
  </main>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import RoiOverlay from './RoiOverlay.vue'
import PoseOverlay from './PoseOverlay.vue'
import DetectionOverlay from './DetectionOverlay.vue'
import '../../assets/styles/DebugJudgmentView.css'

const props = defineProps({
  imageUrl: { type: String, default: '' },
  imageWidth: { type: Number, default: 1 },
  imageHeight: { type: Number, default: 1 },
  itemRows: { type: Array, default: () => [] },
  partRois: { type: Array, default: () => [] },
  handRoiLocalization: { type: Object, default: null },
  handCandidateState: { type: Object, default: null },
  selectedItem: { type: Object, default: null },
  selectedRoi: { type: Object, default: null },
  selectedRoiPreview: { type: String, default: '' },
  coordinateLabel: { type: String, default: '—' },
  positionStatusLabel: { type: String, default: '尚未完成' },
  overallStatus: { type: String, default: 'UNKNOWN' },
  overallLabel: { type: String, default: '待複核' },
  completedCount: { type: Number, default: 0 },
  activeMode: { type: String, default: 'parts' },
  pose: { type: Object, default: null },
  visibilityThreshold: { type: Number, default: 0.5 },
  comparison: { type: Object, default: null },
  detections: { type: Array, default: () => [] },
  associations: { type: Array, default: () => [] },
  comparisonLayers: { type: Object, default: null },
  baselineRois: { type: Array, default: () => [] },
  manualTargets: { type: Array, default: () => [] },
  calibrationRois: { type: Array, default: () => [] },
  canConfirm: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
})

const emit = defineEmits(['mode-change', 'select-item', 'select-roi', 'return-formal', 'retake', 'confirm'])
const tabs = [
  { id: 'parts', label: '判定框' },
  { id: 'skeleton', label: '骨架' },
  { id: 'ppe', label: '比較' },
]
const handRoiIds = Object.freeze([
  { id: 'leftHand', label: '左手' },
  { id: 'rightHand', label: '右手' },
])
const photoViewport = ref(null)
const showHandCandidates = ref(true)
const handCandidateFontSize = computed(() => Math.max(12, Math.max(
  props.handCandidateState?.sourceSize?.width || 1,
  props.handCandidateState?.sourceSize?.height || 1,
) * 0.018))
const photoSize = ref({ width: 0, height: 0 })
let photoResizeObserver

const photoContentStyle = computed(() => ({
  width: `${photoSize.value.width}px`,
  height: `${photoSize.value.height}px`,
}))
const activeModeHint = computed(() => props.activeMode === 'parts'
  ? '預設只顯示實際裁切範圍'
  : props.activeMode === 'skeleton'
    ? '只顯示人體 Pose 骨架'
    : '檢視校正候選與 PPE 比較框')
const activeModeCaption = computed(() => props.activeMode === 'parts'
  ? '點選照片中的框線或右側項目，可查看對應的實際裁切內容。'
  : props.activeMode === 'skeleton'
    ? '骨架定位資訊僅供 Debug 檢視。'
    : '比較用候選框不影響正式判定結果。')

function handLocalizationSource(roiId) {
  if (props.handRoiLocalization?.directRoiIds?.includes(roiId)) return 'YOLO11n 直接定位'
  if (props.handRoiLocalization?.poseFallbackRoiIds?.includes(roiId)) return 'Pose 備援'
  if (props.handRoiLocalization?.reviewRoiIds?.includes(roiId)) return '待複核'
  return '來源未記錄'
}

function handLocalizationClass(roiId) {
  return handLocalizationSource(roiId) === 'YOLO11n 直接定位'
    ? 'debug-hand-source-tag--yolo'
    : handLocalizationSource(roiId) === 'Pose 備援'
      ? 'debug-hand-source-tag--pose'
      : 'debug-hand-source-tag--unknown'
}

function fitPhoto() {
  const viewport = photoViewport.value
  if (!viewport) return
  const naturalWidth = Math.max(1, props.imageWidth || 4)
  const naturalHeight = Math.max(1, props.imageHeight || 3)
  const ratio = naturalWidth / naturalHeight
  const maxWidth = Math.max(1, viewport.clientWidth - 24)
  const maxHeight = Math.max(1, viewport.clientHeight - 24)
  const scale = Math.min(maxWidth / naturalWidth, maxHeight / naturalHeight)
  photoSize.value = {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  }
  if (!Number.isFinite(ratio)) photoSize.value = { width: maxWidth, height: maxHeight }
}

function statusLabel(status) {
  if (status === 'PASS') return '通過'
  if (status === 'NG') return '未通過'
  return '待複核'
}

onMounted(async () => {
  await nextTick()
  fitPhoto()
  if (typeof ResizeObserver !== 'undefined' && photoViewport.value) {
    photoResizeObserver = new ResizeObserver(fitPhoto)
    photoResizeObserver.observe(photoViewport.value)
  }
})

onBeforeUnmount(() => photoResizeObserver?.disconnect())
watch(() => [props.imageUrl, props.imageWidth, props.imageHeight], async () => {
  await nextTick()
  fitPhoto()
})
</script>
