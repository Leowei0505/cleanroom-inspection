import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { scanSamples } from '../scripts/samples/scan.mjs'
import { needsSampleAnalysis } from '../scripts/samples/index.mjs'
import { setSampleSourceField, setSampleSplit } from '../scripts/samples/schema.js'
import { createApprovedManifest } from '../scripts/samples/export-approved.mjs'

test('sample scan records image metadata, deduplicates content, and preserves human labels', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cleanroom-samples-'))
  try {
    const nested = path.join(root, 'batch-a')
    await mkdir(nested)
    const png = Buffer.alloc(24)
    Buffer.from('89504e470d0a1a0a', 'hex').copy(png, 0)
    png.writeUInt32BE(640, 16)
    png.writeUInt32BE(480, 20)
    await writeFile(path.join(root, 'shoe.png'), png)
    await writeFile(path.join(nested, 'same-shoe.png'), png)

    const first = await scanSamples(root)
    assert.equal(first.samples, 2)
    assert.equal(first.unique, 1)
    assert.equal(first.duplicates, 1)
    const indexPath = path.join(root, 'samples-index.json')
    const index = JSON.parse(await readFile(indexPath, 'utf8'))
    assert.equal(index.samples[0].width, 640)
    assert.equal(index.samples[0].height, 480)
    assert.equal(index.samples[0].labelEvidence, 'UNVERIFIED')
    assert.equal(index.samples[0].analysis.status, 'PENDING')

    index.samples[0].labelEvidence = 'CONFIRMED_NG'
    index.samples[0].itemLabels = { shoes: 'CONFIRMED_NG' }
    index.samples[0].humanReview = { status: 'MODIFIED', basicEquipment: { shoes: 'PRESENT' }, notes: 'keep review after scan' }
    await writeFile(indexPath, JSON.stringify(index))
    await copyFile(path.join(root, 'shoe.png'), path.join(root, 'renamed.png'))
    const second = await scanSamples(root)
    const updated = JSON.parse(await readFile(indexPath, 'utf8'))
    assert.equal(second.unique, 1)
    assert.equal(updated.samples[0].labelEvidence, 'CONFIRMED_NG')
    assert.equal(updated.samples[0].itemLabels.shoes, 'CONFIRMED_NG')
    assert.deepEqual(updated.samples[0].humanReview, index.samples[0].humanReview)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('sample scan records equipment folders without assigning inspection labels', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cleanroom-equipment-samples-'))
  try {
    const nested = path.join(root, 'Gloves', 'detail')
    await mkdir(nested, { recursive: true })
    const png = Buffer.alloc(24)
    Buffer.from('89504e470d0a1a0a', 'hex').copy(png, 0)
    png.writeUInt32BE(320, 16)
    png.writeUInt32BE(240, 20)
    await writeFile(path.join(nested, 'glove.png'), png)

    const result = await scanSamples(root)
    const index = JSON.parse(await readFile(result.indexPath, 'utf8'))
    assert.equal(result.categories.gloves, 1)
    assert.equal(index.samples[0].equipmentCategory, 'gloves')
    assert.equal(index.samples[0].labelEvidence, 'UNVERIFIED')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('sample scan with explicit folders stays inside the selected top-level directories', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cleanroom-selected-samples-'))
  try {
    const png = Buffer.alloc(24)
    Buffer.from('89504e470d0a1a0a', 'hex').copy(png, 0)
    png.writeUInt32BE(320, 16)
    png.writeUInt32BE(240, 20)
    await mkdir(path.join(root, 'hat'), { recursive: true })
    await mkdir(path.join(root, 'unrelated-project', 'nested'), { recursive: true })
    await writeFile(path.join(root, 'hat', 'hood.png'), png)
    await writeFile(path.join(root, 'unrelated-project', 'nested', 'other.png'), png)
    await writeFile(path.join(root, 'desktop-root-photo.png'), png)

    const result = await scanSamples(root, ['hat'])
    const index = JSON.parse(await readFile(result.indexPath, 'utf8'))
    assert.equal(result.samples, 1)
    assert.equal(index.samples[0].relativePath, 'hat/hood.png')
    assert.equal(index.samples[0].equipmentCategory, 'hat')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('sample split assignment blocks leakage across shared vendor, series, image, person, session, or item groups', () => {
  const first = { sampleId: 'first', dataSplit: 'TRAIN', source: { sourceGroup: 'video-a', personGroup: 'person-a', captureSession: 'day-a', itemType: 'shoe-a' } }
  const second = { sampleId: 'second', dataSplit: 'UNASSIGNED', source: { sourceGroup: 'video-a', personGroup: 'person-b', captureSession: 'day-b', itemType: 'shoe-b' } }
  const index = { samples: [first, second] }
  assert.throws(() => setSampleSplit(index, second, 'TEST'), /sourceGroup/)
  assert.equal(second.dataSplit, 'UNASSIGNED')
  setSampleSplit(index, second, 'TRAIN')
  assert.equal(second.dataSplit, 'TRAIN')
  const validationSample = { sampleId: 'third', dataSplit: 'VALIDATION', source: {} }
  index.samples.push(validationSample)
  assert.throws(() => setSampleSourceField(index, validationSample, 'personGroup', 'person-b'), /personGroup/)
  const vendorIndex = { samples: [
    { sampleId: 'vendor-train', dataSplit: 'TRAIN', source: { sourceName: 'HYTECH' } },
    { sampleId: 'vendor-test', dataSplit: 'UNASSIGNED', source: { sourceName: 'HYTECH', seriesGroup: 'gloves-a', imageGroup: 'demo-a' } },
  ] }
  assert.throws(() => setSampleSplit(vendorIndex, vendorIndex.samples[1], 'TEST'), /sourceName/)
})

test('analysis fingerprint skips current results and reruns pending, failed, or stale results', () => {
  const current = { fileStatus: 'PRESENT', analysis: { status: 'ANALYZED', runtimeFingerprint: 'model-a' } }
  assert.equal(needsSampleAnalysis(current, 'model-a'), false)
  assert.equal(needsSampleAnalysis(current, 'model-b'), true)
  assert.equal(needsSampleAnalysis({ analysis: { status: 'ANALYSIS_FAILED' } }, 'model-a'), true)
  assert.equal(needsSampleAnalysis({ analysis: { status: 'PENDING' } }, 'model-a'), true)
  assert.equal(needsSampleAnalysis({ fileStatus: 'MISSING' }, 'model-a'), false)
})

test('approved export includes only present, human-confirmed item labels with explicit training permission', () => {
  const manifest = createApprovedManifest({ samples: [
    { sampleId: 'approved', sha256: 'a', relativePath: 'a.jpg', trainingUseRights: 'ALLOWED', dataSplit: 'TRAIN', source: { sourceName: 'source', sourceGroup: 'source', personGroup: 'person', captureSession: 'session', itemType: 'shoe' }, itemLabels: { shoes: 'CONFIRMED_NG' }, analysis: { status: 'ANALYZED', runtimeFingerprint: 'model' } },
    { sampleId: 'unverified', trainingUseRights: 'ALLOWED', itemLabels: { shoes: 'UNVERIFIED' }, humanReview: { status: 'ACCEPTED', basicEquipment: { shoes: 'PRESENT' }, wearCorrectness: { shoes: ['CORRECT_WEAR_CANDIDATE'] } } },
    { sampleId: 'suggestion-only', trainingUseRights: 'ALLOWED', labelEvidence: 'UNVERIFIED', itemLabels: { shoes: 'UNVERIFIED' }, dataSplit: 'TRAIN', source: { sourceName: 'source', sourceGroup: 'source', personGroup: 'person', captureSession: 'session', itemType: 'shoe' }, analysis: { status: 'ANALYZED', runtimeFingerprint: 'model' }, humanReview: { status: 'ACCEPTED', basicEquipment: { shoes: 'PRESENT' }, wearCorrectness: { shoes: ['CORRECT_WEAR_CANDIDATE'] } } },
    { sampleId: 'no-rights', trainingUseRights: 'UNKNOWN', itemLabels: { shoes: 'CONFIRMED_PASS' } },
    { sampleId: 'no-groups', trainingUseRights: 'ALLOWED', dataSplit: 'TRAIN', itemLabels: { shoes: 'CONFIRMED_PASS' }, analysis: { status: 'ANALYZED' } },
    { sampleId: 'not-analyzed', trainingUseRights: 'ALLOWED', dataSplit: 'TRAIN', source: { sourceName: 's', sourceGroup: 's', personGroup: 'p', captureSession: 'c', itemType: 'shoe' }, itemLabels: { shoes: 'CONFIRMED_PASS' } },
    { sampleId: 'missing', fileStatus: 'MISSING', trainingUseRights: 'ALLOWED', itemLabels: { shoes: 'CONFIRMED_PASS' } },
  ] })
  assert.deepEqual(manifest.samples.map((sample) => sample.sampleId), ['approved'])
  assert.equal(manifest.photosCopied, false)
})
