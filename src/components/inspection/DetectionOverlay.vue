<template>
  <svg
    class="detection-overlay"
    :viewBox="`0 0 ${rotateClockwise ? sourceHeight : (sourceWidth || 1)} ${rotateClockwise ? sourceWidth : (sourceHeight || 1)}`"
    :preserveAspectRatio="fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet'"
    aria-hidden="true"
  >
    <g :transform="rotateClockwise ? `translate(${sourceHeight} 0) rotate(90)` : undefined">
    <g v-if="layers?.person !== false && position?.personBox" class="detection-overlay__person" :class="personStatusClass">
      <rect v-bind="personBox(position.personBox)" />
      <g v-if="customPersonLabelLayout" class="detection-overlay__person-label">
        <rect :x="customPersonLabelLayout.x" :y="customPersonLabelLayout.y" :width="customPersonLabelLayout.width" :height="customPersonLabelLayout.height" :rx="customPersonLabelLayout.radius" />
        <text :x="customPersonLabelLayout.textX" :y="customPersonLabelLayout.textY" :style="{ fontSize: `${customPersonLabelLayout.fontSize}px` }">{{ $tr((personLabel)) }}</text>
      </g>
      <text v-else-if="showPersonLabel" :x="personBox(position.personBox).x + 4" :y="personBox(position.personBox).y + 16">{{ $tr("人物 YOLO") }} {{ $tr((confidence(position.personBox.confidence))) }}</text>
    </g>
    <g v-else-if="layers?.person !== false && position?.personDetections?.length" class="detection-overlay__person" :class="personStatusClass">
      <g v-for="(person, index) in position.personDetections" :key="`live-person-${index}`">
        <rect v-bind="personBox(person)" />
        <text v-if="showPersonLabel" :x="personBox(person).x + 4" :y="personBox(person).y + 16">{{ $tr("人物 YOLO") }} {{ $tr((confidence(person.confidence))) }}</text>
      </g>
    </g>
    <g v-if="layers?.person !== false && comparison?.personDetection?.detections?.length" class="detection-overlay__person" :class="personStatusClass">
      <g v-for="(person, index) in comparison.personDetection.detections" :key="`person-${index}`">
        <rect v-bind="box(person)" />
        <text v-if="showPersonLabel" :x="box(person).x + 4" :y="box(person).y + 16">{{ $tr("照片 Person") }} {{ $tr((confidence(person.confidence))) }}</text>
      </g>
    </g>
    <g v-if="layers?.baseline !== false" v-for="roi in baselineRois" :key="`baseline-${roi.id}`" class="detection-overlay__baseline">
      <rect :x="(roi.analysisBounds?.x ?? roi.x) * sourceWidth" :y="(roi.analysisBounds?.y ?? roi.y) * sourceHeight" :width="(roi.analysisBounds?.width ?? roi.width) * sourceWidth" :height="(roi.analysisBounds?.height ?? roi.height) * sourceHeight" />
      <text :x="(roi.analysisBounds?.x ?? roi.x) * sourceWidth + 3" :y="(roi.analysisBounds?.y ?? roi.y) * sourceHeight + 14">{{ $tr("校正前") }} {{ $tr((roi.label || roi.id)) }}</text>
    </g>
    <g v-if="layers?.legacy !== false" v-for="roi in legacyRois" :key="`legacy-${roi.id}`" class="detection-overlay__legacy">
      <rect :x="roi.x * sourceWidth" :y="roi.y * sourceHeight" :width="roi.width * sourceWidth" :height="roi.height * sourceHeight" />
      <text :x="roi.x * sourceWidth + 3" :y="roi.y * sourceHeight + 14">{{ $tr("A 舊 ROI") }} {{ $tr((roi.label || roi.id)) }}</text>
    </g>
    <g v-if="layers?.shoeAnalysis !== false" v-for="(roi, id) in comparison?.existingShoeAnalysisRois || {}" :key="`shoe-analysis-${id}`" class="detection-overlay__shoe-analysis">
      <rect v-if="roi" :x="roi.x * sourceWidth" :y="roi.y * sourceHeight" :width="roi.width * sourceWidth" :height="roi.height * sourceHeight" />
      <text v-if="roi" :x="roi.x * sourceWidth + 3" :y="roi.y * sourceHeight + 14">{{ $tr("既有鞋分析 ROI") }} {{ $tr((id)) }}</text>
    </g>
    <g v-if="layers?.candidates !== false" v-for="roi in visibleCandidateRois" :key="`candidate-${roi.id}`" class="detection-overlay__candidate" :class="candidateClass(roi)">
      <rect v-if="roi.calibrationTarget && roi.analysisBounds" :x="roi.analysisBounds.x * sourceWidth" :y="roi.analysisBounds.y * sourceHeight" :width="roi.analysisBounds.width * sourceWidth" :height="roi.analysisBounds.height * sourceHeight" />
      <polygon v-else-if="roi.polygon?.length" :points="roi.polygon.map(({ x, y }) => `${x},${y}`).join(' ')" />
      <rect v-else-if="roi.analysisBounds" :x="roi.analysisBounds.x * sourceWidth" :y="roi.analysisBounds.y * sourceHeight" :width="roi.analysisBounds.width * sourceWidth" :height="roi.analysisBounds.height * sourceHeight" />
      <text v-if="roi.analysisBounds" :x="roi.analysisBounds.x * sourceWidth + 3" :y="roi.analysisBounds.y * sourceHeight + 14">{{ $tr((roi.overlayLabel || (roi.calibrationTarget ? '校正候選' : 'B/C 候選'))) }} {{ $tr((roi.label || roi.id)) }}</text>
    </g>
    <g v-if="layers?.manualTargets !== false && manualTargets?.length" v-for="roi in manualTargets" :key="`manual-target-${roi.id}`" class="detection-overlay__manual-target">
      <rect :x="roi.x * sourceWidth" :y="roi.y * sourceHeight" :width="roi.width * sourceWidth" :height="roi.height * sourceHeight" />
      <text :x="roi.x * sourceWidth + 3" :y="roi.y * sourceHeight + 14">{{ $tr("人工目標") }} {{ $tr((roi.label)) }}</text>
    </g>
    <g v-if="layers?.shoeDetection !== false" v-for="(detection, index) in comparison?.shoeDetection?.detections || []" :key="`shoe-detection-${index}`" class="detection-overlay__shoe-detection">
      <rect v-bind="box(detection)" />
      <text :x="detection.x + 3" :y="Math.max(14, detection.y - 4)">{{ $tr("鞋類 YOLO") }} {{ $tr((confidence(detection.confidence))) }}</text>
    </g>
    <g v-if="layers?.fused !== false" v-for="(roi, id) in fusedRois" :key="`fused-${id}`" class="detection-overlay__fused">
      <rect v-bind="box(roi)" />
      <text :x="roi.x + 3" :y="Math.max(14, roi.y - 4)">{{ $tr("C 融合 ROI") }} {{ $tr((id)) }}</text>
    </g>
    <g v-if="layers?.legacy === undefined" v-for="roi in roiEntries" :key="`roi-${roi.id}`" class="detection-overlay__roi">
      <rect :x="roi.x * sourceWidth" :y="roi.y * sourceHeight" :width="roi.width * sourceWidth" :height="roi.height * sourceHeight" />
      <text :x="roi.x * sourceWidth + 3" :y="roi.y * sourceHeight + 14">ROI {{ $tr((roi.label || roi.id)) }}</text>
    </g>
    <g v-if="layers?.ppe !== false" v-for="(detection, index) in detections" :key="`${detection.classId}-${index}`" class="detection-overlay__ppe">
      <rect v-bind="box(detection)" />
      <text :class="{ 'detection-overlay__ppe-warning': associationWarning(index) }" :x="box(detection).x + 3" :y="Math.max(14, box(detection).y - 4)">
        {{ $tr((detection.className)) }} {{ $tr((confidence(detection.confidence))) }}{{ $tr((associationLabel(index))) }}
      </text>
    </g>
    <g v-if="layers?.pose !== false && pose?.landmarks" class="detection-overlay__pose">
      <line v-for="(edge, index) in poseEdges" :key="`edge-${index}`" :x1="point(edge[0]).x" :y1="point(edge[0]).y" :x2="point(edge[1]).x" :y2="point(edge[1]).y" />
      <template v-for="(entry, name) in pose.landmarks" :key="name">
        <circle v-if="visible(entry)" :cx="point(entry).x" :cy="point(entry).y" r="4" />
        <text v-if="layers?.landmarkDetails && inspectionPointIds[name] !== undefined && entry" :x="point(entry).x + 5" :y="point(entry).y - 5">
          {{ $tr((landmarkDetail(name, entry))) }}
        </text>
      </template>
    </g>
    </g>
  </svg>
