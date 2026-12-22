import { chromium } from 'playwright-core'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const directory = process.argv[2]
if (!directory) throw Error('Usage: node scripts/compare-deduplicated-hand-windows.mjs <photo-directory>')
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const page = await browser.newPage()
await page.goto(process.env.VITE_URL || 'http://127.0.0.1:5197/')
const files = (await readdir(directory)).filter(f => /\.jpe?g$/i.test(f)).sort()
const rows = []
try {
  for (const file of files) {
    const image = (await readFile(path.join(directory, file))).toString('base64')
    const result = await page.evaluate(async image => {
      const { detectPose } = await import('/src/services/ai/poseService.js')
      const { detectPoseGuidedYoloHands } = await import('/src/services/ai/poseGuidedYoloHandLocalizationService.js')
      const img = new Image(); img.src = 'data:image/jpeg;base64,' + image; await img.decode()
      const pose = await detectPose(img)
      if (!pose.detected) return { error: pose.reason }
      const original = await detectPoseGuidedYoloHands(img, pose.rawLandmarks, { radiusFactor: .65 })
      const smaller = await detectPoseGuidedYoloHands(img, pose.rawLandmarks, { radiusFactor: .45 })
      if (!original.available || !smaller.available) return { error: original.error || smaller.error || 'YOLO unavailable' }
      return { original: Object.keys(original.boxes), smaller: Object.keys(smaller.boxes) }
    }, image)
    rows.push({ file, ...result })
    if (rows.length % 20 === 0) console.log(`已完成 ${rows.length}/${files.length}`)
  }
} finally { await browser.close() }
const valid = rows.filter(r => !r.error)
const counts = key => [0,1,2].map(n => valid.filter(r => r[key].length === n).length)
const summary = { total: rows.length, valid: valid.length, original: counts('original'), smaller: counts('smaller'),
  gainedDouble: valid.filter(r => r.original.length < 2 && r.smaller.length === 2).map(r => r.file),
  lostDouble: valid.filter(r => r.original.length === 2 && r.smaller.length < 2).map(r => r.file),
  note: 'Actual production association and cross-side IoU suppression at confidence 0.10. Usable means accepted by geometry and deduplication, not human-verified correctness.' }
const output = 'reports/hand-search-size-evaluation'
await mkdir(output, { recursive: true })
await writeFile(path.join(output, 'deduplicated-results.json'), JSON.stringify({ summary, rows }, null, 2))
console.log(JSON.stringify({ ...summary, gainedDouble: summary.gainedDouble.length, lostDouble: summary.lostDouble.length }, null, 2))
