import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { describeImage, IMAGE_EXTENSIONS } from './index.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const desktop = path.dirname(projectRoot)
const testRoot = path.join(desktop, 'Test1021')
const shoeLabelsPath = path.join(testRoot, 'shoe-review-labels.json')
const csvPath = path.join(projectRoot, 'docs', 'wear-evidence-review-v1.csv')
const maskRoiTargetsPath = path.join(projectRoot, 'docs', 'mask-roi-correction-targets-v1.json')
const port = Number(process.env.CLEANROOM_WEAR_REVIEW_PORT || 4180)
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }
const editableFields = {
  personGroup_manual: (v) => typeof v === 'string' && v.length <= 100,
  captureSession_manual: (v) => typeof v === 'string' && v.length <= 100,
  garmentStyle_manual: (v) => ['', 'ONE_PIECE', 'TWO_PIECE', 'ROBE_ONLY', 'UNCERTAIN'].includes(v),
  maskPresence_manual: (v) => ['', 'YES', 'NO', 'UNCERTAIN'].includes(v),
  maskCoversNose_manual: (v) => ['', 'YES', 'NO', 'UNCERTAIN'].includes(v),
  maskCoversMouth_manual: (v) => ['', 'YES', 'NO', 'UNCERTAIN'].includes(v),
  closureApplicability_manual: (v) => ['', 'REQUIRED', 'NOT_APPLICABLE', 'UNCERTAIN'].includes(v),
  closureType_manual: (v) => typeof v === 'string' && v.length <= 100,
  closureClosed_manual: (v) => ['', 'CLOSED', 'OPEN', 'UNCERTAIN'].includes(v),
  annotator: (v) => typeof v === 'string' && v.length <= 100,
  reviewStatus: (v) => ['UNVERIFIED', 'REVIEWED'].includes(v),
  notes: (v) => typeof v === 'string' && v.length <= 2000,
  headwear_manual: (v) => ['', 'PASS', 'NG', 'UNKNOWN'].includes(v),
  headwearReviewStatus: (v) => ['UNREVIEWED', 'REVIEWED'].includes(v),
  headwearAnnotator: (v) => typeof v === 'string' && v.length <= 100,
  headwearType_manual: (v) => ['', 'CLEANROOM_HEADWEAR', 'ORDINARY_HAT', 'NONE', 'UNCERTAIN'].includes(v),
  hairExposure_manual: (v) => ['', 'NONE', 'SIDEBURNS_ONLY', 'OTHER_HAIR', 'UNCERTAIN'].includes(v),
  headwearEvidenceReviewStatus: (v) => ['UNREVIEWED', 'REVIEWED'].includes(v),
}
const csvHeaders = ['sourceId', 'sourceGroup', 'relativePath', 'folderLabel_context_only', 'sha256', 'imageWidth', 'imageHeight', 'personGroup_manual', 'captureSession_manual', 'garmentStyle_manual', 'maskPresence_manual', 'maskCoversNose_manual', 'maskCoversMouth_manual', 'closureApplicability_manual', 'closureType_manual', 'closureClosed_manual', 'annotator', 'reviewStatus', 'notes', 'headwear_manual', 'headwearReviewStatus', 'headwearAnnotator', 'headwearType_manual', 'hairExposure_manual', 'headwearEvidenceReviewStatus']

export function parseCsv(text) {
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1 }
      else if (char === '"') quoted = false
      else field += char
    } else if (char === '"' && field === '') quoted = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = '' }
    else field += char
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row) }
  const [headers = [], ...values] = rows
  return values.filter((valuesRow) => valuesRow.length).map((valuesRow) => Object.fromEntries(headers.map((key, i) => [key, valuesRow[i] || ''])))
}

function quoteCsv(value) { return `"${String(value ?? '').replaceAll('"', '""')}"` }
export function serializeCsv(rows) {
  const headers = [...new Set([...Object.keys(rows[0] || {}), ...csvHeaders])]
  return `${headers.map(quoteCsv).join(',')}\r\n${rows.map((row) => headers.map((key) => quoteCsv(row[key])).join(',')).join('\r\n')}\r\n`
}
function send(response, status, body, type = 'application/json; charset=utf-8') {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  response.end(typeof body === 'string' ? body : JSON.stringify(body))
}
function localRequest(request) {
  const host = request.headers.host || ''
  const origin = request.headers.origin
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host) && (!origin || origin === `http://${host}`)
}
async function readBody(request) {
  const chunks = []; let size = 0
  for await (const chunk of request) { size += chunk.length; if (size > 16_384) throw new Error('標註資料太大。'); chunks.push(chunk) }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}
