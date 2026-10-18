import assert from 'node:assert/strict'
import test from 'node:test'
import { createInspectionRoiSetFromPose } from '../src/services/ai/roiService.js'
import { cropRoiImage, getRoiPixelBounds } from '../src/services/ai/roiCropService.js'
import { getInspectionItemStatuses, getOverallInspectionStatus, hasExplicitInspectionItemStatuses, hasOnlyKnownInspectionStatuses } from '../src/services/inspectionPersistenceGuard.js'
import {
  analyzeGlove,
  analyzeShoe,
  analyzeSuit,
  applyInspectionRuleEngine,
  createManualInspectionSimulation,
  isPersistableInspectionDecision,
  runInspectionDecision,
} from '../src/services/ai/inspectionDecisionService.js'

const point = (x, y, visibility = 0.99) => ({ x, y, visibility })

function fullBodyLandmarks() {
  return {
    nose: point(0.5, 0.2),
    leftEye: point(0.47, 0.16), rightEye: point(0.53, 0.16),
    leftEar: point(0.4, 0.19), rightEar: point(0.6, 0.19),
    leftShoulder: point(0.35, 0.27), rightShoulder: point(0.65, 0.27),
    leftElbow: point(0.31, 0.43), rightElbow: point(0.69, 0.43),
    leftWrist: point(0.32, 0.55), rightWrist: point(0.68, 0.55),
    leftThumb: point(0.3, 0.58), rightThumb: point(0.7, 0.58),
    leftIndex: point(0.31, 0.6), rightIndex: point(0.69, 0.6),
    leftPinky: point(0.33, 0.59), rightPinky: point(0.67, 0.59),
    leftHip: point(0.43, 0.57), rightHip: point(0.57, 0.57),
    leftKnee: point(0.44, 0.74), rightKnee: point(0.56, 0.74),
    leftAnkle: point(0.46, 0.88), rightAnkle: point(0.54, 0.88),
    leftHeel: point(0.45, 0.9), rightHeel: point(0.55, 0.9),
    leftFootIndex: point(0.44, 0.92), rightFootIndex: point(0.56, 0.92),
  }
}

