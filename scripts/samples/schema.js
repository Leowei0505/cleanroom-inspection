export function setSampleSplit(index, sample, split) {
  const allowed = ['UNASSIGNED', 'TRAIN', 'VALIDATION', 'TEST', 'EXCLUDED']
  if (!allowed.includes(split)) throw new Error('無效的資料切分。')
  if (!['UNASSIGNED', 'EXCLUDED'].includes(split)) {
    const groups = ['sourceName', 'sourceGroup', 'seriesGroup', 'imageGroup', 'personGroup', 'captureSession', 'itemType']
      .map((key) => [key, sample.source?.[key]])
      .filter(([, value]) => value)
    for (const other of index.samples) {
      if (other.sampleId === sample.sampleId || ['UNASSIGNED', 'EXCLUDED', split].includes(other.dataSplit)) continue
      const conflict = groups.find(([key, value]) => other.source?.[key] === value)
      if (conflict) throw new Error(`${conflict[0]}「${conflict[1]}」已有樣本切分為 ${other.dataSplit}，不能分到 ${split}。`)
    }
  }
  sample.dataSplit = split
}

export function setSampleSourceField(index, sample, key, value) {
  const allowed = ['sourceName', 'sourceGroup', 'seriesGroup', 'imageGroup', 'personGroup', 'captureSession', 'itemType']
  if (!allowed.includes(key)) throw new Error('無效的來源欄位。')
  if (value && !['UNASSIGNED', 'EXCLUDED'].includes(sample.dataSplit)) {
    const other = index.samples.find((candidate) => candidate.sampleId !== sample.sampleId
      && candidate.source?.[key] === value
      && !['UNASSIGNED', 'EXCLUDED', sample.dataSplit].includes(candidate.dataSplit))
    if (other) throw new Error(`${key}「${value}」已有樣本切分為 ${other.dataSplit}，不能用於 ${sample.dataSplit} 樣本。`)
  }
  sample.source ||= {}
  sample.source[key] = value
}
