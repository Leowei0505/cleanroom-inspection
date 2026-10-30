const target = document.querySelector('#cases')
const summary = document.querySelector('#summary')
const labels = { YES: '有', NO: '沒有', UNCERTAIN: '無法確認' }
const statusNames = { PASS: 'PASS', NG: 'NG', UNKNOWN: 'UNKNOWN' }

function addText(parent, tag, text, className = '') { const el = document.createElement(tag); el.textContent = text; if (className) el.className = className; parent.append(el); return el }
function addDetectionOverlay(container, sample) {
  const stage = document.createElement('div'); stage.className = 'photo-stage'
  const image = document.createElement('img'); image.src = sample.imageUrl; image.alt = sample.relativePath; image.loading = 'lazy'; stage.append(image)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', `0 0 ${sample.imageWidth} ${sample.imageHeight}`)
  svg.setAttribute('preserveAspectRatio', 'none')
  const roi = sample.maskAnalysisRoi
  if (roi) {
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    rect.setAttribute('x', roi.x * sample.imageWidth); rect.setAttribute('y', roi.y * sample.imageHeight)
    rect.setAttribute('width', roi.width * sample.imageWidth); rect.setAttribute('height', roi.height * sample.imageHeight)
    rect.setAttribute('fill', 'none'); rect.setAttribute('stroke', '#27e0d1'); rect.setAttribute('stroke-width', String(Math.max(sample.imageWidth, sample.imageHeight) / 350)); rect.setAttribute('stroke-dasharray', '18 12')
    svg.append(rect)
  }
  for (const candidate of sample.manualRoiCorrection?.moveCandidates || []) {
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    rect.setAttribute('x', candidate.x * sample.imageWidth); rect.setAttribute('y', candidate.y * sample.imageHeight)
    rect.setAttribute('width', candidate.width * sample.imageWidth); rect.setAttribute('height', candidate.height * sample.imageHeight)
    rect.setAttribute('fill', 'none'); rect.setAttribute('stroke', candidateColor(candidate.shiftFraction)); rect.setAttribute('stroke-width', String(Math.max(sample.imageWidth, sample.imageHeight) / (candidate.shiftFraction === sample.manualRoiCorrection.selectedShiftFraction ? 260 : 450)))
    svg.append(rect)
  }
  for (const detection of sample.yoloMaskDetections) {
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    rect.setAttribute('x', detection.x); rect.setAttribute('y', detection.y); rect.setAttribute('width', detection.width); rect.setAttribute('height', detection.height)
    rect.setAttribute('fill', 'none'); rect.setAttribute('stroke', '#ffd43b'); rect.setAttribute('stroke-width', String(Math.max(sample.imageWidth, sample.imageHeight) / 450)); svg.append(rect)
  }
  svg.style.position = 'absolute'; svg.style.inset = '0'; svg.style.width = '100%'; svg.style.height = '100%'; svg.style.pointerEvents = 'none'
  stage.append(svg); container.append(stage)
}
function candidateColor(fraction) { return fraction <= 0.1 ? '#c97aff' : fraction <= 0.2 ? '#4c8dff' : '#74db8a' }
function drawZoom(canvas, sample) {
  const roi = sample.maskAnalysisRoi
  const image = new Image(); image.src = sample.imageUrl
  image.onload = () => {
    const w = sample.imageWidth, h = sample.imageHeight
    const padX = roi.width * 0.8, padY = roi.height * 0.75
    const left = Math.max(0, (roi.x - padX) * w), top = Math.max(0, (roi.y - padY) * h)
    const right = Math.min(w, (roi.x + roi.width + padX) * w), bottom = Math.min(h, (roi.y + roi.height + padY) * h)
    const cropW = right - left, cropH = bottom - top
    canvas.width = 900; canvas.height = Math.round(canvas.width * cropH / cropW)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, left, top, cropW, cropH, 0, 0, canvas.width, canvas.height)
    const scaleX = canvas.width / cropW, scaleY = canvas.height / cropH
    const draw = (box, color, dash = [], selected = false) => { ctx.strokeStyle = color; ctx.lineWidth = selected ? 9 : 5; ctx.setLineDash(dash); ctx.strokeRect(box.x * w * scaleX - left * scaleX, box.y * h * scaleY - top * scaleY, box.width * w * scaleX, box.height * h * scaleY) }
    draw(roi, '#27e0d1', [14, 9])
    for (const candidate of sample.manualRoiCorrection?.moveCandidates || []) draw(candidate, candidateColor(candidate.shiftFraction), [], candidate.shiftFraction === sample.manualRoiCorrection.selectedShiftFraction)
    ctx.setLineDash([])
  }
}
function makeCase(sample, index) {
  const card = document.createElement('article'); card.className = 'case'
  const photo = document.createElement('div'); photo.className = 'photo'; addDetectionOverlay(photo, sample)
  const details = document.createElement('div'); details.className = 'details'
  addText(details, 'h2', `${index + 1}. ${sample.relativePath}`)
  const result = document.createElement('div'); result.className = 'result'
  addText(result, 'span', `人工標籤：${sample.expected}`, `pill ${sample.expected === 'NG' ? 'false-pass' : 'false-ng'}`)
  addText(result, 'span', `舊模型：${statusNames[sample.prediction]}`, 'pill')
  addText(result, 'span', `Cosine ${sample.score?.toFixed(4) ?? '無'} / 門檻 ${sample.threshold ?? '無'}`, 'pill')
  addText(result, 'span', sample.expected === 'NG' ? '錯誤 PASS' : '錯誤 NG', 'pill')
  details.append(result)
  if (sample.manualRoiCorrection?.manualTarget === 'MOVE_UP') {
    addText(details, 'div', `已選校正目標：上移 ROI 高度的 ${Math.round(sample.manualRoiCorrection.selectedShiftFraction * 100)}%。青色虛線為原框；較粗的彩色框為你選定的目標。只作人工校正標註，不影響 AI 推論。`, 'manual-target')
    const zoom = document.createElement('canvas'); zoom.className = 'zoom-canvas'; zoom.setAttribute('aria-label', '口罩 ROI 上移候選框放大比較'); details.append(zoom); drawZoom(zoom, sample)
    const legend = document.createElement('div'); legend.className = 'candidate-legend'
    const selectedPct = Math.round(sample.manualRoiCorrection.selectedShiftFraction * 100)
    for (const [color, pct] of [['#27e0d1', null], ['#c97aff', 10], ['#4c8dff', 20], ['#74db8a', 30]]) { const item = document.createElement('span'); item.innerHTML = `<i style="background:${color}"></i>${pct === null ? '原框' : `上移 ${pct}%${pct === selectedPct ? '（已選）' : ''}`}`; legend.append(item) }
    details.append(legend)
  }
  const evidence = document.createElement('div'); evidence.className = 'evidence'
  for (const [label, key] of [['口罩存在', 'presence'], ['遮住鼻子', 'coversNose'], ['遮住嘴巴', 'coversMouth']]) { const row = document.createElement('div'); row.innerHTML = `<span>${label}：</span>`; row.append(document.createTextNode(labels[sample.manual[key]] || '未標')); evidence.append(row) }
  const detections = sample.yoloMaskDetections.length ? `${sample.yoloMaskDetections.length} 個 mask 框；最高信心 ${Math.max(...sample.yoloMaskDetections.map((d) => d.confidence)).toFixed(3)}` : `沒有 mask 框（${sample.yoloPpeStatus}）`
  const detRow = document.createElement('div'); detRow.style.gridColumn = '1 / -1'; detRow.innerHTML = '<span>YOLO：</span>'; detRow.append(document.createTextNode(detections)); evidence.append(detRow)
  details.append(evidence)
  const detText = sample.yoloMaskDetections.length
    ? `${sample.yoloMaskDetections.length} 個黃色 YOLO 口罩框`
    : '沒有黃色 YOLO 口罩框；目前只顯示青色 Analysis ROI'
  addText(details, 'p', `${detText}。模型方法：${sample.method || '未記錄'} · ${sample.model?.mobileNet || 'MobileNet 版本未記錄'}。Cosine 是特徵相似度，不是合格機率。`, 'note')
  card.append(photo, details); return card
}

fetch('/api/mask-errors').then(async (response) => {
  const data = await response.json(); if (!response.ok) throw new Error(data.error || '讀取判錯案例失敗')
  const counts = data.cases.reduce((result, sample) => { const key = sample.expected === 'NG' ? 'falsePass' : 'falseNg'; result[key] += 1; return result }, { falsePass: 0, falseNg: 0 })
  summary.textContent = `${data.cases.length} 張可比較錯判：${counts.falsePass} 張錯誤 PASS、${counts.falseNg} 張錯誤 NG`
  if (!data.cases.length) addText(target, 'p', '目前標註與已保存分析中沒有可比較的錯判案例。', 'empty')
  else target.replaceChildren(...data.cases.map(makeCase))
}).catch((error) => { summary.textContent = '載入失敗'; addText(target, 'p', error.message, 'empty') })
