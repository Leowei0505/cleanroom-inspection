import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { startSampleReviewServer } from '../scripts/samples/review-server.mjs'

async function makeImage(folder, name = 'sample.png') {
  const image = Buffer.alloc(24)
  Buffer.from('89504e470d0a1a0a', 'hex').copy(image)
  image.writeUInt32BE(320, 16)
  image.writeUInt32BE(240, 20)
  await writeFile(path.join(folder, name), image)
  return { image, sampleId: createHash('sha256').update(image).digest('hex') }
}

test('localhost review serves indexed photos and persists only human review fields', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cleanroom-review-'))
  const folder = path.join(root, 'clothes')
  await mkdir(folder)
  const { image, sampleId } = await makeImage(folder)
  const indexPath = path.join(root, 'samples-index.json')
  const sample = {
    sampleId, sha256: sampleId, relativePath: 'clothes/sample.png', fileName: 'sample.png',
    equipmentCategory: 'clothes', labelEvidence: 'UNVERIFIED', itemLabels: {},
    source: { sourceName: '', sourceGroup: '', personGroup: '', captureSession: '', itemType: '' },
    trainingUseRights: 'UNKNOWN', dataSplit: 'UNASSIGNED', reviewNotes: '',
    analysis: { status: 'ANALYZED', result: { overallStatus: 'UNKNOWN' }, pose: { detected: true } },
  }
  await writeFile(indexPath, JSON.stringify({ sampleCount: 1, samples: [sample] }))
  const server = await startSampleReviewServer({ sampleRoot: root, indexPath, port: 0 })
  try {
    const base = new URL(server.url).origin
    const indexResponse = await fetch(`${base}/__review/index`)
    const index = await indexResponse.json()
    assert.equal(index.samples.length, 1)
    assert.equal(index.samples[0].previewAvailable, true)
    assert.equal('originalPath' in index.samples[0], false)
    assert.equal(index.samples[0].reviewSuggestion, null)
    assert.equal(index.samples[0].codexVisualReview, null)
    assert.deepEqual(Buffer.from(await (await fetch(`${base}/__review/image/${sampleId}`)).arrayBuffer()), image)

    const batch = await fetch(`${base}/__review/batch`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ updates: [{ sampleId, humanReview: {
        status: 'ACCEPTED', basicEquipment: { suit: 'PRESENT' }, wearCorrectness: { suit: ['CORRECT_WEAR_CANDIDATE'] },
      }, source: { sourceName: 'HYTECH' } }] }),
    })
    assert.equal(batch.status, 200)
    const accepted = JSON.parse(await readFile(indexPath, 'utf8')).samples[0]
    assert.equal(accepted.humanReview.status, 'ACCEPTED')
    assert.equal(accepted.humanReview.basicEquipment.suit, 'PRESENT')
    assert.equal(accepted.labelEvidence, 'UNVERIFIED')
    assert.equal(accepted.itemLabels.shoes, undefined)
    assert.equal(accepted.trainingUseRights, 'UNKNOWN')
    assert.equal(accepted.source.sourceName, 'HYTECH')

    const save = await fetch(`${base}/__review/sample/${sampleId}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ labelEvidence: 'CONFIRMED_PASS', source: { sourceGroup: 'review-test' }, trainingUseRights: 'ALLOWED' }),
    })
    assert.equal(save.status, 200)
    const persisted = JSON.parse(await readFile(indexPath, 'utf8')).samples[0]
    assert.equal(persisted.labelEvidence, 'CONFIRMED_PASS')
    assert.equal(persisted.source.sourceGroup, 'review-test')
    assert.equal(persisted.trainingUseRights, 'ALLOWED')
    assert.equal(persisted.analysis.result.overallStatus, 'UNKNOWN')

    const crossOrigin = await fetch(`${base}/__review/index`, { headers: { origin: 'http://example.com' } })
    assert.equal(crossOrigin.status, 403)
    const crossSite = await fetch(`${base}/__review/index`, { headers: { 'sec-fetch-site': 'cross-site' } })
    assert.equal(crossSite.status, 403)
  } finally {
    await server.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('review image API rejects path traversal and symlink escapes', async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'cleanroom-review-boundary-'))
  const root = path.join(parent, 'samples')
  const folder = path.join(root, 'clothes')
  await mkdir(folder, { recursive: true })
  const { image, sampleId } = await makeImage(folder, 'safe.png')
  const outside = path.join(parent, 'outside')
  await mkdir(outside)
  await writeFile(path.join(outside, 'linked.png'), image)
  const traversalId = 'a'.repeat(64)
  const symlinkId = 'b'.repeat(64)
  try {
    await symlink(outside, path.join(folder, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    await rm(parent, { recursive: true, force: true })
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) { t.skip('此系統未授權建立符號連結。'); return }
    throw error
  }
  const samples = [
    { sampleId, relativePath: 'clothes/safe.png' },
    { sampleId: traversalId, relativePath: '../outside.png' },
    { sampleId: symlinkId, relativePath: 'clothes/linked/linked.png' },
  ]
  const indexPath = path.join(root, 'samples-index.json')
  await writeFile(indexPath, JSON.stringify({ sampleCount: samples.length, samples }))
  const server = await startSampleReviewServer({ sampleRoot: root, indexPath, port: 0 })
  try {
    const base = new URL(server.url).origin
    for (const id of [traversalId, symlinkId]) {
      assert.equal((await fetch(`${base}/__review/image/${id}`)).status, 404)
    }
    const index = await (await fetch(`${base}/__review/index`)).json()
    assert.deepEqual(index.samples.map((sample) => sample.previewAvailable), [true, false, false])
  } finally {
    await server.close()
    await rm(parent, { recursive: true, force: true })
  }
})
