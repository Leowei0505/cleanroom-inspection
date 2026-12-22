import { detectYolo11nHands, YOLO11N_HAND_LOCALIZER_VERSION } from './yolo11nHandLocalizationService.js'

const sides = [
  { id: 'leftHand', shoulder: 11, elbow: 13, wrist: 15 },
  { id: 'rightHand', shoulder: 12, elbow: 14, wrist: 16 },
]
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const visible = p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && Number(p.visibility) >= 0.25
const point = (p, w, h) => ({ x: p.x * w, y: p.y * h })

// All search geometry is in source pixels, so portrait and landscape images
// use the same distance metric. Search windows are clipped at image edges.
export function handSearchWindows(raw, width, height, radiusFactor = 0.45) {
  if (!Array.isArray(raw) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return []
  if (!visible(raw[11]) || !visible(raw[12])) return []
  const a = point(raw[11], width, height), b = point(raw[12], width, height)
  const span = Math.hypot(a.x - b.x, a.y - b.y)
  if (span < 16) return []
  return sides.flatMap(({ id, elbow, wrist }) => {
    if (!visible(raw[wrist])) return []
    const w = point(raw[wrist], width, height)
    const e = visible(raw[elbow]) ? point(raw[elbow], width, height) : w
    const dx = w.x - e.x, dy = w.y - e.y, length = Math.hypot(dx, dy)
    const extension = Math.min(length * 0.3, span * 0.18)
    const center = { x: w.x + (length ? dx / length * extension : 0), y: w.y + (length ? dy / length * extension : 0) }
    const radius = Math.max(32, span * radiusFactor)
    const x = clamp(Math.floor(center.x - radius), 0, width)
    const y = clamp(Math.floor(center.y - radius), 0, height)
    const right = clamp(Math.ceil(center.x + radius), 0, width)
    const bottom = clamp(Math.ceil(center.y + radius), 0, height)
    return right > x && bottom > y ? [{ id, x, y, width: right - x, height: bottom - y, center, span }] : []
  })
}

export function localHandCandidates(detections, window, minConfidence = 0.1, maxConfidence = Infinity) {
  if (!Array.isArray(detections)) return []
  return detections.flatMap(d => {
    const x = Number(d.x), y = Number(d.y), width = Number(d.width), height = Number(d.height)
    const confidence = Number(d.confidence)
    if (![x, y, width, height, confidence].every(Number.isFinite) || confidence < minConfidence || confidence >= maxConfidence ||
      width < window.span * 0.08 || height < window.span * 0.08 ||
      width > window.span || height > window.span || x < 0 || y < 0 ||
      x + width > window.width + 1 || y + height > window.height + 1) return []
    const box = { x: x + window.x, y: y + window.y, width, height, confidence }
    const distance = Math.hypot(box.x + width / 2 - window.center.x, box.y + height / 2 - window.center.y) / window.span
    if (distance > 0.55) return []
    return [{ box, score: distance + (1 - clamp(confidence, 0, 1)) * 0.12 }]
  }).sort((a, b) => a.score - b.score).map(candidate => candidate.box)
}

export function selectLocalHandDetection(detections, window) {
  return localHandCandidates(detections, window)[0] || null
}

export function splitPoseHandFallback(ids, raw) {
  const wristIndex = { leftHand: 15, rightHand: 16 }
  const usable = id => {
    const p = raw?.[wristIndex[id]]
    return Number.isFinite(p?.x) && Number.isFinite(p?.y) && p.x >= 0 && p.x <= 1 &&
      p.y >= 0 && p.y <= 1 && Number(p.visibility) >= 0.25
  }
  return { poseFallbackRoiIds: ids.filter(usable), reviewRoiIds: ids.filter(id => !usable(id)) }
}

function overlap(a, b) {
  const w = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const h = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  const intersection = w * h
  return intersection / (a.width * a.height + b.width * b.height - intersection)
}

export async function detectPoseGuidedYoloHands(image, raw, { radiusFactor = 0.45, includeDebugCandidates = false } = {}) {
  const width = image.naturalWidth || image.videoWidth || image.width
  const height = image.naturalHeight || image.videoHeight || image.height
  const windows = handSearchWindows(raw, width, height, radiusFactor)
  const start = performance.now()
  const boxes = {}
  const lowCandidates = []
  let available = false, error = null
  for (const window of windows) {
    try {
      const canvas = document.createElement('canvas')
      canvas.width = window.width
      canvas.height = window.height
      const context = canvas.getContext('2d')
      if (!context) throw Error('無法建立手部裁切畫布')
      context.drawImage(image, window.x, window.y, window.width, window.height, 0, 0, window.width, window.height)
      const result = await detectYolo11nHands(canvas, { confidenceThreshold: includeDebugCandidates ? 0.03 : 0.1 })
      available ||= Boolean(result.available)
      if (result.error) error = result.error
      const box = result.available && selectLocalHandDetection(result.detections, window)
      if (box) boxes[window.id] = box
      if (result.available && includeDebugCandidates) {
        for (const candidate of localHandCandidates(result.detections, window, 0.03, 0.1).slice(0, 3)) {
          lowCandidates.push({ ...candidate, side: window.id })
        }
      }
    } catch (e) {
      error = e?.message || String(e)
    }
  }
  // Adjacent search windows can detect the same hand. Keep the stronger
  // detection and let Pose provide the other side.
  if (boxes.leftHand && boxes.rightHand && overlap(boxes.leftHand, boxes.rightHand) > 0.45) {
    delete boxes[boxes.leftHand.confidence >= boxes.rightHand.confidence ? 'rightHand' : 'leftHand']
  }
  // Diagnostic candidates never enter boxes or the classifier. Suppress
  // duplicates across the two search windows and accepted detections.
  const debugCandidates = []
  for (const candidate of lowCandidates.sort((a, b) => b.confidence - a.confidence)) {
    if ([...Object.values(boxes), ...debugCandidates].some(other => overlap(candidate, other) > 0.45)) continue
    debugCandidates.push(candidate)
  }
  return {
    modelVersion: YOLO11N_HAND_LOCALIZER_VERSION,
    mode: 'pose_guided_local_yolo',
    radiusFactor,
    available, boxes, error,
    ...(includeDebugCandidates ? { debugCandidates } : {}),
    totalMs: Math.round(performance.now() - start),
    sourceSize: { width, height },
  }
}

export function applyPoseGuidedHandBoxes(roiSet, detection) {
  const ids = ['leftHand', 'rightHand']
  const { width, height } = detection?.sourceSize || {}
  const replacements = {}
  if (width > 0 && height > 0) for (const id of ids) {
    const box = detection?.boxes?.[id]
    if (!box || box.width <= 0 || box.height <= 0) continue
    replacements[id] = {
      id, x: box.x / width, y: box.y / height, width: box.width / width, height: box.height / height,
      localizationSource: YOLO11N_HAND_LOCALIZER_VERSION,
      quality: { valid: true, qualityScore: 1, reasonCode: 'pose_guided_local_yolo11n', source: YOLO11N_HAND_LOCALIZER_VERSION,
        modelConfidence: box.confidence, fallback: false, landmarksUsed: [] },
    }
  }
  const directRoiIds = ids.filter(id => replacements[id])
  const update = list => (list || []).map(roi => replacements[roi.id] || roi)
  return {
    roiSet: { ...roiSet, ...replacements, mainRois: update(roiSet.mainRois),
      analysisRois: update(roiSet.analysisRois || roiSet.mainRois), displayRois: update(roiSet.displayRois || roiSet.mainRois) },
    directRoiIds, poseFallbackRoiIds: ids.filter(id => !replacements[id]),
    reasonCode: directRoiIds.length ? 'pose_guided_local_yolo_with_pose_fallback' : 'pose_fallback',
  }
}
