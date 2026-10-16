<template>
  <svg class="pose-overlay" viewBox="0 0 1 1" preserveAspectRatio="none" role="img" aria-label="人體姿勢關鍵點與骨架">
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
        r="0.006"
        vector-effect="non-scaling-stroke"
      >
        <title>{{ landmark.name }}</title>
      </circle>
    </g>
  </svg>
</template>

<script setup>
import { computed } from 'vue'
import '../../assets/styles/PoseOverlay.css'

const props = defineProps({
  landmarks: { type: Object, required: true },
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

const visibleLandmarks = computed(() => Object.entries(props.landmarks)
  .filter(([, point]) => isVisible(point))
  .map(([name, point]) => ({ name, point })))

const visibleConnections = computed(() => CONNECTIONS.flatMap(([startName, endName]) => {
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
