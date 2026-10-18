import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEMO_THRESHOLD_VERSION,
  getDemoThresholdConfig,
  evaluateDemoScore,
  evaluateFullSuitEvidence,
  resetDemoThresholds,
  saveDemoThreshold,
} from '../src/config/demoThresholds.js'

function createMemoryStorage() {
  const values = new Map()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
}

test('each demo ROI has its own editable, explicitly uncalibrated max-cosine threshold', () => {
  const storage = createMemoryStorage()
  const initial = getDemoThresholdConfig(storage)
  assert.deepEqual(Object.keys(initial), ['hood', 'mask', 'fullSuit', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'])
  assert.notEqual(initial.leftFoot.threshold, initial.rightFoot.threshold)
  assert.equal(initial.rightFoot.threshold, 0.75)
  assert.equal(initial.rightFoot.rejectBelow, 0.62)
  assert.equal(initial.rightFoot.previousValue, 0.62)
  assert.ok(Object.values(initial).every((entry) => entry.calibrationStatus === 'uncalibrated_demo'
    && entry.comparisonMethod === 'max_cosine_similarity'
    && entry.thresholdVersion === DEMO_THRESHOLD_VERSION
    && entry.initialValueSource))
  const updated = saveDemoThreshold('rightFoot', 0.66, storage)
  assert.equal(updated.rightFoot.threshold, 0.66)
  assert.equal(getDemoThresholdConfig(storage).rightFoot.threshold, 0.66)
  assert.equal(resetDemoThresholds(storage).rightFoot.threshold, initial.rightFoot.threshold)
})

test('right foot keeps scores in the observed PASS and NG overlap as UNKNOWN', () => {
  const config = getDemoThresholdConfig(createMemoryStorage()).rightFoot
  assert.equal(evaluateDemoScore('rightFoot', 0.754753, config), 'PASS')
  assert.equal(evaluateDemoScore('rightFoot', 0.649116, config), 'UNKNOWN')
  assert.equal(evaluateDemoScore('rightFoot', 0.631033, config), 'UNKNOWN')
  assert.equal(evaluateDemoScore('rightFoot', 0.59, config), 'NG')
  assert.equal(evaluateDemoScore('leftFoot', 0.649116, { threshold: 0.70 }), 'NG')
})

test('FullSuit requires max and Top-K evidence to agree before PASS', () => {
  const config = getDemoThresholdConfig(createMemoryStorage()).fullSuit
  assert.deepEqual(evaluateFullSuitEvidence(0.85803, 0.83731, config), {
    status: 'PASS', rawStatus: 'PASS', consensusAvailable: true,
  })
  assert.deepEqual(evaluateFullSuitEvidence(0.661715, 0.637703, config), {
    status: 'UNKNOWN', rawStatus: 'PASS', consensusAvailable: true,
  })
  assert.deepEqual(evaluateFullSuitEvidence(0.599106, 0.584866, config), {
    status: 'NG', rawStatus: 'NG', consensusAvailable: true,
  })
  assert.deepEqual(evaluateFullSuitEvidence(0.66, null, config), {
    status: 'UNKNOWN', rawStatus: 'PASS', consensusAvailable: false,
  })
})

test('demo threshold updates reject invalid ROI IDs and values outside the cosine range', () => {
  const storage = createMemoryStorage()
  assert.throws(() => saveDemoThreshold('unknownRoi', 0.5, storage), /未知的 Demo ROI/)
  assert.throws(() => saveDemoThreshold('hood', 1.01, storage), /介於 0 到 1/)
  assert.throws(() => saveDemoThreshold('hood', Number.NaN, storage), /介於 0 到 1/)
})
