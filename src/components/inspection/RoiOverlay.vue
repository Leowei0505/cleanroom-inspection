<template>
  <svg
    class="roi-overlay"
    viewBox="0 0 100 100"
    preserveAspectRatio="none"
    role="img"
    :aria-label="`六個穿戴檢查 ROI 區域，原始照片 ${imageWidth} × ${imageHeight}`"
  >
    <g
      v-for="roi in safeRois"
      :key="roi.id"
      class="roi-overlay__region"
      :class="`roi-overlay__region--${roi.id}`"
      :style="{ color: roiColor(roi.id) }"
    >
      <title>{{ roi.label }}</title>
      <rect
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
})

const safeRois = computed(() => props.rois.map(clampRoi))

function labelY(roi) {
  const sideLabelOffset = roi.id === 'rightHand' || roi.id === 'rightFoot' ? 7 : 3.5
  return roi.y * 100 + sideLabelOffset
}

function roiColor(id) {
  if (id === 'head') return '#58d4f0'
  if (id === 'chest') return '#ffd166'
  if (id.endsWith('Hand')) return '#76e0a2'
  if (id.endsWith('Foot')) return '#ff9f70'
  return '#ffffff'
}
</script>
