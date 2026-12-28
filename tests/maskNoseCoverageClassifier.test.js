import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as ort from 'onnxruntime-web/wasm'
import { classifyMaskMouthCoverageRoi, classifyMaskNoseCoverage, classifyMaskNoseCoverageRoi, predictMaskMouthCoverage, predictMaskNoseCoverage, validateMaskMouthCoverageModel, validateMaskNoseCoverageModel } from '../src/services/ai/maskNoseCoverageClassifier.js'
import { isPersistableInspectionDecision, runInspectionDecision } from '../src/services/ai/inspectionDecisionService.js'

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

test('mouth-coverage v1 artifact uses the nose-exposed-allowed target and produces a binary fallback', async () => {
  const packaged = JSON.parse(readFileSync(new URL('../public/models/mask-mouth-coverage-v1.json', import.meta.url), 'utf8'))
  assert.equal(validateMaskMouthCoverageModel(packaged), undefined)
  assert.equal(packaged.target, 'mask_present_and_mouth_covered_nose_may_be_exposed')
  const positive = new Array(576).fill(0)
  assert.ok(Number.isFinite(predictMaskMouthCoverage(packaged, positive)))
  const missing = await classifyMaskMouthCoverageRoi({ image: { width: 1, height: 1 } })
  assert.equal(missing.status, 'NG')
  assert.equal(missing.reviewRequired, false)
})

test('nose-coverage head separates PASS, NG, and abstains in its configured band', () => {
  const positive = new Array(576).fill(0); positive[0] = 1
  const negative = new Array(576).fill(0); negative[0] = -1
  const uncertain = new Array(576).fill(0)
  assert.equal(predictMaskNoseCoverage(model, positive).status, 'PASS')
  assert.equal(predictMaskNoseCoverage(model, negative).status, 'NG')
  assert.equal(predictMaskNoseCoverage(model, uncertain).status, 'UNKNOWN')
})

test('nose-coverage classifier rejects unusable ROI and embedding without loading a model', async () => {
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

test('nose-coverage classifier reports model loading failure as UNKNOWN', async () => {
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

test('a stalled model response times out as UNKNOWN and can be retried', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let signal
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    signal = options.signal
    return {
      ok: true,
      json: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
    }
  })
  const options = { roiAvailable: true, cropMetrics: { widthPx: 100, heightPx: 80 } }
  const pending = classifyMaskNoseCoverage(new Array(576).fill(0), options)
  await Promise.resolve()
  t.mock.timers.tick(10000)
  const result = await pending
  assert.equal(signal.aborted, true)
  assert.equal(result.status, 'UNKNOWN')
  assert.match(result.reason, /載入逾時/)
  globalThis.fetch.mock.mockImplementation(async () => ({ ok: false, status: 503 }))
  const retry = await classifyMaskNoseCoverage(new Array(576).fill(0), options)
  assert.match(retry.reason, /HTTP 503/)
})

test('the mouth-coverage ROI classifier drives the saved item and overall PASS/NG status', async (t) => {
  let vector = new Float32Array(576)
  let unavailable = true
  let runs = 0
  const packaged = JSON.parse(readFileSync(new URL('../public/models/mask-mouth-coverage-v1.json', import.meta.url), 'utf8'))
  t.mock.method(ort.InferenceSession, 'create', async () => ({
    inputNames: ['input'], outputNames: ['features'],
    run: async () => { runs += 1; return { features: { data: vector, dispose() {} } } },
  }))
  t.mock.method(globalThis, 'fetch', async (url) => url.endsWith('.onnx')
    ? { ok: true, arrayBuffer: async () => new ArrayBuffer(1) }
    : { ok: !unavailable, status: 503, json: async () => packaged })
  const originalDocument = globalThis.document
  globalThis.document = { createElement: () => ({ getContext: () => ({
    fillRect() {}, drawImage() {}, putImageData() {},
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (_, __, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  }) }) }
  const roi = (id) => ({ id, x: 0, y: 0, width: 1, height: 1 })
  const roiSet = {
    mainRois: ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'].map(roi),
    subRois: Object.fromEntries(['hood', 'mask', 'fullSuit', 'upperGarment', 'collar', 'leftSleeve', 'rightSleeve', 'lowerGarment', 'zipper'].map((id) => [id, { roi: roi(id) }])),
  }
  const adapters = Object.fromEntries(['hood', 'fullSuit', 'upperGarment', 'collar', 'leftSleeve', 'rightSleeve', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'].map((id) => [id, () => ({ status: 'PASS' })]))
  adapters.mask = classifyMaskMouthCoverageRoi
  const options = {
    image: { width: 128, height: 128 }, roiSet, adapters,
    cropper: async () => ({ image: { width: 128, height: 128 }, pixelBounds: { x: 0, y: 0, width: 128, height: 128 }, sourceSize: { width: 128, height: 128 } }),
  }
  try {
    vector[1] = 1
    const failed = await runInspectionDecision(options)
    assert.equal(failed.items.mask.status, 'NG')
    assert.equal(failed.overallStatus, 'NG')
    unavailable = false
    const unitWeights = packaged.weights.map((weight) => weight / Math.hypot(...packaged.weights))
    for (const [sign, expected] of [[1, 'PASS'], [-1, 'NG']]) {
      vector = Float32Array.from(unitWeights, (weight) => weight * sign)
      const result = await runInspectionDecision(options)
      assert.equal(result.items.mask.status, expected)
      assert.equal(result.regions.mask.status, expected)
      assert.equal(result.overallStatus, expected)
      assert.equal(isPersistableInspectionDecision(result), true)
      assert.equal(result.items.mask.analysisEvidence.noseCoverageClassifier.scope, 'mask_present_and_mouth_covered_nose_may_be_exposed')
      assert.equal(result.items.mask.threshold, packaged.passThreshold)
    }
    roiSet.subRois.mask = { status: 'unavailable', reason: 'missing face ROI' }
    const missing = await runInspectionDecision(options)
    assert.equal(missing.items.mask.status, 'UNKNOWN')
    assert.equal(missing.overallStatus, 'UNKNOWN')
    assert.equal(runs, 3)
  } finally {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  }
})
