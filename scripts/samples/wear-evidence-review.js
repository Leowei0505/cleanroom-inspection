const cards = document.querySelector('#cards')
const message = document.querySelector('#message')
const filter = document.querySelector('#filter')
const folderFilter = document.querySelector('#folder')
const records = []
const fields = [
  ['personGroup_manual', '人物群組', 'text'], ['captureSession_manual', '拍攝場次', 'text'],
  ['garmentStyle_manual', '衣型', 'select', [['', '尚未確認'], ['ONE_PIECE', '連身式'], ['TWO_PIECE', '上下分開'], ['ROBE_ONLY', '只有長袍'], ['UNCERTAIN', '無法確認']]],
  ['maskPresence_manual', '口罩是否存在', 'select', [['', '尚未確認'], ['YES', '有'], ['NO', '沒有'], ['UNCERTAIN', '無法確認']]],
  ['maskCoversNose_manual', '口罩是否遮住鼻子', 'select', [['', '尚未確認'], ['YES', '有遮住'], ['NO', '沒有遮住'], ['UNCERTAIN', '無法確認']]],
  ['maskCoversMouth_manual', '口罩是否遮住嘴巴', 'select', [['', '尚未確認'], ['YES', '有遮住'], ['NO', '沒有遮住'], ['UNCERTAIN', '無法確認']]],
  ['closureApplicability_manual', '衣襟是否需要閉合', 'select', [['', '尚未確認'], ['REQUIRED', '需要閉合'], ['NOT_APPLICABLE', '照片可確認不適用'], ['UNCERTAIN', '無法確認']]],
  ['closureType_manual', '可見閉合方式', 'text'],
  ['closureClosed_manual', '衣襟／拉鍊狀態', 'select', [['', '尚未確認'], ['CLOSED', '已閉合'], ['OPEN', '未閉合'], ['UNCERTAIN', '無法確認']]],
]
const value = (row, key) => row[key] || ''

async function load() {
  message.textContent = '正在重新掃描目前存在的照片…'
  const scanResponse = await fetch('/api/rescan', { method: 'POST' })
  const scanResult = await scanResponse.json()
  if (!scanResponse.ok) throw new Error(scanResult.error || '重新掃描照片失敗')
  const response = await fetch('/api/samples')
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || '無法載入照片清單')
  records.splice(0, records.length, ...data.samples)
  message.textContent = `重新掃描完成：目前找到 ${scanResult.sampleCount} 張照片。`
  render()
}

function render() {
  const visible = records.filter((row) => (filter.value === 'ALL' || row.reviewStatus === filter.value)
    && (folderFilter.value === 'ALL' || row.folderLabel_context_only === folderFilter.value))
  const reviewed = records.filter((row) => row.reviewStatus === 'REVIEWED').length
  document.querySelector('#count').textContent = `顯示 ${visible.length} / ${records.length} 張`
  document.querySelector('#progress').textContent = `${reviewed} / ${records.length}`
  document.querySelector('#progress-bar').style.width = `${records.length ? reviewed / records.length * 100 : 0}%`
  cards.replaceChildren(...visible.map(makeCard))
}

function makeCard(row) {
  const article = document.createElement('article'); article.className = 'sample-card'
  const photo = document.createElement('div'); photo.className = 'photo-wrap'
  if (row.imageAvailable) { const img = document.createElement('img'); img.src = row.imageUrl; img.loading = 'lazy'; img.alt = `審核照片 ${row.relativePath}`; photo.append(img) }
  else { const missing = document.createElement('span'); missing.className = 'missing'; missing.textContent = '找不到原始照片'; photo.append(missing) }
  const body = document.createElement('div'); body.className = 'details'
  const head = document.createElement('div'); head.className = 'card-head'
  const title = document.createElement('div'); const h2 = document.createElement('h2'); h2.textContent = row.relativePath
  const meta = document.createElement('div'); meta.className = 'meta'; meta.textContent = `SHA-256 ${row.sha256.slice(0, 16)}… · 載入尺寸中`
  const img = photo.querySelector('img')
  if (img) img.addEventListener('load', () => { meta.textContent = `SHA-256 ${row.sha256.slice(0, 16)}… · ${img.naturalWidth} × ${img.naturalHeight}` }, { once: true })
  title.append(h2, meta)
  const tag = document.createElement('span'); tag.className = 'folder-tag context'; tag.textContent = `資料夾：${row.folderLabel_context_only || '未記錄'}（只作來源資訊）`
  head.append(title, tag); body.append(head)
  const grid = document.createElement('div'); grid.className = 'field-grid'; const controls = {}
  for (const [key, label, kind, options] of fields) {
    const wrap = document.createElement('label'); wrap.append(document.createTextNode(label))
    const control = kind === 'select' ? document.createElement('select') : document.createElement('input')
    if (kind === 'select') for (const [optionValue, optionLabel] of options) { const option = document.createElement('option'); option.value = optionValue; option.textContent = optionLabel; control.append(option) }
    else { control.type = 'text'; control.placeholder = key === 'personGroup_manual' ? '例如：person-01' : key === 'captureSession_manual' ? '例如：session-01' : '可留空' }
    control.value = value(row, key); controls[key] = control; wrap.append(control); grid.append(wrap)
  }
  body.append(grid)
  const notesLabel = document.createElement('label'); notesLabel.className = 'notes-label'; notesLabel.append(document.createTextNode('備註'))
  const notes = document.createElement('input'); notes.value = value(row, 'notes'); notes.placeholder = '不確定的原因或可見細節'; notesLabel.append(notes); body.append(notesLabel)
  const actions = document.createElement('div'); actions.className = 'card-actions'
  const save = document.createElement('button'); save.type = 'button'; save.textContent = '保存這張'
  const state = document.createElement('span'); state.className = 'save-state'; state.textContent = row.reviewStatus === 'REVIEWED' ? '已保存人工審核' : '尚未審核'
  save.disabled = !row.imageAvailable
  save.addEventListener('click', async () => {
    save.disabled = true; state.className = 'save-state'; state.textContent = '保存中…'
    try {
      const payload = Object.fromEntries(Object.entries(controls).map(([key, input]) => [key, input.value]))
      payload.notes = notes.value; payload.annotator = document.querySelector('#annotator').value.trim()
      if (!payload.annotator) throw new Error('請填寫審核者，才會保存為已審核。')
      payload.reviewStatus = 'REVIEWED'
      const response = await fetch(`/api/sample/${row.sourceId}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
      const result = await response.json(); if (!response.ok) throw new Error(result.error || '保存失敗')
      Object.assign(row, payload); state.className = 'save-state saved'; state.textContent = '已保存；人工標籤仍與 AI 預測分開。'
      render()
    } catch (error) { state.textContent = error.message; state.className = 'save-state' }
    finally { save.disabled = !row.imageAvailable }
  })
  actions.append(save, state); body.append(actions); article.append(photo, body); return article
}

filter.addEventListener('change', render); folderFilter.addEventListener('change', render)
load().catch((error) => { message.textContent = error.message })
