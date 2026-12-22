import { chromium } from 'playwright-core'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

// Run against the Vite dev server. Reference palm boxes are historical
// machine-generated regions and are not human ground truth.
const directory = process.argv[2]
if (!directory) throw Error('Usage: node scripts/validate-pose-guided-hands.mjs <photo-directory> [output-directory]')
const output = process.argv[3] || 'reports/pose-guided-hand-validation'
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const page = await browser.newPage()
await page.goto(process.env.VITE_URL || 'http://127.0.0.1:5173/')
const files = (await readdir(directory)).filter(f => /\.jpe?g$/i.test(f)).sort()
const rows = []
try {
  for (const file of files) {
    const image = (await readFile(path.join(directory, file))).toString('base64')
    let references = []
    try {
      const record = JSON.parse(await readFile(path.join(directory, file.replace(/\.jpe?g$/i, '.json')), 'utf8'))
      references = (record.whiteRegionChecks || []).filter(r => /^(LEFT|RIGHT)_PALM$/.test(r.part) &&
        [r.left, r.top, r.right, r.bottom].every(Number.isFinite))
    } catch { /* optional reference */ }
    const result = await page.evaluate(async ({ image, references }) => {
      const pose = await import('/src/services/ai/poseService.js')
      const local = await import('/src/services/ai/poseGuidedYoloHandLocalizationService.js')
      const global = await import('/src/services/ai/yolo11nHandLocalizationService.js')
      const img = new Image()
      img.src = 'data:image/jpeg;base64,' + image
      await img.decode()
      const p = await pose.detectPose(img)
      if (!p.detected) return { pose: false, error: p.reason }
      const w = img.naturalWidth, h = img.naturalHeight
      const initial = { mainRois: ['leftHand', 'rightHand'].map(id => ({
        id, x: 0, y: 0, width: 0.01, height: 0.01, quality: { valid: true, qualityScore: 1 },
      })) }
      const g = await global.detectYolo11nHands(img)
      const baseline = global.replaceHandRoisWithYoloDetections(initial, g, p.landmarks, { width: w, height: h })
      const l = await local.detectPoseGuidedYoloHands(img, p.rawLandmarks)
      const ids = ['leftHand', 'rightHand']
      const gBoxes = Object.fromEntries(baseline.roiSet.mainRois.filter(r => baseline.directRoiIds.includes(r.id))
        .map(r => [r.id, { x: r.x*w, y: r.y*h, width: r.width*w, height: r.height*h }]))
      function referenceHits(boxes) {
        return references.map(r => {
          const b = boxes[r.part === 'LEFT_PALM' ? 'leftHand' : 'rightHand']
          if (!b) return false
          const x = (b.x+b.width/2)/w, y = (b.y+b.height/2)/h
          // Palm centers and hand centers can differ; report as a proxy only.
          return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
        })
      }
      return { pose: true, globalSides: baseline.directRoiIds.length, localSides: Object.keys(l.boxes).length,
        globalMs: g.totalMs, localMs: l.totalMs, poseMs: p.inferenceMs,
        globalReferenceHits: referenceHits(gBoxes), localReferenceHits: referenceHits(l.boxes),
        localAvailable: l.available, globalAvailable: g.available, error: l.error || g.error }
    }, { image, references })
    rows.push({ file, ...result })
    if (rows.length % 20 === 0) process.stdout.write(`已完成 ${rows.length}/${files.length}\n`)
  }
} finally { await browser.close() }
const valid = rows.filter(r => r.pose)
const sum = (key) => valid.reduce((a, r) => a + (Number(r[key]) || 0), 0)
const summary = {
  total: rows.length, poseDetected: valid.length,
  global: [0, 1, 2].map(n => valid.filter(r => r.globalSides === n).length),
  local: [0, 1, 2].map(n => valid.filter(r => r.localSides === n).length),
  meanGlobalMs: sum('globalMs') / (valid.length || 1), meanLocalMs: sum('localMs') / (valid.length || 1),
  referenceCount: valid.reduce((a,r) => a + r.globalReferenceHits.length, 0),
  globalReferenceCenterHits: valid.reduce((a,r) => a + r.globalReferenceHits.filter(Boolean).length, 0),
  localReferenceCenterHits: valid.reduce((a,r) => a + r.localReferenceHits.filter(Boolean).length, 0),
  note: 'Counts are localization coverage, not accuracy. Historical palm regions are machine-generated, not ground truth. Times exclude Pose and classifier; first run may include initialization.',
}
await mkdir(output, { recursive: true })
await writeFile(path.join(output, 'results.json'), JSON.stringify({ summary, rows }, null, 2))
console.log(JSON.stringify(summary, null, 2))
