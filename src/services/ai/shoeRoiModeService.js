import { applyRoiCalibration } from './roiCalibrationService.js'

export const SHOE_ROI_MODE_CONFIG = Object.freeze({
  // Conservative display-only contrast gate; revise only after more approved garment examples.
  wideRangeContrast: 0.18,
  compactRangeContrast: 0.25,
  minimumRegionSamples: 12,
})

export const WIDE_SHOE_ROI_PARAMETERS = Object.freeze({
  // Fitted to the two user targets with a long garment leg; experimental overlay only.
  left: { scaleX: 1.05004, scaleY: 1.16505, offsetX: 0.00453, offsetY: -0.01202 },
  right: { scaleX: 0.98376, scaleY: 1.14615, offsetX: -0.00514, offsetY: -0.01284 },
})

export const COMPACT_SHOE_ROI_PARAMETERS = Object.freeze({
  // Fitted to the user's single separate-trouser target; experimental overlay only.
  left: { scaleX: 0.887, scaleY: 0.635, offsetX: -0.0102, offsetY: 0.0273 },
  right: { scaleX: 1.035, scaleY: 0.673, offsetX: 0.0116, offsetY: 0.0292 },
})

export function chooseShoeRoiMode({ torsoLuminance, legLuminance = [], sampleCounts = [], wideThreshold = SHOE_ROI_MODE_CONFIG.wideRangeContrast, compactThreshold = SHOE_ROI_MODE_CONFIG.compactRangeContrast, minimumSamples = SHOE_ROI_MODE_CONFIG.minimumRegionSamples } = {}) {
  if (!Number.isFinite(torsoLuminance) || legLuminance.length !== 2 || legLuminance.some((value) => !Number.isFinite(value))) {
    return { mode: 'existing-range', reasonCode: 'garment_samples_unavailable', evidenceStrength: 0, wideRangeContrastThreshold: wideThreshold, compactRangeContrastThreshold: compactThreshold, torsoLuminance: torsoLuminance ?? null, legLuminance, sampleCounts }
  }
  if (sampleCounts.length !== 3 || sampleCounts.some((count) => count < minimumSamples)) {
    return { mode: 'existing-range', reasonCode: 'insufficient_person_pixels', evidenceStrength: 0, wideRangeContrastThreshold: wideThreshold, compactRangeContrastThreshold: compactThreshold, torsoLuminance, legLuminance, sampleCounts }
  }
  const contrasts = legLuminance.map((value) => value - torsoLuminance)
  const sameDirection = Math.sign(contrasts[0]) === Math.sign(contrasts[1])
  const magnitudes = contrasts.map(Math.abs)
  if (sameDirection && magnitudes.every((value) => value <= wideThreshold)) {
    return { mode: 'wide-range', reasonCode: 'low_bilateral_leg_torso_contrast', evidenceStrength: 1 - Math.max(...magnitudes) / wideThreshold, wideRangeContrastThreshold: wideThreshold, compactRangeContrastThreshold: compactThreshold, torsoLuminance, legLuminance, contrasts, sampleCounts }
  }
  if (sameDirection && magnitudes.every((value) => value >= compactThreshold)) {
    return { mode: 'compact-shoe', reasonCode: 'clear_bilateral_leg_torso_contrast', evidenceStrength: Math.min(1, Math.min(...magnitudes) / compactThreshold), wideRangeContrastThreshold: wideThreshold, compactRangeContrastThreshold: compactThreshold, torsoLuminance, legLuminance, contrasts, sampleCounts }
  }
  return { mode: 'existing-range', reasonCode: 'garment_contrast_ambiguous', evidenceStrength: 0, wideRangeContrastThreshold: wideThreshold, compactRangeContrastThreshold: compactThreshold, torsoLuminance, legLuminance, contrasts, sampleCounts }
}

