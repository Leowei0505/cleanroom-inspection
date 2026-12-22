import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { exportInspectionArchive } from '../src/services/inspectionExportService.js'

const records = [
  {
    id: 1,
    inspection_code: 'CR-20261221-0001',
    inspect_time: '2026-12-21 10:00:00',
    overall_status: 'PASS',
    hood_status: 'PASS',
    mask_status: 'PASS',
    suit_status: 'PASS',
    gloves_status: 'PASS',
    shoes_status: 'PASS',
    inference_time: 1450,
    image_path: 'first.jpg',
  },
  {
    id: 2,
    inspection_code: 'CR-20261221-0002',
    inspect_time: '2026-12-21 10:01:00',
    overall_status: 'NG',
    hood_status: 'PASS',
    mask_status: 'PASS',
    suit_status: 'PASS',
    gloves_status: 'NG',
    shoes_status: 'PASS',
    inference_time: 1630,
    image_path: null,
  },
]

test('archive pairs photo and per-record analysis/timing JSON and reports missing photos', async () => {
  let downloaded
  const result = await exportInspectionArchive({
    records,
    readPhoto: async (path) => path ? { blob: new Blob(['photo-bytes'], { type: 'image/jpeg' }) } : null,
    download: (blob, filename) => { downloaded = { blob, filename } },
  })

  assert.equal(result.status, 'downloaded')
  assert.equal(result.recordCount, 2)
  assert.equal(result.photoCount, 1)
  assert.equal(result.missingPhotoCount, 1)
  assert.ok(downloaded.filename.endsWith('.zip'))

  const archive = await JSZip.loadAsync(downloaded.blob)
  const paths = Object.keys(archive.files).filter((path) => !archive.files[path].dir)
  assert.equal(paths.filter((path) => path.endsWith('.json') && !path.endsWith('.timing.json')).length, 2)
  assert.equal(paths.filter((path) => path.endsWith('.timing.json')).length, 2)
  assert.equal(paths.filter((path) => /\.jpg$/.test(path)).length, 1)
  assert.ok(paths.some((path) => path.endsWith('/README.txt')))

  const missingAnalysisPath = paths.find((path) => path.includes('CR-20261221-0002') && path.endsWith('.json') && !path.endsWith('.timing.json'))
  const missingAnalysis = JSON.parse(await archive.file(missingAnalysisPath).async('string'))
  assert.equal(missingAnalysis.photoAvailable, false)
  assert.equal(missingAnalysis.items.find(({ key }) => key === 'gloves').status, 'NG')
})

test('empty history does not emit a ZIP file', async () => {
  let wasDownloaded = false
  const result = await exportInspectionArchive({ records: [], download: () => { wasDownloaded = true } })
  assert.equal(result.status, 'empty')
  assert.equal(wasDownloaded, false)
})
