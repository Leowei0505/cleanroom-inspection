const DEMO_RECORD_PREFIX = '[AI_DEMO:'

export function encodeInspectionRecordMetadata(record = {}) {
  const metadata = encodeDecisionMetadata(record)
  const mask = record.regions?.mask?.analysisEvidence?.noseCoverageClassifier
  if (!mask) return metadata
  const evidence = JSON.stringify({ modelVersion: mask.modelVersion, scope: mask.scope, status: mask.status, score: mask.score, rejectBand: mask.rejectBand })
  return `[AI_MASK_NOSE:${encodeURIComponent(evidence)}]${metadata ? ` ${metadata}` : ''}`
}

function encodeDecisionMetadata(record) {
  if (record.decisionMode === 'teacher_yolo_pose_experiment') {
    const experiment = JSON.stringify({
      decisionMode: record.decisionMode,
      modelVersion: record.yoloPoseFusion?.modelVersion || null,
      personModelVersion: record.yoloPoseFusion?.personModelVersion || null,
      baselineStatus: record.baselineDecision?.overallStatus || null,
      experimentStatus: record.overallStatus || record.status || null,
      baselineItems: record.baselineDecision?.items || null,
    })
    const reason = record.ngReason?.trim()
    return `[AI_EXPERIMENT:v1]${experiment}${reason ? ` ${reason}` : ''}`
  }
  if (record.decisionMode !== 'demo') return record.ngReason ?? null

  const version = String(record.thresholdVersion || 'unknown').replace(/[\]\r\n]/g, '')
  const calibration = String(record.calibrationStatus || 'uncalibrated_demo').replace(/[\]\r\n]/g, '')
  const marker = `${DEMO_RECORD_PREFIX}${version}:${calibration}]`
  const reason = record.ngReason?.trim()
  return reason ? `${marker} ${reason}` : marker
}

export function decodeInspectionRecordMetadata(value) {
  const text = String(value ?? '')
  const match = text.match(/^\[AI_MASK_NOSE:([^\]]+)\](?:\s+|$)/)
  if (!match) return decodeDecisionMetadata(text)
  try {
    const maskNoseCoverage = JSON.parse(decodeURIComponent(match[1]))
    return { ...decodeDecisionMetadata(text.slice(match[0].length)), maskNoseCoverage }
  } catch {
    return decodeDecisionMetadata(text)
  }
}

function decodeDecisionMetadata(value) {
  const text = String(value ?? '')
  const experimentMatch = text.match(/^\[AI_EXPERIMENT:v1\](\{[^\r\n]*\})(?:\s+|$)/)
  if (experimentMatch) {
    let experiment = {}
    try { experiment = JSON.parse(experimentMatch[1]) } catch { /* preserve the rest as a plain reason */ }
    return {
      isDemo: false,
      isExperiment: true,
      decisionMode: experiment.decisionMode || 'teacher_yolo_pose_experiment',
      modelVersion: experiment.modelVersion || null,
      personModelVersion: experiment.personModelVersion || null,
      baselineStatus: experiment.baselineStatus || null,
      experimentStatus: experiment.experimentStatus || null,
      baselineItems: experiment.baselineItems || null,
      thresholdVersion: null,
      calibrationStatus: null,
      ngReason: text.slice(experimentMatch[0].length).trim() || null,
    }
  }
  const match = text.match(/^\[AI_DEMO:([^:\]]+):([^\]]+)\](?:\s+|$)/)
  if (!match) return { isDemo: false, isExperiment: false, thresholdVersion: null, calibrationStatus: null, ngReason: text || null }

  const ngReason = text.slice(match[0].length).trim()
  return {
    isDemo: true,
    isExperiment: false,
    thresholdVersion: match[1],
    calibrationStatus: match[2],
    ngReason: ngReason || null,
  }
}
