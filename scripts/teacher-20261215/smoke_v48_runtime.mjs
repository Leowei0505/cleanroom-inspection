import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const records = JSON.parse(await readFile(
  join(homedir(), 'Desktop', 'cleanroom-training', 'v47', 'ppt-labels.json'), 'utf8'))
const sample = records[0]
const encoded = (await readFile(sample.path)).toString('base64')
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage()
const pageErrors = []
page.on('pageerror', error => pageErrors.push(String(error)))

try {
  await page.goto('http://127.0.0.1:5197/', { waitUntil: 'domcontentloaded', timeout: 30000 })
  const result = await page.evaluate(async source => {
    const { warmPrecisionV48, classifyPrecisionV48 } =
      await import('/src/services/ai/precisionV3Service.js')
    const { selectImage } = await import('/src/services/imageSourceService.js')
    const { detectPose } = await import('/src/services/ai/poseService.js')
    const bytes = Uint8Array.from(atob(source), char => char.charCodeAt(0))
    await warmPrecisionV48()
    const image = await selectImage(new File([bytes], 'sample.jpg', { type: 'image/jpeg' }))
    const pose = await detectPose(image.drawable)
    const prediction = pose.detected
      ? await classifyPrecisionV48(image.drawable, pose.rawLandmarks, image.analysisSource)
      : null
    return {
      image: { width: image.width, height: image.height },
      poseDetected: pose.detected,
      poseReason: pose.reason || null,
      prediction: prediction ? {
        items: prediction.items,
        modelVersion: prediction.modelVersion,
        ms: prediction.ms,
      } : null,
    }
  }, encoded)
  console.log(JSON.stringify({ sample: sample.photo, result, pageErrors }, null, 2))
  if (!result.prediction || pageErrors.length) process.exitCode = 1
} finally {
  await browser.close()
}
