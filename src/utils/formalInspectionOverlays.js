export function buildFormalInspectionOverlays(result, displayRois, isResult = true) {
  if (!isResult || !result || result.source !== 'ai') return []
  const roiById = new Map(displayRois.map((roi) => [roi.id, roi]))
  const items = result.items || {}
  const precision = result.precisionV4 || result.precisionV4Preview || result.precisionV3
  const regions = result.regions || {}
  const itemStatus = (key) => {
    const item = items[key]
    if (item?.status) return item.status
    if (item?.passed === true) return 'PASS'
    if (item?.passed === false) return 'NG'
    const sideIds = key === 'gloves' ? ['leftHand', 'rightHand'] : key === 'shoes' ? ['leftFoot', 'rightFoot'] : []
    const sideStatuses = sideIds.map((id) => regions[id]?.status || item?.regions?.[id]?.status).filter(Boolean)
    if (sideStatuses.includes('NG')) return 'NG'
    if (sideStatuses.length && sideStatuses.every((status) => status === 'PASS')) return 'PASS'
    return 'UNKNOWN'
  }

  const statusText = (status) => status === 'NG' ? 'NG' : '待複核'
  const boundsFor = (boxes) => {
    const valid = boxes.filter((box) => [box?.x, box?.y, box?.width, box?.height].every(Number.isFinite)
      && box.width > 0 && box.height > 0)
    if (!valid.length) return null
    const x = Math.min(...valid.map((box) => box.x))
    const y = Math.min(...valid.map((box) => box.y))
    const right = Math.max(...valid.map((box) => box.x + box.width))
    const bottom = Math.max(...valid.map((box) => box.y + box.height))
    return { x, y, width: right - x, height: bottom - y }
  }
  const precisionRois = precision?.rois || {}
  const overlays = []
  const addSingle = (key, label, precisionNames, displayIds) => {
    const status = itemStatus(key)
    if (status === 'PASS') return
    const boxes = precisionNames.map((name) => precisionRois[name]).filter(Boolean)
    if (!boxes.length) boxes.push(...displayIds.map((id) => roiById.get(id)).filter(Boolean))
    const bounds = boundsFor(boxes)
    if (bounds) overlays.push({ ...bounds, id: `formal-${key}`, label: `${label} ${statusText(status)}`, status })
  }
  const addPair = (key, label, sides) => {
    const status = itemStatus(key)
    if (status === 'PASS') return
    for (const [side, precisionNames, displayId] of sides) {
      const boxes = precisionNames.map((name) => precisionRois[name]).filter(Boolean)
      if (!boxes.length && roiById.has(displayId)) boxes.push(roiById.get(displayId))
      const bounds = boundsFor(boxes)
      if (bounds) overlays.push({ ...bounds, id: `formal-${key}-${side}`, label: `${label} ${statusText(status)}`, status })
    }
  }

  addSingle('hood', '無塵帽', ['cap', 'fringe', 'earL', 'earR'], ['hood', 'head'])
  addSingle('mask', '口罩', ['mask', 'nose'], ['mask'])
  addSingle('suit', '無塵衣', ['style', 'collar', 'placket'], ['fullSuit', 'chest'])
  addPair('gloves', '手套', [['left', ['wristL', 'handL'], 'leftHand'], ['right', ['wristR', 'handR'], 'rightHand']])
  addPair('shoes', '無塵鞋', [['left', ['shoeL'], 'leftFoot'], ['right', ['shoeR'], 'rightFoot']])

  const unique = new Map()
  for (const roi of overlays) {
    const geometry = roi.quality?.displayPolygon?.length
      ? roi.quality.displayPolygon.map(({ x, y }) => `${x.toFixed(4)},${y.toFixed(4)}`).join(';')
      : [roi.x, roi.y, roi.width, roi.height].map((value) => Number(value).toFixed(4)).join(',')
    const previous = unique.get(geometry)
    if (!previous) unique.set(geometry, roi)
    else {
      unique.set(geometry, {
        ...previous,
        label: previous.label === roi.label ? previous.label : `${previous.label} · ${roi.label}`,
        status: previous.status === 'NG' || roi.status === 'NG' ? 'NG' : 'UNKNOWN',
      })
    }
  }
  return [...unique.values()]
}
