import { chromium } from 'playwright-core'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const directory = process.argv[2]
const files = process.argv.slice(3)
if (!directory || !files.length) throw Error('Usage: node scripts/render-pose-hand-search-preview.mjs <directory> <photo.jpg> ...')
const output = process.env.POSE_PREVIEW_OUTPUT || 'reports/pose-guided-hand-validation/previews'
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const page = await browser.newPage()
await page.goto(process.env.VITE_URL || 'http://127.0.0.1:5197/')
try {
  for (const file of files) {
    const data = (await readFile(path.join(directory, file))).toString('base64')
    const png = await page.evaluate(async ({ data, file }) => {
      const { detectPose } = await import('/src/services/ai/poseService.js')
      const { handSearchWindows } = await import('/src/services/ai/poseGuidedYoloHandLocalizationService.js')
      const img = new Image()
      img.src = 'data:image/jpeg;base64,' + data
      await img.decode()
      const pose = await detectPose(img)
      if (!pose.detected) throw Error('Pose 無法定位：' + file)
      const w = img.naturalWidth, h = img.naturalHeight
      const windows = handSearchWindows(pose.rawLandmarks, w, h)
      const scale = Math.min(1000 / w, 740 / h)
      const pw = Math.round(w * scale), ph = Math.round(h * scale)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(760, pw + 48)
      canvas.height = ph + 150
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#111c22'; ctx.fillRect(0, 0, canvas.width, canvas.height)
      const ox = (canvas.width - pw) / 2, oy = 72
      ctx.fillStyle = '#f4f8fa'; ctx.font = 'bold 25px "Microsoft JhengHei", sans-serif'
      ctx.fillText('Pose 手部搜尋框　' + file, 24, 36)
      ctx.fillStyle = '#a9bdc7'; ctx.font = '15px "Microsoft JhengHei", sans-serif'
      ctx.fillText('實際 Pose 點位建立的搜尋範圍，尚未執行 YOLO', 24, 59)
      ctx.drawImage(img, ox, oy, pw, ph)
      const sx = pw / w, sy = ph / h
      const xy = i => ({ x: ox + pose.rawLandmarks[i].x * w * sx, y: oy + pose.rawLandmarks[i].y * h * sy })
      for (const win of windows) {
        const left = win.id === 'leftHand'
        const color = left ? '#00e6ff' : '#ffca43'
        const [shoulder, elbow, wrist] = left ? [11,13,15] : [12,14,16]
        const x = ox + win.x * sx, y = oy + win.y * sy, rw = win.width * sx, rh = win.height * sy
        ctx.fillStyle = left ? 'rgba(0,230,255,.10)' : 'rgba(255,202,67,.10)'
        ctx.fillRect(x, y, rw, rh)
        ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.setLineDash([10, 6]); ctx.strokeRect(x, y, rw, rh); ctx.setLineDash([])
        ctx.beginPath()
        for (const [n, i] of [shoulder, elbow, wrist].entries()) {
          const p = xy(i); if (n === 0) ctx.moveTo(p.x,p.y); else ctx.lineTo(p.x,p.y)
        }
        ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke()
        for (const i of [shoulder, elbow, wrist]) {
          const p = xy(i); ctx.beginPath(); ctx.arc(p.x,p.y,4.5,0,Math.PI*2)
          ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = '#17252b'; ctx.lineWidth = 1.5; ctx.stroke()
        }
        const label = left ? '左手搜尋' : '右手搜尋'
        ctx.font = 'bold 16px "Microsoft JhengHei", sans-serif'
        const tw = ctx.measureText(label).width + 14
        const tx = Math.max(ox, Math.min(ox + pw - tw, x)), ty = Math.max(oy, y - 24)
        ctx.fillStyle = '#14252b'; ctx.fillRect(tx,ty,tw,23)
        ctx.fillStyle = color; ctx.fillText(label,tx+7,ty+17)
      }
      const fy = oy + ph + 30
      ctx.font = '16px "Microsoft JhengHei", sans-serif'
      ctx.fillStyle = '#00e6ff'; ctx.fillText('■ 青色　人物左手',24,fy)
      ctx.fillStyle = '#ffca43'; ctx.fillText('■ 黃色　人物右手',240,fy)
      ctx.fillStyle = '#d4e1e6'; ctx.fillText('虛線＝YOLO 搜尋範圍　圓點＝肩／肘／腕 Pose 點位',24,fy+28)
      return canvas.toDataURL('image/png').split(',')[1]
    }, { data, file })
    await writeFile(path.join(output, file.replace(/\.jpe?g$/i, '-pose-search.png')), Buffer.from(png, 'base64'))
  }
} finally { await browser.close() }