export function measureShoeRoiMode(image, landmarks, config = {}) {
  const point = (name) => landmarks?.[name]
  const required = ['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle']
  if (!image || required.some((name) => !isVisible(point(name)))) return chooseShoeRoiMode()
  try {
    const sourceWidth = image.naturalWidth || image.videoWidth || image.width
    const sourceHeight = image.naturalHeight || image.videoHeight || image.height
    if (!sourceWidth || !sourceHeight) return chooseShoeRoiMode()
    const scale = Math.min(1, 256 / Math.max(sourceWidth, sourceHeight))
    const width = Math.max(1, Math.round(sourceWidth * scale))
    const height = Math.max(1, Math.round(sourceHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return chooseShoeRoiMode()
    context.drawImage(image, 0, 0, width, height)
    const pixels = context.getImageData(0, 0, width, height).data
    const px = (entry) => ({ x: entry.x * width, y: entry.y * height })
    const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
    const leftShoulder = px(point('leftShoulder'))
    const rightShoulder = px(point('rightShoulder'))
    const leftHip = px(point('leftHip'))
    const rightHip = px(point('rightHip'))
    const shoulderCenter = midpoint(leftShoulder, rightShoulder)
    const hipCenter = midpoint(leftHip, rightHip)
    const shoulderWidth = Math.hypot(rightShoulder.x - leftShoulder.x, rightShoulder.y - leftShoulder.y)
    if (shoulderWidth < 3) return chooseShoeRoiMode()
    const torsoSamples = sampleLineBand(pixels, width, height, shoulderCenter,
      { x: shoulderCenter.x, y: hipCenter.y }, 0.28, 0.62, shoulderWidth * 0.22)
    const legSamples = ['left', 'right'].map((side) => {
      const knee = px(point(`${side}Knee`))
      const ankle = px(point(`${side}Ankle`))
      return sampleLineBand(pixels, width, height, knee, ankle, 0.2, 0.72, shoulderWidth * 0.075)
    })
    const counts = [torsoSamples.length, ...legSamples.map((samples) => samples.length)]
    return chooseShoeRoiMode({
      torsoLuminance: median(torsoSamples),
      legLuminance: legSamples.map(median),
      sampleCounts: counts,
      ...config,
    })
  } catch {
    return chooseShoeRoiMode()
  }
}

export function applyShoeRoiModeToCandidates(candidates = [], modeResult = {}, existingRois = {}, compactParameters = COMPACT_SHOE_ROI_PARAMETERS) {
  return candidates.map((candidate) => {
    const side = candidate.id === 'leftFootCandidate' ? 'left' : candidate.id === 'rightFootCandidate' ? 'right' : null
    if (!side || !candidate.analysisBounds) return candidate
    const existing = existingRois[`${side}Foot`] || existingRois[side]
    if (modeResult.mode !== 'compact-shoe' && modeResult.mode !== 'wide-range') {
      return existing ? {
        ...candidate, analysisBounds: existing, label: `${side === 'left' ? '左' : '右'}鞋套 ROI`,
        overlayLabel: '沿用目前範圍', shoeRoiMode: 'existing-range',
      } : { ...candidate, overlayLabel: '沿用候選範圍', shoeRoiMode: 'existing-range' }
    }
    return {
      ...candidate,
      analysisBounds: applyRoiCalibration(candidate.analysisBounds, modeResult.mode === 'wide-range' ? WIDE_SHOE_ROI_PARAMETERS[side] : compactParameters[side]),
      label: `${side === 'left' ? '左' : '右'}鞋套 ROI`,
      overlayLabel: modeResult.mode === 'wide-range' ? '維持圖一／二大範圍' : '圖三鞋部緊框候選',
      shoeRoiMode: modeResult.mode,
      modeReasonCode: modeResult.reasonCode,
    }
  })
}

function sampleLineBand(pixels, width, height, start, end, from, to, halfWidth) {
  const samples = []
  const steps = Math.max(4, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y)))
  for (let i = Math.ceil(steps * from); i <= Math.floor(steps * to); i += 1) {
    const t = i / steps
    const centerX = start.x + (end.x - start.x) * t
    const centerY = start.y + (end.y - start.y) * t
    const xRadius = Math.max(1, Math.round(halfWidth))
    for (let y = Math.max(0, Math.floor(centerY - halfWidth)); y <= Math.min(height - 1, Math.ceil(centerY + halfWidth)); y += 1) {
      for (let x = Math.max(0, Math.floor(centerX - xRadius)); x <= Math.min(width - 1, Math.ceil(centerX + xRadius)); x += 1) {
        const index = (y * width + x) * 4
        samples.push((pixels[index] * 0.2126 + pixels[index + 1] * 0.7152 + pixels[index + 2] * 0.0722) / 255)
      }
    }
  }
  return samples
}

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function isVisible(value) {
  return Boolean(value && Number.isFinite(value.x) && Number.isFinite(value.y) && (value.visibility ?? value.presence ?? 0) >= 0.5)
}
