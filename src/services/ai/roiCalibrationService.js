export const ROI_CALIBRATION_TARGETS = Object.freeze({
  headBox: { candidateId: 'head', threshold: 0.75 },
  faceMaskBox: { candidateId: 'mask', threshold: 0.75 },
  bodyBox: { candidateId: 'fullSuit', threshold: 0.8 },
  zipperBox: { candidateId: 'zipper', threshold: 0.7 },
  leftGloveBox: { candidateId: 'leftHand', threshold: 0.7 },
  rightGloveBox: { candidateId: 'rightHand', threshold: 0.7 },
  leftShoeBox: { candidateId: 'leftFootCandidate', threshold: 0.75 },
  rightShoeBox: { candidateId: 'rightFootCandidate', threshold: 0.75 },
})

export function rectangleIou(a, b) {
  if (![a, b].every((box) => box && [box.x, box.y, box.width, box.height].every(Number.isFinite))) return null
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  const intersection = width * height
  const union = a.width * a.height + b.width * b.height - intersection
  return union > 0 ? intersection / union : 0
}

export function scoreRoiCalibration(samples, parameters = {}, round = 0) {
  const regions = {}
  for (const [targetKey, spec] of Object.entries(ROI_CALIBRATION_TARGETS)) {
    const entries = samples.map((sample) => {
      const target = sample.targets?.[targetKey]
      const source = sample.candidates?.[spec.candidateId]
      if (!target || !source) return { id: sample.id, status: 'NEEDS_HUMAN_REVIEW', reasonCode: 'candidate_or_target_missing', iou: null }
      const p = parameters[targetKey] || {}
      const scaleX = clamp(p.scaleX ?? 1, 0.5, 1.6)
      const scaleY = clamp(p.scaleY ?? 1, 0.5, 1.6)
      const dx = clamp(p.offsetX ?? 0, -0.12, 0.12)
      const dy = clamp(p.offsetY ?? 0, -0.12, 0.12)
      const rawPredicted = {
        x: source.x + source.width * (1 - scaleX) / 2 + dx,
        y: source.y + source.height * (1 - scaleY) / 2 + dy,
        width: source.width * scaleX,
        height: source.height * scaleY,
      }
      const predicted = clipBox(rawPredicted)
      const iou = rectangleIou(predicted, target)
      const oppositeKey = targetKey.startsWith('left') ? targetKey.replace(/^left/, 'right') : targetKey.startsWith('right') ? targetKey.replace(/^right/, 'left') : null
      const opposite = oppositeKey ? sample.targets?.[oppositeKey] : null
      const wrongSideOverlap = opposite ? boxIntersectionRatio(predicted, opposite) : 0
      const allowedNesting = new Set(['headBox:faceMaskBox', 'bodyBox:zipperBox', 'bodyBox:leftGloveBox', 'bodyBox:rightGloveBox', 'bodyBox:leftShoeBox', 'bodyBox:rightShoeBox'])
      const crossPartOverlap = Object.entries(sample.targets || {}).reduce((maximum, [otherKey, otherTarget]) => {
        if (otherKey === targetKey || otherKey === oppositeKey || allowedNesting.has(`${targetKey}:${otherKey}`) || allowedNesting.has(`${otherKey}:${targetKey}`)) return maximum
        return Math.max(maximum, boxIntersectionRatio(predicted, otherTarget))
      }, 0)
      const imageSize = sample.imageSize || { width: 1, height: 1 }
      const diagonal = Math.hypot(imageSize.width, imageSize.height)
      const centerOffset = Math.hypot(
        (predicted.x + predicted.width / 2 - target.x - target.width / 2) * imageSize.width,
        (predicted.y + predicted.height / 2 - target.y - target.height / 2) * imageSize.height,
      ) / Math.max(1, diagonal)
      const widthError = (predicted.width - target.width) / target.width
      const heightError = (predicted.height - target.height) / target.height
      const areaRatio = predicted.width * predicted.height / (target.width * target.height)
      return {
        id: sample.id, status: iou >= spec.threshold && wrongSideOverlap <= 0.15 ? 'PASS' : 'NEEDS_HUMAN_REVIEW',
        predicted, target, iou, centerOffset, widthError, heightError, areaRatio, wrongSideOverlap, crossPartOverlap,
        clipped: rawPredicted.x < 0 || rawPredicted.y < 0 || rawPredicted.x + rawPredicted.width > 1 || rawPredicted.y + rawPredicted.height > 1,
        backgroundRatio: sample.backgroundRatios?.[spec.candidateId] ?? null,
      }
    })
    const valid = entries.filter((entry) => Number.isFinite(entry.iou))
    const meanIou = valid.length ? valid.reduce((sum, entry) => sum + entry.iou, 0) / valid.length : null
    const meanAreaExcess = valid.length ? valid.reduce((sum, entry) => sum + Math.max(0, entry.areaRatio - 1), 0) / valid.length : null
    const meanWrongSide = valid.length ? valid.reduce((sum, entry) => sum + entry.wrongSideOverlap, 0) / valid.length : null
    const meanCrossPart = valid.length ? valid.reduce((sum, entry) => sum + entry.crossPartOverlap, 0) / valid.length : null
    regions[targetKey] = {
      candidateId: spec.candidateId, targetIou: spec.threshold, meanIou,
      status: meanIou !== null && meanIou >= spec.threshold && valid.every((entry) => entry.wrongSideOverlap <= 0.15 && !entry.clipped) ? 'PASS' : 'NEEDS_HUMAN_REVIEW',
      meanThresholdMet: meanIou !== null && meanIou >= spec.threshold,
      allSamplesMeetThreshold: entries.length > 0 && entries.every((entry) => entry.status === 'PASS'),
      objective: meanIou === null ? null : meanIou - meanAreaExcess * 0.12 - meanWrongSide * 0.35 - meanCrossPart * 0.15,
      meanCrossPartOverlap: meanCrossPart,
      entries,
    }
  }
  const objectives = Object.values(regions).map(({ objective }) => objective).filter(Number.isFinite)
  return { round, parameters: structuredClone(parameters), meanObjective: objectives.length ? objectives.reduce((a, b) => a + b, 0) / objectives.length : null, regions }
}

