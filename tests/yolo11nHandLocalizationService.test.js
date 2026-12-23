import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyLocalizedHandsToPrecisionBoxes,
  parseYolo11nHandOutput,
  replaceHandRoisWithYoloDetections,
  YOLO11N_HAND_LOCALIZER_CONFIG,
  YOLO11N_HAND_LOCALIZER_SHA256,
} from '../src/services/ai/yolo11nHandLocalizationService.js'

function channelFirstCandidates(candidates) {
  const classCount = 10
  const data = new Float32Array((4 + classCount) * candidates.length)
  candidates.forEach((candidate, index) => {
    data[index] = candidate.x
    data[candidates.length + index] = candidate.y
    data[2 * candidates.length + index] = candidate.width
    data[3 * candidates.length + index] = candidate.height
    data[(4 + candidate.classId) * candidates.length + index] = candidate.confidence
  })
  return { dims: [1, 4 + classCount, candidates.length], data }
}

function makeRoi(id, x) {
  return {
    id,
    x,
    y: 0.3,
    width: 0.1,
    height: 0.12,
    quality: { valid: true, qualityScore: 0.8, reasonCode: 'pose_roi' },
  }
}

function makeRoiSet() {
  const mainRois = [makeRoi('leftHand', 0.15), makeRoi('rightHand', 0.75)]
  return {
    leftHand: mainRois[0],
    rightHand: mainRois[1],
    mainRois,
    analysisRois: [...mainRois],
    displayRois: [...mainRois],
  }
}

const landmarks = {
  leftShoulder: { x: 0.4, y: 0.2, visibility: 1 },
  rightShoulder: { x: 0.6, y: 0.2, visibility: 1 },
  leftWrist: { x: 0.25, y: 0.35, visibility: 1 },
  rightWrist: { x: 0.75, y: 0.35, visibility: 1 },
}

test('YOLO11n hand model remains pinned to the fetched INT8 artifact', () => {
  assert.equal(YOLO11N_HAND_LOCALIZER_SHA256, 'a538d8a7ae60046d86159b45bd55f70142a1089dc12651e67f10dab87e00d34e')
  assert.equal(YOLO11N_HAND_LOCALIZER_CONFIG.inputSize, 640)
  assert.equal(YOLO11N_HAND_LOCALIZER_CONFIG.confidenceThreshold, 0.1)
})

test('parser merges overlapping cross-class gesture boxes into one hand box', () => {
  const output = channelFirstCandidates([
    { x: 100, y: 120, width: 60, height: 70, confidence: 0.85, classId: 0 },
    { x: 102, y: 122, width: 60, height: 70, confidence: 0.7, classId: 1 },
    { x: 400, y: 420, width: 60, height: 70, confidence: 0.09, classId: 2 },
  ])
  const detections = parseYolo11nHandOutput(output, {
    sourceSize: { width: 640, height: 640 }, scale: 1, padLeft: 0, padTop: 0,
  })
  assert.equal(detections.length, 1)
  assert.equal(detections[0].className, 'hand')
  assert.ok(Math.abs(detections[0].confidence - 0.85) < 1e-6)
})

test('direct hand detections replace both Pose hand ROIs and keep every view synchronized', () => {
  const roiSet = makeRoiSet()
  const detection = {
    available: true,
    sourceSize: { width: 640, height: 640 },
    detections: [
      { x: 128, y: 190, width: 64, height: 70, confidence: 0.85 },
      { x: 448, y: 190, width: 64, height: 70, confidence: 0.8 },
    ],
  }
  const result = replaceHandRoisWithYoloDetections(roiSet, detection, landmarks)
  assert.deepEqual(result.directRoiIds, ['leftHand', 'rightHand'])
  assert.deepEqual(result.poseFallbackRoiIds, [])
  assert.equal(result.roiSet.mainRois.find((roi) => roi.id === 'leftHand').quality.reasonCode, 'direct_yolo11n_hand_box')
  assert.equal(result.roiSet.analysisRois.find((roi) => roi.id === 'rightHand').quality.reasonCode, 'direct_yolo11n_hand_box')
  assert.equal(result.roiSet.displayRois.find((roi) => roi.id === 'leftHand').localizationSource, 'gestify-yolo11n-hagrid-hand-locator-int8-v1')
  assert.equal(roiSet.mainRois[0].quality.reasonCode, 'pose_roi')
})

