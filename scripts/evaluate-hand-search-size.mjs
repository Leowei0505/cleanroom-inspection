import { chromium } from 'playwright-core'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const directory = process.argv[2]
if (!directory) throw Error('Usage: node scripts/evaluate-hand-search-size.mjs <photo-directory>')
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
      const { handSearchWindows, selectLocalHandDetection } = await import('/src/services/ai/poseGuidedYoloHandLocalizationService.js')
      const { detectYoloPpeModel } = await import('/src/services/ai/yoloPpeDetectionService.js')
      const model = await import('/src/services/ai/yolo11nHandLocalizationService.js')
      const img = new Image()
      img.src = 'data:image/jpeg;base64,' + image
      await img.decode()
      const pose = await detectPose(img)
      if (!pose.detected) return { error: pose.reason }
      const w = img.naturalWidth, h = img.naturalHeight
      const windows = handSearchWindows(pose.rawLandmarks, w, h)
      const out = {}
      for (const factor of [0.65, 0.45]) {
        const hands = []
        for (const original of windows) {
          const { center, span } = original
          const radius = Math.max(32, span * factor)
          const x = Math.max(0, Math.floor(center.x-radius)), y = Math.max(0, Math.floor(center.y-radius))
          const right = Math.min(w, Math.ceil(center.x+radius)), bottom = Math.min(h, Math.ceil(center.y+radius))
          const win = { ...original, x, y, width: right-x, height: bottom-y }
          if (win.width <= 0 || win.height <= 0) {
            hands.push({ id: win.id, best: { 0.03: false, 0.1: false, 0.2: false, 0.35: false }, maxConfidence: null })
            continue
          }
          const canvas = document.createElement('canvas')
          canvas.width = win.width; canvas.height = win.height
          canvas.getContext('2d').drawImage(img, x, y, win.width, win.height, 0, 0, win.width, win.height)
          const detection = await detectYoloPpeModel(canvas, {
            modelVersion: model.YOLO11N_HAND_LOCALIZER_VERSION, modelUrl: model.YOLO11N_HAND_LOCALIZER_URL,
            modelSha256: model.YOLO11N_HAND_LOCALIZER_SHA256, classNames: model.YOLO11N_HAND_LOCALIZER_CLASSES,
            targetClassId: 0, config: { ...model.YOLO11N_HAND_LOCALIZER_CONFIG, confidenceThreshold: 0.03 },
          })
          if (!detection.available) throw Error(detection.error || 'YOLO unavailable')
          // Apply the same geometric filter as production, while allowing
          // scores below 0.1 so the effect of lowering the threshold is visible.
          const candidates = detection.detections.filter(d => {
            const cx = d.x+d.width/2+x, cy = d.y+d.height/2+y
            return d.width >= span*.08 && d.height >= span*.08 && d.width <= span && d.height <= span &&
              d.x >= 0 && d.y >= 0 && d.x+d.width <= win.width+1 && d.y+d.height <= win.height+1 &&
              Math.hypot(cx-center.x, cy-center.y) <= span*.55
          })
          const best = Object.fromEntries([.03,.1,.2,.35].map(threshold => {
            const box = selectLocalHandDetection(candidates.filter(d => d.confidence >= threshold)
              .map(d => ({ ...d, confidence: Math.max(.1,d.confidence) })), win)
            return [threshold, Boolean(box)]
          }))
          hands.push({ id: win.id, best, maxConfidence: candidates.length ? Math.max(...candidates.map(d => d.confidence)) : null })
        }
        out[factor] = hands
      }
      return out
    }, image)
    rows.push({ file, ...result })
    if (rows.length % 20 === 0) console.log(`已完成 ${rows.length}/${files.length}`)
  }
} finally { await browser.close() }
const summary = {}
for (const factor of [.65,.45]) {
  summary[factor] = {}
  for (const threshold of [.03,.1,.2,.35]) {
    const counts = [0,0,0]
    for (const row of rows) if (row[factor]) counts[row[factor].filter(h => h.best[threshold]).length]++
    summary[factor][threshold] = { zero: counts[0], one: counts[1], two: counts[2] }
  }
}
const output = 'reports/hand-search-size-evaluation'
await mkdir(output, { recursive: true })
await writeFile(path.join(output, 'results.json'), JSON.stringify({ summary, rows,
  note: 'Coverage before cross-side overlap suppression. Scores below 0.03 are unavailable. Counts are not accuracy.' }, null, 2))
console.log(JSON.stringify(summary, null, 2))
