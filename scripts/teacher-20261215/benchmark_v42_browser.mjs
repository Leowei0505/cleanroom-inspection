import { chromium } from 'playwright-core'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'

const home = process.env.USERPROFILE || process.env.HOME
const root = path.join(home, 'Desktop', '無塵一新版本')
const labels = path.join(root, '原始PPT-20區裁切覆核', '五項原判核對', '逐張判讀.csv')
const photos = path.join(root, '原始照片')
const output = process.argv[2] || path.join(root, 'V4.1-原始PPT重裁確認', '訓練成果', 'v42-browser-full.csv')
const limit = Number(process.env.BENCH_LIMIT || 0)
const onlyPage = Number(process.env.BENCH_ONLY_PAGE || 0)
const cdpUrl = process.env.BENCH_CDP_URL
const url = process.env.BENCH_URL || (cdpUrl ? 'https://localhost/inspection' : 'http://localhost:5174/inspection')
const chrome = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

function csvCell(value) {
  const text = String(value ?? '')
  return '"' + text.replaceAll('"', '""') + '"'
}

const lines = (await readFile(labels, 'utf8')).replace(/^\uFEFF/, '').trim().split(/\r?\n/)
const filenames = lines.slice(1).map(line => line.match(/^\d+,([^,]+),/)?.[1]).filter(Boolean)
if (filenames.length !== 136) throw new Error(`Expected 136 PPT photos, got ${filenames.length}`)
const selected = onlyPage ? [filenames[onlyPage - 1]] : limit ? filenames.slice(0, limit) : filenames
for (const name of selected) if (!existsSync(path.join(photos, name))) throw new Error(`Missing photo ${name}`)

const browser = cdpUrl
  ? await chromium.connectOverCDP(cdpUrl)
  : await chromium.launch({ executablePath: chrome, headless: true, args: ['--enable-webgl', '--use-gl=angle'] })
const page = cdpUrl ? browser.contexts()[0].pages()[0] : await browser.newPage({ viewport: { width: 1500, height: 900 } })
if (!page) throw new Error('No Android WebView page is available over CDP')
const rows = []
if (process.env.BENCH_RESUME === '1' && existsSync(output)) {
  const previous = (await readFile(output, 'utf8')).replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1)
  for (const line of previous) {
    const cells = [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m => m[1].replaceAll('""', '"'))
    if (cells.length === 14) rows.push(cells)
  }
}
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.getByRole('button', { name: 'Debug' }).click()
  await page.getByRole('button', { name: 'V4 試用' }).click()
  const preloadStart = Date.now()
  await page.waitForFunction(() => !document.querySelector('input[type=file]')?.disabled, null, { timeout: 30000 })
  console.log(`V4 preload wait ${Date.now() - preloadStart}ms`)
  for (const [index, name] of selected.entries()) {
    if (index < rows.length) continue
    try {
      if (index) {
        const retake = page.getByRole('button', { name: '再檢查一張' })
        const retry = page.getByRole('button', { name: '重新拍攝', exact: true }).first()
        if (await retake.isVisible()) await retake.click()
        else if (await retry.isVisible()) await retry.click()
        else {
          await page.reload({ waitUntil: 'domcontentloaded' })
          await page.waitForFunction(() => !document.querySelector('input[type=file]')?.disabled, null, { timeout: 30000 })
        }
      }
      await page.locator('input[type=file]').setInputFiles(path.join(photos, name))
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.classifier-result small')].some(e => /完整判定 \d+ ms/.test(e.textContent)) ||
        [...document.querySelectorAll('button')].some(e => e.textContent.trim() === '重新拍攝'), null, { timeout: 12000 })
      if (await page.getByRole('button', { name: '重新拍攝', exact: true }).first().isVisible()) {
        const reason = (await page.locator('.pose-debug-reason').first().textContent().catch(() => ''))?.trim()
          || (await page.locator('.camera-state').first().textContent().catch(() => ''))?.trim()
          || (await page.locator('.decision-source-note').first().textContent().catch(() => ''))?.trim()
          || 'pose_failed'
        rows.push([onlyPage || index + 1, name, 'UNKNOWN', 'UNKNOWN', 'UNKNOWN', 'UNKNOWN', 'UNKNOWN', '', reason, '', '', '', '', ''])
        console.log(`${onlyPage || index + 1}/${filenames.length} ${name} POSE_FAILED ${reason}`)
        continue
      }
      const result = await page.evaluate(() => {
        const timing = [...document.querySelectorAll('.classifier-result small')].map(e => e.textContent).find(s => /完整判定 \d+ ms/.test(s)) || ''
        const items = [...document.querySelectorAll('.inspection-items li')].map(e =>
          e.classList.contains('inspection-item--passed') ? 'PASS' : e.classList.contains('inspection-item--failed') ? 'NG' : 'UNKNOWN')
        const section = [...document.querySelectorAll('.classifier-result')].find(e => e.querySelector('h3')?.textContent.includes('V4 試用判定證據'))
        const evidence = [...(section?.querySelectorAll('small') || [])].map(e => e.textContent)
        const margins = ['頭套', '口罩', '無塵衣', '手套', '鞋套'].map(name =>
          evidence.map(s => s.match(new RegExp(name + ' · mobile · 分數差 ([\\d.-]+)'))?.[1]).find(Boolean) || '')
        return { timing, items, margins }
      })
      const time = result.timing.match(/完整判定 (\d+) ms/)?.[1] || ''
      rows.push([onlyPage || index + 1, name, ...result.items, time, '', ...result.margins])
      console.log(`${index + 1}/${selected.length} ${name} ${result.items.join('/')} ${time}ms`)
    } catch (error) {
      rows.push([onlyPage || index + 1, name, '', '', '', '', '', '', String(error.message).split('\n')[0], '', '', '', '', ''])
      console.log(`${index + 1}/${selected.length} ${name} ERROR ${error.message.split('\n')[0]}`)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => !document.querySelector('input[type=file]')?.disabled, null, { timeout: 30000 })
    }
  }
} finally {
  await browser.close()
  await mkdir(path.dirname(output), { recursive: true })
  const header = ['頁碼', '照片', '頭套', '口罩', '無塵衣', '手套', '鞋套', '完整判定ms', '錯誤', '頭套分數差', '口罩分數差', '無塵衣分數差', '手套分數差', '鞋套分數差']
  await writeFile(output, '\uFEFF' + [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n', 'utf8')
  console.log(`Saved ${rows.length} rows to ${output}`)
}