const itemStatuses = (status) => Object.fromEntries(
  ['hood', 'mask', 'suit', 'gloves', 'shoes'].map((key) => [key, { status }]),
)

 test('keeps six main dynamic ROIs and creates normalized, person-relative sub-ROIs', () => {
  const roiSet = createInspectionRoiSetFromPose(fullBodyLandmarks())
  assert.deepEqual(roiSet.mainRois.map(({ id }) => id), ['head', 'chest', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'])
  assert.deepEqual(Object.keys(roiSet.subRois), ['hood', 'mask', 'zipper', 'fullSuit'])
  assert.deepEqual(Object.keys(roiSet), ['coordinateSystem', 'shoulderWidth', 'head', 'chest', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot', 'mainRois', 'subRois', 'timings'])
  assert.ok(Object.values(roiSet.subRois).every(({ status, roi }) => status === 'available' && roi))
  for (const roi of [...roiSet.mainRois, ...Object.values(roiSet.subRois).map(({ roi }) => roi)]) {
    assert.ok(roi.x >= 0 && roi.y >= 0 && roi.width > 0 && roi.height > 0)
    assert.ok(roi.x + roi.width <= 1 && roi.y + roi.height <= 1)
  }
  assert.ok(roiSet.timings.mainRoiMs >= 0)
  assert.ok(roiSet.timings.subRoiMs >= 0)
})

test('marks sub-ROIs unavailable when their supporting landmarks are inadequate', () => {
  const landmarks = fullBodyLandmarks()
  landmarks.leftEar.visibility = 0
  landmarks.rightEar.visibility = 0
  landmarks.leftEye.visibility = 0
  landmarks.rightEye.visibility = 0
  landmarks.leftKnee.visibility = 0
  const roiSet = createInspectionRoiSetFromPose(landmarks)
  assert.equal(roiSet.subRois.hood.status, 'unavailable')
  assert.equal(roiSet.subRois.mask.status, 'unavailable')
  assert.equal(roiSet.subRois.fullSuit.status, 'unavailable')
  assert.equal(roiSet.subRois.zipper.status, 'available')
})

test('rule engine returns PASS only when all five items pass, NG if any item fails, otherwise UNKNOWN', () => {
  assert.equal(applyInspectionRuleEngine(itemStatuses('PASS')).status, 'PASS')
  assert.equal(applyInspectionRuleEngine({ ...itemStatuses('PASS'), gloves: { status: 'NG' } }).status, 'NG')
  assert.equal(applyInspectionRuleEngine({ ...itemStatuses('PASS'), mask: { status: 'UNKNOWN' } }).status, 'UNKNOWN')
  assert.equal(applyInspectionRuleEngine({}).status, 'UNKNOWN')
})

test('unconfigured inference with explicit UNKNOWN results remains persistable', async () => {
  const decision = await runInspectionDecision({ image: {}, roiSet: createInspectionRoiSetFromPose(fullBodyLandmarks()) })
  assert.equal(decision.status, 'UNKNOWN')
  assert.equal(decision.timings.aiModelsConfigured, false)
  assert.ok(Object.values(decision.items).every((item) => item.status === 'UNKNOWN' && item.passed === undefined))
  assert.equal(isPersistableInspectionDecision(decision), true)
  assert.equal(isPersistableInspectionDecision({ status: 'UNKNOWN', items: {} }), false)
})

test('left and right glove decisions remain independent', async () => {
  const roiSet = createInspectionRoiSetFromPose(fullBodyLandmarks())
  const result = await analyzeGlove({
    image: {},
    roiSet,
    adapters: {
      leftHand: async () => ({ status: 'PASS', method: 'test-model' }),
      rightHand: async () => ({ status: 'NG', method: 'test-model', reason: '測試 NG' }),
    },
    cropper: async () => ({ image: {}, pixelBounds: { x: 0, y: 0, width: 20, height: 20 } }),
  })
  assert.equal(result.status, 'NG')
  assert.equal(result.regions.leftHand.status, 'PASS')
  assert.equal(result.regions.rightHand.status, 'NG')
})

test('left and right shoe decisions stay independent and NG remains NG alongside other PASS items', async () => {
  const roiSet = createInspectionRoiSetFromPose(fullBodyLandmarks())
  const result = await runInspectionDecision({
    image: { width: 200, height: 100 },
    roiSet,
    adapters: Object.fromEntries(
      ['hood', 'mask', 'fullSuit', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']
        .map((id) => [id, async () => ({ status: id === 'rightFoot' ? 'NG' : 'PASS', score: id === 'rightFoot' ? 0.22 : 0.91, thresholdVersion: 'test-model-v1', classifierMethod: 'test-classifier' })]),
    ),
    cropper: async (sourceImage, roi) => ({
      image: {}, sourceSize: { width: sourceImage.width, height: sourceImage.height },
      pixelBounds: getRoiPixelBounds(roi, sourceImage.width, sourceImage.height),
    }),
  })

  assert.equal(result.regions.leftFoot.status, 'PASS')
  assert.equal(result.regions.rightFoot.status, 'NG')
  assert.equal(result.items.shoes.status, 'NG')
  assert.equal(result.overallStatus, 'NG')
  assert.equal(result.regions.rightFoot.score, 0.22)
  assert.equal(result.regions.rightFoot.thresholdVersion, 'test-model-v1')
  assert.equal(result.regions.rightFoot.classifierMethod, 'test-classifier')
})

test('missing or invalid foot ROI cannot be classified as PASS', async () => {
  let rightAdapterCalls = 0
  const result = await analyzeShoe({
    image: { width: 200, height: 100 },
    roiSet: {
      mainRois: [{ id: 'leftFoot', x: 0.4, y: 0.5, width: 0.1, height: 0.2 }, { id: 'rightFoot', x: 0.5, y: 0.5, width: 0, height: 0.2 }],
    },
    adapters: {
      leftFoot: async () => ({ status: 'PASS', score: 0.9 }),
      rightFoot: async () => { rightAdapterCalls += 1; return { status: 'PASS', score: 0.99 } },
    },
    cropper: async (sourceImage, roi) => ({
      image: {}, sourceSize: { width: sourceImage.width, height: sourceImage.height },
      pixelBounds: getRoiPixelBounds(roi, sourceImage.width, sourceImage.height),
    }),
  })

  assert.equal(rightAdapterCalls, 0)
  assert.equal(result.regions.leftFoot.status, 'PASS')
  assert.equal(result.regions.rightFoot.status, 'UNKNOWN')
  assert.equal(result.status, 'UNKNOWN')
})

test('zipper is UNKNOWN when FullSuit is not PASS, while preserving raw model output', async () => {
  const roiSet = createInspectionRoiSetFromPose(fullBodyLandmarks())
  const result = await analyzeSuit({
    image: { width: 200, height: 100 },
    roiSet,
    adapters: {
      fullSuit: async () => ({ status: 'NG', score: 0.583668, threshold: 0.65, bestReference: { source: 'vendor-pass-front.jpg' } }),
      zipper: async () => ({ status: 'PASS', score: 0.758375, threshold: 0.70 }),
    },
    cropper: async (sourceImage, roi) => ({ image: {}, sourceSize: { width: 200, height: 100 }, pixelBounds: getRoiPixelBounds(roi, 200, 100) }),
  })
  assert.equal(result.status, 'NG')
  assert.equal(result.regions.zipper.status, 'UNKNOWN')
  assert.equal(result.regions.zipper.rawStatus, 'PASS')
  assert.equal(result.regions.zipper.effectiveStatus, 'UNKNOWN')
  assert.equal(result.regions.zipper.score, 0.758375)
})

test('manual simulations are never persistable; a complete real decision can be', () => {
  const manual = createManualInspectionSimulation(Object.fromEntries(
    Object.keys({ hood: 1, mask: 1, fullSuit: 1, zipper: 1, leftHand: 1, rightHand: 1, leftFoot: 1, rightFoot: 1 })
      .map((id) => [id, 'PASS']),
  ))
  assert.equal(manual.overallStatus, 'PASS')
  assert.equal(isPersistableInspectionDecision(manual), false)
  assert.equal(isPersistableInspectionDecision({ source: 'ai', overallStatus: 'PASS', items: itemStatuses('PASS') }), true)
  assert.equal(isPersistableInspectionDecision({ source: 'ai', decisionMode: 'demo', overallStatus: 'PASS', items: itemStatuses('PASS') }), true)
  assert.equal(isPersistableInspectionDecision({ source: 'ai', overallStatus: 'NG', items: { ...itemStatuses('NG'), shoes: { status: 'UNKNOWN' } } }), true)
  assert.equal(isPersistableInspectionDecision({ source: 'ai', overallStatus: 'UNKNOWN', items: itemStatuses('UNKNOWN') }), true)
  assert.equal(isPersistableInspectionDecision({ source: 'ai', overallStatus: 'PASS', items: { ...itemStatuses('PASS'), gloves: { status: 'NG' } } }), false)
})

test('demo region metadata survives the existing adapter and decision result', async () => {
  const roiSet = createInspectionRoiSetFromPose(fullBodyLandmarks())
  const result = await analyzeGlove({
    image: {},
    roiSet,
    adapters: {
      leftHand: async () => ({ status: 'PASS', score: 0.91, threshold: 0.68, thresholdVersion: 'phase5-demo-v1', calibrationStatus: 'uncalibrated_demo', comparisonMethod: 'max_cosine_similarity', classifierMethod: 'MobileNet demo', referenceCount: 4 }),
      rightHand: async () => ({ status: 'NG', score: 0.54, threshold: 0.68, thresholdVersion: 'phase5-demo-v1', calibrationStatus: 'uncalibrated_demo', comparisonMethod: 'max_cosine_similarity', classifierMethod: 'MobileNet demo' }),
    },
    cropper: async () => ({ image: {}, pixelBounds: { x: 0, y: 0, width: 20, height: 20 } }),
  })
  assert.equal(result.status, 'NG')
  assert.equal(result.regions.leftHand.score, 0.91)
  assert.equal(result.regions.leftHand.threshold, 0.68)
  assert.equal(result.regions.leftHand.calibrationStatus, 'uncalibrated_demo')
})



test('SQLite persistence status mapping preserves explicit NG and rejects missing UNKNOWN values', () => {
  const missing = getInspectionItemStatuses({})
  assert.deepEqual(Object.values(missing), ['UNKNOWN', 'UNKNOWN', 'UNKNOWN', 'UNKNOWN', 'UNKNOWN'])
  assert.equal(hasOnlyKnownInspectionStatuses(missing), true)
  assert.equal(hasExplicitInspectionItemStatuses({}), false)
  assert.equal(hasExplicitInspectionItemStatuses({ items: itemStatuses('UNKNOWN') }), true)
  assert.equal(getOverallInspectionStatus({}), 'UNKNOWN')
  const legacy = getInspectionItemStatuses({ results: { hood: true, mask: false, suit: true, gloves: true, shoes: false } })
  assert.deepEqual(Object.values(legacy), ['PASS', 'NG', 'PASS', 'PASS', 'NG'])
  assert.equal(hasOnlyKnownInspectionStatuses(legacy), true)
  const incompleteLegacy = getInspectionItemStatuses({ results: { hood: true } })
  assert.equal(incompleteLegacy.hood, 'PASS')
  assert.equal(incompleteLegacy.mask, 'UNKNOWN')
  assert.equal(hasOnlyKnownInspectionStatuses(incompleteLegacy), true)
  assert.equal(hasExplicitInspectionItemStatuses({ results: { hood: true } }), false)
})


test('normalized ROI crop maps to image pixels and preserves its aspect ratio', () => {
  const roi = { x: 0.25, y: 0.2, width: 0.5, height: 0.3 }
  assert.deepEqual(getRoiPixelBounds(roi, 200, 100), { x: 50, y: 20, width: 100, height: 30 })
  const drawCalls = []
  const crop = cropRoiImage({ width: 200, height: 100 }, roi, () => ({
    getContext: () => ({ drawImage: (...args) => drawCalls.push(args) }),
  }))
  assert.deepEqual(crop.pixelBounds, { x: 50, y: 20, width: 100, height: 30 })
  assert.equal(crop.image.width, 100)
  assert.equal(crop.image.height, 30)
  assert.equal(crop.aspectRatio, 100 / 30)
  assert.deepEqual(drawCalls[0].slice(1), [50, 20, 100, 30, 0, 0, 100, 30])
})

test('adapter crop and inference timings are returned separately', async () => {
  const roiSet = createInspectionRoiSetFromPose(fullBodyLandmarks())
  const adapters = Object.fromEntries(
    ['hood', 'mask', 'fullSuit', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']
      .map((id) => [id, async ({ image, sourceImage, pixelBounds, roi }) => {
        assert.equal(image.isCrop, true)
        assert.equal(sourceImage.width, 200)
        assert.ok(pixelBounds.width > 0 && pixelBounds.height > 0)
        assert.equal(roi.id, id)
        return { status: 'PASS', method: 'test-model', inferenceMs: 7 }
      }]),
  )
  const result = await runInspectionDecision({
    image: { width: 200, height: 100 },
    roiSet,
    adapters,
    cropper: async (sourceImage, roi) => ({
      image: { isCrop: true },
      sourceSize: { width: sourceImage.width, height: sourceImage.height },
      pixelBounds: getRoiPixelBounds(roi, sourceImage.width, sourceImage.height),
    }),
  })
  assert.equal(result.status, 'PASS')
  assert.ok(result.timings.regionCropMs.leftHand >= 0)
  assert.equal(result.timings.regionInferenceMs.leftHand, 7)
  assert.equal(result.timings.totalRoiCropMs, Object.values(result.timings.regionCropMs).reduce((sum, value) => sum + value, 0))
})

