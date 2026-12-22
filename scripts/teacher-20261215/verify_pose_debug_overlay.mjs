import { chromium } from 'playwright-core'

const photoPath = process.env.POSE_OVERLAY_TEST_PHOTO
  || 'C:/Users/user/Desktop/2026-12-15/2026-12-15 服裝儀容原始檔案/20261202-142236.jpg'
const baseUrl = process.env.VITE_TEST_URL || 'http://127.0.0.1:5198/inspection'
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const pageErrors = []

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.on('pageerror', error => pageErrors.push(String(error)))
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 })
  const debugButton = page.locator('.inspection-view-mode button').nth(1)
  await debugButton.evaluate(button => button.click())
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles(photoPath)
  await page.waitForSelector('.inspection-overlay-controls', { timeout: 30000 })
  await page.waitForSelector('.pose-overlay', { timeout: 30000 })
  const overlay = await page.evaluate(() => ({
    modes: [...document.querySelectorAll('.inspection-overlay-mode-button')].map(button => ({
      label: button.textContent.trim(),
      active: button.getAttribute('aria-pressed') === 'true',
    })),
    skeletonLines: document.querySelectorAll('.pose-overlay__skeleton line').length,
    landmarks: document.querySelectorAll('.pose-overlay__landmarks circle').length,
    guide: document.querySelector('.inspection-pose-overlay-guide')?.textContent.trim() || '',
  }))
  const confirmButton = page.locator('.inspection-actions .action-button--primary').filter({ hasText: '確認結果' })
  await confirmButton.waitFor({ state: 'attached', timeout: 60000 })
  await confirmButton.evaluate(button => button.click())
  await page.waitForTimeout(1000)

  const saveCheck = await page.evaluate(() => ({
    saveError: document.querySelector('.inspection-save-error')?.textContent.trim() || '',
    dynamicImportError: document.body.innerText.includes('Failed to fetch dynamically imported module'),
  }))
  const passed = overlay.modes.some(mode => mode.label.includes('Pose 人體骨架') && mode.active)
    && overlay.skeletonLines > 0
    && overlay.landmarks > 0
    && !saveCheck.dynamicImportError
    && !saveCheck.saveError.includes('Failed to fetch')
    && pageErrors.length === 0
  console.log(JSON.stringify({ overlay, saveCheck, pageErrors, passed }, null, 2))
  if (!passed) process.exitCode = 1
} finally {
  await browser.close()
}
