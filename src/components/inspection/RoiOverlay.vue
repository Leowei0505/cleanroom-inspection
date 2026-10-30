<template>
  <svg
    class="roi-overlay"
    :class="[`roi-overlay--${layer}`, { 'roi-overlay--interactive': interactive }]"
    viewBox="0 0 100 100"
    preserveAspectRatio="none"
    :role="interactive ? 'group' : 'img'"
    :aria-label="`穿戴檢查 ROI 區域 ${safeRois.length} 個，原始照片 ${imageWidth} × ${imageHeight}`"
    @click.self="interactive && emit('clear')"
  >
    <g
      v-for="roi in safeRois"
      :key="roi.id"
      class="roi-overlay__region"
      :class="[ `roi-overlay__region--${roi.id}`, roi.status ? `roi-overlay__region--status-${roi.status.toLowerCase()}` : '', roi.id === selectedRoiId ? 'roi-overlay__region--selected' : '' ]"
      :style="{ color: roiColor(roi.id, roi.status) }"
      :role="interactive ? 'button' : undefined"
      :tabindex="interactive ? 0 : undefined"
      :aria-label="`${roi.label}，${roi.status || '尚未判定'}`"
      @click.stop="interactive && emit('select', roi)"
      @keydown.enter.stop.prevent="interactive && emit('select', roi)"
      @keydown.space.stop.prevent="interactive && emit('select', roi)"
    >
      <title>{{ roi.label }}{{ roi.status ? ` · ${roi.status}` : '' }}</title>
      <polygon
        v-if="roi.quality?.displayPolygon?.length"
        class="roi-overlay__rectangle"
        :points="roi.quality.displayPolygon.map(({ x, y }) => `${x * 100},${y * 100}`).join(' ')"
        vector-effect="non-scaling-stroke"
      />
      <rect
        v-else
        class="roi-overlay__rectangle"
        :x="roi.x * 100"
        :y="roi.y * 100"
        :width="roi.width * 100"
        :height="roi.height * 100"
        vector-effect="non-scaling-stroke"
      />
      <text
        v-if="showLabels"
        class="roi-overlay__label"
        :x="roi.x * 100 + 1"
        :y="labelY(roi)"
        vector-effect="non-scaling-stroke"
      >{{ roi.label }}</text>
    </g>
  </svg>
</template>

<script setup>
import { computed } from 'vue'
import { clampRoi } from '../../services/ai/roiService'
import '../../assets/styles/RoiOverlay.css'

const props = defineProps({
  rois: { type: Array, default: () => [] },
  imageWidth: { type: Number, required: true },
  imageHeight: { type: Number, required: true },
  showLabels: { type: Boolean, default: true },
  interactive: { type: Boolean, default: false },
  selectedRoiId: { type: String, default: null },
  layer: { type: String, default: 'display' },
})
const emit = defineEmits(['select', 'clear'])

const safeRois = computed(() => props.rois
  .map((roi) => ({ ...roi, ...clampRoi(roi) }))
  .sort((first, second) => {
    if (first.id === 'fullSuit') return -1
    if (second.id === 'fullSuit') return 1
    const firstIsSubRoi = ['hood', 'mask', 'collar', 'zipper'].includes(first.id)
    const secondIsSubRoi = ['hood', 'mask', 'collar', 'zipper'].includes(second.id)
    if (firstIsSubRoi !== secondIsSubRoi) return firstIsSubRoi ? 1 : -1
    return second.width * second.height - first.width * first.height
  }))

function labelY(roi) {
  const sideLabelOffset = roi.id === 'rightHand' || roi.id === 'rightFoot' ? 7 : 3.5
  return roi.y * 100 + sideLabelOffset
}

function roiColor(id, status) {
  if (props.layer === 'analysis') return '#d96cff'
  if (status === 'PASS') return '#16875d'
  if (status === 'NG') return '#dc4141'
  if (status === 'UNKNOWN') return '#e0a800'
  if (id === 'head') return '#58d4f0'
  if (id === 'chest') return '#ffd166'
  if (id.endsWith('Hand')) return '#76e0a2'
  if (id.endsWith('Foot')) return '#ff9f70'
  return '#ffffff'
}
</script>