test('full-frame detections can be paired to Pose sides without using Pose as the detector search crop', () => {
  const raw = Array(33).fill(null)
  raw[11] = { x: 0.4, y: 0.2, visibility: 1 }
  raw[12] = { x: 0.6, y: 0.2, visibility: 1 }
  raw[15] = { x: 0.25, y: 0.35, visibility: 1 }
  raw[16] = { x: 0.75, y: 0.35, visibility: 1 }
  const result = replaceHandRoisWithYoloDetections(makeRoiSet(), {
    available: true,
    sourceSize: { width: 640, height: 640 },
    detections: [
      { x: 128, y: 190, width: 64, height: 70, confidence: 0.85 },
      { x: 448, y: 190, width: 64, height: 70, confidence: 0.8 },
    ],
  }, raw)
  assert.deepEqual(result.directRoiIds, ['leftHand', 'rightHand'])
  assert.deepEqual(result.poseFallbackRoiIds, [])
})

test('full-frame detection keeps the V4.8.2 Pose ROI only for a side with no YOLO match', () => {
  const raw = Array(33).fill(null)
  raw[11] = { x: 0.4, y: 0.2, visibility: 1 }
  raw[12] = { x: 0.6, y: 0.2, visibility: 1 }
  raw[15] = { x: 0.25, y: 0.35, visibility: 1 }
  raw[16] = { x: 0.75, y: 0.35, visibility: 1 }
  const poseRoiSet = makeRoiSet()
  const fallbackRightRoi = poseRoiSet.mainRois[1]
  const result = replaceHandRoisWithYoloDetections(poseRoiSet, {
    available: true,
    sourceSize: { width: 640, height: 640 },
    detections: [{ x: 128, y: 190, width: 64, height: 70, confidence: 0.85 }],
  }, raw)
  assert.deepEqual(result.directRoiIds, ['leftHand'])
  assert.deepEqual(result.poseFallbackRoiIds, ['rightHand'])
  assert.equal(result.roiSet.mainRois.find((roi) => roi.id === 'rightHand'), fallbackRightRoi)
})

test('a missing side keeps its Pose ROI while the detected side uses a direct box', () => {
  const result = replaceHandRoisWithYoloDetections(makeRoiSet(), {
    available: true,
    sourceSize: { width: 640, height: 640 },
    detections: [{ x: 128, y: 190, width: 64, height: 70, confidence: 0.85 }],
  }, landmarks)
  assert.deepEqual(result.directRoiIds, ['leftHand'])
  assert.deepEqual(result.poseFallbackRoiIds, ['rightHand'])
  assert.equal(result.roiSet.mainRois.find((roi) => roi.id === 'rightHand').quality.reasonCode, 'pose_roi')
})

test('V4.8.2 glove-head crop boxes use direct YOLO hand boxes while fallback stays Pose-based', () => {
  const poseRois = makeRoiSet()
  const detected = replaceHandRoisWithYoloDetections(poseRois, {
    available: true,
    sourceSize: { width: 640, height: 640 },
    detections: [{ x: 128, y: 190, width: 64, height: 70, confidence: 0.85 }],
  }, landmarks)
  const originalBoxes = {
    wristL: [80, 80, 160, 160],
    wristR: [440, 80, 520, 160],
    handL: [90, 100, 150, 170],
    handR: [450, 100, 510, 170],
  }
  const boxes = applyLocalizedHandsToPrecisionBoxes(originalBoxes, detected.roiSet, detected.directRoiIds, 640, 640)

  assert.deepEqual(boxes.wristL, [128, 190, 192, 260])
  assert.deepEqual(boxes.wristR, originalBoxes.wristR)
  assert.deepEqual(boxes.handL, originalBoxes.handL)
  assert.deepEqual(boxes.handR, originalBoxes.handR)
  assert.deepEqual(detected.directRoiIds, ['leftHand'])
  assert.deepEqual(detected.poseFallbackRoiIds, ['rightHand'])
})

test('an unavailable hand model preserves both existing Pose ROIs', () => {
  const roiSet = makeRoiSet()
  const result = replaceHandRoisWithYoloDetections(roiSet, { available: false, detections: [] }, landmarks)
  assert.equal(result.roiSet, roiSet)
  assert.deepEqual(result.directRoiIds, [])
  assert.deepEqual(result.poseFallbackRoiIds, ['leftHand', 'rightHand'])
})

