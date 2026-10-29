import test from 'node:test'
import assert from 'node:assert/strict'
import { associateSafetyShoesToFeet, parseYoloV8Output, YOLO_PPE_CLASSES, YOLO_PPE_MODEL_SHA256, YOLO_PPE_SHOE_CLASS_ID } from '../src/services/ai/yoloPpeDetectionService.js'
import { classifyCleanroomShoeV3Foot, mapFootCropDetectionToSource, expandFootRoi, detectionCenterInRoi, CLEANROOM_SHOE_YOLO_CLASSES, CLEANROOM_SHOE_YOLO_CONFIG, CLEANROOM_SHOE_YOLO_SHA256, CLEANROOM_SHOE_YOLO_VERSION, CLEANROOM_SHOE_YOLO_V3_SHA256, CLEANROOM_SHOE_YOLO_V3_VERSION } from '../src/services/ai/cleanroomShoeYoloService.js'

function channelFirstCandidates(candidates) {
  const data = new Float32Array(10 * candidates.length)
  candidates.forEach((candidate, index) => {
    for (let channel = 0; channel < 10; channel += 1) data[channel * candidates.length + index] = candidate[channel]
  })
  return { dims: [1, 10, candidates.length], data }
}

test('teacher PPE model integrity metadata pins safety_shoe to class 5', () => {
  assert.equal(YOLO_PPE_CLASSES[YOLO_PPE_SHOE_CLASS_ID], 'safety_shoe')
  assert.equal(YOLO_PPE_MODEL_SHA256, '053f4628ae8a0b3d2c2753034048b84aa9372201c1bd5f78cbf304954e908a60')
})

test('experimental cleanroom shoe model keeps class 5 mapping and pins its trained artifact', () => {
  assert.equal(CLEANROOM_SHOE_YOLO_CLASSES[5], 'cleanroom_shoe')
  assert.equal(CLEANROOM_SHOE_YOLO_CONFIG.inputSize, 960)
  assert.equal(CLEANROOM_SHOE_YOLO_SHA256, 'fe5c0e951b1e43ac47cd595721d84a83e045a87086d88d99b9b133a86e9f9a00')
  assert.equal(CLEANROOM_SHOE_YOLO_VERSION, 'cleanroom-shoe-yolov8n-poc-v2b')
})

test('experimental cleanroom shoe v3 artifact is separately versioned and integrity-pinned', () => {
  assert.equal(CLEANROOM_SHOE_YOLO_V3_VERSION, 'cleanroom-shoe-yolov8n-poc-v3')
  assert.equal(CLEANROOM_SHOE_YOLO_V3_SHA256, 'a955477c1c687530cac1e100cea17c728179380e0ed74b97c16fbeb6587a31fd')
  assert.equal(CLEANROOM_SHOE_YOLO_CLASSES[5], 'cleanroom_shoe')
})

test('v3 exact-shoe experiment passes an associated detection but reviews no-detection to avoid false NG', () => {
  const pixelBounds = { x: 4, y: 8, width: 28, height: 42 }
  assert.equal(classifyCleanroomShoeV3Foot({ available: true, detection: { confidence: 0.8 }, pixelBounds }), 'PASS')
  assert.equal(classifyCleanroomShoeV3Foot({ available: true, roiClassifier: { status: 'PASS' }, pixelBounds }), 'PASS')
  assert.equal(classifyCleanroomShoeV3Foot({ available: true, detection: null, pixelBounds }), 'UNKNOWN')
  assert.equal(classifyCleanroomShoeV3Foot({ available: true, roiClassifier: { status: 'NG' }, pixelBounds }), 'UNKNOWN')
  assert.equal(classifyCleanroomShoeV3Foot({ available: true, roiClassifier: { status: 'UNKNOWN' }, pixelBounds }), 'UNKNOWN')
  assert.equal(classifyCleanroomShoeV3Foot({ available: false, detection: null, pixelBounds }), 'UNKNOWN')
  assert.equal(classifyCleanroomShoeV3Foot({ available: true, detection: null, pixelBounds: { x: 0, y: 0, width: 7, height: 40 } }), 'UNKNOWN')
})

