import test from 'node:test'
import assert from 'node:assert/strict'
import { predictFootwear } from '../src/services/ai/footwearClassifierMath.js'
import { decideFootwearRoi } from '../src/services/ai/footwearRoiClassifierMath.js'
import {
  FOOT_DECISION_METHOD_COSINE,
  FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT,
  FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT,
  FOOT_DECISION_METHOD_HYBRID_EXPERIMENT,
  FOOT_DECISION_METHOD_KEY,
  FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT,
  FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT,
  FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER,
  FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT,
  getFootDecisionMethod,
  saveFootDecisionMethod,
} from '../src/config/footDecisionMethod.js'

const model = (bias) => ({
  featureDimension: 2,
  weights: [0, 0],
  bias,
  decision: {
    passAtOrAbove: 0.65,
    ngAtOrBelow: 0.35,
    minimumRoiWidthPx: 24,
    minimumRoiHeightPx: 40,
    calibrationStatus: 'uncalibrated_experimental_confidence_band',
  },
})

test('linear footwear head independently maps confident pass, ng, and margin to UNKNOWN', () => {
  const bounds = { width: 80, height: 90 }
  assert.equal(predictFootwear(model(2), [0, 0], bounds).status, 'PASS')
  assert.equal(predictFootwear(model(-2), [0, 0], bounds).status, 'NG')
  assert.equal(predictFootwear(model(0), [0, 0], bounds).status, 'UNKNOWN')
})

test('linear footwear head rejects low-resolution crops and invalid features as UNKNOWN', () => {
  assert.equal(predictFootwear(model(4), [0, 0], { width: 20, height: 90 }).status, 'UNKNOWN')
  assert.equal(predictFootwear(model(4), [Number.NaN, 0], { width: 80, height: 90 }).status, 'UNKNOWN')
})

test('Pose foot ROI classifier passes only at 0.99 and otherwise returns NG', () => {
  const bounds = { width: 80, height: 90 }
  assert.equal(decideFootwearRoi(0.99, bounds), 'PASS')
  assert.equal(decideFootwearRoi(0.989, bounds), 'NG')
  assert.equal(decideFootwearRoi(0.5, bounds), 'NG')
  assert.equal(decideFootwearRoi(0.99, { width: 20, height: 90 }), 'NG')
  assert.equal(decideFootwearRoi(Number.NaN, bounds), 'NG')
})

test('foot method now defaults to direct Pose ROI classification, migrates the old default once, and preserves later explicit selections', () => {
  const saved = new Map()
  const storage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
  }
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER)
  assert.equal(saved.get(FOOT_DECISION_METHOD_KEY), FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER)
  assert.equal(saveFootDecisionMethod(FOOT_DECISION_METHOD_COSINE, storage), FOOT_DECISION_METHOD_COSINE)
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_COSINE)
  assert.equal(saveFootDecisionMethod(FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT, storage), FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT)
  assert.equal(saved.get(FOOT_DECISION_METHOD_KEY), FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT)
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT)
  assert.equal(saveFootDecisionMethod(FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT, storage), FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT)
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT)
  assert.equal(saveFootDecisionMethod(FOOT_DECISION_METHOD_HYBRID_EXPERIMENT, storage), FOOT_DECISION_METHOD_HYBRID_EXPERIMENT)
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_HYBRID_EXPERIMENT)
  assert.equal(saveFootDecisionMethod(FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, storage), FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT)
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT)
  assert.equal(saveFootDecisionMethod(FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, storage), FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT)
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT)
  assert.equal(saveFootDecisionMethod(FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT, storage), FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT)
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT)
  assert.throws(() => saveFootDecisionMethod('unknown', storage), /未知/)
})

test('foot method migration replaces previous Cosine and YOLO defaults but preserves a saved experiment', () => {
  const storage = new Map([[FOOT_DECISION_METHOD_KEY, FOOT_DECISION_METHOD_COSINE]])
  const wrapped = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
  assert.equal(getFootDecisionMethod(wrapped), FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER)

  storage.set(FOOT_DECISION_METHOD_KEY, FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT)
  storage.delete('cleanroom.foot-decision-method.default-version')
  assert.equal(getFootDecisionMethod(wrapped), FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER)

  storage.set(FOOT_DECISION_METHOD_KEY, FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT)
  storage.delete('cleanroom.foot-decision-method.default-version')
  assert.equal(getFootDecisionMethod(wrapped), FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT)
})
