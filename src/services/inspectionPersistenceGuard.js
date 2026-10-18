const ITEM_KEYS = Object.freeze(['hood', 'mask', 'suit', 'gloves', 'shoes'])

// Preserve explicit legacy booleans, but never infer NG from a missing result.
export function getInspectionItemStatuses(record = {}) {
  return Object.fromEntries(ITEM_KEYS.map((key) => {
    const item = record.items?.[key]
    const legacyPassed = record.results?.[key]
    const storedStatus = record[`${key}_status`]
    const legacyColumn = record[`${key}_passed`]
    const status = item?.status
      ?? (item?.passed === true ? 'PASS' : item?.passed === false ? 'NG' : null)
      ?? (['PASS', 'NG', 'UNKNOWN'].includes(storedStatus) ? storedStatus : null)
      ?? (legacyPassed === true ? 'PASS' : legacyPassed === false ? 'NG' : null)
      ?? (legacyColumn === 1 ? 'PASS' : legacyColumn === 0 ? 'NG' : 'UNKNOWN')
    return [key, status]
  }))
}

export function hasOnlyKnownInspectionStatuses(statuses = {}) {
  return ITEM_KEYS.every((key) => ['PASS', 'NG', 'UNKNOWN'].includes(statuses[key]))
}

export function hasExplicitInspectionItemStatuses(record = {}) {
  return ITEM_KEYS.every((key) => {
    const status = record.items?.[key]?.status ?? record[`${key}_status`]
    return ['PASS', 'NG', 'UNKNOWN'].includes(status)
      || typeof record.items?.[key]?.passed === 'boolean'
      || typeof record.results?.[key] === 'boolean'
  })
}

export function getOverallInspectionStatus(record = {}) {
  const status = record.overall_status ?? record.overallStatus ?? record.status
  if (['PASS', 'NG', 'UNKNOWN'].includes(status)) return status
  if (Number(record.passed) === 1) return 'PASS'
  if (Number(record.passed) === 0) return 'NG'
  return 'UNKNOWN'
}
