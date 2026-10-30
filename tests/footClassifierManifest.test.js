import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync(new URL('../scripts/foot-classifier/sources-v2.json', import.meta.url), 'utf8'))

test('v2 dataset requires confirmed labels and keeps source groups in one split', () => {
  const splits = new Map()
  for (const source of manifest.sources) {
    assert.ok(['PASS', 'NG'].includes(source.label), source.sourceId)
    assert.ok(source.labelEvidence, source.sourceId)
    assert.ok(['train', 'independent_test'].includes(source.split), source.sourceId)
    assert.ok(source.roiPixelBounds?.leftFoot && source.roiPixelBounds?.rightFoot || source.sampleId, source.sourceId)
    const previous = splits.get(source.sourceGroup)
    assert.ok(!previous || previous === source.split, `${source.sourceGroup} crosses train/test`)
    splits.set(source.sourceGroup, source.split)
  }
  assert.equal(manifest.sources.find((row) => row.sourceId === 'phase5-11-black-general-shoe').split, 'independent_test')
  assert.equal(manifest.sources.find((row) => row.sourceId === 'phase5-11-white-general-shoe').split, 'independent_test')
})
