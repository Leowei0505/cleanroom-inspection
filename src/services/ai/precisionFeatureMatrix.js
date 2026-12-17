function normalize(vector) {
  const magnitude = Math.max(1e-7, Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)))
  return Float32Array.from(vector, (value) => value / magnitude)
}

/** Match precision_train.matrix by concatenating visual and color features per ROI. */
export function buildPrecisionFeatureMatrix(regions, colorRatio, features, colors) {
  const row = []
  for (const region of regions) {
    row.push(...features[region], ...normalize(colors[region]).map((value) => value * colorRatio))
  }
  return normalize(row)
}
