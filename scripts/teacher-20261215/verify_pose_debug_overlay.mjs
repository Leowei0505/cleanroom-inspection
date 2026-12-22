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
  const debugButtonStyle = await debugButton.evaluate(button => {
    const style = getComputedStyle(button)
    const rect = button.getBoundingClientRect()
    return { display: style.display, visibility: style.visibility, opacity: style.opacity, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }
  })
  await debugButton.evaluate(button => button.click())
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles(photoPath)
  await page.waitForSelector('.inspection-overlay-controls', { timeout: 30000 })
  await page.waitForSelector('.pose-overlay', { timeout: 30000 })

  const result = await page.evaluate(() => ({
    modes: [...document.querySelectorAll('.inspection-overlay-mode-button')].map(button => ({
      label: button.textContent.trim(),
      active: button.getAttribute('aria-pressed') === 'true',
    })),
    skeletonLines: document.querySelectorAll('.pose-overlay__skeleton line').length,
    landmarks: document.querySelectorAll('.pose-overlay__landmarks circle').length,
    guide: document.querySelector('.inspection-pose-overlay-guide')?.textContent.trim() || '',
  }))
  const passed = result.modes.some(mode => mode.label.includes('Pose 人體骨架') && mode.active)
    && result.skeletonLines > 0
    && result.landmarks > 0
    && pageErrors.length === 0
  console.log(JSON.stringify({ debugButtonStyle, result, pageErrors, passed }, null, 2))
  if (!passed) process.exitCode = 1
} finally {
  await browser.close()
}
