<template>
  <svg
    class="roi-overlay"
    :class="[`roi-overlay--${layer}`, { 'roi-overlay--interactive': interactive }]"
    viewBox="0 0 100 100"
    preserveAspectRatio="none"
    :role="interactive ? 'group' : 'img'"
    :aria-label="$tr((`穿戴檢查 ROI 區域 ${safeRois.length} 個，原始照片 ${imageWidth} × ${imageHeight}`))"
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
      :aria-label="$tr((`${roi.label}，${roi.status || '尚未判定'}`))"
      @click.stop="interactive && emit('select', roi)"
      @keydown.enter.stop.prevent="interactive && emit('select', roi)"
      @keydown.space.stop.prevent="interactive && emit('select', roi)"
    >
      <title>{{ $tr((roi.label)) }}{{ $tr((roi.status ? ` · ${roi.status}` : '')) }}</title>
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
        v-if="showLabels && !compactLabels"
        class="roi-overlay__label"
        :x="roi.x * 100 + 1"
        :y="labelY(roi)"
        vector-effect="non-scaling-stroke"
      >{{ $tr((roi.label)) }}</text>
      <g v-else-if="showLabels && compactLabels" class="roi-overlay__compact-label">
        <rect
          :x="labelLayouts[roi.id]?.x"
          :y="labelLayouts[roi.id]?.y"
          :width="labelLayouts[roi.id]?.width"
          :height="labelLayouts[roi.id]?.height"
          rx="1"
        />
        <text
          :x="labelLayouts[roi.id]?.x + 1"
          :y="labelLayouts[roi.id]?.y + 3.6"
          vector-effect="non-scaling-stroke"
        >{{ $tr((roi.label)) }}</text>
      </g>
    </g>
  </svg>
</template>

<script setup>
import { computed } from 'vue'
import { clampRoi } from '../../services/ai/roiService'
import '../../assets/styles/RoiOverlay.css'

const props = defineProps({
  rois: { type: Array, default: () => [] },
  avoidRois: { type: Array, default: () => [] },
  visibleBounds: { type: Object, default: () => ({ left: 0, top: 0, right: 100, bottom: 100 }) },
  imageWidth: { type: Number, required: true },
  imageHeight: { type: Number, required: true },
  showLabels: { type: Boolean, default: true },
  compactLabels: { type: Boolean, default: false },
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

const labelObstacles = computed(() => [
  ...safeRois.value,
  ...props.avoidRois.map((roi) => ({ ...roi, ...clampRoi(roi) })),
])

const labelLayouts = computed(() => {
  const placed = []
  const layouts = {}
  const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
  const overlapArea = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  for (const roi of safeRois.value) {
    const width = Math.min(38, Math.max(12, [...String(roi.label || '')].length * 2.6 + 2))
    const height = 5
    const x = roi.x * 100
    const y = roi.y * 100
    const w = roi.width * 100
    const h = roi.height * 100
    const target = { x: x + w / 2 - width / 2, y: y - height - 1 }
    const bounds = props.visibleBounds
    const minX = Math.max(0, Math.min(bounds.left, bounds.right - width))
    const maxX = Math.max(minX, Math.min(100 - width, bounds.right - width))
    const minY = Math.max(0, Math.min(bounds.top, bounds.bottom - height))
    const maxY = Math.max(minY, Math.min(100 - height, bounds.bottom - height))
    const candidates = [
      { x: target.x, y: target.y },
      { x, y: target.y },
      { x: x + w - width, y: target.y },
      { x: x + w + 1, y: y + h / 2 - height / 2 },
      { x: x - width - 1, y: y + h / 2 - height / 2 },
      { x: target.x, y: y + h + 1 },
    ].map((candidate) => ({ ...candidate, width, height }))
    for (let candidateY = minY; candidateY <= maxY; candidateY += 2) {
      for (let candidateX = minX; candidateX <= maxX; candidateX += 2) {
        candidates.push({ x: candidateX, y: candidateY, width, height })
      }
    }
    const score = (candidate) => placed.reduce((sum, label) => sum + (intersects(candidate, label) ? 100000 : 0), 0)
      + labelObstacles.value.reduce((sum, other) => sum + overlapArea(candidate, {
        x: other.x * 100, y: other.y * 100, width: other.width * 100, height: other.height * 100,
      }) * 80, 0)
      + Math.hypot(candidate.x - target.x, candidate.y - target.y)
    const layout = candidates.reduce((best, candidate) => {
      const safeCandidate = {
        ...candidate,
        x: Math.max(minX, Math.min(maxX, candidate.x)),
        y: Math.max(minY, Math.min(maxY, candidate.y)),
      }
      return score(safeCandidate) < score(best) ? safeCandidate : best
    }, { ...candidates[0], x: Math.max(minX, Math.min(maxX, candidates[0].x)), y: Math.max(minY, Math.min(maxY, candidates[0].y)) })
    layouts[roi.id] = layout
    placed.push(layout)
  }
  return layouts
})

function labelY(roi) {
  const sideLabelOffset = roi.id === 'rightHand' || roi.id === 'rightFoot' ? 7 : 3.5
  return roi.y * 100 + sideLabelOffset
}

function roiColor(id, status) {
  if (props.layer === 'formal') return status === 'NG' ? '#dc4141' : status === 'UNKNOWN' ? '#e0a800' : '#94a3b8'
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
