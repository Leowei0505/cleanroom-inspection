import { createServer as createViteServer } from 'vite'
import { createReadStream } from 'node:fs'
import { lstat, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EQUIPMENT_FOLDERS, getEquipmentCategory } from './location.mjs'
import { LABEL_EVIDENCE } from './index.mjs'
import { setSampleSourceField, setSampleSplit } from './schema.js'
import { BASIC_EQUIPMENT_STATES, WEAR_CORRECTNESS_TAGS, getReviewSuggestion, getCodexVisualReview, getModelSupport } from './review-guidance.js'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const imageTypes = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif' }
const itemKeys = ['hood', 'mask', 'suit', 'gloves', 'shoes']
const sourceKeys = ['sourceName', 'sourceGroup', 'seriesGroup', 'imageGroup', 'personGroup', 'captureSession', 'itemType']
const maxBodyBytes = 128 * 1024

function isLocalHost(host) {
  return /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host || '')
}

function isWithin(directory, target) {
  const relative = path.relative(directory, target)
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

function sendJson(response, status, value) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.setHeader('x-content-type-options', 'nosniff')
  response.setHeader('cross-origin-resource-policy', 'same-origin')
  response.end(JSON.stringify(value))
}

async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxBodyBytes) throw new Error('審核資料超過大小限制。')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

function isAllowedRelativePath(relativePath) {
  if (typeof relativePath !== 'string' || relativePath.includes('\\') || relativePath.includes('\0')) return false
  const parts = relativePath.split('/')
  return parts.length >= 2
    && Object.values(EQUIPMENT_FOLDERS).includes(parts[0])
    && parts.every((part) => part && part !== '.' && part !== '..' && !part.includes(':'))
    && Boolean(imageTypes[path.extname(parts.at(-1)).toLowerCase()])
}

async function safeSampleFile(sampleRoot, sample) {
  if (!/^[a-f0-9]{64}$/.test(sample?.sampleId || '') || !isAllowedRelativePath(sample.relativePath)) return null
  const [folder, ...parts] = sample.relativePath.split('/')
  const folderPath = path.join(sampleRoot, folder)
  try {
    const folderInfo = await lstat(folderPath)
    if (!folderInfo.isDirectory() || folderInfo.isSymbolicLink()) return null
    const folderReal = await realpath(folderPath)
    const targetPath = path.resolve(folderPath, ...parts)
    if (!isWithin(folderPath, targetPath)) return null
    const targetReal = await realpath(targetPath)
    if (!isWithin(folderReal, targetReal)) return null
    const info = await stat(targetReal)
    return info.isFile() ? targetReal : null
  } catch {
    return null
  }
}

