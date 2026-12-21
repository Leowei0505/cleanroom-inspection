export function buildFormalInspectionOverlays(result, displayRois, isResult = true) {
  if (!isResult || !result || result.source !== 'ai') return []
  const roiById = new Map(displayRois.map((roi) => [roi.id, roi]))
  const items = result.items || {}
  // Both precision versions produce item-level decisions and crop bounds.
  // Use the same statuses shown in the inspection list for the photo labels.
  const precision = result.precisionV4 || result.precisionV4Preview || result.precisionV3
  if (precision?.rois) {
    const groups = [
      ['hood', '無塵帽', ['cap', 'fringe', 'earL', 'earR']],
      ['mask', '口罩', ['mask', 'nose']],
      ['suit', '無塵衣', ['style', 'collar', 'placket']],
      ['gloves', '手套', ['wristL', 'wristR', 'handL', 'handR']],
      ['shoes', '無塵鞋', ['shoeL', 'shoeR']],
    ]
    return groups.flatMap(([key, label, names]) => {
      const item = items[key]
      const status = item?.status || (item?.passed === true ? 'PASS' : item?.passed === false ? 'NG' : 'UNKNOWN')
      // Formal photos mark confirmed violations only. Uncertain items remain explicit in the result list.
      if (status !== 'NG') return []
      const boxes = names.map(name => precision.rois[name]).filter(Boolean)
      if (!boxes.length) return []
      const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
      const right = Math.max(...boxes.map(b => b.x + b.width))
      const bottom = Math.max(...boxes.map(b => b.y + b.height))
      return [{ id: 'formal-' + key, x, y, width: right - x, height: bottom - y,
        status, label: label + (status === 'NG' ? ' NG' : ' 需要確認') }]
    })
  }
  const regions = result.regions || {}
  const itemStatus = (key) => {
    const item = items[key]
    return item?.status || (item?.passed === true ? 'PASS' : item?.passed === false ? 'NG' : 'UNKNOWN')
  }
  const sideStatus = (item, id) => regions[id]?.status || items[item]?.regions?.[id]?.status || 'UNKNOWN'
  const parts = [
    ['hood', '無塵帽', itemStatus('hood'), ['hood', 'head']],
    ['mask', '口罩', itemStatus('mask'), ['mask']],
    ['suit', '無塵衣', itemStatus('suit'), ['fullSuit', 'chest']],
    ['leftHand', '左手套', sideStatus('gloves', 'leftHand'), ['leftHand']],
    ['rightHand', '右手套', sideStatus('gloves', 'rightHand'), ['rightHand']],
    ['leftFoot', '左鞋', sideStatus('shoes', 'leftFoot'), ['leftFoot']],
    ['rightFoot', '右鞋', sideStatus('shoes', 'rightFoot'), ['rightFoot']],
  ]
  const overlays = parts.flatMap(([id, label, status, roiIds]) => {
    const roi = roiIds.map((roiId) => roiById.get(roiId)).find(Boolean)
    if (!roi || status !== 'NG') return []
    return [{ ...roi, id: `formal-${id}`, label: `${label} ${status === 'UNKNOWN' ? '無法判定' : 'NG'}`, status }]
  })
  const unique = new Map()
  for (const roi of overlays) {
    const geometry = roi.quality?.displayPolygon?.length
      ? roi.quality.displayPolygon.map(({ x, y }) => `${x.toFixed(4)},${y.toFixed(4)}`).join(';')
      : [roi.x, roi.y, roi.width, roi.height].map((value) => Number(value).toFixed(4)).join(',')
    const previous = unique.get(geometry)
    if (!previous) unique.set(geometry, roi)
    else {
      const bothShoesFailed = [previous.id, roi.id].includes('formal-leftFoot')
        && [previous.id, roi.id].includes('formal-rightFoot')
        && previous.status === 'NG' && roi.status === 'NG'
      unique.set(geometry, {
        ...previous,
        label: bothShoesFailed ? '無塵鞋 NG' : `${previous.label} · ${roi.label}`,
        status: bothShoesFailed || (previous.status === 'NG' && roi.status === 'NG') ? 'NG' : 'UNKNOWN',
      })
    }
  }
  return [...unique.values()]
}
