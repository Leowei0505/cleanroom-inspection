import { chromium } from 'playwright-core'
import { readdir, readFile, mkdir, writeFile, appendFile } from 'node:fs/promises'
import path from 'node:path'

const directory = process.argv[2]
if (!directory) throw Error('Usage: node scripts/compare-hand-localization-classification.mjs <photo-directory> [output-directory]')
const compareWindows = process.argv.includes('--windows')
const output = process.argv[3] || 'reports/pose-guided-hand-classification'
await mkdir(output, { recursive: true })
const log = path.join(output, 'rows.jsonl')
await writeFile(log, '')
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const page = await browser.newPage()
await page.goto(process.env.VITE_URL || 'http://127.0.0.1:5173/')
const files = (await readdir(directory)).filter(f => /\.jpe?g$/i.test(f)).sort()
const rows = []
try {
  for (const file of files) {
    const image = (await readFile(path.join(directory, file))).toString('base64')
    const row = await page.evaluate(async ({ image, compareWindows }) => {
      const { detectPose } = await import('/src/services/ai/poseService.js')
      const global = await import('/src/services/ai/yolo11nHandLocalizationService.js')
      const { detectPoseGuidedYoloHands } = await import('/src/services/ai/poseGuidedYoloHandLocalizationService.js')
      const { classifyPrecisionV482 } = await import('/src/services/ai/precisionV3Service.js')
      const img = new Image()
      img.src = 'data:image/jpeg;base64,' + image
      await img.decode()
      const pose = await detectPose(img)
      if (!pose.detected) return { error: pose.reason }
      const w = img.naturalWidth, h = img.naturalHeight
      const initial = { mainRois: ['leftHand','rightHand'].map(id => ({
        id, x: 0, y: 0, width: .01, height: .01, quality: { valid: true, qualityScore: 1 },
      })) }
      let baseline
      if (compareWindows) {
        baseline = await detectPoseGuidedYoloHands(img, pose.rawLandmarks, { radiusFactor: .65 })
      } else {
        const full = await global.detectYolo11nHands(img)
        const matched = global.replaceHandRoisWithYoloDetections(initial, full, pose.landmarks, { width: w, height: h })
        const boxes = Object.fromEntries(matched.roiSet.mainRois.filter(r => matched.directRoiIds.includes(r.id)).map(r =>
          [r.id, { x: r.x*w, y: r.y*h, width: r.width*w, height: r.height*h, confidence: r.quality.modelConfidence }]))
        baseline = { mode: 'global_yolo', available: full.available, boxes, sourceSize: { width: w, height: h },
          modelVersion: full.modelVersion, totalMs: full.totalMs }
      }
      const local = await detectPoseGuidedYoloHands(img, pose.rawLandmarks, { radiusFactor: .45 })
      const a = await classifyPrecisionV482(img, pose.rawLandmarks, img, { handDetectionPromise: Promise.resolve(baseline) })
      const b = await classifyPrecisionV482(img, pose.rawLandmarks, img, { handDetectionPromise: Promise.resolve(local) })
      return { globalGlove: a.items['手套'], localGlove: b.items['手套'], globalItems: a.items, localItems: b.items,
        globalClassifierMs: a.ms, localClassifierMs: b.ms, globalLocalizationMs: baseline.totalMs, localLocalizationMs: local.totalMs }
    }, { image, compareWindows })
    rows.push({ file, ...row })
    await appendFile(log, JSON.stringify(rows.at(-1)) + '\n')
    if (rows.length % 10 === 0) console.log(`已完成 ${rows.length}/${files.length}`)
  }
} finally { await browser.close() }
const valid = rows.filter(r => !r.error)
const summary = { comparison: compareWindows ? '1.3x versus 0.9x Pose-guided windows' : 'global versus 0.9x local', total: rows.length, classified: valid.length,
  sameGlove: valid.filter(r => r.globalGlove === r.localGlove).length,
  changedGlove: valid.filter(r => r.globalGlove !== r.localGlove).map(({file,globalGlove,localGlove}) => ({file,globalGlove,localGlove})),
  note: 'Agreement and changes only. No human ground-truth labels were supplied; changes cannot be called improvements.' }
await writeFile(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))
