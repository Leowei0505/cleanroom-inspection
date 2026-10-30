import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('vendor reference embeddings use the source-pixel ROI geometry version', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/reference/vendor_pass_demo_regions.json', import.meta.url), 'utf8'))
  assert.equal(manifest.manifest_version, 'vendor-pass-demo-regions-v2-pixel-roi')
  assert.equal(manifest.roi_geometry_version, 'source-pixel-geometry-v2')
  assert.equal(manifest.feature_dimension, 576)
  for (const region of ['hood', 'mask', 'fullSuit', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
    assert.equal(manifest.referenceSet.front[region].length, 4, `${region} references`)
    assert.ok(manifest.referenceSet.front[region].every(({ embedding }) => embedding.length === 576))
  }
  assert.equal(manifest.rejected_regions.length, 0)
})
