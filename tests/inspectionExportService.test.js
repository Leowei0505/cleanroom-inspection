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

test('Android export streams local photos and reports progress across pages', async () => {
  const appended = []
  const progress = []
  let shared
  const native = {
    begin: async () => ({ session: 'test' }),
    append: async (entry) => {
      appended.push(entry)
      return { photoIncluded: Boolean(entry.photoPath && !entry.photoPath.includes('missing')) }
    },
    finish: async ({ readme }) => {
      assert.match(readme, /檢查紀錄：601 筆/)
      return { uri: 'file:///cache/export.zip' }
    },
  }
  async function* pages() {
    for (let start = 0; start < 601; start += 20) {
      yield Array.from({ length: Math.min(20, 601 - start) }, (_, i) => ({
        ...records[0], id: start + i, inspection_code: `R-${start + i}`,
        image_path: `inspection-photos/${start + i ? start + i : 'missing'}.jpg`,
      }))
    }
  }
  const result = await exportInspectionArchive({
    recordPages: pages(), recordCount: 601, nativeArchive: native,
    readPhoto: () => { throw new Error('Local photos must remain on disk') },
    shareArchive: async (uri) => { shared = uri },
    onProgress: (p) => progress.push(p.processed),
  })
  assert.equal(result.recordCount, 601)
  assert.equal(result.photoCount, 600)
  assert.equal(result.missingPhotoCount, 1)
  assert.equal(appended.length, 601)
  assert.ok(appended.every((entry) => entry.photoPath && !entry.photoData))
  assert.equal(shared, 'file:///cache/export.zip')
  assert.deepEqual([progress[0], progress.at(-1)], [0, 601])
})

test('Android export aborts an incomplete archive on failure', async () => {
  let aborted = false
  let shared = false
  const native = {
    begin: async () => ({ session: 'test' }),
    append: async () => { throw new Error('disk full') },
    abort: async ({ session }) => { aborted = session === 'test' },
  }
  await assert.rejects(exportInspectionArchive({
    records, nativeArchive: native, readPhoto: async () => null,
    shareArchive: async () => { shared = true },
  }), /disk full/)
  assert.equal(aborted, true)
  assert.equal(shared, false)
})

test('Android export rejects an incomplete snapshot and keeps duplicate names distinct', async () => {
  const names = []
  let aborted = false
  const native = {
    begin: async () => ({ session: 'test' }),
    append: async ({ basename }) => { names.push(basename); return { photoIncluded: false } },
    abort: async () => { aborted = true },
  }
  async function* pages() { yield [records[0], records[0]] }
  await assert.rejects(exportInspectionArchive({
    recordPages: pages(), recordCount: 3, nativeArchive: native, readPhoto: async () => null,
  }), /紀錄已變動/)
  assert.notEqual(names[0], names[1])
  assert.equal(aborted, true)
})

test('browser export splits large archives into complete numbered ZIPs', async () => {
  const downloads = []
  const result = await exportInspectionArchive({
    records: [...records, { ...records[0], id: 3, inspection_code: 'CR-3' }],
    nativeArchive: null, maxPartBytes: 1,
    readPhoto: async () => ({ blob: new Blob(['photo'], { type: 'image/jpeg' }) }),
    download: (blob, filename) => downloads.push({ blob, filename }),
  })
  assert.equal(result.partCount, 3)
  assert.equal(downloads.length, 3)
  for (const [index, { blob, filename }] of downloads.entries()) {
    assert.match(filename, new RegExp(`_part00${index + 1}\\.zip$`))
    const zip = await JSZip.loadAsync(blob)
    assert.equal(Object.keys(zip.files).filter((name) => name.endsWith('.timing.json')).length, 1)
  }
})
