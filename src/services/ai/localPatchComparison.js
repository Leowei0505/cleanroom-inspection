const GRID = Object.freeze({ height: 7, width: 7, patchCount: 49, featureDimension: 40 })

export function compareLocalPatchFeatures(currentFeatures, referenceBank, spatialRadius = 1, topFraction = 0.1, regionLabel = 'ROI') {
  const totalStart = performance.now()
  const queryPatches = currentFeatures?.patches
  const sourceRecords = referenceBank?.sources
  const referencePatches = Array.isArray(sourceRecords)
    ? sourceRecords.flatMap((source) => (source.patches || []).map((patch) => ({ ...patch, sourceIndex: source.frame_id || source.source_hash })))
    : []
  if (!Array.isArray(queryPatches) || queryPatches.length !== GRID.patchCount || !referencePatches.length
    || referencePatches.some(({ vector }) => !isValidVector(vector))) {
    return { available: false, reason: `缺少有效 ${regionLabel} Patch 或標準 Patch Bank。` }
  }

  const distanceStartedAt = performance.now()
  const globalDistances = []
  const spatialDistances = []
  for (const query of queryPatches) {
    if (!isValidVector(query.vector)) return { available: false, reason: `${regionLabel} Patch 向量包含無效值。` }
    let globalNearest = Number.POSITIVE_INFINITY
    let spatialNearest = Number.POSITIVE_INFINITY
    for (const reference of referencePatches) {
      const distance = 1 - dot(query.vector, reference.vector)
      globalNearest = Math.min(globalNearest, distance)
      if (Math.abs(query.x - reference.x) <= spatialRadius && Math.abs(query.y - reference.y) <= spatialRadius) {
        spatialNearest = Math.min(spatialNearest, distance)
      }
    }
    if (!Number.isFinite(globalNearest)) return { available: false, reason: 'Patch 距離計算無有效結果。' }
    globalDistances.push(globalNearest)
    spatialDistances.push(Number.isFinite(spatialNearest) ? spatialNearest : globalNearest)
  }
  const distanceMs = performance.now() - distanceStartedAt

  const aggregationStartedAt = performance.now()
  const topK = Math.max(1, Math.min(queryPatches.length, Math.ceil(queryPatches.length * topFraction)))
  const global = aggregate(globalDistances, topK)
  const spatial = aggregate(spatialDistances, topK)
  return {
    available: true,
    primaryMethod: 'topKMean',
    topK,
    patchCount: queryPatches.length,
    referencePatchCount: referencePatches.length,
    referenceSourceCount: sourceRecords.length,
    featureLayer: currentFeatures.layer || 'features.6',
    featureMap: currentFeatures.map || [14, 14, 40],
    pooledGrid: currentFeatures.grid || [7, 7],
    featureDimension: GRID.featureDimension,
    distanceMethod: 'cosine distance (1 - normalized cosine similarity)',
    spatialRadius,
    global,
    spatial,
    heatmap: { width: 7, height: 7, global: globalDistances.map(round), spatial: spatialDistances.map(round) },
    timings: {
      patchDistanceMs: round(distanceMs),
      anomalyAggregationMs: round(performance.now() - aggregationStartedAt),
      totalMs: round(performance.now() - totalStart),
    },
  }
}

export function compareHandPatchFeatures(currentFeatures, bank, spatialRadius = 1, topFraction = 0.1) {
  return compareLocalPatchFeatures(currentFeatures, bank, spatialRadius, topFraction, 'Hand')
}

export function compareFootPatchFeatures(currentFeatures, bank, spatialRadius = 1, topFraction = 0.1) {
  return compareLocalPatchFeatures(currentFeatures, bank, spatialRadius, topFraction, 'Foot')
}

function aggregate(distances, topK) {
  const sorted = [...distances].sort((first, second) => second - first)
  return {
    meanPatchAnomaly: round(distances.reduce((sum, value) => sum + value, 0) / distances.length),
    topKPatchAnomaly: round(sorted.slice(0, topK).reduce((sum, value) => sum + value, 0) / topK),
    maximumPatchAnomaly: round(sorted[0]),
  }
}

function dot(first, second) {
  let result = 0
  for (let index = 0; index < first.length; index += 1) result += first[index] * second[index]
  return Math.max(-1, Math.min(1, result))
}

function isValidVector(vector) {
  if (!vector || vector.length !== GRID.featureDimension) return false
  let sumSquares = 0
  for (const value of vector) {
    if (!Number.isFinite(value)) return false
    sumSquares += value * value
  }
  return Math.abs(Math.sqrt(sumSquares) - 1) <= 0.02
}

function round(value) { return Number(value.toFixed(6)) }
