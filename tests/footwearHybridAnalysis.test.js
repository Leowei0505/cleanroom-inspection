import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeFootwearHybrid, fuseFootwearHybridEvidence } from '../src/services/ai/footwearHybridAnalysis.js'
import { analyzeShoe } from '../src/services/ai/inspectionDecisionService.js'

const landmarks = {
  leftAnkle: { visibility: 0.9 }, leftHeel: { visibility: 0.9 }, leftFootIndex: { visibility: 0.9 },
  rightAnkle: { visibility: 0.9 }, rightHeel: { visibility: 0.9 }, rightFootIndex: { visibility: 0.9 },
}
const config = {
  minimumRoiWidthPx: 1, minimumRoiHeightPx: 1, minimumLandmarkVisibility: 0.5,
  minimumForegroundRatio: 0.65, minimumWhiteRatio: 0.7, maximumWhiteSaturation: 0.16,
  minimumWhiteValue: 160, personMaskThreshold: 0.5,
}

function analyze({ rgba, mask, regionId = 'leftFoot', points = landmarks, bounds = { x: 0, y: 0, width: 2, height: 2 }, sourceSize = { width: 2, height: 2 }, cosineScore = 0.9, cosineThreshold = 0.7 }) {
  return analyzeFootwearHybrid({
    rgba, width: bounds.width, height: bounds.height, pixelBounds: bounds, sourceSize,
    personMask: { width: sourceSize.width, height: sourceSize.height, data: mask }, regionId, landmarks: points,
    cosineScore, cosineThreshold, config,
  })
}

test('person mask excludes a white floor from foreground and white ratios', () => {
  const white = [240, 240, 240, 255]
  const black = [20, 20, 20, 255]
  const rgba = new Uint8ClampedArray([...white, ...white, ...black, ...black])
  const evidence = analyze({ rgba, mask: new Float32Array([0, 0, 1, 1]) })
  assert.equal(evidence.personPixelCount, 2)
  assert.equal(evidence.whitePixelCount, 0)
  assert.equal(evidence.personForegroundRatio, 0.5)
  assert.equal(evidence.reasonCode, 'person_foreground_too_low')
})

test('matching color and cosine emit an experimental PASS when ROI evidence is reliable', () => {
  const rgba = new Uint8ClampedArray(Array(4).fill([240, 240, 240, 255]).flat())
  const evidence = analyze({ rgba, mask: new Float32Array([1, 1, 1, 1]) })
  const result = fuseFootwearHybridEvidence(evidence)
  assert.equal(result.verdict, 'PASS')
  assert.equal(result.reviewRequired, false)
  assert.equal(evidence.colorEvidence, 'person_foreground_only_not_shoe_segmentation')
})

test('shadows and saturated reflections do not count as white shoe evidence', () => {
  const rgba = new Uint8ClampedArray([
    245, 245, 245, 255,
    120, 120, 120, 255,
    245, 130, 130, 255,
    250, 250, 250, 255,
  ])
  const evidence = analyze({ rgba, mask: new Float32Array([1, 1, 1, 1]) })
  assert.equal(evidence.whitePixelCount, 2)
  assert.equal(evidence.whiteRatioWithinPerson, 0.5)
  assert.equal(fuseFootwearHybridEvidence(evidence).verdict, 'REVIEW')
})

test('color and cosine disagreement is REVIEW', () => {
  const rgba = new Uint8ClampedArray(Array(4).fill([40, 80, 180, 255]).flat())
  const evidence = analyze({ rgba, mask: new Float32Array([1, 1, 1, 1]) })
  const result = fuseFootwearHybridEvidence(evidence)
  assert.equal(result.verdict, 'REVIEW')
  assert.equal(result.reasonCode, 'evidence_conflict')
})

test('matching low white ratio and cosine emit an experimental NG', () => {
  const rgba = new Uint8ClampedArray(Array(4).fill([40, 80, 180, 255]).flat())
  const evidence = analyze({ rgba, mask: new Float32Array([1, 1, 1, 1]), cosineScore: 0.6 })
  const result = fuseFootwearHybridEvidence(evidence)
  assert.equal(result.verdict, 'NG')
  assert.equal(result.reviewRequired, false)
})

test('white and cosine threshold equality qualifies as PASS evidence', () => {
  const rgba = new Uint8ClampedArray([
    ...Array(7).fill([240, 240, 240, 255]).flat(),
    ...Array(3).fill([40, 80, 180, 255]).flat(),
  ])
  const evidence = analyze({ rgba, mask: new Float32Array(10).fill(1), bounds: { x: 0, y: 0, width: 10, height: 1 }, sourceSize: { width: 10, height: 1 }, cosineScore: 0.7 })
  assert.equal(evidence.whiteRatioWithinPerson, 0.7)
  assert.equal(fuseFootwearHybridEvidence(evidence).verdict, 'PASS')
})

