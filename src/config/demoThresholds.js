export const DEMO_THRESHOLD_VERSION = 'phase5-demo-v2'
export const DEMO_THRESHOLD_STORAGE_KEY = 'cleanroom.demo-thresholds.phase5.v2'

const ROI_METADATA = Object.freeze({
  hood: { label: '無塵帽', initialValue: 0.70, source: 'vendor PASS leave-one-source-out scores (min 0.907) with an engineering margin for demo variation' },
  mask: { label: '口罩', initialValue: 0.65, source: 'vendor PASS leave-one-source-out scores (min 0.861) and current demo photo scores; unverified on diverse people' },
  fullSuit: { label: '無塵衣', initialValue: 0.65, source: 'vendor PASS leave-one-source-out scores (min 0.858) and current demo photo scores; unverified on diverse clothes' },
  zipper: { label: '拉鍊', initialValue: 0.70, source: 'vendor PASS leave-one-source-out scores (min 0.714); existing NG cases do not isolate zipper state' },
  leftHand: { label: '左手套', initialValue: 0.68, source: 'vendor PASS leave-one-source-out scores (min 0.790) and two existing bare-hand photos' },
  rightHand: { label: '右手套', initialValue: 0.68, source: 'vendor PASS leave-one-source-out scores (min 0.838) and two existing bare-hand photos' },
  leftFoot: { label: '左無塵鞋', initialValue: 0.70, source: 'vendor PASS leave-one-source-out scores (min 0.756); footwear NG evidence is indirect' },
  rightFoot: { label: '右無塵鞋', initialValue: 0.75, rejectBelow: 0.62, previousValue: 0.62, source: 'PASS acceptance set just below the lowest existing vendor PASS score (0.754753); scores from 0.62 to 0.75 stay UNKNOWN because existing PASS and NG examples overlap' },
})

export function getDemoThresholdConfig(storage = globalThis.localStorage) {
  let saved = {}
  try {
    const parsed = JSON.parse(storage?.getItem(DEMO_THRESHOLD_STORAGE_KEY) || 'null')
    if (parsed?.version === DEMO_THRESHOLD_VERSION && parsed?.thresholds && typeof parsed.thresholds === 'object') {
      saved = parsed.thresholds
    }
  } catch {
    saved = {}
  }

  return Object.fromEntries(Object.entries(ROI_METADATA).map(([roiId, metadata]) => {
    const threshold = saved[roiId]
    return [roiId, {
      roiId,
      label: metadata.label,
      threshold: Number.isFinite(threshold) && threshold >= 0 && threshold <= 1 ? threshold : metadata.initialValue,
      calibrationStatus: 'uncalibrated_demo',
      comparisonMethod: 'max_cosine_similarity',
      thresholdVersion: DEMO_THRESHOLD_VERSION,
      initialValue: metadata.initialValue,
      rejectBelow: metadata.rejectBelow ?? null,
      previousValue: metadata.previousValue ?? metadata.initialValue,
      initialValueSource: metadata.source,
    }]
  }))
}

export function saveDemoThreshold(roiId, value, storage = globalThis.localStorage) {
  if (!Object.hasOwn(ROI_METADATA, roiId)) throw new Error(`未知的 Demo ROI 門檻：${roiId}`)
  const threshold = Number(value)
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new Error('Demo 相似度門檻必須介於 0 到 1。')
  }
  const current = getDemoThresholdConfig(storage)
  const thresholds = Object.fromEntries(Object.entries(current).map(([id, config]) => [id, config.threshold]))
  thresholds[roiId] = threshold
  storage?.setItem(DEMO_THRESHOLD_STORAGE_KEY, JSON.stringify({ version: DEMO_THRESHOLD_VERSION, thresholds }))
  return getDemoThresholdConfig(storage)
}

export function resetDemoThresholds(storage = globalThis.localStorage) {
  storage?.removeItem(DEMO_THRESHOLD_STORAGE_KEY)
  return getDemoThresholdConfig(storage)
}

export function evaluateDemoScore(roiId, score, thresholdConfig) {
  if (!Number.isFinite(score) || !Number.isFinite(thresholdConfig?.threshold)) return 'UNKNOWN'
  if (roiId === 'rightFoot' && Number.isFinite(thresholdConfig.rejectBelow)
    && score >= thresholdConfig.rejectBelow && score < thresholdConfig.threshold) return 'UNKNOWN'
  return score >= thresholdConfig.threshold ? 'PASS' : 'NG'
}

export function evaluateFullSuitEvidence(maxCosine, topKMeanCosine, thresholdConfig) {
  const rawStatus = evaluateDemoScore('fullSuit', maxCosine, thresholdConfig)
  if (rawStatus !== 'PASS') return { status: rawStatus, rawStatus, consensusAvailable: Number.isFinite(topKMeanCosine) }
  if (!Number.isFinite(topKMeanCosine) || topKMeanCosine < thresholdConfig.threshold) {
    return { status: 'UNKNOWN', rawStatus, consensusAvailable: Number.isFinite(topKMeanCosine) }
  }
  return { status: 'PASS', rawStatus, consensusAvailable: true }
}
