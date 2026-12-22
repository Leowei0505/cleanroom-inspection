import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const desktop = join(homedir(), 'Desktop')
const labels = JSON.parse(await readFile(
  join(desktop, 'cleanroom-training', 'v47', 'ppt-labels.json'), 'utf8'))
const target = labels.find(({ photo }) => photo === '20261202-142236.jpg')
if (!target) throw new Error('The PPT target photo is missing from the training manifest.')

const ngFolder = join(desktop, 'Test1022', 'Test1022', 'NG')
const samples = [
  {
    name: 'PPT target', path: target.path,
    expected: { 頭套: 'NG', 口罩: '合格', 無塵衣: '合格', 手套: 'NG', 鞋套: '合格' },
  },
  {
    name: 'confirmed black-cap PASS 1',
    path: join(ngFolder, 'dd6b32d5-8f85-4e0f-a86a-5e884a251abf.jpg'),
    expected: { 頭套: '合格' },
  },
  {
    name: 'confirmed black-cap PASS 2',
    path: join(ngFolder, 'fb405247-50ea-46ba-9e23-5e0b5cf8aaec.jpg'),
    expected: { 頭套: '合格' },
  },
]

const browser = await chromium.launch({ channel: 'msedge', headless: true })
const pageErrors = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('pageerror', error => pageErrors.push(String(error)))
  const baseUrl = process.env.VITE_TEST_URL || 'http://127.0.0.1:5198/'
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 })
  const outcomes = await page.evaluate(async encoded => {
    const { warmPrecisionV482, classifyPrecisionV482 } =
      await import('/src/services/ai/precisionV3Service.js')
    const { selectImage } = await import('/src/services/imageSourceService.js')
    const { detectPose } = await import('/src/services/ai/poseService.js')
    await warmPrecisionV482()

    const results = []
    for (const sample of encoded) {
      const started = performance.now()
      const bytes = Uint8Array.from(atob(sample.bytes), char => char.charCodeAt(0))
      const image = await selectImage(new File([bytes], `${sample.name}.jpg`, { type: 'image/jpeg' }))
      const pose = await detectPose(image.drawable)
      if (!pose.detected) {
        results.push({ name: sample.name, error: pose.error?.message || pose.reason || 'pose_failed' })
        continue
      }
      const prediction = await classifyPrecisionV482(image.drawable, pose.rawLandmarks, image.analysisSource)
      results.push({
        name: sample.name,
        expected: sample.expected,
        items: prediction.items,
        inferenceMs: prediction.ms,
        decodePoseAndClassificationMs: Math.round((performance.now() - started) * 10) / 10,
      })
    }
    return results
  }, await Promise.all(samples.map(async sample => ({
    ...sample,
    bytes: (await readFile(sample.path)).toString('base64'),
  }))))

  const passed = outcomes.every(result => !result.error &&
    Object.entries(result.expected).every(([item, expected]) => result.items[item] === expected))
  console.log(JSON.stringify({ outcomes, pageErrors, passed: passed && pageErrors.length === 0 }, null, 2))
  if (!passed || pageErrors.length) process.exitCode = 1
} finally {
  await browser.close()
}
