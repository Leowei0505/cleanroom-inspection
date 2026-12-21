<template>
  <svg class="pose-overlay" viewBox="0 0 1 1" preserveAspectRatio="none" role="img" :aria-label="$tr(&quot;人體姿勢關鍵點與骨架&quot;)">
    <g class="pose-overlay__skeleton">
      <line
        v-for="(connection, index) in visibleConnections"
        :key="`edge-${index}`"
        :x1="connection.start.x"
        :y1="connection.start.y"
        :x2="connection.end.x"
        :y2="connection.end.y"
        vector-effect="non-scaling-stroke"
      />
    </g>
    <g class="pose-overlay__landmarks">
      <circle
        v-for="landmark in visibleLandmarks"
        :key="landmark.name"
        :cx="landmark.point.x"
        :cy="landmark.point.y"
        r="0.0045"
        :class="{ 'pose-overlay__landmark--low-confidence': landmark.point.visibility <= visibilityThreshold }"
        vector-effect="non-scaling-stroke"
      >
        <title>{{ $tr((landmark.title)) }}</title>
      </circle>
    </g>
  </svg>
</template>

<script setup>
import { computed } from 'vue'
import '../../assets/styles/PoseOverlay.css'

const props = defineProps({
  landmarks: { type: Object, required: true },
  rawLandmarks: { type: Array, default: () => [] },
  visibilityThreshold: { type: Number, default: 0.5 },
})

const CONNECTIONS = [
  ['leftEye', 'rightEye'], ['leftEar', 'leftShoulder'], ['rightEar', 'rightShoulder'],
  ['leftShoulder', 'rightShoulder'], ['leftShoulder', 'leftElbow'], ['leftElbow', 'leftWrist'],
  ['rightShoulder', 'rightElbow'], ['rightElbow', 'rightWrist'],
  ['leftShoulder', 'leftHip'], ['rightShoulder', 'rightHip'], ['leftHip', 'rightHip'],
  ['leftHip', 'leftKnee'], ['leftKnee', 'leftAnkle'], ['rightHip', 'rightKnee'],
  ['rightKnee', 'rightAnkle'], ['leftAnkle', 'leftHeel'], ['leftHeel', 'leftFootIndex'],
  ['rightAnkle', 'rightHeel'], ['rightHeel', 'rightFootIndex'],
]

const RAW_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10],
  [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [15, 21], [17, 19],
  [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20], [11, 23],
  [12, 24], [23, 24], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31],
  [24, 26], [26, 28], [28, 30], [30, 32], [28, 32],
]

const visibleLandmarks = computed(() => props.rawLandmarks.length === 33
  ? props.rawLandmarks.flatMap((point, index) => Number.isFinite(point?.x) && Number.isFinite(point?.y)
    ? [{ name: String(index), point, title: `${index}: (${point.x.toFixed(4)}, ${point.y.toFixed(4)}) · visibility ${Number(point.visibility || 0).toFixed(2)}${point.presence == null ? '' : ` · presence ${Number(point.presence).toFixed(2)}`}` }]
    : [])
  : Object.entries(props.landmarks).filter(([, point]) => isVisible(point)).map(([name, point]) => ({ name, point, title: name })))

const visibleConnections = computed(() => props.rawLandmarks.length === 33
  ? RAW_CONNECTIONS.flatMap(([startIndex, endIndex]) => {
    const start = props.rawLandmarks[startIndex]
    const end = props.rawLandmarks[endIndex]
    return isVisible(start) && isVisible(end) ? [{ start, end }] : []
  })
  : CONNECTIONS.flatMap(([startName, endName]) => {
  const start = props.landmarks[startName]
  const end = props.landmarks[endName]
  return isVisible(start) && isVisible(end) ? [{ start, end }] : []
  }))

function isVisible(point) {
  return Boolean(point)
    && point.visibility > props.visibilityThreshold
    && point.x >= 0 && point.x <= 1
    && point.y >= 0 && point.y <= 1
}
</script>