test('shoe detections from a cropped foot ROI map back to the full image coordinates', () => {
  assert.deepEqual(mapFootCropDetectionToSource(
    { classId: 5, x: 12, y: 18, width: 30, height: 40 },
    { x: 1200, y: 1600, width: 150, height: 200 },
  ), { classId: 5, x: 1212, y: 1618, width: 30, height: 40 })
  assert.equal(mapFootCropDetectionToSource(null, { x: 0, y: 0 }), null)
})

test('context fallback adds visible surroundings but ignores shoes outside the target foot ROI', () => {
  const foot = { id: 'leftFoot', x: 0.4, y: 0.7, width: 0.1, height: 0.15 }
  assert.deepEqual(expandFootRoi(foot), { ...foot, x: 0.33, y: 0.595, width: 0.24, height: 0.36 })
  assert.deepEqual(expandFootRoi({ x: 0, y: 0, width: 0.1, height: 0.1 }), { x: 0, y: 0, width: 0.24, height: 0.24 })
  assert.equal(detectionCenterInRoi({ x: 40, y: 72, width: 20, height: 18 }, { x: 40, y: 70, width: 10, height: 15 }), true)
  assert.equal(detectionCenterInRoi({ x: 70, y: 72, width: 20, height: 18 }, { x: 40, y: 70, width: 10, height: 15 }), false)
})

test('shared parser accepts the fine-tuned six-class names without changing class index', () => {
  const output = channelFirstCandidates([[320, 320, 100, 80, 0.01, 0.01, 0.01, 0.01, 0.01, 0.9]])
  const detections = parseYoloV8Output(output, { sourceSize: { width: 640, height: 640 }, scale: 1, padLeft: 0, padTop: 0 }, { inputSize: 960, confidenceThreshold: 0.25, nmsIouThreshold: 0.45 }, CLEANROOM_SHOE_YOLO_CLASSES)
  assert.equal(detections[0].classId, 5)
  assert.equal(detections[0].className, 'cleanroom_shoe')
})

test('YOLOv8 parser restores letterboxed boxes and applies class-aware NMS', () => {
  const transform = { sourceSize: { width: 1280, height: 720 }, scale: 0.5, padLeft: 0, padTop: 140 }
  const output = channelFirstCandidates([
    [320, 320, 100, 80, 0.01, 0.01, 0.01, 0.01, 0.01, 0.9],
    [322, 321, 100, 80, 0.01, 0.01, 0.01, 0.01, 0.01, 0.8],
    [320, 320, 100, 80, 0.9, 0.01, 0.01, 0.01, 0.01, 0.01],
  ])
  const detections = parseYoloV8Output(output, transform)
  assert.equal(detections.length, 2)
  assert.equal(detections[0].className, 'safety_shoe')
  assert.deepEqual(
    { x: detections[0].x, y: detections[0].y, width: detections[0].width, height: detections[0].height },
    { x: 540, y: 280, width: 200, height: 160 },
  )
  assert.equal(detections[1].className, 'Gloves')
})

test('YOLO parser also supports channel-last outputs and rejects incompatible class shapes', () => {
  const output = { dims: [1, 1, 10], data: Float32Array.from([30, 40, 20, 24, 0, 0, 0, 0, 0, 0.9]) }
  const detections = parseYoloV8Output(output, { sourceSize: { width: 640, height: 640 }, scale: 1, padLeft: 0, padTop: 0 })
  assert.equal(detections[0].classId, YOLO_PPE_SHOE_CLASS_ID)
  assert.throws(() => parseYoloV8Output({ dims: [1, 9, 3], data: new Float32Array(27) }, {}), /應含 4 個框座標及 6 個類別/)
})

test('safety-shoe boxes are associated to one of the left/right Pose foot ROIs', () => {
  const detections = [
    { classId: 5, confidence: 0.91, x: 10, y: 80, width: 30, height: 20 },
    { classId: 5, confidence: 0.82, x: 70, y: 80, width: 30, height: 20 },
    { classId: 0, confidence: 0.99, x: 10, y: 80, width: 30, height: 20 },
  ]
  const result = associateSafetyShoesToFeet(detections, { x: 0, y: 70, width: 45, height: 40 }, { x: 60, y: 70, width: 45, height: 40 })
  assert.equal(result.leftFoot.length, 1)
  assert.equal(result.rightFoot.length, 1)
  assert.equal(result.leftFoot[0].confidence, 0.91)
  assert.equal(result.rightFoot[0].confidence, 0.82)
})
