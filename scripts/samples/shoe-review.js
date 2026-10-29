const review = document.querySelector('#review')
const message = document.querySelector('#message')
const filter = document.querySelector('#filter')
const folderFilter = document.querySelector('#folder')
const records = []
const drafts = new Map()
let current = 0

filter.addEventListener('change', () => { current = 0; render() })
folderFilter.addEventListener('change', () => { current = 0; render() })
load().catch((error) => { message.textContent = error.message })

async function load() {
  message.textContent = '正在載入 Test1021 的照片…'
  const response = await fetch('/api/shoe-samples')
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || '無法載入照片清單。')
  records.splice(0, records.length, ...data.samples.filter((row) => row.imageAvailable))
  message.textContent = `找到 ${records.length} 張可讀取的照片。`
  render()
}

function visibleRecords() {
  return records.filter((row) => (filter.value === 'ALL'
    || (filter.value === 'REVIEWED' ? isReviewed(row.shoeLabels) : !isReviewed(row.shoeLabels)))
    && (folderFilter.value === 'ALL' || row.folderLabel_context_only === folderFilter.value))
}

function render() {
  const visible = visibleRecords()
  const reviewed = records.filter((row) => isReviewed(row.shoeLabels)).length
  document.querySelector('#count').textContent = `第 ${visible.length ? current + 1 : 0} 張／${visible.length} 張`
  document.querySelector('#progress').textContent = `${reviewed} / ${records.length}`
  document.querySelector('#progress-bar').style.width = `${records.length ? reviewed / records.length * 100 : 0}%`
  if (!visible.length) {
    review.innerHTML = '<div class="empty"><strong>沒有符合條件的照片</strong><span>可以改選「全部照片」或切換來源資料夾。</span></div>'
    return
  }
  current = Math.min(current, visible.length - 1)
  const row = visible[current]
  const selected = drafts.get(row.sourceId) || { ...row.shoeLabels }
  const photo = document.createElement('div'); photo.className = 'photo'
  const image = document.createElement('img'); image.src = row.imageUrl; image.alt = row.relativePath
  const side = document.createElement('div'); side.className = 'side'
  const title = document.createElement('h2'); title.textContent = row.relativePath
  const meta = document.createElement('p'); meta.className = 'meta'; meta.textContent = `${row.relativePath} · ${row.imageWidth} × ${row.imageHeight}`
  const folder = document.createElement('span'); folder.className = 'folder'; folder.textContent = `來源資料夾：${row.folderLabel_context_only}（僅供參考）`
  const prompt = document.createElement('div'); prompt.className = 'label-title'; prompt.textContent = '請分別標記左右鞋'
  const sides = document.createElement('div'); sides.className = 'shoe-sides'
  const controls = {
    leftFoot: addSideControl(sides, '左腳', selected.leftFoot || ''),
    rightFoot: addSideControl(sides, '右腳', selected.rightFoot || ''),
  }
  const state = document.createElement('div'); state.className = `state${isReviewed(row.shoeLabels) ? ' saved' : ''}`
  state.textContent = isReviewed(row.shoeLabels) ? `已保存：左 ${label(row.shoeLabels.leftFoot)} · 右 ${label(row.shoeLabels.rightFoot)}` : '尚未保存這張照片的鞋子標記。'
  const save = document.createElement('button'); save.type = 'button'; save.textContent = '保存左右鞋標記'
  save.disabled = !controls.leftFoot.value || !controls.rightFoot.value
  for (const control of Object.values(controls)) control.onchange = () => {
    const value = { leftFoot: controls.leftFoot.value, rightFoot: controls.rightFoot.value }
    drafts.set(row.sourceId, value)
    save.disabled = !value.leftFoot || !value.rightFoot
    state.className = 'state'; state.textContent = '標記已選好，按「保存左右鞋標記」保存。'
  }
  save.addEventListener('click', async () => {
    save.disabled = true; state.className = 'state'; state.textContent = '保存中…'
    try {
      const value = { leftFoot: controls.leftFoot.value, rightFoot: controls.rightFoot.value }
      const response = await fetch(`/api/shoe-sample/${row.sourceId}`, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || '保存失敗。')
      row.shoeLabels = { ...value, updatedAt: new Date().toISOString() }
      drafts.delete(row.sourceId)
      state.className = 'state saved'; state.textContent = '已保存。'
      render()
    } catch (error) { state.textContent = error.message; save.disabled = false }
  })
  const nav = document.createElement('div'); nav.className = 'nav'
  const previous = document.createElement('button'); previous.type = 'button'; previous.className = 'secondary'; previous.textContent = '上一張'; previous.disabled = current === 0; previous.addEventListener('click', () => { current -= 1; render() })
  const next = document.createElement('button'); next.type = 'button'; next.className = 'secondary'; next.textContent = '下一張'; next.disabled = current >= visible.length - 1; next.addEventListener('click', () => { current += 1; render() })
  nav.append(previous, next)
  side.append(title, meta, folder, prompt, sides, state, save, nav)
  photo.append(image); review.replaceChildren(photo, side)
}

function addSideControl(parent, title, value) {
  const group = document.createElement('div'); group.className = 'shoe-side'
  const heading = document.createElement('strong'); heading.textContent = title
  const choices = document.createElement('div'); choices.className = 'choices'
  const select = document.createElement('select'); select.setAttribute('aria-label', title)
  for (const [optionValue, optionLabel] of [['', '未標記'], ['PASS', '合格 PASS'], ['NG', '不合格 NG'], ['UNKNOWN', '不確定']]) {
    const option = document.createElement('option'); option.value = optionValue; option.textContent = optionLabel; select.append(option)
  }
  select.value = value
  choices.append(select); group.append(heading, choices); parent.append(group)
  return select
}

function isReviewed(labels = {}) { return ['PASS', 'NG', 'UNKNOWN'].includes(labels.leftFoot) && ['PASS', 'NG', 'UNKNOWN'].includes(labels.rightFoot) }
function label(value) { return value === 'PASS' ? '合格' : value === 'NG' ? '不合格' : '不確定' }