</template>

<script setup>
import { computed } from 'vue'
import '../../assets/styles/DetectionOverlay.css'

const props = defineProps({
  sourceWidth: { type: Number, default: 1 },
  sourceHeight: { type: Number, default: 1 },
  position: { type: Object, default: null },
  roiSet: { type: Object, default: null },
  pose: { type: Object, default: null },
  detections: { type: Array, default: () => [] },
  associations: { type: Array, default: () => [] },
  comparison: { type: Object, default: null },
  calibrationRois: { type: Array, default: null },
  baselineRois: { type: Array, default: () => [] },
  manualTargets: { type: Array, default: () => [] },
  layers: { type: Object, default: null },
  mirrored: { type: Boolean, default: false },
  rotateClockwise: { type: Boolean, default: false },
  fit: { type: String, default: 'contain' },
  personStatus: { type: String, default: 'debug' },
  showPersonLabel: { type: Boolean, default: true },
  personLabel: { type: String, default: '' },
})

const personStatusClass = computed(() => `detection-overlay__person--${props.personStatus.toLowerCase()}`)
const customPersonLabelLayout = computed(() => (
  props.personLabel && props.position?.personBox
    ? personLabelLayout(props.position.personBox)
    : null
))

const roiEntries = computed(() => [
  ...(props.roiSet?.mainRois || []),
  ...Object.values(props.roiSet?.subRois || {}).map((entry) => entry?.roi).filter(Boolean),
])
const legacyRois = computed(() => props.comparison?.legacyRois || [])
const candidateRois = computed(() => props.comparison?.poseCandidateRois || [])
const visibleCandidateRois = computed(() => props.calibrationRois || candidateRois.value)
const fusedRois = computed(() => props.comparison?.C?.fusedAnalysisRois || {})

