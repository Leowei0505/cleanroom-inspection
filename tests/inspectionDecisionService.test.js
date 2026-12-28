import assert from 'node:assert/strict'
import test from 'node:test'
import { createFootRoisFromPose, createInspectionRoiSetFromPose, createMultiPointPoseCandidateRois, filterPersonDetectionsForPose, inspectInspectionRoiQuality, ROI_CONFIG, validateCompleteBody, validatePoseAnchor } from '../src/services/ai/roiService.js'
import { applyRoiCalibration } from '../src/services/ai/roiCalibrationService.js'
import { ROI_CALIBRATION_EXPERIMENT_PARAMETERS, ROI_CALIBRATION_EXPERIMENT_VERSION } from '../src/config/roiCalibrationExperiment.js'
import { COLLAR_ROI_CALIBRATION_VERSION, COLLAR_ROI_STYLES } from '../src/config/collarRoiCalibration.js'
import { cropRoiImage, getRoiPixelBounds } from '../src/services/ai/roiCropService.js'
import { addDetectedFootRois } from '../src/services/ai/footRoiFallbackService.js'
import { getInspectionItemStatuses, getOverallInspectionStatus, hasExplicitInspectionItemStatuses, hasOnlyKnownInspectionStatuses } from '../src/services/inspectionPersistenceGuard.js'
import {
  analyzeGlove,
  analyzeShoe,
  analyzeSuit,
  applyInspectionRuleEngine,
  applyPostureNgToInspectionDecision,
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
const createTestRoiSet = (landmarks = fullBodyLandmarks()) => createInspectionRoiSetFromPose(landmarks, { width: 800, height: 1400 })

test('collar inference uses the training geometry without extra expansion', () => {
  const landmarks = fullBodyLandmarks()
  const roi = createTestRoiSet(landmarks).subRois.collar.roi
  const span = Math.hypot((landmarks.leftShoulder.x - landmarks.rightShoulder.x) * 800,
    (landmarks.leftShoulder.y - landmarks.rightShoulder.y) * 1400)
  const top = Math.max(landmarks.nose.y * 1400 + span * .035,
    landmarks.leftShoulder.y * 1400 - span * .06)
  assert.ok(Math.abs(roi.y * 1400 - top) < 1e-6)
  assert.ok(Math.abs(roi.width * 800 - span * .64) < 1e-6)
  assert.equal(roi.quality.geometrySource, 'garment-resnet18-training-geometry')
  landmarks.leftHeel.visibility = .1
  assert.equal(createTestRoiSet(landmarks).subRois.collar.roi.quality.geometrySource,
    'garment-resnet18-training-geometry')
})

test('a low visibility heel does not block torso ROIs and the foot can use ankle and toe', () => {
  const landmarks = fullBodyLandmarks()
  landmarks.leftHeel.visibility = .2
  assert.equal(validateCompleteBody(landmarks).valid, false)
  assert.equal(validatePoseAnchor(landmarks).valid, true)
  const rois = createTestRoiSet(landmarks)
  assert.equal(rois.partial, true)
  assert.equal(rois.subRois.collar.status, 'available')
  assert.equal(rois.subRois.hood.status, 'available')
  assert.ok(rois.mainRois.some(roi => roi.id === 'leftFoot'))

  landmarks.leftFootIndex.visibility = .2
  const withoutFoot = createTestRoiSet(landmarks)
  assert.equal(withoutFoot.mainRois.some(roi => roi.id === 'leftFoot'), false)
  assert.equal(withoutFoot.subRois.collar.status, 'available')
})

test('shoe detections can locate a foot near its visible ankle without assigning it twice', () => {
  const landmarks = fullBodyLandmarks()
  landmarks.leftHeel.visibility = .1
  landmarks.leftFootIndex.visibility = .1
  const rois = createTestRoiSet(landmarks)
  const detection = { x: 360, y: 1220, width: 20, height: 60, confidence: .9 }
  const updated = addDetectedFootRois(rois, landmarks, [detection], 800, 1400)
  assert.equal(updated.mainRois.find(roi => roi.id === 'leftFoot')?.quality.reasonCode, 'shoe_detection_fallback')
  assert.equal(updated.mainRois.filter(roi => roi.id === 'rightFoot').length, 1)
})

 test('keeps six main dynamic ROIs and creates normalized, person-relative sub-ROIs', () => {
  const roiSet = createTestRoiSet()
  assert.deepEqual(roiSet.mainRois.map(({ id }) => id), ['head', 'chest', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'])
  assert.deepEqual(Object.keys(roiSet.subRois), ['hood', 'mask', 'collar', 'zipper', 'fullSuit', 'leftSleeve', 'rightSleeve', 'upperGarment', 'lowerGarment'])
  assert.deepEqual(Object.keys(roiSet), ['coordinateSystem', 'shoulderWidth', 'sourceSize', 'head', 'chest', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot', 'mainRois', 'analysisRois', 'displayRois', 'subRois', 'displaySubRois', 'quality', 'displayQuality', 'timings'])
  assert.equal(roiSet.quality.valid, true)
  assert.ok(Object.values(roiSet.subRois).every(({ status, roi }) => status === 'available' && roi))
  for (const roi of [...roiSet.mainRois, ...Object.values(roiSet.subRois).map(({ roi }) => roi)]) {
    assert.ok(roi.x >= 0 && roi.y >= 0 && roi.width > 0 && roi.height > 0)
    assert.ok(roi.x + roi.width <= 1 && roi.y + roi.height <= 1)
  }
  assert.ok(roiSet.timings.mainRoiMs >= 0)
  assert.ok(roiSet.timings.subRoiMs >= 0)
})

test('scales pixel ROIs with source size while keeping normalized coordinates stable and foot analysis unchanged', () => {
  const landmarks = fullBodyLandmarks()
  const small = createInspectionRoiSetFromPose(landmarks, { width: 800, height: 1400 })
  const large = createInspectionRoiSetFromPose(landmarks, { width: 1600, height: 2800 })
  for (const id of ['head', 'chest', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
    const smallDisplay = small.displayRois.find((roi) => roi.id === id)
    const largeDisplay = large.displayRois.find((roi) => roi.id === id)
    assert.ok(Math.abs(smallDisplay.x - largeDisplay.x) < 1e-12)
    assert.ok(Math.abs(smallDisplay.width - largeDisplay.width) < 1e-12)
    assert.equal(largeDisplay.quality.pixelBounds.width, smallDisplay.quality.pixelBounds.width * 2)
    assert.equal(large.mainRois.find((roi) => roi.id === id).quality.valid, true)
  }
  const legacyFeet = createFootRoisFromPose(landmarks)
  for (const id of ['leftFoot', 'rightFoot']) {
    const pickBounds = ({ x, y, width, height }) => ({ x, y, width, height })
    const analysis = small.mainRois.find((roi) => roi.id === id)
    const display = small.displayRois.find((roi) => roi.id === id)
    assert.deepEqual(pickBounds(analysis), pickBounds(legacyFeet.find((roi) => roi.id === id)))
    assert.equal(analysis.quality.displayPolygon, undefined)
    assert.equal(display.quality.displayPolygon.length, 4)
    assert.ok(display.quality.displayPolygon.every(({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1))
  }
  for (const roi of [...small.displayRois, ...small.mainRois, ...Object.values(small.displaySubRois).map((entry) => entry.displayRoi).filter(Boolean)]) {
    for (const key of ['valid', 'clipped', 'overlapWarning', 'qualityScore', 'reasonCode', 'landmarksUsed']) assert.ok(key in roi.quality)
  }
})

test('uses calibrated multi-point hand candidates as active analysis ROIs without changing display or shoe ROIs', () => {
  const landmarks = fullBodyLandmarks()
  const sourceSize = { width: 800, height: 1400 }
  const active = createInspectionRoiSetFromPose(landmarks, sourceSize)
  const candidates = createMultiPointPoseCandidateRois(landmarks, sourceSize, { mainRois: [], subRois: {} })
  const candidateById = Object.fromEntries(candidates.candidateRois.map((candidate) => [candidate.id, candidate]))

  for (const [id, key] of [['leftHand', 'leftGloveBox'], ['rightHand', 'rightGloveBox']]) {
    const candidate = candidateById[id]
    const expected = applyRoiCalibration(candidate.analysisBounds, ROI_CALIBRATION_EXPERIMENT_PARAMETERS[key])
    const actual = active.analysisRois.find((roi) => roi.id === id)
    assert.deepEqual({ x: actual.x, y: actual.y, width: actual.width, height: actual.height }, expected)
    assert.equal(actual.calibrationVersion, ROI_CALIBRATION_EXPERIMENT_VERSION)
    assert.equal(actual.quality.geometrySource, `calibrated-multipoint-hand-${ROI_CALIBRATION_EXPERIMENT_VERSION}`)
    assert.ok(actual.quality.pixelBounds.width > 0 && actual.quality.pixelBounds.height > 0)
  }

  assert.deepEqual(
    active.analysisRois.filter(({ id }) => id.endsWith('Foot')).map(({ x, y, width, height }) => ({ x, y, width, height })),
    createFootRoisFromPose(landmarks).map(({ x, y, width, height }) => ({ x, y, width, height })),
  )
  const displayHand = active.displayRois.find(({ id }) => id === 'leftHand')
  const analysisHand = active.analysisRois.find(({ id }) => id === 'leftHand')
  assert.equal(displayHand.quality.valid, true)
  assert.notDeepEqual(
    { x: displayHand.x, y: displayHand.y, width: displayHand.width, height: displayHand.height },
    { x: analysisHand.x, y: analysisHand.y, width: analysisHand.width, height: analysisHand.height },
  )
})

test('extends the fullSuit display and analysis crop above the shoulders to include the collar', () => {
  const sourceSize = { width: 800, height: 1400 }
  const roiSet = createInspectionRoiSetFromPose(fullBodyLandmarks(), sourceSize)
  const display = roiSet.displaySubRois.fullSuit.displayRoi
  const analysis = roiSet.subRois.fullSuit.roi
  const shoulderTopPx = 0.27 * sourceSize.height
  const shoulderWidthPx = 0.3 * sourceSize.width
  const expectedDisplayTopPx = shoulderTopPx - shoulderWidthPx * ROI_CONFIG.subRoi.fullSuit.topMarginScale

  assert.ok(Math.abs(display.y * sourceSize.height - expectedDisplayTopPx) < 1e-8)
  assert.ok(analysis.y < display.y)
  assert.ok(display.y < 0.27)
})

test('creates an independently selectable collar ROI from the nose and shoulder line', () => {
  const roiSet = createTestRoiSet()
  const collar = roiSet.subRois.collar
  const display = roiSet.displaySubRois.collar.displayRoi
  const shouldersY = (fullBodyLandmarks().leftShoulder.y + fullBodyLandmarks().rightShoulder.y) / 2

  assert.equal(collar.status, 'available')
  assert.equal(collar.roi.id, 'collar')
  assert.equal(display.id, 'collar')
  assert.ok(collar.roi.y < shouldersY)
  assert.ok(collar.roi.y + collar.roi.height > shouldersY)
  assert.ok(roiSet.quality.valid)
})

test('provides two person-scaled collar ROI presets matching the user-marked collar styles', () => {
  const roiSet = createTestRoiSet()
  const collar = roiSet.displaySubRois.collar
  const { nose, leftShoulder, rightShoulder } = fullBodyLandmarks()
  const shoulderWidth = Math.abs(rightShoulder.x - leftShoulder.x)
  const shoulderY = (leftShoulder.y + rightShoulder.y) / 2

  assert.equal(collar.calibrationVersion, COLLAR_ROI_CALIBRATION_VERSION)
  for (const [style, parameters] of Object.entries(COLLAR_ROI_STYLES)) {
    const roi = collar.styleCandidates[style]
    assert.ok(roi.quality.valid)
    assert.ok(Math.abs(roi.width - shoulderWidth * parameters.widthScale) < 1e-12)
    assert.ok(Math.abs(roi.y - (nose.y + (shoulderY - nose.y) * parameters.noseToShoulderRatio)) < 1e-12)
    assert.ok(Math.abs(roi.height - shoulderWidth * parameters.heightScale * 800 / 1400) < 1e-12)
  }
  assert.notDeepEqual(collar.styleCandidates.integrated, collar.styleCandidates.separate)
})

test('rejects off-frame landmarks before ROI construction can clip them back into bounds', () => {
  const landmarks = fullBodyLandmarks()
  landmarks.rightWrist.x = 1.02
  assert.deepEqual(validateCompleteBody(landmarks), { valid: false, reason: 'landmark_out_of_frame', missing: ['rightWrist'] })
})

test('accepts a pose inside the YOLO person box without fixed head or foot margins', () => {
  const landmarks = fullBodyLandmarks()
  landmarks.nose.y = 0.01
  landmarks.leftHeel.y = 0.99
  landmarks.rightHeel.y = 0.99
  landmarks.leftFootIndex.y = 0.99
  landmarks.rightFootIndex.y = 0.99
  assert.deepEqual(validateCompleteBody(landmarks, { personBox: { x: 0, y: 0, width: 1, height: 1 } }), { valid: true, reason: null, missing: [] })
})

test('rejects a pose that does not align with the detected person box', () => {
  assert.equal(validateCompleteBody(fullBodyLandmarks(), { personBox: { x: 0.2, y: 0.2, width: 0.2, height: 0.2 } }).reason, 'pose_person_mismatch')
})

test('keeps the YOLO person box aligned with Pose and removes unrelated person false positives', () => {
  const personDetections = [
    { x: 20, y: 20, width: 120, height: 180 },
    { x: 220, y: 100, width: 360, height: 1200 },
  ]
  assert.deepEqual(filterPersonDetectionsForPose(personDetections, fullBodyLandmarks(), { width: 800, height: 1400 }), [personDetections[1]])
})

test('clips generated ROI to the actual image edge and records the lost area', () => {
  const landmarks = fullBodyLandmarks()
  landmarks.leftFootIndex.x = 1
  const roiSet = createTestRoiSet(landmarks)
  const leftFoot = roiSet.leftFoot
  assert.equal(leftFoot.quality.clipped, true)
  assert.ok(leftFoot.x + leftFoot.width <= 1)
  assert.equal(roiSet.quality.valid, false)
  assert.ok(roiSet.quality.clipped.includes('leftFoot'))
})

test('reports bilateral ROI overlap as a warning without treating it as invalid', () => {
  const base = createTestRoiSet()
  const quality = inspectInspectionRoiQuality([
    ...base.mainRois.filter(({ id }) => !['leftHand', 'rightHand'].includes(id)),
    { id: 'leftHand', x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
    { id: 'rightHand', x: 0.5, y: 0.4, width: 0.2, height: 0.2 },
  ], base.subRois)
  assert.equal(quality.valid, true)
  assert.equal(quality.warnings[0].roiIds.join(','), 'leftHand,rightHand')
  assert.ok(quality.warnings[0].intersectionOverSmallerRoi > 0)
})

test('marks sub-ROIs unavailable when their supporting landmarks are inadequate', () => {
  const landmarks = fullBodyLandmarks()
  landmarks.leftEar.visibility = 0
  landmarks.rightEar.visibility = 0
  landmarks.leftEye.visibility = 0
  landmarks.rightEye.visibility = 0
  landmarks.leftKnee.visibility = 0
  const roiSet = createTestRoiSet(landmarks)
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
  assert.equal(applyInspectionRuleEngine({ ...itemStatuses('PASS'), mask: { status: 'UNKNOWN' } }).reviewRequired, true)
  assert.equal(applyInspectionRuleEngine({ ...itemStatuses('PASS'), gloves: { status: 'NG' } }).reviewRequired, false)
})

test('crossed-arm posture forces a persistable glove NG result', () => {
  const passItem = { status: 'PASS', passed: true, reason: '' }
  const result = applyPostureNgToInspectionDecision({
    status: 'PASS', overallStatus: 'PASS', passed: true,
    items: { hood: passItem, mask: passItem, suit: passItem, gloves: { ...passItem, regions: {} }, shoes: passItem },
    regions: { leftHand: { status: 'PASS' }, rightHand: { status: 'PASS' } },
  }, '雙手交叉，請自然下垂並分開。')
  assert.equal(result.overallStatus, 'NG')
  assert.equal(result.items.gloves.status, 'NG')
  assert.equal(result.regions.leftHand.status, 'NG')
  assert.equal(result.regions.rightHand.status, 'NG')
  assert.equal(isPersistableInspectionDecision(result), true)
})

test('unconfigured regions require review and a complete review decision can be persisted', async () => {
  const decision = await runInspectionDecision({ image: {}, roiSet: createTestRoiSet() })
  assert.equal(decision.status, 'UNKNOWN')
  assert.equal(decision.timings.aiModelsConfigured, false)
  assert.ok(Object.values(decision.items).every((item) => item.status === 'UNKNOWN'))
  assert.equal(isPersistableInspectionDecision(decision), true)
  assert.equal(isPersistableInspectionDecision({ status: 'UNKNOWN', items: {} }), false)
})

test('left and right glove decisions remain independent', async () => {
  const roiSet = createTestRoiSet()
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
  assert.equal(result.reviewRequired, false)
})

test('uses sleeve ROI when pose has no wrist or finger landmarks, even if hand ROI exists', async () => {
  const roiSet = createTestRoiSet()
  let leftRoiId = null
  const landmarks = { leftWrist: null, leftThumb: null, leftIndex: null, leftPinky: null }
  const result = await analyzeGlove({
    image: { width: 800, height: 1400 },
    roiSet,
    landmarks,
    adapters: {
      leftHand: async ({ roi }) => { leftRoiId = roi.id; return { status: 'PASS' } },
      rightHand: async () => ({ status: 'PASS' }),
    },
    cropper: async (sourceImage, roi) => ({
      image: {}, sourceSize: { width: sourceImage.width, height: sourceImage.height },
      pixelBounds: getRoiPixelBounds(roi, sourceImage.width, sourceImage.height),
    }),
  })
  assert.equal(leftRoiId, roiSet.subRois.leftSleeve.roi.id)
  assert.equal(result.status, 'PASS')
})

test('direct YOLO11n hand ROI takes precedence over sleeve fallback when Pose wrist is unavailable', async () => {
  const roiSet = createTestRoiSet()
  const handRoi = roiSet.mainRois.find((roi) => roi.id === 'leftHand')
  handRoi.quality.reasonCode = 'direct_yolo11n_hand_box'
  let usedRoi = null
  await analyzeGlove({
    image: { width: 800, height: 1400 },
    roiSet,
    landmarks: { leftWrist: null, leftThumb: null, leftIndex: null, leftPinky: null },
    adapters: {
      leftHand: async ({ roi }) => { usedRoi = roi; return { status: 'PASS' } },
      rightHand: async () => ({ status: 'PASS' }),
    },
    cropper: async (sourceImage, roi) => ({
      image: {}, sourceSize: { width: sourceImage.width, height: sourceImage.height },
      pixelBounds: getRoiPixelBounds(roi, sourceImage.width, sourceImage.height),
    }),
  })
  assert.equal(usedRoi.quality.reasonCode, 'direct_yolo11n_hand_box')
})

test('left and right shoe decisions stay independent and NG remains NG alongside other PASS items', async () => {
  const roiSet = createTestRoiSet()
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

test('missing or invalid foot ROI requires review', async () => {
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
  assert.equal(result.regions.rightFoot.reviewRequired, true)
  assert.equal(result.status, 'UNKNOWN')
  assert.equal(result.reviewRequired, true)
})

test('an UNKNOWN shoe classifier result remains available for review', async () => {
  const result = await analyzeShoe({
    image: { width: 200, height: 100 },
    roiSet: createTestRoiSet(),
    adapters: {
      leftFoot: async () => ({ status: 'UNKNOWN', reason: '信心不足' }),
      rightFoot: async () => ({ status: 'PASS', score: 0.999 }),
    },
    cropper: async (sourceImage, roi) => ({
      image: {}, sourceSize: { width: sourceImage.width, height: sourceImage.height },
      pixelBounds: { ...getRoiPixelBounds(roi, sourceImage.width, sourceImage.height), width: 80, height: 90 },
    }),
  })

  assert.equal(result.regions.leftFoot.status, 'UNKNOWN')
  assert.match(result.regions.leftFoot.reason, /信心不足/)
  assert.equal(result.regions.rightFoot.status, 'PASS')
  assert.equal(result.status, 'UNKNOWN')
  assert.equal(result.reviewRequired, true)
})

test('FullSuit failure remains diagnostic when upper garment and collar pass', async () => {
  const roiSet = createTestRoiSet()
  const result = await analyzeSuit({
    image: { width: 800, height: 1400 },
    roiSet,
    adapters: {
      fullSuit: async () => ({ status: 'NG', score: 0.583668, threshold: 0.65, bestReference: { source: 'vendor-pass-front.jpg' } }),
      upperGarment: async () => ({ status: 'PASS' }),
      collar: async () => ({ status: 'PASS' }),
      zipper: async () => ({ status: 'PASS', score: 0.758375, threshold: 0.70 }),
    },
    cropper: async (sourceImage, roi) => ({ image: {}, sourceSize: { width: 800, height: 1400 }, pixelBounds: getRoiPixelBounds(roi, 800, 1400) }),
  })
  assert.equal(result.status, 'PASS')
  assert.equal(result.regions.fullSuit.status, 'NG')
  assert.equal(result.regions.zipper.status, 'PASS')
  assert.equal(result.regions.zipper.method, 'not_applicable')
})

test('manual simulations are never persistable; a complete real decision can be', () => {
  const manual = createManualInspectionSimulation(Object.fromEntries(
    Object.keys({ hood: 1, mask: 1, fullSuit: 1, upperGarment: 1, lowerGarment: 1, collar: 1, leftSleeve: 1, rightSleeve: 1, zipper: 1, leftHand: 1, rightHand: 1, leftFoot: 1, rightFoot: 1 })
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
  const roiSet = createTestRoiSet()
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

test('sleeves do not affect garment decisions or invoke sleeve classifiers', async () => {
  const roiSet = createTestRoiSet()
  const result = await analyzeSuit({
    image: { width: 800, height: 1400 }, roiSet,
    adapters: {
      fullSuit: async () => ({ status: 'PASS', garmentType: 'ONE_PIECE' }),
      upperGarment: async () => ({ status: 'PASS' }),
      collar: async () => ({ status: 'PASS' }),
      leftSleeve: async () => { throw new Error('Sleeve classifier must not run') },
      rightSleeve: async () => { throw new Error('Sleeve classifier must not run') },
    },
    cropper: async (sourceImage, roi) => ({ image: {}, sourceSize: { width: 800, height: 1400 }, pixelBounds: getRoiPixelBounds(roi, 800, 1400) }),
  })
  assert.equal(result.status, 'PASS')
  assert.equal(result.regions.leftSleeve.method, 'not_applicable')
  assert.equal(result.regions.rightSleeve.method, 'not_applicable')
})

test('adapter crop and inference timings are returned separately', async () => {
  const roiSet = createTestRoiSet()
  const adapters = Object.fromEntries(
    ['hood', 'mask', 'fullSuit', 'upperGarment', 'collar', 'leftSleeve', 'rightSleeve', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']
      .map((id) => [id, async ({ image, sourceImage, pixelBounds, roi }) => {
        assert.equal(image.isCrop, true)
        assert.equal(sourceImage.width, 800)
        assert.ok(pixelBounds.width > 0 && pixelBounds.height > 0)
        assert.equal(roi.id, id)
        return { status: 'PASS', method: 'test-model', inferenceMs: 7 }
      }]),
  )
  const result = await runInspectionDecision({
    image: { width: 800, height: 1400 },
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

