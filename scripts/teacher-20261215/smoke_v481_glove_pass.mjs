import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const pptLabels = JSON.parse(await readFile(
  join(homedir(), 'Desktop', 'cleanroom-training', 'v47', 'ppt-labels.json'), 'utf8'))
const target = pptLabels.find(({ photo }) => photo === '20261202-142236.jpg')
if (!target) throw new Error('The user-confirmed PASS photo is missing from the V4.7 label manifest.')
const samples = [
  { name: target.photo, expectedGloves: '合格', path: target.path },
  { name: '55eeecdf-c5dc-42b6-8efd-4eb501b5c2b0.jpg', expectedGloves: 'NG',
    path: join(homedir(), 'Desktop', 'Test1022', 'Test1022', 'NG', '55eeecdf-c5dc-42b6-8efd-4eb501b5c2b0.jpg') },
  { name: '97f2ddba-2b5e-4893-bc5a-6269b94287f7.jpg', expectedGloves: 'NG',
    path: join(homedir(), 'Desktop', 'Test1022', 'Test1022', 'NG', '97f2ddba-2b5e-4893-bc5a-6269b94287f7.jpg') },
]

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true })
const pageErrors = []
page.on('pageerror', error => pageErrors.push(String(error)))

try {
  await page.goto('http://127.0.0.1:5197/', { waitUntil: 'domcontentloaded', timeout: 30000 })
  const outcomes = await page.evaluate(async encodedSamples => {
    const { warmPrecisionV481, classifyPrecisionV481 } =
      await import('/src/services/ai/precisionV3Service.js')
    const { selectImage } = await import('/src/services/imageSourceService.js')
    const { detectPose } = await import('/src/services/ai/poseService.js')
    await warmPrecisionV481()
    const results = []
    for (const sample of encodedSamples) {
      const bytes = Uint8Array.from(atob(sample.bytes), char => char.charCodeAt(0))
      const image = await selectImage(new File([bytes], sample.name, { type: 'image/jpeg' }))
      const pose = await detectPose(image.drawable)
      if (!pose.detected) {
        results.push({ name: sample.name, error: pose.error?.message || pose.reason || 'pose_failed' })
        continue
      }
      const prediction = await classifyPrecisionV481(image.drawable, pose.rawLandmarks, image.analysisSource)
      results.push({
        name: sample.name,
        expectedGloves: sample.expectedGloves,
        gloves: prediction.items['手套'],
        allItems: prediction.items,
        scoreMargin: prediction.evidence['手套']?.margin,
        threshold: prediction.evidence['手套']?.threshold,
        latencyMs: prediction.ms,
      })
    }
    return results
  }, await Promise.all(samples.map(async sample => ({
    ...sample,
    bytes: (await readFile(sample.path)).toString('base64'),
  }))))
  const okay = outcomes.every(result => !result.error && result.gloves === result.expectedGloves)
  console.log(JSON.stringify({ outcomes, pageErrors, passed: okay && pageErrors.length === 0 }, null, 2))
  if (!okay || pageErrors.length) process.exitCode = 1
} finally {
  await browser.close()
}
