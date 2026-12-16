// Only associate a detected shoe when a visible ankle identifies its side.
export function addDetectedFootRois(roiSet, landmarks, detections, width, height) {
  if (!roiSet?.partial || !landmarks?.leftShoulder || !landmarks?.rightShoulder || !Array.isArray(detections) || !(width > 0 && height > 0)) return roiSet
  const mainRois = [...(roiSet.mainRois || [])]
  const span = Math.hypot((landmarks.leftShoulder.x - landmarks.rightShoulder.x) * width,
    (landmarks.leftShoulder.y - landmarks.rightShoulder.y) * height)
  if (!Number.isFinite(span) || span < 12) return roiSet
  const used = new Set()
  for (const side of ['left', 'right']) {
    const id = `${side}Foot`, ankle = landmarks[`${side}Ankle`]
    if (mainRois.some(roi => roi.id === id) || !Number.isFinite(ankle?.x) || !Number.isFinite(ankle?.y) || ankle.visibility < .5) continue
    const candidates = detections.filter(d => !used.has(d) && Number.isFinite(d.x) && Number.isFinite(d.y)
      && d.width >= 8 && d.height >= 8 && Number.isFinite(d.confidence))
      .map(d => ({ d, distance: Math.hypot(d.x + d.width / 2 - ankle.x * width, d.y + d.height / 2 - ankle.y * height) }))
      .filter(v => v.distance <= span * .65).sort((a, b) => a.distance - b.distance)
    const match = candidates[0]
    if (!match) continue
    const other = landmarks[`${side === 'left' ? 'right' : 'left'}Ankle`]
    if (other?.visibility >= .5 && Math.hypot(match.d.x + match.d.width / 2 - other.x * width,
      match.d.y + match.d.height / 2 - other.y * height) <= match.distance) continue
    const x = Math.max(0, match.d.x), y = Math.max(0, match.d.y)
    const right = Math.min(width, match.d.x + match.d.width), bottom = Math.min(height, match.d.y + match.d.height)
    if (right - x < 8 || bottom - y < 8) continue
    mainRois.push({ id, label: side === 'left' ? '左腳' : '右腳', x: x / width, y: y / height,
      width: (right - x) / width, height: (bottom - y) / height,
      quality: { valid: true, qualityScore: match.d.confidence, reasonCode: 'shoe_detection_fallback', landmarksUsed: [`${side}Ankle`] } })
    used.add(match.d)
  }
  return { ...roiSet, mainRois, analysisRois: mainRois }
}
