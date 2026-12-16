// Match scripts/teacher-20261215/recrop_mask.py: eyes, nose, cheeks, mask and chin.
export function getTeacherMaskRoi(landmarks, imageWidth, imageHeight) {
  const nose = landmarks?.nose
  const left = landmarks?.leftEye
  const right = landmarks?.rightEye
  if (![nose, left, right].every(point => Number.isFinite(point?.x)
    && Number.isFinite(point?.y) && point.visibility >= 0.5)) return null
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight)
    || imageWidth < 8 || imageHeight < 8) return null

  const eyeSpan = Math.abs(left.x - right.x) * imageWidth
  const eyeY = (left.y + right.y) * imageHeight / 2
  const noseY = nose.y * imageHeight
  const depth = noseY - eyeY
  if (eyeSpan < 8 || depth < 3) return null

  const centerX = (left.x + right.x) * imageWidth / 2
  const x1 = Math.max(0, Math.round(centerX - 1.05 * eyeSpan))
  const y1 = Math.max(0, Math.round(noseY - 0.85 * depth))
  const x2 = Math.min(imageWidth, Math.round(centerX + 1.05 * eyeSpan))
  const y2 = Math.min(imageHeight, Math.round(noseY + 1.55 * depth))
  if (x2 - x1 < 8 || y2 - y1 < 8) return null
  return { x: x1 / imageWidth, y: y1 / imageHeight,
    width: (x2 - x1) / imageWidth, height: (y2 - y1) / imageHeight }
}
