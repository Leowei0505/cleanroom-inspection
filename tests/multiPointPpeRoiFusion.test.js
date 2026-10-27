import test from 'node:test'
import assert from 'node:assert/strict'
import { createInspectionRoiSetFromPose, createLegacyInspectionRoiSetFromPose, createMultiPointPoseCandidateRois } from '../src/services/ai/roiService.js'
import { associatePpeDetectionsSpatially, comparePpePoseRoiMethods } from '../src/services/ai/ppePoseFusionService.js'

function landmarks() {
  const point = (x, y) => ({ x, y, z: 0, visibility: 0.95 })
  return {
    nose: point(.5, .12), leftEye: point(.48, .1), rightEye: point(.52, .1), leftEar: point(.45, .12), rightEar: point(.55, .12),
    leftShoulder: point(.4, .22), rightShoulder: point(.6, .22), leftElbow: point(.34, .36), rightElbow: point(.66, .36),
    leftWrist: point(.32, .49), rightWrist: point(.68, .49), leftThumb: point(.3, .5), rightThumb: point(.7, .5),
    leftIndex: point(.31, .53), rightIndex: point(.69, .53), leftPinky: point(.34, .52), rightPinky: point(.66, .52),
    leftHip: point(.44, .51), rightHip: point(.56, .51), leftKnee: point(.44, .7), rightKnee: point(.56, .7),
    leftAnkle: point(.44, .88), rightAnkle: point(.56, .88), leftHeel: point(.43, .91), rightHeel: point(.57, .91),
    leftFootIndex: point(.42, .94), rightFootIndex: point(.58, .94),
  }
}

const sourceSize = { width: 1000, height: 1600 }
const glove = (x, y, width = 45, height = 48) => ({ classId: 0, className: 'Gloves', confidence: .91, x, y, width, height })

test('multipoint candidate set uses source-pixel polygons and keeps legacy foot analysis ROIs', () => {
  const pose = landmarks()
  const base = createInspectionRoiSetFromPose(pose, sourceSize)
  const candidates = createMultiPointPoseCandidateRois(pose, sourceSize, base)
  const hand = candidates.candidateRois.find(({ id }) => id === 'leftHand')
  const zipper = candidates.candidateRois.find(({ id }) => id === 'zipper')
  assert.equal(hand.polygon.length, 4)
  assert.ok(hand.analysisBounds.quality.landmarksUsed.includes('leftIndex'))
  assert.ok(hand.analysisBounds.quality.landmarksUsed.includes('leftElbow'))
  assert.ok(zipper.quality.angleRadians !== undefined)
  assert.deepEqual(candidates.leftFoot, base.leftFoot)
  assert.ok(candidates.legs.leftLowerLeg)
  assert.ok(candidates.footCandidates.leftFootCandidate)
  assert.ok(candidates.footCandidates.rightFootCandidate)
  assert.deepEqual(candidates.existingShoeAnalysisRois.leftFoot, base.leftFoot)
  assert.deepEqual(candidates.existingShoeAnalysisRois.rightFoot, base.rightFoot)
  const footCandidate = candidates.footCandidates.leftFootCandidate
  assert.deepEqual(footCandidate.landmarksUsed, ['leftAnkle', 'leftHeel', 'leftFootIndex'])
  assert.ok(footCandidate.analysisBounds.quality.angleRadians !== undefined)
  const footBounds = footCandidate.analysisBounds.quality.pixelBounds
  assert.ok(footBounds.width > footBounds.height * 0.4)
})

test('calibrated head candidate follows the body axis and zipper candidate stays on the center placket', () => {
  const pose = landmarks()
  const candidates = createMultiPointPoseCandidateRois(pose, sourceSize, { mainRois: [], subRois: {} })
  const box = (id) => candidates.candidateRois.find((roi) => roi.id === id).analysisBounds.quality.pixelBounds
  const head = box('head')
  const zipper = box('zipper')
  const torso = box('chest')
  assert.ok(head.height > head.width)
  assert.ok(zipper.height > zipper.width * 3)
  assert.ok(zipper.width < torso.width * 0.25)
})

