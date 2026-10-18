import test from 'node:test'
import assert from 'node:assert/strict'
import { predictFootwear } from '../src/services/ai/footwearClassifierMath.js'
import {
  FOOT_DECISION_METHOD_COSINE,
  FOOT_DECISION_METHOD_KEY,
  FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT,
  FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT,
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

test('foot method setting defaults to uncalibrated linear v2 and accepts supported modes', () => {
  const saved = new Map()
  const storage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
  }
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT)
  assert.equal(saveFootDecisionMethod(FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT, storage), FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT)
  assert.equal(saved.get(FOOT_DECISION_METHOD_KEY), FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT)
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_LOGISTIC_EXPERIMENT)
  assert.equal(saveFootDecisionMethod(FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT, storage), FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT)
  assert.equal(getFootDecisionMethod(storage), FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT)
  assert.throws(() => saveFootDecisionMethod('unknown', storage), /未知/)
})
