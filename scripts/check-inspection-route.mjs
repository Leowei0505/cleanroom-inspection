import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

// Point at a running Vite server. HTTPS may use a local development certificate.
const url = process.env.INSPECTION_URL || 'http://127.0.0.1:5173/inspection'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
})
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.locator('main.app-main .inspection-view').waitFor({ state: 'visible', timeout: 20000 })
  assert.deepEqual(errors, [], 'Inspection route raised an uncaught browser error')
  console.log('穿戴檢查頁已成功載入。')
} finally {
  await browser.close()
}
