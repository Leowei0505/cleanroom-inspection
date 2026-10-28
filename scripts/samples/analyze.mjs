import { createServer } from 'vite'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { scanSamples } from './scan.mjs'
import { needsSampleAnalysis } from './index.mjs'
import { getSamplesLocation } from './location.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(scriptDir, '../..')
const { root: sampleRoot, includeDirectories } = getSamplesLocation()
const indexPath = path.join(sampleRoot, 'samples-index.json')
const maxJsonBytes = 20 * 1024 * 1024
const fingerprintAssets = [
  'public/models/pose_landmarker_lite.task',
  'public/models/mobilenetv3-small-imagenet1k-v1-features.onnx',
  'public/models/mask-nose-coverage-linear-poc-v2.json',
  'public/reference/vendor_pass_demo_regions.json',
  'public/models/footwear-linear-classifier-v1.json',
  'public/models/footwear-linear-classifier-v2.json',
]

function sendJson(response, status, value) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(value))
}

async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxJsonBytes) throw new Error('樣本分析結果超過 20 MB 限制。')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

async function saveIndex(index) {
  const temporaryPath = `${indexPath}.tmp`
  await writeFile(temporaryPath, `${JSON.stringify({ ...index, updatedAt: new Date().toISOString() }, null, 2)}\n`)
  await rename(temporaryPath, indexPath)
}

async function getAssetFingerprint() {
  const hashes = {}
  for (const relativePath of fingerprintAssets) {
    try {
      hashes[relativePath] = createHash('sha256').update(await readFile(path.join(projectRoot, relativePath))).digest('hex')
    } catch {
      hashes[relativePath] = 'MISSING'
    }
  }
  return hashes
}

function batchPlugin(scanResult, assetFingerprint) {
  let completionResolve
  let fatalReject
  let settled = false
  const runStats = { queued: 0, processed: 0, analyzed: 0, failed: 0, skipped: 0 }
  const completion = new Promise((resolve, reject) => {
    completionResolve = (value) => { if (!settled) { settled = true; resolve(value) } }
    fatalReject = (error) => { if (!settled) { settled = true; reject(error) } }
  })
  return {
    name: 'cleanroom-local-samples-batch',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url || '/', 'http://127.0.0.1')
        try {
          if (url.pathname === '/__samples/start' && request.method === 'POST') {
            const { runtimeFingerprint } = await readJson(request)
            if (typeof runtimeFingerprint !== 'string' || !runtimeFingerprint) throw new Error('批次執行未提供模型版本指紋。')
            const fingerprint = createHash('sha256').update(runtimeFingerprint).update(JSON.stringify(assetFingerprint)).digest('hex')
            const index = JSON.parse(await readFile(indexPath, 'utf8'))
            const samples = index.samples.filter((sample) => needsSampleAnalysis(sample, fingerprint))
            runStats.queued = samples.length
            runStats.skipped = index.samples.filter((sample) => sample.fileStatus !== 'MISSING').length - samples.length
            sendJson(response, 200, { runtimeFingerprint: fingerprint, samples: samples.map(({ sampleId, fileName, relativePath, sha256, width, height }) => ({ sampleId, fileName, relativePath, sha256, width, height })) })
            return
          }
          if (url.pathname.startsWith('/__samples/image/') && request.method === 'GET') {
            const sampleId = decodeURIComponent(url.pathname.slice('/__samples/image/'.length))
            if (!/^[a-f0-9]{64}$/.test(sampleId)) { sendJson(response, 400, { error: '無效的樣本 ID。' }); return }
            const index = JSON.parse(await readFile(indexPath, 'utf8'))
            const sample = index.samples.find((entry) => entry.sampleId === sampleId && entry.fileStatus !== 'MISSING')
            if (!sample) { sendJson(response, 404, { error: '索引中找不到此樣本。' }); return }
            const filePath = path.resolve(sampleRoot, sample.relativePath)
            if (!filePath.startsWith(`${sampleRoot}${path.sep}`)) { sendJson(response, 400, { error: '樣本路徑超出外部樣本資料夾。' }); return }
            response.setHeader('content-type', ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif' })[path.extname(filePath).toLowerCase()] || 'application/octet-stream')
            response.setHeader('cache-control', 'no-store')
            createReadStream(filePath).on('error', () => { if (!response.headersSent) sendJson(response, 404, { error: '樣本檔案目前無法讀取。' }); else response.destroy() }).pipe(response)
            return
          }
          if (url.pathname === '/__samples/result' && request.method === 'POST') {
            const { sampleId, analysis } = await readJson(request)
            if (!/^[a-f0-9]{64}$/.test(sampleId || '') || !analysis || !['ANALYZED', 'ANALYSIS_FAILED'].includes(analysis.status)) throw new Error('分析結果格式無效。')
            const index = JSON.parse(await readFile(indexPath, 'utf8'))
            const sample = index.samples.find((entry) => entry.sampleId === sampleId)
            if (!sample) throw new Error('樣本已不在索引中，未保存結果。')
            sample.analysis = analysis
            await saveIndex(index)
            runStats.processed += 1
            runStats[analysis.status === 'ANALYZED' ? 'analyzed' : 'failed'] += 1
            sendJson(response, 200, { saved: true })
            return
          }
          if (url.pathname === '/__samples/done' && request.method === 'POST') {
            const index = JSON.parse(await readFile(indexPath, 'utf8'))
            const completionValue = {
              ...runStats,
              scan: scanResult,
              fullBodyPoseCompatible: index.samples.filter((sample) => sample.analysis?.fullBodyPoseCompatible === true).length,
              specializedAnalysisRequired: index.samples.filter((sample) => sample.analysis?.specializedAnalysisRequired === true).length,
              fullBodyPoseSamples: index.samples.filter((sample) => sample.analysis?.fullBodyPoseCompatible === true).map(({ relativePath }) => ({ relativePath })),
              poseUnavailableSamples: index.samples.filter((sample) => sample.analysis?.specializedAnalysisRequired === true).map(({ relativePath }) => ({ relativePath })),
              pending: index.samples.filter((sample) => sample.fileStatus !== 'MISSING' && sample.analysis?.status !== 'ANALYZED').length,
              indexPath,
            }
            completionResolve(completionValue)
            sendJson(response, 200, completionValue)
            return
          }
          if (url.pathname === '/__samples/fatal' && request.method === 'POST') {
            const { error } = await readJson(request)
            fatalReject(new Error(error || '瀏覽器批次分析失敗。'))
            sendJson(response, 200, { received: true })
            return
          }
          next()
        } catch (error) {
          sendJson(response, 500, { error: error.message || String(error) })
        }
      })
    },
    completion,
    fail: fatalReject,
  }
}