async function readIndex(indexPath, sampleRoot) {
  const rootReal = await realpath(sampleRoot)
  const parentReal = await realpath(path.dirname(indexPath))
  if (parentReal !== rootReal) throw new Error('樣本索引位置不符合設定。')
  try {
    const info = await lstat(indexPath)
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('樣本索引必須是一般檔案。')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const index = JSON.parse(await readFile(indexPath, 'utf8'))
  if (!Array.isArray(index.samples)) throw new Error('樣本索引格式無效。')
  return index
}

async function saveIndex(indexPath, sampleRoot, index) {
  await readIndex(indexPath, sampleRoot)
  const temporaryPath = path.join(sampleRoot, `.samples-index-${randomUUID()}.tmp`)
  try {
    await writeFile(temporaryPath, `${JSON.stringify({ ...index, updatedAt: new Date().toISOString() }, null, 2)}\n`, { flag: 'wx' })
    await rename(temporaryPath, indexPath)
  } finally {
    await rm(temporaryPath, { force: true })
  }
}

function applyReviewUpdate(index, sample, update) {
  if (update.labelEvidence !== undefined) {
    if (!LABEL_EVIDENCE.includes(update.labelEvidence)) throw new Error('標籤證據無效。')
    sample.labelEvidence = update.labelEvidence
  }
  if (update.itemLabels !== undefined) {
    if (!update.itemLabels || typeof update.itemLabels !== 'object' || Array.isArray(update.itemLabels)) throw new Error('裝備標籤格式無效。')
    for (const [key, value] of Object.entries(update.itemLabels)) {
      if (!itemKeys.includes(key) || !LABEL_EVIDENCE.includes(value)) throw new Error('裝備標籤內容無效。')
    }
    sample.itemLabels = { ...sample.itemLabels, ...update.itemLabels }
  }
  if (update.source !== undefined) {
    if (!update.source || typeof update.source !== 'object' || Array.isArray(update.source)) throw new Error('來源欄位格式無效。')
    for (const [key, value] of Object.entries(update.source)) {
      if (!sourceKeys.includes(key) || typeof value !== 'string' || value.length > 200) throw new Error('來源欄位內容無效。')
      setSampleSourceField(index, sample, key, value)
    }
  }
  if (update.trainingUseRights !== undefined) {
    if (!['UNKNOWN', 'ALLOWED', 'NOT_ALLOWED'].includes(update.trainingUseRights)) throw new Error('訓練使用權無效。')
    sample.trainingUseRights = update.trainingUseRights
  }
  if (update.dataSplit !== undefined) setSampleSplit(index, sample, update.dataSplit)
  if (update.reviewNotes !== undefined) {
    if (typeof update.reviewNotes !== 'string' || update.reviewNotes.length > 2000) throw new Error('審核備註格式無效。')
    sample.reviewNotes = update.reviewNotes
  }
  if (update.humanReview !== undefined) {
    const review = update.humanReview
    const statuses = ['ACCEPTED', 'MODIFIED', 'REJECTED']
    if (!review || typeof review !== 'object' || Array.isArray(review) || !statuses.includes(review.status)) throw new Error('雙層人工標註格式無效。')
    const basicEquipment = review.basicEquipment || {}
    const wearCorrectness = review.wearCorrectness || {}
    if (!basicEquipment || typeof basicEquipment !== 'object' || Array.isArray(basicEquipment)
      || !wearCorrectness || typeof wearCorrectness !== 'object' || Array.isArray(wearCorrectness)) throw new Error('雙層標籤欄位格式無效。')
    const items = new Set(itemKeys)
    for (const [key, value] of Object.entries(basicEquipment)) {
      if (!items.has(key) || !BASIC_EQUIPMENT_STATES.includes(value)) throw new Error('基本裝備標籤內容無效。')
    }
    for (const [key, values] of Object.entries(wearCorrectness)) {
      if (!items.has(key) || !Array.isArray(values) || values.length > WEAR_CORRECTNESS_TAGS.length
        || values.some((value) => !WEAR_CORRECTNESS_TAGS.includes(value))) throw new Error('穿戴正確性標籤內容無效。')
    }
    if (review.notes !== undefined && (typeof review.notes !== 'string' || review.notes.length > 2000)) throw new Error('雙層審核備註格式無效。')
    sample.humanReview = {
      status: review.status,
      basicEquipment: { ...(review.status === 'REJECTED' ? sample.humanReview?.basicEquipment : {}), ...basicEquipment },
      wearCorrectness: { ...(review.status === 'REJECTED' ? sample.humanReview?.wearCorrectness : {}), ...wearCorrectness },
      notes: review.notes ?? sample.humanReview?.notes ?? '',
      reviewedAt: new Date().toISOString(),
    }
  }
}

function getVisibleSample(sample) {
  const { originalPath, ...visible } = sample
  const equipmentCategory = getEquipmentCategory(sample.relativePath || '')
  const categorized = { ...sample, equipmentCategory }
  return { ...visible, equipmentCategory, reviewSuggestion: getReviewSuggestion(categorized), codexVisualReview: getCodexVisualReview(categorized), modelSupport: getModelSupport(categorized) }
}

function reviewApiPlugin({ sampleRoot, indexPath }) {
  return {
    name: 'cleanroom-local-sample-review-api',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const host = request.headers.host
        const origin = request.headers.origin
        const fetchSite = request.headers['sec-fetch-site']
        if (!isLocalHost(host) || (origin && origin !== `http://${host}`) || (fetchSite && !['same-origin', 'none'].includes(fetchSite))) {
          sendJson(response, 403, { error: '僅允許由本機同源頁面存取。' })
          return
        }
        next()
      })
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url || '/', 'http://127.0.0.1')
        if (!url.pathname.startsWith('/__review/')) { next(); return }
        try {
          if (url.pathname === '/__review/index' && request.method === 'GET') {
            const index = await readIndex(indexPath, sampleRoot)
            const samples = await Promise.all(index.samples.map(async (sample) => {
              const visible = getVisibleSample(sample)
              const previewAvailable = Boolean(await safeSampleFile(sampleRoot, sample))
              return { ...visible, previewAvailable, fileStatus: previewAvailable ? sample.fileStatus : 'MISSING' }
            }))
            sendJson(response, 200, { sampleCount: index.sampleCount, samples })
            return
          }
          const imageMatch = url.pathname.match(/^\/__review\/image\/([a-f0-9]{64})$/)
          if (imageMatch && request.method === 'GET') {
            const index = await readIndex(indexPath, sampleRoot)
            const sample = index.samples.find((entry) => entry.sampleId === imageMatch[1])
            const target = await safeSampleFile(sampleRoot, sample)
            if (!target) { sendJson(response, 404, { error: '樣本照片不存在或路徑不在允許範圍。' }); return }
            response.statusCode = 200
            response.setHeader('content-type', imageTypes[path.extname(target).toLowerCase()])
            response.setHeader('cache-control', 'no-store')
            response.setHeader('x-content-type-options', 'nosniff')
            response.setHeader('cross-origin-resource-policy', 'same-origin')
            createReadStream(target).on('error', () => { if (!response.headersSent) sendJson(response, 404, { error: '樣本照片無法讀取。' }); else response.destroy() }).pipe(response)
            return
          }
          const updateMatch = url.pathname.match(/^\/__review\/sample\/([a-f0-9]{64})$/)
          if (url.pathname === '/__review/batch' && request.method === 'POST') {
            const { updates } = await readJson(request)
            if (!Array.isArray(updates) || updates.length < 1 || updates.length > 65) throw new Error('批次審核清單格式無效。')
            const index = await readIndex(indexPath, sampleRoot)
            const seen = new Set()
            for (const entry of updates) {
              if (!entry || !/^[a-f0-9]{64}$/.test(entry.sampleId || '') || seen.has(entry.sampleId)) throw new Error('批次審核樣本 ID 無效或重複。')
              seen.add(entry.sampleId)
              const sample = index.samples.find((item) => item.sampleId === entry.sampleId)
              if (!sample || !isAllowedRelativePath(sample.relativePath)) throw new Error('批次審核包含不在索引內的樣本。')
              applyReviewUpdate(index, sample, { humanReview: entry.humanReview, source: entry.source })
            }
            await saveIndex(indexPath, sampleRoot, index)
            sendJson(response, 200, { saved: updates.length, sampleIds: [...seen] })
            return
          }
          if (updateMatch && request.method === 'PUT') {
            const update = await readJson(request)
            const index = await readIndex(indexPath, sampleRoot)
            const sample = index.samples.find((entry) => entry.sampleId === updateMatch[1])
            if (!sample || !isAllowedRelativePath(sample.relativePath)) { sendJson(response, 404, { error: '索引中找不到此樣本。' }); return }
            applyReviewUpdate(index, sample, update)
            await saveIndex(indexPath, sampleRoot, index)
            sendJson(response, 200, { saved: true, sample: getVisibleSample(sample) })
            return
          }
          sendJson(response, 405, { error: '不支援的審核 API 請求。' })
        } catch (error) {
          sendJson(response, 400, { error: error.message || '審核請求無效。' })
        }
      })
    },
  }
}

