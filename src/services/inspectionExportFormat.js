import { getInspectionItemStatuses, getOverallInspectionStatus } from './inspectionPersistenceGuard.js'
import { decodeInspectionRecordMetadata } from './demoRecordMetadata.js'
import { parseInspectionRoiData } from '../utils/inspectionRoiAnnotations.js'

const EXPORT_ITEMS = Object.freeze([
  { key: 'hood', label: '無塵帽' },
  { key: 'mask', label: '口罩' },
  { key: 'suit', label: '無塵衣' },
  { key: 'gloves', label: '手套' },
  { key: 'shoes', label: '無塵鞋' },
])

export function createInspectionExportBasename(record = {}) {
  const date = String(record.inspect_time || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  const timestamp = date ? `${date[1]}${date[2]}${date[3]}-${date[4]}${date[5]}${date[6]}` : 'undated'
  const code = String(record.inspection_code || `inspection-${record.id ?? 'unknown'}`)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return `${timestamp}_${code || `inspection-${record.id ?? 'unknown'}`}`
}

export function createInspectionExportJson(record = {}, { photoFile = null, timezone = getTimezone() } = {}) {
  const itemStatuses = getInspectionItemStatuses(record)
  const overallStatus = getOverallInspectionStatus(record)
  const metadata = decodeInspectionRecordMetadata(record.ng_reason)
  const analysis = parseSavedAnalysis(record.analysis_json)
  const items = EXPORT_ITEMS.map(({ key, label }) => ({
    key,
    name: label,
    status: itemStatuses[key] || 'UNKNOWN',
    passed: itemStatuses[key] === 'PASS' ? true : itemStatuses[key] === 'NG' ? false : null,
  }))

  return {
    schemaVersion: 1,
    inspectionCode: record.inspection_code || null,
    capturedAt: record.inspect_time || null,
    timezone,
    operator: {
      number: record.operator_no ?? null,
      name: record.operator_name || null,
    },
    verdict: overallStatus,
    requiredItems: items.map(({ key }) => key.toUpperCase()),
    items,
    analysisMillis: finiteOrNull(record.inference_time),
    modelVersion: analysis?.modelVersion || metadata.modelVersion || null,
    modelVersionRecorded: Boolean(analysis?.modelVersion || metadata.modelVersion),
    sourceType: record.source_type || null,
    analysisNote: metadata.ngReason || null,
    analysis,
    maskNoseCoverage: metadata.maskNoseCoverage || null,
    photo: photoFile,
    photoAvailable: Boolean(photoFile),
    imageDimensions: parseInspectionRoiData(record.roi_json)
      ? {
          width: parseInspectionRoiData(record.roi_json).imageWidth,
          height: parseInspectionRoiData(record.roi_json).imageHeight,
        }
      : null,
    regions: parseInspectionRoiData(record.roi_json)?.rois || [],
  }
}

export function createInspectionTimingJson(record = {}) {
  const analysis = parseSavedAnalysis(record.analysis_json)
  const detailedTimings = analysis?.timings || null
  return {
    schemaVersion: 1,
    inspectionCode: record.inspection_code || null,
    capturedAt: record.inspect_time || null,
    timingClock: 'stored inspection record',
    analysisMillis: finiteOrNull(record.inference_time),
    endToEndMillis: finiteOrNull(detailedTimings?.endToEndMs),
    stageTimings: detailedTimings,
    note: detailedTimings ? '各階段耗時由檢查確認時保存。' : '此筆歷史紀錄未保存模型階段的細項耗時。',
  }
}

export function createInspectionExportReadme({ recordCount = 0, photoCount = 0, missingPhotoCount = 0 } = {}) {
  return [
    '無塵衣穿戴檢查資料匯出',
    '',
    `檢查紀錄：${recordCount} 筆`,
    `照片：${photoCount} 張`,
    `未附照片：${missingPhotoCount} 筆`,
    '',
    '每筆紀錄以同一檔名前綴配對照片、判定 JSON 與辨識耗時 JSON。',
    'JSON 包含整體結果、五項檢查狀態、操作員、定位區域與 App 可取得的判讀資料。',
    '若舊紀錄的照片已無法讀取，仍會匯出該筆 JSON，photoAvailable 會標示為 false。',
    '新版儲存的檢查會包含模型版本、模型證據及可用的分階段耗時。',
    '舊版歷史紀錄沒有保存的模型版本或階段耗時會留空，不會推測或補造。',
  ].join('\n')
}

function parseSavedAnalysis(value) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function finiteOrNull(value) {
  const numeric = Number(value)
  return value !== null && value !== undefined && Number.isFinite(numeric) ? numeric : null
}

function getTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null
  } catch {
    return null
  }
}
