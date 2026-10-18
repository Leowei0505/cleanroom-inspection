const VALID_STATUSES = new Set(['PASS', 'NG', 'UNKNOWN'])

export function serializeInspectionRoiData(imageWidth, imageHeight, rois) {
  const width = Number(imageWidth)
  const height = Number(imageHeight)
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0 || !Array.isArray(rois)) return null
  const validRois = rois.filter(isValidRoi).map(({ id, label, x, y, width: roiWidth, height: roiHeight, status }) => ({
    id: String(id), label: String(label || id), x, y, width: roiWidth, height: roiHeight,
    status: VALID_STATUSES.has(status) ? status : 'UNKNOWN',
  }))
  return validRois.length ? JSON.stringify({ imageWidth: width, imageHeight: height, rois: validRois }) : null
}

export function parseInspectionRoiData(value) {
  try {
    const data = typeof value === 'string' ? JSON.parse(value) : value
    if (!Number.isFinite(data?.imageWidth) || data.imageWidth <= 0
      || !Number.isFinite(data?.imageHeight) || data.imageHeight <= 0
      || !Array.isArray(data.rois)) return null
    const rois = data.rois.filter(isValidRoi).map((roi) => ({
      ...roi,
      status: VALID_STATUSES.has(roi.status) ? roi.status : 'UNKNOWN',
    }))
    return rois.length ? { imageWidth: data.imageWidth, imageHeight: data.imageHeight, rois } : null
  } catch {
    return null
  }
}

export function createLegacyInspectionRoiAnnotations(roiSet, itemStatuses) {
  const main = Object.fromEntries((roiSet?.mainRois || []).map((roi) => [roi.id, roi]))
  const headStatus = combineStatuses(itemStatuses.hood, itemStatuses.mask)
  return [
    { ...main.head, status: headStatus },
    { ...main.chest, status: itemStatuses.suit },
    { ...unionRois(main.leftHand, main.rightHand, 'hands', '雙手'), status: itemStatuses.gloves },
    { ...unionRois(main.leftFoot, main.rightFoot, 'feet', '雙腳'), status: itemStatuses.shoes },
  ].filter((roi) => isValidRoi(roi))
}

function unionRois(first, second, id, label) {
  if (!first || !second) return null
  const x = Math.min(first.x, second.x)
  const y = Math.min(first.y, second.y)
  const right = Math.max(first.x + first.width, second.x + second.width)
  const bottom = Math.max(first.y + first.height, second.y + second.height)
  return { id, label, x, y, width: right - x, height: bottom - y }
}

function combineStatuses(...statuses) {
  if (statuses.includes('NG')) return 'NG'
  return statuses.length && statuses.every((status) => status === 'PASS') ? 'PASS' : 'UNKNOWN'
}

function isValidRoi(roi) {
  return typeof roi?.id === 'string'
    && Number.isFinite(roi.x) && roi.x >= 0
    && Number.isFinite(roi.y) && roi.y >= 0
    && Number.isFinite(roi.width) && roi.width > 0
    && Number.isFinite(roi.height) && roi.height > 0
    && roi.x + roi.width <= 1.000001
    && roi.y + roi.height <= 1.000001
}
