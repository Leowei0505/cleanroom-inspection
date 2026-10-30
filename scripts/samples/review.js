import { BASIC_EQUIPMENT_STATES, WEAR_CORRECTNESS_TAGS } from './review-guidance.js'

const list = document.querySelector('#samples')
const message = document.querySelector('#message')
const count = document.querySelector('#count')
const categoryFilter = document.querySelector('#category')
const focusFilter = document.querySelector('#focus')
const search = document.querySelector('#search')
const selectedCount = document.querySelector('#selection-count')
const batchButtons = ['accept-selected', 'reject-selected', 'clear-selected'].map((id) => document.querySelector(`#${id}`))
const labelOptions = ['UNVERIFIED', 'CONFIRMED_PASS', 'CONFIRMED_NG', 'PROXY_PASS']
const itemNames = { hood: '無塵帽／頭罩', mask: '口罩', suit: '無塵衣', gloves: '手套', shoes: '無塵鞋' }
const categoryNames = { clothes: 'clothes', gloves: 'Gloves', hat: 'hat', mask: 'mask', shoes: 'shoes' }
const basicNames = {
  PRESENT: '裝備存在', ABSENT: '裝備不存在', UNABLE_TO_CONFIRM: '無法確認',
  PRODUCT_DISPLAY_NO_WEAR_JUDGMENT: '商品展示，無法判定實際穿戴',
}
const wearNames = {
  CORRECT_WEAR_CANDIDATE: '正確穿戴候選', EXPOSED_SKIN_VISIBLE: '明顯露膚', HAIR_EXPOSED: '頭髮外露',
  UNAPPROVED_HEADWEAR_TYPE: '非無塵帽／頭罩類型',
  MASK_MISSING_OR_UNCOVERED: '口罩缺失或未遮蓋口鼻', NON_MANUFACTURER_SPECIFIED_TYPE: '裝備不符合原廠指定型態',
  UNABLE_TO_CONFIRM: '無法確認', WEARING_PROCESS_FINAL_STATE_UNKNOWN: '穿戴過程中，無法判定最終狀態',
}
const selection = new Set()
let samples = []

categoryFilter.addEventListener('change', render)
focusFilter.addEventListener('change', render)
search.addEventListener('input', render)
document.querySelector('#select-visible').addEventListener('click', () => {
  for (const sample of getVisibleSamples()) if (sample.reviewSuggestion && (sample.humanReview?.status || 'UNREVIEWED') === 'UNREVIEWED') selection.add(sample.sampleId)
  updateSelectionButtons()
  render()
})
document.querySelector('#clear-selected').addEventListener('click', () => { selection.clear(); render() })
document.querySelector('#accept-selected').addEventListener('click', () => applyBatch('ACCEPTED'))
document.querySelector('#reject-selected').addEventListener('click', () => applyBatch('REJECTED'))
void loadSamples()

async function loadSamples() {
  try {
    const response = await fetch('/__review/index')
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
    samples = data.samples
    render()
    message.textContent = `索引 ${data.sampleCount} 筆。Codex 影像建議已自動載入；人工接受是可選的確認步驟。建議不代表模型能力或訓練授權。`
  } catch (error) {
    count.textContent = '索引無法載入'
    message.textContent = `載入失敗：${error.message}`
  }
}

function getVisibleSamples() {
  const category = categoryFilter.value
  const query = search.value.trim().toLowerCase()
  return samples.filter((sample) => (category === 'all' || sample.equipmentCategory === category)
    && matchesFocus(sample)
    && (!query || `${sample.relativePath} ${sample.equipmentCategory}`.toLowerCase().includes(query)))
}

function matchesFocus(sample) {
  const review = sample.codexVisualReview
  switch (focusFilter.value) {
    case 'suit': return Boolean(review?.basicSuitCandidate)
    case 'headwear': return Boolean(review?.equipment?.hood)
    case 'defects': return Boolean(review?.visibleDefects.length)
    case 'questions': return Boolean(review?.primaryNeedsConfirmation || review?.detailQuestions.length || !review)
    case 'products': return review?.candidateDecision === 'APPEARANCE_REFERENCE_ONLY'
    case 'unsupported': return sample.modelSupport?.status === 'NOT_SUPPORTED'
    default: return true
  }
}

