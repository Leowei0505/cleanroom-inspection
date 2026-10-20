export const FOOTWEAR_HYBRID_EXPERIMENT_CONFIG = Object.freeze({
  minimumRoiWidthPx: 24,
  minimumRoiHeightPx: 40,
  minimumLandmarkVisibility: 0.5,
  minimumForegroundRatio: 0.65,
  minimumWhiteRatio: 0.7,
  maximumWhiteSaturation: 0.16,
  minimumWhiteValue: 160,
  personMaskThreshold: 0.5,
})

const SIDES = Object.freeze({ leftFoot: 'left', rightFoot: 'right' })

export function analyzeFootwearHybrid({ rgba, width, height, pixelBounds, sourceSize, personMask, personMaskError = null, regionId, landmarks, cosineScore, cosineThreshold, config = FOOTWEAR_HYBRID_EXPERIMENT_CONFIG } = {}) {
  const side = SIDES[regionId]
  const evidence = {
    experiment: 'pose_person_mask_hsv_cosine_v1',
    calibrationStatus: 'uncalibrated_experimental',
    config,
    regionId: regionId || null,
    roi: pixelBounds ? { ...pixelBounds } : null,
    roiQuality: {
      widthPx: Number.isFinite(width) ? width : null,
      heightPx: Number.isFinite(height) ? height : null,
      dimensionsAdequate: Number.isFinite(width) && Number.isFinite(height)
        ? width >= config.minimumRoiWidthPx && height >= config.minimumRoiHeightPx
        : false,
      landmarksAdequate: null,
      personForegroundAdequate: null,
    },
    poseLandmarks: side ? Object.fromEntries(['Ankle', 'Heel', 'FootIndex'].map((part) => {
      const point = landmarks?.[`${side}${part}`]
      return [part.toLowerCase(), Number.isFinite(point?.visibility) ? point.visibility : null]
    })) : null,
    cosineScore: Number.isFinite(cosineScore) ? cosineScore : null,
    cosineThreshold: Number.isFinite(cosineThreshold) ? cosineThreshold : null,
    personForegroundRatio: null,
    whiteRatioWithinPerson: null,
    whitePixelCount: 0,
    personPixelCount: 0,
    roiPixelCount: Number.isFinite(width * height) ? width * height : null,
    colorEvidence: 'person_foreground_only_not_shoe_segmentation',
    candidateOutcome: 'REVIEW',
    reviewRequired: true,
    reasonCode: 'insufficient_evidence',
    reason: '',
  }

  if (!side || !validMask(personMask) || !validRoiPixels({ rgba, width, height, pixelBounds, sourceSize })) {
    evidence.reasonCode = personMaskError ? 'person_mask_unavailable' : 'missing_pixel_or_person_mask_data'
    evidence.reason = personMaskError ? `Pose 人體遮罩無法使用：${personMaskError}` : '混合分析缺少有效 ROI 像素或 Pose 人體遮罩。'
    return evidence
  }
  if (width < config.minimumRoiWidthPx || height < config.minimumRoiHeightPx) {
    evidence.reasonCode = 'roi_resolution_too_low'
    evidence.reason = `ROI ${width}×${height}px 低於實驗分析尺寸。`
    return evidence
  }

  const points = ['Ankle', 'Heel', 'FootIndex'].map((part) => landmarks?.[`${side}${part}`])
  evidence.roiQuality.landmarksAdequate = points.every((point) => Number.isFinite(point?.visibility) && point.visibility >= config.minimumLandmarkVisibility)
  if (points.some((point) => !Number.isFinite(point?.visibility) || point.visibility < config.minimumLandmarkVisibility)) {
    evidence.reasonCode = 'foot_landmark_low_confidence'
    evidence.reason = '腳踝、腳跟或腳尖關鍵點信心不足。'
    return evidence
  }

  let personPixelCount = 0
  let whitePixelCount = 0
  const maskData = personMask.data
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceX = pixelBounds.x + x
      const sourceY = pixelBounds.y + y
      const maskX = Math.min(personMask.width - 1, Math.floor(sourceX * personMask.width / sourceSize.width))
      const maskY = Math.min(personMask.height - 1, Math.floor(sourceY * personMask.height / sourceSize.height))
      if (maskData[maskY * personMask.width + maskX] < config.personMaskThreshold) continue
      personPixelCount += 1
      const pixelOffset = (y * width + x) * 4
      if (isWhitePixel(rgba[pixelOffset], rgba[pixelOffset + 1], rgba[pixelOffset + 2], config)) whitePixelCount += 1
    }
  }

  const roiPixelCount = width * height
  const personForegroundRatio = personPixelCount / roiPixelCount
  const whiteRatioWithinPerson = personPixelCount ? whitePixelCount / personPixelCount : 0
  Object.assign(evidence, {
    personForegroundRatio: round(personForegroundRatio),
    whiteRatioWithinPerson: round(whiteRatioWithinPerson),
    whitePixelCount,
    personPixelCount,
  })
  evidence.roiQuality.personForegroundAdequate = personForegroundRatio >= config.minimumForegroundRatio
  if (personForegroundRatio < config.minimumForegroundRatio) {
    evidence.reasonCode = 'person_foreground_too_low'
    evidence.reason = 'ROI 中 Pose 人體前景比例不足，可能包含過多背景。'
    return evidence
  }

  evidence.whiteRatioThreshold = config.minimumWhiteRatio
  evidence.whiteEvidence = whiteRatioWithinPerson >= config.minimumWhiteRatio ? 'PASS' : 'NG'
  evidence.cosineEvidence = Number.isFinite(cosineScore) && Number.isFinite(cosineThreshold)
    ? cosineScore >= cosineThreshold ? 'PASS' : 'NG'
    : 'UNKNOWN'
  return evidence
}

