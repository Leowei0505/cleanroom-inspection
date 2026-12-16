// Match the expanded head crops used by recrop_original_ppt.py.
export function getTeacherHoodRoi(displayRoi, landmarks, width, height) {
  if (![width, height].every(Number.isFinite) || width < 8 || height < 8
    || ![displayRoi?.x, displayRoi?.y, displayRoi?.width, displayRoi?.height].every(Number.isFinite)
    || displayRoi.width <= 0 || displayRoi.height <= 0) return null
  const eyes = [landmarks?.leftEye, landmarks?.rightEye]
  if (!eyes.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && p.visibility >= .5)) return null
  const span = Math.abs(eyes[0].x - eyes[1].x) * width
  const eyeY = (eyes[0].y + eyes[1].y) * height / 2
  if (span < 8 || eyeY < .6 * span) return null
  const x = Math.max(0, Math.round((displayRoi.x - .22 * displayRoi.width) * width))
  const y = Math.max(0, Math.round((displayRoi.y - .32 * displayRoi.height) * height))
  const right = Math.min(width, Math.round((displayRoi.x + 1.22 * displayRoi.width) * width))
  const bottom = Math.min(height, Math.round((displayRoi.y + 1.27 * displayRoi.height) * height))
  if (right - x < 8 || bottom - y < 8) return null
  return { x: x / width, y: y / height, width: (right - x) / width, height: (bottom - y) / height }
}
