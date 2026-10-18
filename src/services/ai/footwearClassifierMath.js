export function predictFootwear(model, embedding, pixelBounds) {
  if (!(Array.isArray(embedding) || embedding instanceof Float32Array) || embedding.length !== model.featureDimension
    || !Array.from(embedding).every(Number.isFinite)) {
    return { status: 'UNKNOWN', passProbability: null, inferenceMs: 0, reason: 'MobileNet 576 維特徵缺失或無效。' }
  }
  const widthPx = pixelBounds?.width
  const heightPx = pixelBounds?.height
  if (!Number.isFinite(widthPx) || !Number.isFinite(heightPx)
    || widthPx < model.decision.minimumRoiWidthPx || heightPx < model.decision.minimumRoiHeightPx) {
    return {
      status: 'UNKNOWN',
      passProbability: null,
      inferenceMs: 0,
      reason: `Foot ROI 太小（${Number.isFinite(widthPx) ? widthPx : 0} × ${Number.isFinite(heightPx) ? heightPx : 0} px），分類信心不足。`,
    }
  }

  const startedAt = globalThis.performance?.now?.() ?? Date.now()
  let logit = model.bias
  for (let index = 0; index < model.featureDimension; index += 1) logit += model.weights[index] * embedding[index]
  const passProbability = 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, logit))))
  const inferenceMs = round((globalThis.performance?.now?.() ?? Date.now()) - startedAt)
  const { passAtOrAbove, ngAtOrBelow } = model.decision
  const status = passProbability >= passAtOrAbove
    ? 'PASS'
    : passProbability <= ngAtOrBelow ? 'NG' : 'UNKNOWN'
  return {
    status,
    passProbability: round(passProbability, 8),
    logit: round(logit, 8),
    confidenceBand: { ngAtOrBelow, passAtOrAbove },
    inferenceMs,
    calibrationStatus: model.decision.calibrationStatus,
    reason: status === 'UNKNOWN'
      ? `鞋類分類 PASS 機率 ${passProbability.toFixed(3)} 落在實驗性信心區間。`
      : '',
  }
}

function round(value, digits = 1) {
  return Math.round(value * (10 ** digits)) / (10 ** digits)
}
