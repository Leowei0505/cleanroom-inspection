export function getPersonDisplayTransform(personBox, landmarks, maxScale = 1.4) {
  if (![personBox?.x, personBox?.y, personBox?.width, personBox?.height].every(Number.isFinite)
    || personBox.x < 0 || personBox.y < 0 || personBox.width <= 0 || personBox.height <= 0
    || personBox.x + personBox.width > 1 || personBox.y + personBox.height > 1) return null

  const points = Object.values(landmarks || {}).filter((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y)
    && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1)
  const bounds = {
    left: Math.min(personBox.x, ...points.map(({ x }) => x)),
    top: Math.min(personBox.y, ...points.map(({ y }) => y)),
    right: Math.max(personBox.x + personBox.width, ...points.map(({ x }) => x)),
    bottom: Math.max(personBox.y + personBox.height, ...points.map(({ y }) => y)),
  }
  const left = Math.max(0, bounds.left - Math.max(0.025, (bounds.right - bounds.left) * 0.04))
  const top = Math.max(0, bounds.top - Math.max(0.025, (bounds.bottom - bounds.top) * 0.04))
  const right = Math.min(1, bounds.right + Math.max(0.025, (bounds.right - bounds.left) * 0.04))
  const bottom = Math.min(1, bounds.bottom + Math.max(0.025, (bounds.bottom - bounds.top) * 0.04))
  const scale = Math.min(maxScale, 0.94 / (right - left), 0.94 / (bottom - top))
  if (!Number.isFinite(scale) || scale <= 1.02) return null

  return {
    scale,
    translateX: 0.5 - ((left + right) / 2) * scale,
    translateY: 0.5 - ((top + bottom) / 2) * scale,
  }
}