export async function startSampleReviewServer({ sampleRoot = path.join(os.homedir(), 'Desktop'), indexPath = path.join(sampleRoot, 'samples-index.json'), port = 4179, openBrowser = false } = {}) {
  const vite = await createViteServer({
    configFile: path.join(projectRoot, 'vite.config.js'),
    plugins: [reviewApiPlugin({ sampleRoot, indexPath })],
    server: { host: '127.0.0.1', port, strictPort: true },
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: 'error',
  })
  await vite.listen()
  const address = vite.httpServer.address()
  const url = `http://127.0.0.1:${address.port}/scripts/samples/review.html`
  if (openBrowser) {
    const { spawn } = await import('node:child_process')
    const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url]
    const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
  }
  return { vite, url, close: () => vite.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const sampleRoot = path.join(os.homedir(), 'Desktop')
    const service = await startSampleReviewServer({ sampleRoot, indexPath: path.join(sampleRoot, 'samples-index.json'), openBrowser: !process.argv.includes('--no-open') })
    console.log(`本機樣本審核服務已啟動：${service.url}`)
    console.log('只監聽 127.0.0.1；按 Ctrl+C 停止。')
    const stop = async () => { await service.close(); process.exit(0) }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  } catch (error) {
    console.error(error.message || String(error))
    process.exitCode = 1
  }
}