function render() {
  const visible = getVisibleSamples()
  list.replaceChildren(...visible.map(createCard))
  const pending = samples.filter((sample) => (sample.humanReview?.status || 'UNREVIEWED') === 'UNREVIEWED').length
  const reviewed = samples.filter((sample) => sample.codexVisualReview).length
  const suits = samples.filter((sample) => sample.codexVisualReview?.basicSuitCandidate).length
  count.textContent = `顯示 ${visible.length} / ${samples.length} 個唯一樣本 · Codex 已提出 ${reviewed} 筆影像建議 · 無塵衣正例 ${suits} · 未人工確認 ${pending}`
  updateSelectionButtons()
}

function updateSelectionButtons() {
  selectedCount.textContent = `已選 ${selection.size} 筆`
  for (const button of batchButtons) button.disabled = selection.size === 0
}

function emptyReview() {
  return { status: 'UNREVIEWED', basicEquipment: {}, wearCorrectness: {}, notes: '' }
}

function createCard(sample) {
  const suggestion = sample.reviewSuggestion
  const review = sample.humanReview || emptyReview()
  const card = document.createElement('article')
  card.className = 'card'

  const photo = document.createElement('div')
  photo.className = 'photo'
  const image = document.createElement('img')
  image.alt = sample.relativePath
  image.loading = 'lazy'
  const photoMessage = document.createElement('p')
  photoMessage.className = 'photo-message'
  photo.append(image, photoMessage)
  if (sample.previewAvailable) {
    image.src = `/__review/image/${encodeURIComponent(sample.sampleId)}`
    image.addEventListener('load', () => drawRois(photo, sample.analysis?.roiSet, image), { once: true })
    image.addEventListener('error', () => { image.hidden = true; photoMessage.textContent = '原圖載入失敗；此筆其他資料仍可審核。' }, { once: true })
  } else {
    image.hidden = true
    photoMessage.textContent = '原圖遺失或路徑不在允許範圍；此筆其他資料仍可審核。'
  }
  card.append(photo)

  const fields = document.createElement('div')
  fields.className = 'fields'
  card.append(fields)
  const selectSample = document.createElement('input')
  selectSample.type = 'checkbox'
  selectSample.checked = selection.has(sample.sampleId)
  selectSample.setAttribute('aria-label', `選取 ${sample.fileName} 作批次審核`)
  selectSample.addEventListener('change', () => {
    if (selectSample.checked) selection.add(sample.sampleId)
    else selection.delete(sample.sampleId)
    updateSelectionButtons()
  })
  const selectLabel = document.createElement('label')
  selectLabel.className = 'select-sample wide'
  selectLabel.append(selectSample, document.createTextNode(` ${categoryNames[sample.equipmentCategory] || sample.equipmentCategory} · ${sample.relativePath} · ID ${sample.sampleId}`))
  fields.append(selectLabel)

  const original = document.createElement('a')
  original.className = 'wide'
  original.textContent = '開啟完整原圖（無 ROI 疊圖）'
  original.href = `/__review/image/${encodeURIComponent(sample.sampleId)}`
  original.target = '_blank'
  original.rel = 'noopener'
  fields.append(original)
  addVisualReview(fields, sample.codexVisualReview)
  addAnalysis(fields, sample.analysis, sample.modelSupport)
  addSuggestion(fields, sample, suggestion, review)
  addHumanReviewControls(fields, sample, review, suggestion)
  const sourceInputs = addSourceFields(fields, sample)
  const rights = addSelect(fields, '訓練使用權', Object.entries({ UNKNOWN: 'UNKNOWN（未確認，不可匯出）', ALLOWED: 'ALLOWED（人工確認授權）', NOT_ALLOWED: 'NOT_ALLOWED' }), sample.trainingUseRights || 'UNKNOWN')
  const dataSplit = addSelect(fields, '資料切分', ['UNASSIGNED', 'TRAIN', 'VALIDATION', 'TEST', 'EXCLUDED'].map((value) => [value, value]), sample.dataSplit || 'UNASSIGNED')
  const legacy = document.createElement('details')
  legacy.className = 'legacy-fields wide'
  const legacySummary = document.createElement('summary')
  legacySummary.textContent = `既有訓練標籤（目前 ${sample.labelEvidence || 'UNVERIFIED'}；不隨建議更動）`
  legacy.append(legacySummary)
  const legacyFields = document.createElement('div')
  legacyFields.className = 'legacy-grid'
  const labelEvidence = addSelect(legacyFields, '既有總覽標籤', labelOptions.map((value) => [value, value]), sample.labelEvidence || 'UNVERIFIED')
  const itemLabels = Object.fromEntries(Object.entries(itemNames).map(([key, name]) => [key,
    addSelect(legacyFields, `${name}既有標籤`, labelOptions.map((value) => [value, value]), sample.itemLabels?.[key] || 'UNVERIFIED'),
  ]))
  legacy.append(legacyFields)
  fields.append(legacy)
  const legacySave = document.createElement('button')
  legacySave.className = 'secondary wide'
  legacySave.textContent = '保存既有訓練標籤、來源及權利'
  legacySave.addEventListener('click', async () => {
    legacySave.disabled = true
    try {
      const result = await saveSample(sample.sampleId, {
        labelEvidence: labelEvidence.value,
        itemLabels: Object.fromEntries(Object.entries(itemLabels).map(([key, input]) => [key, input.value])),
        source: collectSource(sourceInputs), trainingUseRights: rights.value, dataSplit: dataSplit.value,
      })
      Object.assign(sample, result.sample)
      message.textContent = `已保存 ${sample.fileName}。`
      render()
    } catch (error) { message.textContent = `保存失敗（${sample.fileName}）：${error.message}` }
    finally { legacySave.disabled = false }
  })
  fields.append(legacySave)
  return card
}