async function loadRows() { return parseCsv(await readFile(csvPath, 'utf8')) }
async function scanCurrentPhotos() {
  const previousByHash = new Map((await loadRows()).map((row) => [row.sha256, row]))
  const samples = []
  async function walk(directory, folder) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) await walk(file, folder)
      else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        const described = await describeImage(file, testRoot)
        const old = previousByHash.get(described.sha256) || {}
        samples.push({
          sourceId: described.sha256,
          sourceGroup: `Test1021/${folder}`,
          relativePath: `Test1021/${described.relativePath}`,
          folderLabel_context_only: folder,
          sha256: described.sha256,
          imageWidth: described.width,
          imageHeight: described.height,
          ...Object.fromEntries(csvHeaders.slice(7).map((key) => [key, old[key] || (key === 'reviewStatus' ? 'UNVERIFIED' : '')])),
        })
      }
    }
  }
  for (const folder of ['OK', 'NG']) await walk(path.join(testRoot, folder), folder)
  return samples.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'zh-Hant'))
}
async function saveRows(rows) {
  const temporary = `${csvPath}.${randomUUID()}.tmp`
  try { await writeFile(temporary, serializeCsv(rows), { flag: 'wx' }); await rename(temporary, csvPath) }
  finally { await rm(temporary, { force: true }) }
}
async function loadShoeLabels() {
  try { return JSON.parse(await readFile(shoeLabelsPath, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error }
}
async function saveShoeLabels(labels) {
  const temporary = `${shoeLabelsPath}.${randomUUID()}.tmp`
  try { await writeFile(temporary, `${JSON.stringify(labels, null, 2)}\n`, { flag: 'wx' }); await rename(temporary, shoeLabelsPath) }
  finally { await rm(temporary, { force: true }) }
}
export function getManualMaskDecision(row) {
  if (row.maskPresence_manual === 'NO' || row.maskCoversNose_manual === 'NO' || row.maskCoversMouth_manual === 'NO') return 'NG'
  if (row.maskPresence_manual === 'YES' && row.maskCoversNose_manual === 'YES' && row.maskCoversMouth_manual === 'YES') return 'PASS'
  return 'UNKNOWN'
}
export function getUpwardRoiCandidates(roi, fractions = [0.1, 0.2, 0.3]) {
  if (!roi || ![roi.x, roi.y, roi.width, roi.height].every(Number.isFinite)) return []
  return fractions.map((fraction) => ({
    shiftFraction: fraction,
    x: roi.x,
    y: Math.max(0, roi.y - roi.height * fraction),
    width: roi.width,
    height: roi.height,
  }))
}
async function getMaskErrorCases() {
  const rows = await loadRows()
  const index = JSON.parse(await readFile(path.join(testRoot, 'samples-index.json'), 'utf8'))
  const correctionTargets = JSON.parse(await readFile(maskRoiTargetsPath, 'utf8'))
  const correctionByHash = new Map((correctionTargets.samples || []).map((target) => [target.sourceId, target]))
  const byHash = new Map((index.samples || []).map((sample) => [sample.sha256, sample]))
  const cases = []
  for (const row of rows) {
    const truth = getManualMaskDecision(row)
    const sample = byHash.get(row.sha256)
    if (!sample || truth === 'UNKNOWN' || sample.analysis?.photoType !== 'FULL_BODY') continue
    const prediction = sample.analysis.result?.items?.mask?.status || 'UNKNOWN'
    if (prediction === truth) continue
    if (!await imagePathFor(row)) continue
    const spatial = sample.analysis.spatialComparison || {}
    const maskAnalysisRoi = sample.analysis.roiSet?.subRois?.mask?.roi || null
    const manualRoiCorrection = correctionByHash.get(row.sha256) || null
    cases.push({
      sourceId: row.sourceId,
      relativePath: row.relativePath,
      folderContext: row.folderLabel_context_only,
      imageWidth: sample.analysis.source?.width || spatial.imageWidth || row.imageWidth,
      imageHeight: sample.analysis.source?.height || spatial.imageHeight || row.imageHeight,
      manual: { presence: row.maskPresence_manual, coversNose: row.maskCoversNose_manual, coversMouth: row.maskCoversMouth_manual },
      expected: truth,
      prediction,
      score: sample.analysis.result?.items?.mask?.score ?? null,
      threshold: sample.analysis.result?.items?.mask?.threshold ?? null,
      method: sample.analysis.result?.items?.mask?.method ?? null,
      model: sample.analysis.model || null,
      maskAnalysisRoi,
      maskRoiQuality: maskAnalysisRoi?.quality || null,
      manualRoiCorrection: manualRoiCorrection ? {
        ...manualRoiCorrection,
        moveCandidates: getUpwardRoiCandidates(maskAnalysisRoi, correctionTargets.candidateShiftFractionsOfRoiHeight),
      } : null,
      yoloMaskDetections: (spatial.ppeDetection?.detections || []).filter((detection) => detection.className === 'mask'),
      yoloPpeStatus: spatial.ppeDetection?.reasonCode || 'NOT_RECORDED',
      imageUrl: `/api/image/${row.sourceId}`,
    })
  }
  return cases.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}
async function imagePathFor(sample) {
  const parts = String(sample?.relativePath || '').split('/')
  if (parts.length !== 3 || parts[0] !== 'Test1021' || !['OK', 'NG'].includes(parts[1]) || parts.some((part) => !part || part === '.' || part === '..' || part.includes(':'))) return null
  const target = path.resolve(testRoot, parts[1], parts[2])
  try {
    const realRoot = await realpath(testRoot)
    const realTarget = await realpath(target)
    const relative = path.relative(realRoot, realTarget)
    if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null
    const info = await stat(realTarget)
    return info.isFile() ? realTarget : null
  } catch { return null }
}

const server = createServer(async (request, response) => {
  try {
    if (!localRequest(request)) { send(response, 403, { error: '僅允許本機審核頁存取。' }); return }
    const url = new URL(request.url || '/', `http://127.0.0.1:${port}`)
    if (url.pathname === '/headwear-review.html') {
      const body = await readFile(path.join(projectRoot, 'scripts', 'samples', 'headwear-review.html'), 'utf8')
      send(response, 200, body, mime['.html']); return
    }
    if (url.pathname === '/shoe-review.html') {
      const body = await readFile(path.join(projectRoot, 'scripts', 'samples', 'shoe-review.html'), 'utf8')
      send(response, 200, body, mime['.html']); return
    }
    if (url.pathname === '/' || url.pathname === '/wear-review.html' || url.pathname === '/mask-errors.html') {
      const body = await readFile(path.join(projectRoot, 'scripts', 'samples', 'wear-evidence-review.html'), 'utf8')
      if (url.pathname === '/mask-errors.html') {
        const errorPage = await readFile(path.join(projectRoot, 'scripts', 'samples', 'mask-errors.html'), 'utf8')
        send(response, 200, errorPage, mime['.html'])
      } else send(response, 200, body, mime['.html'])
      return
    }
    if (url.pathname === '/wear-review.js' || url.pathname === '/wear-review.css' || url.pathname === '/mask-errors.js' || url.pathname === '/mask-errors.css') {
      const extension = path.extname(url.pathname)
      const assetName = url.pathname.startsWith('/mask-errors') ? `mask-errors${extension}` : extension === '.js' ? 'wear-evidence-review.js' : 'wear-evidence-review.css'
      const body = await readFile(path.join(projectRoot, 'scripts', 'samples', assetName), 'utf8')
      send(response, 200, body, mime[extension]); return
    }
    if (url.pathname === '/headwear-decision.js') {
      const body = await readFile(path.join(projectRoot, 'src', 'services', 'ai', 'headwearDecisionRule.js'), 'utf8')
      send(response, 200, body, mime['.js']); return
    }
    if (url.pathname === '/headwear-review.js' || url.pathname === '/headwear-review.css') {
      const extension = path.extname(url.pathname)
      const body = await readFile(path.join(projectRoot, 'scripts', 'samples', `headwear-review${extension}`), 'utf8')
      send(response, 200, body, mime[extension]); return
    }
    if (url.pathname === '/shoe-review.js' || url.pathname === '/shoe-review.css') {
      const extension = path.extname(url.pathname)
      const body = await readFile(path.join(projectRoot, 'scripts', 'samples', `shoe-review${extension}`), 'utf8')
      send(response, 200, body, mime[extension]); return
    }
    if (url.pathname === '/api/mask-errors' && request.method === 'GET') {
      send(response, 200, { cases: await getMaskErrorCases() }); return
    }
    if (url.pathname === '/api/samples' && request.method === 'GET') {
      const samples = await loadRows()
      const visible = await Promise.all(samples.map(async ({ originalPath, ...sample }) => ({
        ...sample,
        imageUrl: `/api/image/${sample.sourceId}`,
        imageAvailable: Boolean(await imagePathFor(sample)),
      })))
      send(response, 200, { samples: visible }); return
    }
    if (url.pathname === '/api/shoe-samples' && request.method === 'GET') {
      const labels = await loadShoeLabels()
      const samples = await scanCurrentPhotos()
      const visible = await Promise.all(samples.map(async (sample) => ({
        sourceId: sample.sourceId, relativePath: sample.relativePath, folderLabel_context_only: sample.folderLabel_context_only,
        imageWidth: sample.imageWidth, imageHeight: sample.imageHeight, imageUrl: `/api/image/${sample.sourceId}`,
        imageAvailable: Boolean(await imagePathFor(sample)), shoeLabels: labels[sample.sourceId] || {},
      })))
      send(response, 200, { sampleCount: visible.length, samples: visible }); return
    }
    const shoeUpdateMatch = url.pathname.match(/^\/api\/shoe-sample\/([a-f0-9]{64})$/)
    if (shoeUpdateMatch && request.method === 'PUT') {
      const update = await readBody(request)
      const allowed = new Set(['PASS', 'NG', 'UNKNOWN'])
      if (!['leftFoot', 'rightFoot'].every((key) => allowed.has(update[key]))) throw new Error('左右鞋標籤必須選 PASS、NG 或無法判定。')
      const samples = await scanCurrentPhotos()
      const sample = samples.find((entry) => entry.sourceId === shoeUpdateMatch[1])
      if (!sample || !await imagePathFor(sample)) {
        send(response, 404, { error: '找不到清單中的照片。' }); return
      }
      const labels = await loadShoeLabels()
      labels[shoeUpdateMatch[1]] = { leftFoot: update.leftFoot, rightFoot: update.rightFoot, updatedAt: new Date().toISOString() }
      await saveShoeLabels(labels)
      send(response, 200, { saved: true, sourceId: shoeUpdateMatch[1] }); return
    }
    if (url.pathname === '/api/rescan' && request.method === 'POST') {
      const samples = await scanCurrentPhotos()
      await saveRows(samples)
      send(response, 200, { sampleCount: samples.length, samples }); return
    }
    const imageMatch = url.pathname.match(/^\/api\/image\/([a-f0-9]{64})$/)
    if (imageMatch && request.method === 'GET') {
      const sample = (await loadRows()).find((entry) => entry.sourceId === imageMatch[1])
      const target = await imagePathFor(sample)
      if (!target) { send(response, 404, { error: '找不到照片。' }); return }
      response.writeHead(200, { 'content-type': mime[path.extname(target).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      createReadStream(target).pipe(response); return
    }
    const updateMatch = url.pathname.match(/^\/api\/sample\/([a-f0-9]{64})$/)
    if (updateMatch && request.method === 'PUT') {
      const update = await readBody(request)
      const rows = await loadRows()
      const row = rows.find((entry) => entry.sourceId === updateMatch[1])
      if (!row || !await imagePathFor(row)) { send(response, 404, { error: '找不到清單中的照片。' }); return }
      for (const [key, value] of Object.entries(update)) {
        if (!editableFields[key] || !editableFields[key](value)) throw new Error(`欄位無效：${key}`)
        row[key] = value
      }
      await saveRows(rows)
      send(response, 200, { saved: true, sourceId: row.sourceId }); return
    }
    send(response, 404, { error: '找不到頁面。' })
  } catch (error) { send(response, 400, { error: error.message || String(error) }) }
})

async function openBrowser(url) {
  const { spawn } = await import('node:child_process')
  const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true })
  child.unref()
}

async function start() {
  server.listen(port, '127.0.0.1', async () => {
    const address = server.address()
    const shoeReview = process.argv.includes('--shoe-review')
    const url = `http://127.0.0.1:${address.port}/${shoeReview ? 'shoe-review.html' : 'headwear-review.html'}`
    console.log(`${shoeReview ? '無塵鞋' : '頭套'}照片標記頁：${url}`)
    console.log(`只監聽本機；${shoeReview ? '鞋子標記另存於 Test1021/shoe-review-labels.json' : '保存標記會更新 docs/wear-evidence-review-v1.csv'}。按 Ctrl+C 停止。`)
    if (!process.argv.includes('--no-open')) await openBrowser(url)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  start()
  process.once('SIGINT', () => server.close(() => process.exit(0)))
  process.once('SIGTERM', () => server.close(() => process.exit(0)))
}