test('spatial fusion gates background detections and assigns distinct glove boxes one-to-one', () => {
  const pose = landmarks()
  const base = createInspectionRoiSetFromPose(pose, sourceSize)
  const candidates = createMultiPointPoseCandidateRois(pose, sourceSize, base)
  const left = candidates.candidateRois.find(({ id }) => id === 'leftHand').analysisBounds
  const right = candidates.candidateRois.find(({ id }) => id === 'rightHand').analysisBounds
  const detections = [
    glove(left.x * 1000 + left.width * 1000 * .4, left.y * 1600 + left.height * 1600 * .4),
    glove(right.x * 1000 + right.width * 1000 * .4, right.y * 1600 + right.height * 1600 * .4),
  ]
  const result = associatePpeDetectionsSpatially(detections, candidates, [{ x: 200, y: 100, width: 600, height: 1300 }], pose, {
    personModelAvailable: true, imageWidth: 1000, imageHeight: 1600,
  })
  assert.equal(result.associations.filter(({ status }) => status === 'matched_to_pose_region').length, 2)
  assert.equal(new Set(result.associations.filter(({ status }) => status === 'matched_to_pose_region').map(({ regionId }) => regionId)).size, 2)
  const background = associatePpeDetectionsSpatially([glove(850, 1000)], candidates, [{ x: 200, y: 100, width: 400, height: 1300 }], pose, {
    personModelAvailable: true, imageWidth: 1000, imageHeight: 1600,
  })
  assert.equal(background.fusedAnalysisRois.rightHand, undefined)
  const oneGlove = associatePpeDetectionsSpatially([detections[0]], candidates, [{ x: 200, y: 100, width: 600, height: 1300 }], pose, {
    personModelAvailable: true, imageWidth: 1000, imageHeight: 1600,
  })
  assert.ok(oneGlove.associations.filter(({ status }) => status === 'matched_to_pose_region').length <= 1)
})

test('hand fallback uses wrist and elbow only when palm landmarks are unavailable', () => {
  const pose = landmarks()
  delete pose.leftThumb; delete pose.leftIndex; delete pose.leftPinky
  const candidates = createMultiPointPoseCandidateRois(pose, sourceSize)
  const hand = candidates.candidateRois.find(({ id }) => id === 'leftHand')
  assert.equal(hand.quality.reasonCode, 'landmark_fallback')
  assert.deepEqual(hand.landmarksUsed, ['leftWrist', 'leftElbow'])
  assert.ok(hand.available)
})

test('hand candidate includes a bounded cuff extension but does not use the elbow as a palm corner', () => {
  const pose = landmarks()
  const base = createInspectionRoiSetFromPose(pose, sourceSize)
  const candidates = createMultiPointPoseCandidateRois(pose, sourceSize, base)
  const hand = candidates.candidateRois.find(({ id }) => id === 'leftHand')
  assert.ok(hand.landmarksUsed.includes('leftElbow'))
  assert.equal(hand.polygon.length, 4)
  const wrist = { x: pose.leftWrist.x * sourceSize.width, y: pose.leftWrist.y * sourceSize.height }
  const elbow = { x: pose.leftElbow.x * sourceSize.width, y: pose.leftElbow.y * sourceSize.height }
  const dist = (point) => Math.hypot(point.x - wrist.x, point.y - wrist.y)
  assert.ok(Math.min(...hand.polygon.map(dist)) < dist(elbow) * .5)
  assert.ok(hand.analysisBounds.quality.valid)
})

test('foot candidates require ankle, heel and toe and never replace the existing shoe analysis ROI', () => {
  const pose = landmarks()
  const base = createInspectionRoiSetFromPose(pose, sourceSize)
  const before = structuredClone(base.mainRois.filter(({ id }) => id.endsWith('Foot')))
  const candidates = createMultiPointPoseCandidateRois(pose, sourceSize, base)
  delete pose.rightHeel
  const incomplete = createMultiPointPoseCandidateRois(pose, sourceSize, base)
  assert.equal(incomplete.footCandidates.rightFootCandidate.available, false)
  assert.equal(incomplete.footCandidates.rightFootCandidate.reasonCode, 'foot_landmarks_incomplete')
  assert.deepEqual(base.mainRois.filter(({ id }) => id.endsWith('Foot')), before)
  assert.ok(candidates.legs.leftLowerLeg.analysisBounds)
  assert.ok(candidates.footCandidates.leftFootCandidate.analysisBounds)
})

test('A/B/C comparison reuses detections and leaves candidate fusion diagnostic-only', () => {
  const pose = landmarks()
  const base = createInspectionRoiSetFromPose(pose, sourceSize)
  const legacy = createLegacyInspectionRoiSetFromPose(pose, sourceSize)
  const candidates = createMultiPointPoseCandidateRois(pose, sourceSize, base)
  const left = candidates.candidateRois.find(({ id }) => id === 'leftHand').analysisBounds
  const detections = [glove(left.x * 1000 + 8, left.y * 1600 + 8)]
  const comparison = comparePpePoseRoiMethods({
    detections,
    personDetections: [{ x: 100, y: 80, width: 800, height: 1450 }],
    legacyRoiSet: legacy, poseCandidateRoiSet: candidates, landmarks: pose,
    personModelAvailable: true, imageWidth: 1000, imageHeight: 1600,
  })
  assert.equal(comparison.diagnosticOnly, true)
  assert.equal(comparison.A.associations[0].detectionIndex, 0)
  assert.equal(comparison.B.associations[0].detectionIndex, 0)
  assert.equal(comparison.C.associations[0].detectionIndex, 0)
  assert.ok(comparison.C.fusedAnalysisRois.leftHand)
  assert.equal(comparison.C.fusedAnalysisRois.leftHand.source, 'matched_yolo_detection')
})
