import { chromium } from 'playwright-core'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
const home = process.env.USERPROFILE
const root = path.join(home, 'Desktop', '無塵一新版本')
const lines = (await readFile(path.join(root, '原始PPT-20區裁切覆核', '五項原判核對', '逐張判讀.csv'), 'utf8')).replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1)
const records = lines.map(line => line.split(',')).filter(r => r.length >= 8)
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-webgl'] })
const page = await browser.newPage()
const results = []
try {
  await page.goto(process.env.BENCH_URL || 'http://localhost:5195/inspection')
  for (const row of records) {
    try {
      const bytes = await readFile(path.join(root, '原始照片', row[1]))
      const result = await page.evaluate(async data => {
        const { detectPose } = await import('/src/services/ai/poseService.js')
        const { classifyPrecisionV451 } = await import('/src/services/ai/precisionV3Service.js')
        const image = new Image()
        image.src = 'data:image/jpeg;base64,' + data
        await image.decode()
        const start = performance.now()
        const pose = await detectPose(image)
        if (!pose.detected) return { error: 'no_pose' }
        const result = await classifyPrecisionV451(image, pose.rawLandmarks)
        return { items: result.items, ms: Math.round(performance.now()-start) }
      }, bytes.toString('base64'))
      results.push({ id:row[0], file:row[1], truth:{'頭套':row[2],'口罩':row[3],'手套':row[4],'鞋套':row[5],'無塵衣':row[6]}, ...result })
    } catch (error) {
      results.push({id:row[0], file:row[1], error:String(error)})
    }
    if (results.length % 20 === 0) console.log('Completed', results.length)
  }
} finally {
  await browser.close()
  const out = process.argv[2] || path.join(home, 'Desktop', 'cleanroom-training', 'v45-public', 'browser-v451-results.json')
  await writeFile(out, JSON.stringify(results, null, 2))
}
for (const item of ['頭套','口罩','無塵衣','手套','鞋套']) {
  const valid = results.filter(r => r.truth?.[item] === '合格' || r.truth?.[item] === 'NG')
  const correct = valid.filter(r => r.items?.[item] === r.truth[item]).length
  console.log(item, correct, '/', valid.length)
}
const times = results.map(r=>r.ms).filter(Number.isFinite).sort((a,b)=>a-b)
console.log('ms median', times[Math.floor(times.length/2)], 'p95', times[Math.floor(times.length*.95)], 'errors', results.filter(r=>r.error).length)
