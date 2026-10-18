const DEMO_RECORD_PREFIX = '[AI_DEMO:'

export function encodeInspectionRecordMetadata(record = {}) {
  if (record.decisionMode !== 'demo') return record.ngReason ?? null

  const version = String(record.thresholdVersion || 'unknown').replace(/[\]\r\n]/g, '')
  const calibration = String(record.calibrationStatus || 'uncalibrated_demo').replace(/[\]\r\n]/g, '')
  const marker = `${DEMO_RECORD_PREFIX}${version}:${calibration}]`
  const reason = record.ngReason?.trim()
  return reason ? `${marker} ${reason}` : marker
}

export function decodeInspectionRecordMetadata(value) {
  const text = String(value ?? '')
  const match = text.match(/^\[AI_DEMO:([^:\]]+):([^\]]+)\](?:\s+|$)/)
  if (!match) return { isDemo: false, thresholdVersion: null, calibrationStatus: null, ngReason: text || null }

  const ngReason = text.slice(match[0].length).trim()
  return {
    isDemo: true,
    thresholdVersion: match[1],
    calibrationStatus: match[2],
    ngReason: ngReason || null,
  }
}
