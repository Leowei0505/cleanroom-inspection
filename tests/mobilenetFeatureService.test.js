import test from 'node:test'
import assert from 'node:assert/strict'
import * as ort from 'onnxruntime-web/wasm'
import { inferMobileNetEmbedding } from '../src/services/ai/mobilenetFeatureService.js'

test('concurrent ROI calls run one at a time and a failed inference does not block the next photo', async (t) => {
  let active = 0
  let maximumActive = 0
  let runs = 0
  const vector = Float32Array.from({ length: 576 }, () => 1)
  const session = {
    inputNames: ['input'], outputNames: ['features'],
    async run() {
      active += 1
      maximumActive = Math.max(maximumActive, active)
      const run = ++runs
      await new Promise((resolve) => setImmediate(resolve))
      active -= 1
      if (run === 3) throw new Error('test inference failure')
      return { features: { data: vector, dispose() {} } }
    },
  }
  t.mock.method(ort.InferenceSession, 'create', async () => session)
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }))
  const originalDocument = globalThis.document
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        fillRect() {}, drawImage() {}, putImageData() {},
        createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
        getImageData: (_, __, width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
      }),
    }),
  }
  try {
    const rgb = new Uint8Array(128 * 128 * 3)
    for (let photo = 0; photo < 2; photo += 1) {
      const results = await Promise.allSettled(Array.from({ length: 8 }, () => inferMobileNetEmbedding(rgb, { includeLocalFeatures: false })))
      assert.equal(results.filter(({ status }) => status === 'fulfilled').length, photo === 0 ? 7 : 8)
      for (const result of results.filter(({ status }) => status === 'fulfilled')) {
        assert.equal(result.value.embedding.length, 576)
        assert.ok(result.value.embedding.every(Number.isFinite))
      }
      if (photo === 0) assert.match(results[2].reason.message, /test inference failure/)
    }
    assert.equal(maximumActive, 1)
    assert.equal(runs, 16)
  } finally {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  }
})