const poseEdges = [
  ['leftEye', 'rightEye'], ['leftShoulder', 'rightShoulder'], ['leftShoulder', 'leftElbow'], ['leftElbow', 'leftWrist'],
  ['rightShoulder', 'rightElbow'], ['rightElbow', 'rightWrist'], ['leftShoulder', 'leftHip'], ['rightShoulder', 'rightHip'],
  ['leftHip', 'rightHip'], ['leftHip', 'leftKnee'], ['leftKnee', 'leftAnkle'], ['rightHip', 'rightKnee'],
  ['rightKnee', 'rightAnkle'], ['leftAnkle', 'leftHeel'], ['leftHeel', 'leftFootIndex'], ['rightAnkle', 'rightHeel'], ['rightHeel', 'rightFootIndex'],
]
const inspectionPointIds = {
  leftElbow: 13, rightElbow: 14, leftWrist: 15, rightWrist: 16,
  leftPinky: 17, rightPinky: 18, leftIndex: 19, rightIndex: 20,
  leftThumb: 21, rightThumb: 22, leftKnee: 25, rightKnee: 26,
  leftAnkle: 27, rightAnkle: 28, leftHeel: 29, rightHeel: 30,
  leftFootIndex: 31, rightFootIndex: 32,
}

function box(value) {
  const x = props.mirrored ? props.sourceWidth - value.x - value.width : value.x
  return { x, y: value.y, width: value.width, height: value.height }
}
function personBox(value) {
  return box({ x: value.x * props.sourceWidth, y: value.y * props.sourceHeight, width: value.width * props.sourceWidth, height: value.height * props.sourceHeight })
}
function personLabelLayout(value) {
  const bounds = personBox(value)
  const fontSize = Math.min(props.sourceWidth * 0.018, bounds.width / 8)
  const height = Math.min(bounds.height, fontSize * 1.7)
  if (bounds.y < height) return null
  const padding = fontSize * 0.45
  const textWidth = props.personLabel.length * fontSize
  const x = Math.max(0, Math.min(bounds.x, props.sourceWidth - bounds.width))
  const y = bounds.y - height
  return {
    x,
    y,
    width: bounds.width,
    height,
    radius: Math.min(height * 0.15, bounds.width * 0.04),
    fontSize,
    textX: x + (bounds.width - textWidth) / 2,
    textY: y + (height + fontSize * 0.7) / 2,
  }
}
function point(value) { return { x: (props.mirrored ? 1 - value.x : value.x) * props.sourceWidth, y: value.y * props.sourceHeight } }
function visible(value) { return Boolean(value && value.visibility >= 0.5) }
function pointInFrame(value) { return Boolean(value && Number.isFinite(value.x) && Number.isFinite(value.y) && value.x >= 0 && value.x <= 1 && value.y >= 0 && value.y <= 1) }
function landmarkDetail(name, value) {
  const px = Number.isFinite(value.x) ? Math.round(value.x * props.sourceWidth) : '—'
  const py = Number.isFinite(value.y) ? Math.round(value.y * props.sourceHeight) : '—'
  return `${inspectionPointIds[name]} (${px},${py}) v${confidence(value.visibility)}${value.presence == null ? '' : ` p${confidence(value.presence)}`} ${visible(value) && pointInFrame(value) ? 'OK' : 'INVALID'}`
}
function confidence(value) { return `${Math.round((value || 0) * 100)}%` }
function associationLabel(index) {
  const entry = props.associations.find((item) => item.detectionIndex === index)
  return entry?.regionId ? ` · 配對 ${entry.regionId}` : entry ? ' · 未配對' : ''
}
function associationWarning(index) { return Boolean(props.associations.find((item) => item.detectionIndex === index && !item.regionId)) }
function candidateClass(roi) {
  return roi.calibrationTarget ? 'detection-overlay__candidate--calibrated' : ''
}
</script>