export function fuseFootwearHybridEvidence(evidence) {
  const quality = evidence?.roiQuality
  const qualityAdequate = quality?.dimensionsAdequate === true
    && quality?.landmarksAdequate === true
    && quality?.personForegroundAdequate === true
  const whiteRatio = evidence?.whiteRatioWithinPerson
  const whiteThreshold = evidence?.whiteRatioThreshold ?? evidence?.config?.minimumWhiteRatio
  const cosine = evidence?.cosineScore
  const cosineThreshold = evidence?.cosineThreshold
  if (!qualityAdequate || !Number.isFinite(whiteRatio) || !Number.isFinite(whiteThreshold)
    || !Number.isFinite(cosine) || !Number.isFinite(cosineThreshold)) {
    return {
      verdict: 'REVIEW', candidateOutcome: 'REVIEW', reviewRequired: true,
      reasonCode: evidence?.reasonCode || 'insufficient_evidence',
      reason: evidence?.reason || 'ROI 品質或鞋部分析證據不足。',
    }
  }

  const whitePass = whiteRatio >= whiteThreshold
  const cosinePass = cosine >= cosineThreshold
  if (whitePass && cosinePass) {
    return { verdict: 'PASS', candidateOutcome: 'PASS', reviewRequired: false, reasonCode: 'hybrid_evidence_pass', reason: 'ROI 品質足夠，白色比例與原廠特徵相似度皆符合實驗條件。' }
  }
  if (!whitePass && !cosinePass) {
    return { verdict: 'NG', candidateOutcome: 'NG', reviewRequired: false, reasonCode: 'hybrid_evidence_ng', reason: 'ROI 品質足夠，白色比例與原廠特徵相似度皆低於實驗條件。' }
  }
  return { verdict: 'REVIEW', candidateOutcome: 'REVIEW', reviewRequired: true, reasonCode: 'evidence_conflict', reason: '白色比例與原廠特徵相似度證據不一致，需人工複核。' }
}

function validRoiPixels({ rgba, width, height, pixelBounds, sourceSize }) {
  return rgba?.length === width * height * 4
    && Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0
    && [pixelBounds?.x, pixelBounds?.y, pixelBounds?.width, pixelBounds?.height, sourceSize?.width, sourceSize?.height].every(Number.isFinite)
    && pixelBounds.x >= 0 && pixelBounds.y >= 0 && pixelBounds.width === width && pixelBounds.height === height
    && pixelBounds.x + width <= sourceSize.width && pixelBounds.y + height <= sourceSize.height
}

function validMask(mask) {
  return Number.isInteger(mask?.width) && mask.width > 0
    && Number.isInteger(mask?.height) && mask.height > 0
    && mask.data?.length === mask.width * mask.height
}

function isWhitePixel(red, green, blue, config) {
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const saturation = max === 0 ? 0 : (max - min) / max
  return max >= config.minimumWhiteValue && saturation <= config.maximumWhiteSaturation
}

function round(value) { return Math.round(value * 1000) / 1000 }
