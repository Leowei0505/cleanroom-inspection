import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { classifyMaskNoseCoverage, predictMaskNoseCoverage, validateMaskNoseCoverageModel } from '../src/services/ai/maskNoseCoverageClassifier.js'

const model = {
  featureDimension: 576,
  weights: [2, ...Array(575).fill(0)],
  bias: 0,
  rejectBand: { ngMaxScore: 0.4, passMinScore: 0.6 },
}

test('packaged v2 artifact matches the MobileNet feature contract', () => {
  const packaged = JSON.parse(readFileSync(new URL('../public/models/mask-nose-coverage-linear-poc-v2.json', import.meta.url), 'utf8'))
  assert.equal(validateMaskNoseCoverageModel(packaged), undefined)
  assert.equal(packaged.weights.length, 576)
  assert.equal(packaged.status, 'EXPERIMENT_ONLY_DEV')
})

test('nose-coverage head separates PASS, NG, and abstains in its configured band', () => {
  const positive = new Array(576).fill(0); positive[0] = 1
  const negative = new Array(576).fill(0); negative[0] = -1
  const uncertain = new Array(576).fill(0)
  assert.equal(predictMaskNoseCoverage(model, positive).status, 'PASS')
  assert.equal(predictMaskNoseCoverage(model, negative).status, 'NG')
  assert.equal(predictMaskNoseCoverage(model, uncertain).status, 'UNKNOWN')
})

test('nose-coverage experiment rejects unusable ROI and embedding without loading a model', async () => {
  const result = await classifyMaskNoseCoverage([], { roiAvailable: false })
  assert.equal(result.status, 'UNKNOWN')
  assert.equal(result.reasonCode, 'mask_roi_unavailable')
  assert.equal(result.scope, 'nose_coverage_only')
  const invalidEmbedding = await classifyMaskNoseCoverage([], {
    roiAvailable: true,
    cropMetrics: { widthPx: 100, heightPx: 80 },
  })
  assert.equal(invalidEmbedding.status, 'UNKNOWN')
  assert.equal(invalidEmbedding.reasonCode, 'mobilenet_embedding_invalid')
})

test('nose-coverage experiment reports model loading failure as UNKNOWN', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 503 })
  try {
    const result = await classifyMaskNoseCoverage(new Array(576).fill(0), {
      roiAvailable: true,
      cropMetrics: { widthPx: 100, heightPx: 80 },
    })
    assert.equal(result.status, 'UNKNOWN')
    assert.equal(result.reasonCode, 'mask_nose_model_unavailable')
  } finally {
    globalThis.fetch = originalFetch
  }
})