function findBrowser() {
  const candidates = [
    process.env.CLEANROOM_CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  ].filter(Boolean)
  return candidates.find((candidate) => candidate && existsSync(candidate))
}

async function runBatch() {
  const scan = await scanSamples(sampleRoot, includeDirectories)
  const plugin = batchPlugin(scan, await getAssetFingerprint())
  const vite = await createServer({
    configFile: path.join(projectRoot, 'vite.config.js'),
    plugins: [plugin],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    logLevel: 'error',
  })
  let browser
  const profile = await mkdtemp(path.join(os.tmpdir(), 'cleanroom-samples-chrome-'))
  try {
    await vite.listen()
    const address = vite.httpServer.address()
    const browserPath = findBrowser()
    if (!browserPath) throw new Error('找不到本機 Chrome／Edge。可設定 CLEANROOM_CHROME_PATH。')
    const browserUrl = `http://127.0.0.1:${address.port}/scripts/samples/batch.html`
    browser = spawn(browserPath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, `--app=${browserUrl}`], { stdio: 'ignore', windowsHide: true })
    browser.on('error', (error) => plugin.fail(error))
    browser.on('exit', (code) => plugin.fail(new Error(`批次瀏覽器提前結束（exit ${code}）。`)))
    let timeout
    const result = await Promise.race([
      plugin.completion,
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('批次分析逾時（10 分鐘）。已保存的個別結果仍保留。')), 10 * 60 * 1000) }),
    ]).finally(() => clearTimeout(timeout))
    return result
  } finally {
    if (browser?.pid) {
      if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      else browser.kill('SIGTERM')
    }
    await vite.close()
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try { await rm(profile, { recursive: true, force: true }); break }
      catch (error) {
        if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code) || attempt === 4) throw error
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)))
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = await runBatch()
    console.log(`掃描 ${result.scan.samples} 張，唯一 ${result.scan.unique} 張，重複 ${result.scan.duplicates} 個，讀取失敗 ${result.scan.failures} 個。`)
    console.log(`批次分析完成：本次分析 ${result.analyzed} 張、失敗 ${result.failed} 張、略過 ${result.skipped} 張；待分析 ${result.pending} 張。`)
    console.log(`樣本索引：${result.indexPath}`)
    for (const [category, count] of Object.entries(result.scan.categories)) console.log(`${category}: ${count} 張`)
    console.log(`可用完整人體 Pose 分析：${result.fullBodyPoseCompatible} 張；保留為局部／需專用分析：${result.specializedAnalysisRequired} 張。`)
    for (const sample of result.fullBodyPoseSamples) console.log(`可用現有分析：${sample.relativePath}`)
    for (const sample of result.poseUnavailableSamples) console.log(`需專用分析：${sample.relativePath}`)
    console.log('AI 分析不會更改 UNVERIFIED 或任何人工標籤；需至 /scripts/samples/review.html 人工審核。')
  } catch (error) {
    console.error(error.message || String(error))
    process.exitCode = 1
  }
}

export { runBatch }