function addSuggestion(container, sample, suggestion, review) {
  const panel = document.createElement('section')
  panel.className = `suggestion wide priority-${suggestion?.priority || 'REVIEW'}`
  const heading = document.createElement('strong')
  heading.textContent = `建議：${suggestion?.groupLabel || '需人工逐項確認'} · ${reviewStatus(review.status)}`
  const reason = document.createElement('p')
  reason.textContent = suggestion?.reason || '這張影像尚未經 Codex 目視審核；不依檔名自動套用別張圖片的結論。'
  const proposed = document.createElement('p')
  proposed.textContent = `第一層：${describeBasic(suggestion?.basicEquipment)}　第二層：${describeWear(suggestion?.wearCorrectness)}`
  const source = document.createElement('p')
  source.textContent = `來源建議：${suggestion?.sourceSuggestion || '未提供'}。${suggestion?.sourceReason || '請人工填寫來源。'} 使用權：${sample.trainingUseRights || 'UNKNOWN'}。`
  const buttons = document.createElement('div')
  buttons.className = 'suggestion-actions'
  const selectGroup = document.createElement('button')
  selectGroup.className = 'secondary'
  selectGroup.textContent = '選取同建議群組'
  selectGroup.disabled = !suggestion
  selectGroup.addEventListener('click', () => {
    for (const item of samples) if (item.reviewSuggestion?.groupId === suggestion?.groupId && (item.humanReview?.status || 'UNREVIEWED') === 'UNREVIEWED') selection.add(item.sampleId)
    render()
  })
  const accept = document.createElement('button')
  accept.textContent = '接受建議'
  accept.disabled = !suggestion
  accept.addEventListener('click', () => acceptSamples([sample]))
  const reject = document.createElement('button')
  reject.className = 'danger'
  reject.textContent = '拒絕建議'
  reject.addEventListener('click', () => rejectSamples([sample]))
  buttons.append(selectGroup, accept, reject)
  panel.append(heading, reason, proposed, source, buttons)
  container.append(panel)
}

