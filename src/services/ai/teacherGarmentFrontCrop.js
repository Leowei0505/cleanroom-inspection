// Geometry used by train_garment_front.py with --geometry chest.
export function getTeacherGarmentFrontRoi(landmarks, width, height) {
  const left = landmarks?.leftShoulder
  const right = landmarks?.rightShoulder
  if (![left, right].every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && p.visibility >= 0.5)
    || !Number.isFinite(width) || !Number.isFinite(height) || width < 8 || height < 8) return null
  const span = Math.abs(left.x - right.x) * width
  if (span < 12) return null
  const cx = (left.x + right.x) * width / 2
  const cy = (left.y + right.y) * height / 2
  const x1 = Math.max(0, Math.round(cx - .5 * span))
  const y1 = Math.max(0, Math.round(cy - .32 * span))
  const x2 = Math.min(width, Math.round(cx + .5 * span))
  const y2 = Math.min(height, Math.round(cy + .65 * span))
  if (x2 - x1 < 8 || y2 - y1 < 8) return null
  return { x: x1 / width, y: y1 / height, width: (x2 - x1) / width, height: (y2 - y1) / height }
}
