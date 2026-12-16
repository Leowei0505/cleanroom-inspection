import { createServer } from 'vite'
import { spawn } from 'node:child_process'
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const home = os.homedir()
const manifest = JSON.parse(await readFile(path.join(home, 'Downloads/cleanroom-2026-12-15-labeled-split/manifest.json'), 'utf8'))
const captureDeck = process.argv.includes('--capture-deck')
const photos = captureDeck ? [...manifest.photos].sort((a,b) => a.timestamp.localeCompare(b.timestamp))
  : manifest.photos.filter(p => p.personCount === 1).sort((a, b) => Number(b.split === 'test') - Number(a.split === 'test'))
const output = path.join(home, 'Desktop/無塵一新版本', captureDeck ? '系統簡報分析素材' : '全域誤判率評估-v2')
await mkdir(output, { recursive: true })
const results = []
let finish
const completed = new Promise(resolve => { finish = resolve })
const client = `
import { detectPose } from '/src/services/ai/poseService.js'
import { detectPeople } from '/src/services/ai/personDetectionService.js'
import { validatePoseAnchor, filterPersonDetectionsForPose, createInspectionRoiSetFromPose } from '/src/services/ai/roiService.js'
import { validateInspectionPosture } from '/src/services/ai/cameraPositioningService.js'
import { runInspection } from '/src/services/inspectionService.js'
const request = async (url, options) => { const r = await fetch(url, options); if (!r.ok) throw Error(url + ' ' + r.status); return r.json() }
const post = (url, value) => request(url, { method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify(value) })
const photos = await request('/__eval/list')
for (let i = 0; i < photos.length; i++) {
  let bitmap, record = { index: i, items: {}, overall: 'UNKNOWN' }
  try {
    const response = await fetch('/__eval/image/' + i)
    if (!response.ok) throw Error('image ' + response.status)
    const file = new File([await response.blob()], photos[i].photo, {type: 'image/jpeg'})
    bitmap = await createImageBitmap(file)
    if (photos[i].capture) {
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width; canvas.height = bitmap.height
      document.body.replaceChildren(canvas)
      canvas.getContext('2d').drawImage(bitmap, 0, 0)
      record.capture = canvas.toDataURL('image/jpeg', .92).split(',')[1]
    }
    const [pose, people] = await Promise.all([detectPose(bitmap, { includeSegmentationMasks: true }), detectPeople(bitmap)])
    const anchor = pose.detected && validatePoseAnchor(pose.landmarks)
    const size = people.sourceSize || pose.sourceSize
    const boxes = anchor?.valid ? filterPersonDetectionsForPose(people.personDetections || [], pose.landmarks, size) : []
    const box = boxes.length === 1 ? { ...boxes[0], x: boxes[0].x / size.width, y: boxes[0].y / size.height, width: boxes[0].width / size.width, height: boxes[0].height / size.height } : null
    const validation = box && validatePoseAnchor(pose.landmarks, {personBox: box})
    const posture = validation?.valid && validateInspectionPosture(pose.landmarks)
    if (!pose.detected || !anchor?.valid || !people.available || !box || !validation?.valid || !posture?.valid) {
      record.reason = pose.reason || anchor?.reason || (!people.available ? 'person_model_unavailable' : !box ? 'person_count_or_alignment' : validation?.reason || posture?.reason || 'pose_unavailable')
      if (posture?.reason === 'arms_crossed') {
        record.items = { gloves: {status: 'NG', reason: 'pose_posture_rule'} }
        record.overall = 'NG'
      }
    } else {
      const roiSet = createInspectionRoiSetFromPose(pose.landmarks, pose.sourceSize, {personBox: box})
      const result = await runInspection(bitmap, roiSet, {sourceBlob: file, footwearHybrid: {landmarks: pose.landmarks, personMask: pose.personSegmentationMask, personBox: box}})
      record.items = Object.fromEntries(Object.entries(result.items).map(([k,v]) => [k, {status:v.status, reason:v.reason}]))
      record.regions = Object.fromEntries(Object.entries(result.regions).map(([k,v]) => [k, {
        status:v.status, score:v.score, method:v.method, reason:v.reason,
        garmentType:v.garmentType,
        reasonCode:v.analysisEvidence?.gloveClassifier?.reasonCode,
        wristEvidence:v.analysisEvidence?.gloveClassifier?.wristEvidence,
        palmFingerSkinRatio:v.analysisEvidence?.gloveClassifier?.palmFingerSkinRatio,
      }]))
      record.garmentType = result.items.suit.garmentType
      record.overall = result.overallStatus || result.status
    }
  } catch (error) { record.reason = String(error?.message || error) }
  finally { bitmap?.close() }
  await post('/__eval/result', record)
}
await post('/__eval/done', {})
`
const server = await createServer({
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0 },
  plugins: [{ name: 'full-inspection-evaluation', configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      const json = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)) }
      try {
        if (url.pathname === '/__eval') { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><script type="module" src="/__eval/client"></script>'); return }
        if (url.pathname === '/__eval/client') { res.setHeader('content-type', 'application/javascript'); res.end(client); return }
        if (url.pathname === '/__eval/list') { json(photos.map(({photo}) => ({photo,capture:captureDeck}))); return }
        if (url.pathname.startsWith('/__eval/image/')) {
          const p = photos[Number(url.pathname.split('/').at(-1))]
          if (!p || path.basename(p.photo) !== p.photo) throw Error('Invalid photo')
          res.setHeader('content-type', 'image/jpeg')
          res.end(await readFile(path.join(manifest.sourceImageFolder, p.photo))); return
        }
        if (url.pathname === '/__eval/result' && req.method === 'POST') {
          let body = ''; for await (const chunk of req) body += chunk
          const r = JSON.parse(body)
          if (r.capture) {
            await writeFile(path.join(output, photos[r.index].photo), Buffer.from(r.capture, 'base64'))
            delete r.capture
          }
          results.push({...r, photo: photos[r.index].photo, personCount:photos[r.index].personCount, timestamp:photos[r.index].timestamp, split: photos[r.index].split, labels: photos[r.index].manualLabels})
          await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2))
          console.log(`已評估 ${results.length}/${photos.length}`)
          json({ok:true}); return
        }
        if (url.pathname === '/__eval/done') { json({ok:true}); finish(); return }
      } catch (error) { res.statusCode = 500; json({error:String(error)}); return }
      next()
    })
  }}]
})
await server.listen()
const port = server.httpServer.address().port
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(existsSync)
if (!chrome) throw Error('Chrome not found')
const profile = await mkdtemp(path.join(os.tmpdir(), 'cleanroom-eval-'))
const child = spawn(chrome, ['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader', '--user-data-dir=' + profile, `http://127.0.0.1:${port}/__eval`], { windowsHide: true, stdio: 'ignore' })
try {
  await Promise.race([completed, new Promise((_, reject) => { child.on('error', reject); child.on('exit', code => reject(Error('Chrome exited ' + code))) })])
} finally {
  child.kill()
  await server.close()
  await rm(profile, {recursive:true, force:true, maxRetries:5, retryDelay:500}).catch(() => {})
}