function addHumanReviewControls(container, sample, review, suggestion) {
  const wrapper = document.createElement('details')
  wrapper.className = 'wide'
  const toggle = document.createElement('summary')
  toggle.textContent = '修改人工雙層標註（不需逐張輸入，可直接接受建議）'
  wrapper.append(toggle)
  const panel = document.createElement('section')
  panel.className = 'human-review wide'
  const title = document.createElement('strong')
  title.textContent = '第一層：基本裝備辨識'
  panel.append(title)
  const basicControls = {}
  const draft = review.status === 'UNREVIEWED' ? suggestion : review
  for (const item of Object.keys(itemNames)) {
    basicControls[item] = addSelect(panel, itemNames[item], [['', '尚未標註'], ...BASIC_EQUIPMENT_STATES.map((value) => [value, basicNames[value]])], draft?.basicEquipment?.[item] || '')
  }
  const wearTitle = document.createElement('strong')
  wearTitle.className = 'wide subsection-title'
  wearTitle.textContent = '第二層：穿戴正確性（可複選）'
  panel.append(wearTitle)
  const wearControls = {}
  for (const item of Object.keys(itemNames)) {
    const detail = document.createElement('details')
    detail.className = 'wear-item'
    const summary = document.createElement('summary')
    const current = draft?.wearCorrectness?.[item] || []
    summary.textContent = `${itemNames[item]}：${current.length ? current.map((tag) => wearNames[tag] || tag).join('、') : '未標註'}${suggestion?.wearCorrectness?.[item] ? '（有建議）' : ''}`
    detail.append(summary)
    wearControls[item] = []
    for (const value of WEAR_CORRECTNESS_TAGS) {
      const label = document.createElement('label')
      label.className = 'tag-option'
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.value = value
      checkbox.checked = current.includes(value)
      checkbox.addEventListener('change', () => { summary.textContent = `${itemNames[item]}：標籤待保存` })
      label.append(checkbox, document.createTextNode(` ${wearNames[value]}`))
      detail.append(label)
      wearControls[item].push(checkbox)
    }
    panel.append(detail)
  }
  const notes = addInput(panel, '雙層標註備註', review.notes || '', true)
  const actions = document.createElement('div')
  actions.className = 'review-actions wide'
  const save = document.createElement('button')
  save.textContent = '保存修改標註'
  const status = document.createElement('span')
  status.className = 'save-status'
  save.addEventListener('click', async () => {
    save.disabled = true
    try {
      const humanReview = {
        status: 'MODIFIED',
        basicEquipment: Object.fromEntries(Object.entries(basicControls).filter(([, input]) => input.value).map(([key, input]) => [key, input.value])),
        wearCorrectness: Object.fromEntries(Object.entries(wearControls).map(([key, inputs]) => [key, inputs.filter((input) => input.checked).map((input) => input.value)])),
        notes: notes.value,
      }
      const result = await saveSample(sample.sampleId, { humanReview })
      Object.assign(sample, result.sample)
      status.textContent = '雙層標註已保存；原有訓練標籤未更動。'
      message.textContent = `已保存雙層標註：${sample.fileName}`
      render()
    } catch (error) { status.textContent = `保存失敗：${error.message}` }
    finally { save.disabled = false }
  })
  actions.append(save, status)
  panel.append(actions)
  wrapper.append(panel)
  container.append(wrapper)
}

function addSourceFields(container, sample) {
  const details = document.createElement('details')
  details.className = 'source-fields wide'
  const summary = document.createElement('summary')
  summary.textContent = '來源與防止資料洩漏分組'
  details.append(summary)
  const fields = document.createElement('div')
  fields.className = 'source-grid'
  const labels = {
    sourceName: '來源／廠商', sourceGroup: '來源群組', seriesGroup: '同商品系列群組',
    imageGroup: '相似影像群組', personGroup: '人物群組', captureSession: '拍攝場次', itemType: '裝備類型',
  }
  const inputs = Object.fromEntries(Object.entries(labels).map(([key, title]) => [key, addInput(fields, title, sample.source?.[key] || '')]))
  details.append(fields)
  container.append(details)
  return inputs
}

function collectSource(inputs) {
  return Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]))
}