test('person foreground threshold uses greater-than-or-equal and otherwise reviews', () => {
  const rgba = new Uint8ClampedArray(Array(100).fill([240, 240, 240, 255]).flat())
  const bounds = { x: 0, y: 0, width: 10, height: 10 }
  const sourceSize = { width: 10, height: 10 }
  const atThreshold = analyze({ rgba, mask: new Float32Array(100).fill(0).map((_, index) => index < 65 ? 1 : 0), bounds, sourceSize })
  const belowThreshold = analyze({ rgba, mask: new Float32Array(100).fill(0).map((_, index) => index < 64 ? 1 : 0), bounds, sourceSize })
  assert.equal(atThreshold.personForegroundRatio, 0.65)
  assert.equal(fuseFootwearHybridEvidence(atThreshold).verdict, 'PASS')
  assert.equal(belowThreshold.personForegroundRatio, 0.64)
  assert.equal(fuseFootwearHybridEvidence(belowThreshold).verdict, 'REVIEW')
})

test('left and right evidence thresholds are evaluated independently', () => {
  const rgba = new Uint8ClampedArray(Array(4).fill([240, 240, 240, 255]).flat())
  const mask = new Float32Array([1, 1, 1, 1])
  const left = analyze({ rgba, mask, regionId: 'leftFoot', cosineScore: 0.8, cosineThreshold: 0.75 })
  const right = analyze({ rgba, mask, regionId: 'rightFoot', cosineScore: 0.8, cosineThreshold: 0.85 })
  assert.equal(fuseFootwearHybridEvidence(left).verdict, 'PASS')
  assert.equal(fuseFootwearHybridEvidence(right).verdict, 'REVIEW')
})

test('provided regression values keep uncertain left shoe for review and right NG rejects the overall shoe', async () => {
  const makeEvidence = (regionId, personForegroundRatio, whiteRatioWithinPerson, cosineScore, cosineThreshold) => ({
    regionId,
    config: { minimumWhiteRatio: 0.7 },
    roiQuality: {
      dimensionsAdequate: true,
      landmarksAdequate: true,
      personForegroundAdequate: personForegroundRatio >= 0.65,
    },
    personForegroundRatio,
    whiteRatioWithinPerson,
    cosineScore,
    cosineThreshold,
    reasonCode: personForegroundRatio < 0.65 ? 'person_foreground_too_low' : 'insufficient_evidence',
    reason: personForegroundRatio < 0.65 ? 'ROI 中 Pose 人體前景比例不足。' : '',
  })
  const left = fuseFootwearHybridEvidence(makeEvidence('leftFoot', 0.592, 0.320, 0.634518, 0.7))
  const right = fuseFootwearHybridEvidence(makeEvidence('rightFoot', 0.735, 0.400, 0.716572, 0.75))

  assert.equal(left.verdict, 'REVIEW')
  assert.equal(left.reasonCode, 'person_foreground_too_low')
  assert.equal(right.verdict, 'NG')

  const shoe = await analyzeShoe({
    image: {},
    roiSet: { mainRois: [
      { id: 'leftFoot', x: 0.2, y: 0.5, width: 0.1, height: 0.2 },
      { id: 'rightFoot', x: 0.5, y: 0.5, width: 0.1, height: 0.2 },
    ] },
    cropper: async (_image, roi) => ({ image: {}, pixelBounds: { x: 0, y: 0, width: 100, height: 200 }, sourceSize: { width: 1000, height: 1000 } }),
    adapters: {
      leftFoot: async () => ({ status: left.verdict === 'REVIEW' ? 'UNKNOWN' : left.verdict, reviewRequired: left.reviewRequired }),
      rightFoot: async () => ({ status: right.verdict === 'REVIEW' ? 'UNKNOWN' : right.verdict, reviewRequired: right.reviewRequired }),
    },
  })
  assert.equal(shoe.regions.leftFoot.status, 'UNKNOWN')
  assert.equal(shoe.regions.leftFoot.reviewRequired, true)
  assert.equal(shoe.regions.rightFoot.status, 'NG')
  assert.equal(shoe.status, 'NG')
})

test('low landmark confidence and invalid ROI remain review instead of PASS/NG', () => {
  const rgba = new Uint8ClampedArray(Array(4).fill([240, 240, 240, 255]).flat())
  const lowConfidence = { ...landmarks, leftHeel: { visibility: 0.1 } }
  const lowLandmark = analyze({ rgba, mask: new Float32Array([1, 1, 1, 1]), points: lowConfidence })
  const invalidRoi = analyze({ rgba, mask: new Float32Array([1, 1, 1, 1]), bounds: { x: -1, y: 0, width: 2, height: 2 } })
  assert.equal(lowLandmark.reasonCode, 'foot_landmark_low_confidence')
  assert.equal(fuseFootwearHybridEvidence(lowLandmark).verdict, 'REVIEW')
  assert.equal(invalidRoi.reasonCode, 'missing_pixel_or_person_mask_data')
  assert.equal(fuseFootwearHybridEvidence(invalidRoi).verdict, 'REVIEW')
})

test('left and right evidence uses their own foot landmarks', () => {
  const rgba = new Uint8ClampedArray(Array(4).fill([240, 240, 240, 255]).flat())
  const points = { ...landmarks, rightHeel: { visibility: 0.1 } }
  const left = analyze({ rgba, mask: new Float32Array([1, 1, 1, 1]), regionId: 'leftFoot', points })
  const right = analyze({ rgba, mask: new Float32Array([1, 1, 1, 1]), regionId: 'rightFoot', points })
  assert.equal(fuseFootwearHybridEvidence(left).verdict, 'PASS')
  assert.equal(right.reasonCode, 'foot_landmark_low_confidence')
  assert.equal(fuseFootwearHybridEvidence(right).verdict, 'REVIEW')
})
