import { evaluateHeadwearEvidence } from '/headwear-decision.js'

const review = document.querySelector('#review')
const message = document.querySelector('#message')
const filter = document.querySelector('#filter')
const folderFilter = document.querySelector('#folder')
const records = []
let current = 0
let selected = ''

async function load() {
  message.textContent = '正在載入 Test1021 的照片…'
  const scanResponse = await fetch('/api/rescan', { method: 'POST' })
  const scanResult = await scanResponse.json()
  if (!scanResponse.ok) throw new Error(scanResult.error || '重新掃描照片失敗')
  const response = await fetch('/api/samples')
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || '無法載入照片清單')
  records.splice(0, records.length, ...data.samples.filter((row) => row.imageAvailable))
  message.textContent = `找到 ${scanResult.sampleCount} 張照片。`
  render()
}

function visibleRecords() {
  return records.filter((row) => (filter.value === 'ALL' || (filter.value === 'REVIEWED' ? row.headwearEvidenceReviewStatus === 'REVIEWED' : row.headwearEvidenceReviewStatus !== 'REVIEWED'))
    && (folderFilter.value === 'ALL' || row.folderLabel_context_only === folderFilter.value))
}

function render() {
  const visible = visibleRecords()
  const reviewed = records.filter((row) => row.headwearEvidenceReviewStatus === 'REVIEWED').length
  document.querySelector('#count').textContent = `第 ${visible.length ? current + 1 : 0} 張／${visible.length} 張`
  document.querySelector('#progress').textContent = `${reviewed} / ${records.length}`
  document.querySelector('#progress-bar').style.width = `${records.length ? reviewed / records.length * 100 : 0}%`
  if (!visible.length) {
    review.innerHTML = '<div class="empty"><strong>沒有待標記照片</strong><span>你可以切換「全部照片」查看或修改已保存標記。</span></div>'
    return
  }
  current = Math.min(current, visible.length - 1)
  const row = visible[current]
  selected = row.headwear_manual || ''
  const photo = document.createElement('div'); photo.className = 'photo'
  const image = document.createElement('img'); image.src = row.imageUrl; image.alt = row.relativePath
  const side = document.createElement('div'); side.className = 'side'
  const title = document.createElement('h2'); title.textContent = row.relativePath
  const meta = document.createElement('p'); meta.className = 'meta'; meta.textContent = row.relativePath
  image.onload = () => { meta.textContent = `${row.relativePath} · ${image.naturalWidth} × ${image.naturalHeight}` }
  photo.append(image)
  const folder = document.createElement('span'); folder.className = 'folder'; folder.textContent = `來源資料夾：${row.folderLabel_context_only}（僅供參考）`
  const evidenceTitle = document.createElement('div'); evidenceTitle.className = 'label-title'; evidenceTitle.textContent = '補充兩項辨識證據'
  const evidenceGrid = document.createElement('div'); evidenceGrid.className = 'evidence-grid'
  const headwearType = makeEvidenceSelect('頭套種類', [['', '尚未確認'], ['CLEANROOM_HEADWEAR', '無塵帽／頭罩'], ['ORDINARY_HAT', '一般帽'], ['NONE', '沒有戴帽'], ['UNCERTAIN', '看不清楚']], row.headwearType_manual || '')
  const hairExposure = makeEvidenceSelect('頭髮露出', [['', '尚未確認'], ['NONE', '沒有露髮'], ['SIDEBURNS_ONLY', '只有鬢角'], ['OTHER_HAIR', '鬢角以外頭髮露出'], ['UNCERTAIN', '看不清楚']], row.hairExposure_manual || '')
  evidenceGrid.append(headwearType.wrap, hairExposure.wrap)
  const ruleSuggestion = document.createElement('p'); ruleSuggestion.className = 'rule-suggestion'
  const updateSuggestion = () => { const decision = evaluateHeadwearEvidence({ headwearType: headwearType.input.value, hairExposure: hairExposure.input.value }); ruleSuggestion.textContent = `規則建議：${decision.status === 'PASS' ? '合格' : decision.status === 'NG' ? '不合格' : '無法判定'} · ${decision.reason}` }
  headwearType.input.addEventListener('change', updateSuggestion); hairExposure.input.addEventListener('change', updateSuggestion); updateSuggestion()
  const prompt = document.createElement('div'); prompt.className = 'label-title'; prompt.textContent = '這張照片的頭套是？'
  const choices = document.createElement('div'); choices.className = 'choices'
  const buttons = []
  for (const [value, label] of [['PASS', '合格'], ['NG', '不合格'], ['UNKNOWN', '看不清楚／不確定']]) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label
    button.classList.toggle('selected', selected === value)
    button.setAttribute('aria-pressed', String(selected === value))
    button.addEventListener('click', () => { selected = value; buttons.forEach((entry) => { const active = entry.dataset.value === selected; entry.classList.toggle('selected', active); entry.setAttribute('aria-pressed', String(active)) }); save.disabled = false; state.textContent = '選好了，按「保存標記」保存。'; state.className = 'state' })
    button.dataset.value = value; buttons.push(button); choices.append(button)
  }
  const state = document.createElement('div'); state.className = `state${row.headwearEvidenceReviewStatus === 'REVIEWED' ? ' saved' : ''}`; state.textContent = row.headwearEvidenceReviewStatus === 'REVIEWED' ? '兩項證據已保存' : '原本標記已保存；新證據待補'
  const save = document.createElement('button'); save.type = 'button'; save.textContent = '保存標記'; save.disabled = !selected
  save.addEventListener('click', async () => {
    save.disabled = true; state.className = 'state'; state.textContent = '保存中…'
    try {
      const payload = { headwear_manual: selected, headwearReviewStatus: 'REVIEWED', headwearAnnotator: document.querySelector('#annotator').value.trim() || '本人', headwearType_manual: headwearType.input.value, hairExposure_manual: hairExposure.input.value, headwearEvidenceReviewStatus: headwearType.input.value && hairExposure.input.value ? 'REVIEWED' : 'UNREVIEWED' }
      const response = await fetch(`/api/sample/${row.sourceId}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
      const result = await response.json(); if (!response.ok) throw new Error(result.error || '保存失敗')
      Object.assign(row, payload)
      state.className = 'state saved'; state.textContent = '已保存'
      render()
    } catch (error) { state.textContent = error.message; save.disabled = false }
  })
  const nav = document.createElement('div'); nav.className = 'nav'
  const previous = document.createElement('button'); previous.type = 'button'; previous.className = 'secondary'; previous.textContent = '上一張'; previous.disabled = current === 0; previous.addEventListener('click', () => { current -= 1; render() })
  const next = document.createElement('button'); next.type = 'button'; next.className = 'secondary'; next.textContent = '下一張'; next.disabled = current >= visible.length - 1; next.addEventListener('click', () => { current += 1; render() })
  nav.append(previous, next); side.append(title, meta, folder, evidenceTitle, evidenceGrid, ruleSuggestion, prompt, choices, state, save, nav); review.replaceChildren(photo, side)
}

function makeEvidenceSelect(label, options, value) {
  const wrap = document.createElement('label'); wrap.className = 'evidence-field'; wrap.append(document.createTextNode(label))
  const input = document.createElement('select')
  for (const [optionValue, optionLabel] of options) { const option = document.createElement('option'); option.value = optionValue; option.textContent = optionLabel; input.append(option) }
  input.value = value; wrap.append(input)
  return { wrap, input }
}

filter.addEventListener('change', () => { current = 0; render() })
folderFilter.addEventListener('change', () => { current = 0; render() })
load().catch((error) => { message.textContent = error.message })