async function saveSample(sampleId, update) {
  const response = await fetch(`/__review/sample/${encodeURIComponent(sampleId)}`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(update),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}

function reviewFromSuggestion(sample, status) {
  const suggestion = sample.reviewSuggestion
  const old = sample.humanReview || emptyReview()
  if (status === 'REJECTED') return { ...old, status }
  return {
    status,
    basicEquipment: structuredClone(suggestion?.basicEquipment || {}),
    wearCorrectness: structuredClone(suggestion?.wearCorrectness || {}),
    notes: old.notes || `接受 Codex 影像審核建議；非模型推論。影像 SHA-256：${sample.sha256}`,
  }
}

async function acceptSamples(entries) {
  await applyReviews(entries, 'ACCEPTED')
}

async function rejectSamples(entries) {
  await applyReviews(entries, 'REJECTED')
}

async function applyBatch(status) {
  const entries = samples.filter((sample) => selection.has(sample.sampleId))
  if (status === 'ACCEPTED') await acceptSamples(entries)
  else await rejectSamples(entries)
}

async function applyReviews(entries, status) {
  if (status === 'ACCEPTED') entries = entries.filter((sample) => sample.reviewSuggestion)
  const updates = entries.map((sample) => ({
    sampleId: sample.sampleId,
    humanReview: reviewFromSuggestion(sample, status),
    ...(status === 'ACCEPTED' && sample.codexVisualReview
      ? { source: Object.fromEntries(Object.entries(sample.codexVisualReview.sourceSuggestion).filter(([key, value]) => value && !sample.source?.[key])) } : {}),
  }))
  if (!updates.length) return
  batchButtons.forEach((button) => { button.disabled = true })
  message.textContent = `${status === 'ACCEPTED' ? '接受' : '拒絕'} ${updates.length} 筆建議中…`
  try {
    const response = await fetch('/__review/batch', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ updates }),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`)
    const byId = new Map(updates.map((update) => [update.sampleId, update]))
    for (const sample of entries) {
      const update = byId.get(sample.sampleId)
      sample.humanReview = { ...update.humanReview, reviewedAt: new Date().toISOString() }
      if (update.source) sample.source = { ...sample.source, ...update.source }
      selection.delete(sample.sampleId)
    }
    message.textContent = `已${status === 'ACCEPTED' ? '接受' : '拒絕'} ${result.saved} 筆建議。原有訓練標籤與訓練使用權未更動。`
    render()
  } catch (error) {
    message.textContent = `批次審核失敗：${error.message}`
    updateSelectionButtons()
  }
}

function reviewStatus(value) {
  return ({ ACCEPTED: '已接受建議', MODIFIED: '已人工修改', REJECTED: '已拒絕建議' })[value] || '未人工確認'
}

function describeBasic(values = {}) {
  return Object.entries(values).map(([item, value]) => `${itemNames[item] || item} ${basicNames[value] || value}`).join('；') || '未提供'
}

function describeWear(values = {}) {
  return Object.entries(values).map(([item, tags]) => `${itemNames[item] || item} ${tags.map((tag) => wearNames[tag] || tag).join('、')}`).join('；') || '未提供'
}

function addVisualReview(container, review) {
  if (!review) return
  const panel = document.createElement('section')
  panel.className = 'visual-review wide'
  const title = document.createElement('strong')
  title.textContent = 'Codex 影像審核建議（與下方模型推論分開）'
  const description = document.createElement('p')
  const types = { FULL_BODY: '完整人體照', PARTIAL_WORN: '局部穿戴照', PRODUCT_ONLY: '商品單品照' }
  const suitTypes = { ONE_PIECE: '連身式', TWO_PIECE: '分件式', OTHER: '其他', UNCERTAIN: '視角不足，無法確認' }
  description.textContent = `${types[review.photoType]} · 無塵衣型態：${suitTypes[review.suitType]} · ${review.basicSuitCandidate ? '保留為基本無塵衣辨識正例候選' : review.candidateDecision === 'APPEARANCE_REFERENCE_ONLY' ? '保留作商品外觀參考；排除完整人體穿戴訓練候選' : '保留作局部裝備／細節辨識候選'}`
  const table = document.createElement('table')
  const header = document.createElement('tr')
  for (const name of ['裝備', '存在 / 已穿戴', '可觀察依據']) { const th = document.createElement('th'); th.textContent = name; header.append(th) }
  table.append(header)
  for (const [key, item] of Object.entries(review.equipment)) {
    const row = document.createElement('tr')
    for (const value of [itemNames[key], `${item.present} / ${item.worn}`, item.evidence]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell) }
    table.append(row)
  }
  const details = document.createElement('p')
  details.textContent = `手腕露膚：${review.wristSkin}。${review.wristEvidence || '手腕未入鏡。'} 可見細節：${review.visibleDefects.join('、') || '目前可見範圍未發現明顯缺漏'}。商品示範不自動判最終 NG；手腕露膚若出現在最終檢查畫面，才判手套穿戴 NG。`
  const rights = document.createElement('p')
  rights.textContent = `建議用途：${review.suitableFor.join('、')}。候選保留不等於允許訓練；原廠符合性未認證。${review.groupingNote}`
  panel.append(title, description, table, details, rights)
  for (const question of review.detailQuestions) { const p = document.createElement('p'); p.textContent = `細節待確認：${question.reason}`; panel.append(p) }
  if (review.roiIssue) { const p = document.createElement('p'); p.textContent = `ROI 記錄：${review.roiIssue.reason}`; panel.append(p) }
  container.append(panel)
}

function addAnalysis(container, analysis, support) {
  const summary = document.createElement('div')
  summary.className = 'analysis wide'
  const result = analysis?.result
  const fullSuit = result?.items?.suit?.regions?.fullSuit
  const heading = document.createElement('strong')
  heading.textContent = result
    ? `既有 AI：衣身 ${fullSuit?.status || '無區域結果'}（原廠參考相似度）`
    : support?.status === 'NOT_SUPPORTED' ? '既有 AI：NOT_SUPPORTED（無裝備推論結果）' : '既有 AI 結果：尚未分析'
  summary.append(heading)
  const capability = document.createElement('p')
  capability.textContent = `${support?.reason || ''} ${support?.status === 'NOT_SUPPORTED' ? `所需功能：${support.requiredCapability}。` : ''} 基本「有穿／沒穿無塵衣」分類器：NOT_SUPPORTED。${analysis?.analyzedAt ? `既有推論時間：${analysis.analyzedAt}（本次未重新分析）。` : ''}`
  summary.append(capability)
  if (fullSuit) {
    const line = document.createElement('p')
    const number = (value) => Number.isFinite(value) ? value.toFixed(3) : '無資料'
    line.textContent = `衣身 FullSuit：${fullSuit.status} · Max Cosine ${number(fullSuit.score)} · Top-K Mean ${number(fullSuit.scoreDetails?.topKMeanCosine)} · 門檻 ${number(fullSuit.threshold)} · ${fullSuit.method}。${fullSuit.reason || ''} 相似度 NG 不等於沒穿無塵衣。`
    summary.append(line)
  }
  const pose = analysis?.pose
  const poseNote = document.createElement('div')
  poseNote.textContent = pose
    ? `Pose：${pose.detected ? '偵測到人體' : '未偵測到人體'}；完整人體適用：${analysis.fullBodyPoseCompatible ? '是' : '否'}${pose.validation?.reason ? `；${pose.validation.reason}` : ''}`
    : 'Pose：尚無分析資料'
  summary.append(poseNote)
  if (result?.items) {
    const scores = Object.entries(result.items).map(([key, item]) => {
      const score = Number.isFinite(item.score) ? ` ${item.score.toFixed(3)}` : ''
      const threshold = Number.isFinite(item.threshold) ? ` / 門檻 ${item.threshold.toFixed(3)}` : ''
      return `${itemNames[key] || key} ${item.status || 'UNKNOWN'}${score}${threshold}`
    }).join('　')
    const scoreLine = document.createElement('div')
    scoreLine.textContent = `五項流程整體結果：${result.overallStatus || result.status || 'UNKNOWN'}。${scores || '沒有可顯示的區域分數。'}`
    summary.append(scoreLine)
  }
  if (analysis) {
    const details = document.createElement('details')
    const toggle = document.createElement('summary')
    toggle.textContent = 'Pose、ROI 與 AI 詳細結果'
    const pre = document.createElement('pre')
    pre.textContent = JSON.stringify(analysis, null, 2)
    details.append(toggle, pre)
    summary.append(details)
  }
  container.append(summary)
}

function drawRois(container, roiSet, image) {
  container.querySelector('svg')?.remove()
  if (!roiSet || !image.naturalWidth) return
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', `0 0 ${image.naturalWidth} ${image.naturalHeight}`)
  for (const roi of [...(roiSet.mainRois || []), ...Object.values(roiSet.subRois || {})]) {
    if (!roi || roi.available === false || ![roi.x, roi.y, roi.width, roi.height].every(Number.isFinite)) continue
    const rect = document.createElementNS(svg.namespaceURI, 'rect')
    rect.setAttribute('x', roi.x * image.naturalWidth)
    rect.setAttribute('y', roi.y * image.naturalHeight)
    rect.setAttribute('width', roi.width * image.naturalWidth)
    rect.setAttribute('height', roi.height * image.naturalHeight)
    rect.setAttribute('fill', 'none')
    rect.setAttribute('stroke', '#ef5555')
    rect.setAttribute('stroke-width', String(Math.max(2, image.naturalWidth / 240)))
    svg.append(rect)
  }
  container.append(svg)
}

function addSelect(container, title, entries, selected) {
  const label = document.createElement('label')
  label.append(title)
  const select = document.createElement('select')
  for (const [value, text] of entries) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = text
    option.selected = value === selected
    select.append(option)
  }
  label.append(select)
  container.append(label)
  return select
}

function addInput(container, title, value, wide = false) {
  const label = document.createElement('label')
  label.className = wide ? 'wide' : ''
  label.append(title)
  const input = document.createElement(wide ? 'textarea' : 'input')
  input.value = value
  label.append(input)
  container.append(label)
  return input
}