export function calibrateRoiParameters(samples, maxRounds = 8) {
  const parameters = Object.fromEntries(Object.keys(ROI_CALIBRATION_TARGETS).map((key) => [key, { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0 }]))
  const rounds = [scoreRoiCalibration(samples, parameters, 0)]
  for (let round = 1; round <= Math.min(8, Math.max(0, maxRounds)); round += 1) {
    const previous = rounds.at(-1)
    if (Object.values(previous.regions).every((region) => region.status === 'PASS')) break
    let changed = false
    for (const [targetKey, spec] of Object.entries(ROI_CALIBRATION_TARGETS)) {
      const entries = previous.regions[targetKey].entries.filter((entry) => entry.predicted && entry.target)
      if (!entries.length) continue
      const deltas = entries.reduce((acc, entry) => {
        acc.scaleX += entry.target.width / entry.predicted.width
        acc.scaleY += entry.target.height / entry.predicted.height
        acc.offsetX += entry.target.x + entry.target.width / 2 - entry.predicted.x - entry.predicted.width / 2
        acc.offsetY += entry.target.y + entry.target.height / 2 - entry.predicted.y - entry.predicted.height / 2
        return acc
      }, { scaleX: 0, scaleY: 0, offsetX: 0, offsetY: 0 })
      for (const name of Object.keys(deltas)) deltas[name] /= entries.length
      const current = parameters[targetKey]
      const proposed = {
        scaleX: clamp(current.scaleX * (1 + clamp(deltas.scaleX - 1, -0.2, 0.2) * 0.5), 0.5, 1.6),
        scaleY: clamp(current.scaleY * (1 + clamp(deltas.scaleY - 1, -0.2, 0.2) * 0.5), 0.5, 1.6),
        offsetX: clamp(current.offsetX + deltas.offsetX * 0.5, -0.12, 0.12),
        offsetY: clamp(current.offsetY + deltas.offsetY * 0.5, -0.12, 0.12),
      }
      if (Object.keys(proposed).some((key) => Math.abs(proposed[key] - current[key]) > 1e-6)) changed = true
      parameters[targetKey] = proposed
    }
    const candidate = scoreRoiCalibration(samples, parameters, round)
    if (!changed || (Number.isFinite(previous.meanObjective) && candidate.meanObjective <= previous.meanObjective + 1e-8)) {
      // Keep the best bounded step; calibration targets are not an independent test set.
      break
    }
    rounds.push(candidate)
  }
  return { parameters, rounds, maxRounds: Math.min(8, Math.max(0, maxRounds)) }
}

export function applyRoiCalibration(box, parameter = {}) {
  if (!box) return null
  const scaleX = clamp(parameter.scaleX ?? 1, 0.5, 1.6)
  const scaleY = clamp(parameter.scaleY ?? 1, 0.5, 1.6)
  return clipBox({
    x: box.x + box.width * (1 - scaleX) / 2 + clamp(parameter.offsetX ?? 0, -0.12, 0.12),
    y: box.y + box.height * (1 - scaleY) / 2 + clamp(parameter.offsetY ?? 0, -0.12, 0.12),
    width: box.width * scaleX,
    height: box.height * scaleY,
  })
}

export function createCalibratedPoseCandidates(candidates, fullSuitRoi, parameters = {}) {
  const targetById = {
    head: 'headBox', mask: 'faceMaskBox', zipper: 'zipperBox', leftHand: 'leftGloveBox', rightHand: 'rightGloveBox',
    leftFootCandidate: 'leftShoeBox', rightFootCandidate: 'rightShoeBox',
  }
  const output = (candidates || []).map((candidate) => {
    const targetKey = targetById[candidate.id]
    if (!targetKey || !candidate.analysisBounds) return candidate
    return {
      ...candidate,
      originalAnalysisBounds: candidate.analysisBounds,
      analysisBounds: applyRoiCalibration(candidate.analysisBounds, parameters[targetKey]),
      calibrationTarget: targetKey,
      geometrySource: 'three-user-drawn-calibration-targets-experiment-only',
    }
  })
  if (fullSuitRoi) {
    const parameter = parameters.bodyBox
    output.push({
      id: 'fullSuitCalibration', label: '身體主體校正候選', available: fullSuitRoi.quality?.valid !== false,
      reasonCode: fullSuitRoi.quality?.reasonCode || 'ok', originalAnalysisBounds: fullSuitRoi,
      analysisBounds: applyRoiCalibration(fullSuitRoi, parameter), calibrationTarget: 'bodyBox',
      landmarksUsed: fullSuitRoi.quality?.landmarksUsed || [], geometrySource: 'three-user-drawn-calibration-targets-experiment-only',
    })
  }
  return output
}

function clipBox(box) {
  const x = Math.max(0, Math.min(1, box.x))
  const y = Math.max(0, Math.min(1, box.y))
  const right = Math.max(x, Math.min(1, box.x + box.width))
  const bottom = Math.max(y, Math.min(1, box.y + box.height))
  return { x, y, width: right - x, height: bottom - y }
}

function boxIntersectionRatio(a, b) {
  if (!a || !b || a.width <= 0 || a.height <= 0) return 0
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return width * height / (a.width * a.height)
}

function clamp(value, min, max) { return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min)) }
