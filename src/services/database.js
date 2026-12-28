import { Capacitor } from '@capacitor/core'
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite'
import { createInspectionCode, formatInspectionDate } from '../utils/inspectionCode'
import { getInspectionItemStatuses, hasExplicitInspectionItemStatuses, hasOnlyKnownInspectionStatuses } from './inspectionPersistenceGuard.js'
import { encodeInspectionRecordMetadata } from './demoRecordMetadata.js'
import { serializeInspectionRoiData } from '../utils/inspectionRoiAnnotations.js'
import { deleteInspectionPhoto } from './inspectionPhotoStorage.js'
import { getHistoryRetentionDays } from './historyRetentionService.js'

export const DATABASE_NAME = 'cleanroom_inspection'
export const inspectionItems = ['無塵帽', '口罩', '無塵衣', '手套', '無塵鞋']
export const INSPECTION_RECORDS_CHANGED_EVENT = 'inspection-records-changed'

const sqlite = new SQLiteConnection(CapacitorSQLite)
let databaseConnection
let initializationPromise

function localDateTime(date = new Date()) {
  const datePart = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const timePart = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`
  return `${datePart} ${timePart}`
}

async function persistWebDatabase() {
  if (Capacitor.getPlatform() === 'web') {
    await sqlite.saveToStore(DATABASE_NAME)
  }
}

async function getNextInspectionCode(date = new Date()) {
  const datePart = formatInspectionDate(date)
  const prefix = `CR-${datePart}-`
  const result = await databaseConnection.query(
    'SELECT inspection_code FROM inspections WHERE inspection_code LIKE ?',
    [`${prefix}%`],
  )
  const lastSequence = (result.values ?? []).reduce((highest, row) => {
    const sequence = Number(row.inspection_code.slice(prefix.length))
    return Number.isFinite(sequence) ? Math.max(highest, sequence) : highest
  }, 0)

  return createInspectionCode(datePart, lastSequence + 1)
}

async function getOperatorId(operatorNo, transaction = true) {
  await databaseConnection.run('INSERT OR IGNORE INTO operators (operator_no, name) VALUES (?, ?)', [operatorNo, null], transaction)
  const result = await databaseConnection.query('SELECT id FROM operators WHERE operator_no = ?', [operatorNo])
  return result.values?.[0]?.id
}

async function seedInitialDataOnce() {
  const seed = await databaseConnection.query('SELECT value FROM app_metadata WHERE key = ?', ['test_seed_v1'])
  if (seed.values?.length) return

  await databaseConnection.beginTransaction()
  try {
    await databaseConnection.run('INSERT OR IGNORE INTO operators (operator_no, name) VALUES (?, ?)', [0, null], false)
    await databaseConnection.run('INSERT OR IGNORE INTO operators (operator_no, name) VALUES (?, ?)', [1, null], false)
    const operator0 = await getOperatorId(0, false)
    const operator1 = await getOperatorId(1, false)
    const inspectedAt = localDateTime()

    await databaseConnection.run(
      `INSERT OR IGNORE INTO inspections
        (inspection_code, operator_id, inspect_time, passed, hood_passed, mask_passed, suit_passed, gloves_passed, shoes_passed, ng_reason, image_path, inference_time)
       VALUES (?, ?, ?, 1, 1, 1, 1, 1, 1, NULL, ?, 0)`,
      [createInspectionCode(new Date(), 1), operator0, inspectedAt, '/test-images/pass_001.jpg'],
      false,
    )
    await databaseConnection.run(
      `INSERT OR IGNORE INTO inspections
        (inspection_code, operator_id, inspect_time, passed, hood_passed, mask_passed, suit_passed, gloves_passed, shoes_passed, ng_reason, image_path, inference_time)
       VALUES (?, ?, ?, 0, 1, 1, 1, 1, 0, ?, ?, 0)`,
      [createInspectionCode(new Date(), 2), operator1, inspectedAt, '無塵鞋未通過', '/test-images/ng_001.jpg'],
      false,
    )
    await databaseConnection.run('INSERT INTO app_metadata (key, value) VALUES (?, ?)', ['test_seed_v1', 'done'], false)
    await databaseConnection.commitTransaction()
    await persistWebDatabase()
  } catch (error) {
    const transaction = await databaseConnection.isTransactionActive()
    if (transaction.result) await databaseConnection.rollbackTransaction()
    throw error
  }
}

export function initializeDatabase() {
  if (initializationPromise) return initializationPromise

  initializationPromise = (async () => {
    if (Capacitor.getPlatform() === 'web') {
      await sqlite.initWebStore()
    }

    const consistency = await sqlite.checkConnectionsConsistency()
    const existing = await sqlite.isConnection(DATABASE_NAME, false)
    if (consistency.result && existing.result) {
      databaseConnection = await sqlite.retrieveConnection(DATABASE_NAME, false)
    } else {
      databaseConnection = await sqlite.createConnection(DATABASE_NAME, false, 'no-encryption', 1, false)
    }

    await databaseConnection.open()
    await databaseConnection.execute('PRAGMA foreign_keys = ON;', false)
    await databaseConnection.execute(`
      CREATE TABLE IF NOT EXISTS operators (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        operator_no INTEGER NOT NULL UNIQUE,
        name TEXT
      );
      CREATE TABLE IF NOT EXISTS inspections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        inspection_code TEXT NOT NULL UNIQUE,
        operator_id INTEGER NOT NULL,
        inspect_time TEXT NOT NULL,
        passed INTEGER NOT NULL,
        hood_passed INTEGER NOT NULL,
        mask_passed INTEGER NOT NULL,
        suit_passed INTEGER NOT NULL,
        gloves_passed INTEGER NOT NULL,
        shoes_passed INTEGER NOT NULL,
        overall_status TEXT,
        hood_status TEXT,
        mask_status TEXT,
        suit_status TEXT,
        gloves_status TEXT,
        shoes_status TEXT,
        roi_json TEXT,
        analysis_json TEXT,
        source_type TEXT NOT NULL DEFAULT 'legacy',
        ng_reason TEXT,
        image_path TEXT,
        inference_time REAL DEFAULT 0,
        FOREIGN KEY (operator_id) REFERENCES operators(id)
      );
      CREATE TABLE IF NOT EXISTS app_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
    await ensureInspectionStatusColumns(databaseConnection)
    if (import.meta.env.VITE_GITHUB_PAGES !== 'true') await seedInitialDataOnce()
    await markLegacyRecordSources(databaseConnection)
    try {
      await cleanupExpiredInspections()
    } catch (error) {
      console.warn('清理到期檢查紀錄失敗，App 啟動時會再次嘗試：', error)
    }
    await persistWebDatabase()
    return databaseConnection
  })().catch((error) => {
    initializationPromise = undefined
    throw error
  })

  return initializationPromise
}

export async function cleanupExpiredInspections() {
  const retentionDays = getHistoryRetentionDays()
  if (!retentionDays) return 0

  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - retentionDays)
  const cutoffText = localDateTime(cutoff)
  const db = databaseConnection || await requireDatabase()
  const expired = await db.query('SELECT image_path FROM inspections WHERE inspect_time < ?', [cutoffText])
  const deleted = await db.run('DELETE FROM inspections WHERE inspect_time < ?', [cutoffText])

  for (const { image_path: path } of expired.values ?? []) await deleteInspectionPhoto(path)
  await persistWebDatabase()
  return Number(deleted.changes?.changes ?? deleted.changes ?? 0)
}

export async function deleteAllInspectionRecords() {
  const db = await requireDatabase()
  const existing = await db.query('SELECT image_path FROM inspections')
  const result = await db.run('DELETE FROM inspections')

  for (const { image_path: path } of existing.values ?? []) {
    await deleteInspectionPhoto(path)
  }
  await persistWebDatabase()
  const deletedCount = Number(result.changes?.changes ?? result.changes ?? 0)
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(INSPECTION_RECORDS_CHANGED_EVENT))
  return deletedCount
}

async function ensureInspectionStatusColumns(db) {
  const existing = await db.query('PRAGMA table_info(inspections)')
  const columns = new Set((existing.values ?? []).map(({ name }) => name))
  const additions = [
    ['overall_status', 'TEXT'], ['hood_status', 'TEXT'], ['mask_status', 'TEXT'],
    ['suit_status', 'TEXT'], ['gloves_status', 'TEXT'], ['shoes_status', 'TEXT'],
    ['roi_json', 'TEXT'],
    ['analysis_json', 'TEXT'],
    ['source_type', "TEXT NOT NULL DEFAULT 'legacy'"],
  ]
  for (const [name, definition] of additions) {
    if (!columns.has(name)) await db.execute(`ALTER TABLE inspections ADD COLUMN ${name} ${definition}`)
  }
  await db.run(`UPDATE inspections SET overall_status = CASE WHEN passed = 1 THEN 'PASS' ELSE 'NG' END WHERE overall_status IS NULL`)
  for (const [name, column] of [['hood_status', 'hood_passed'], ['mask_status', 'mask_passed'], ['suit_status', 'suit_passed'], ['gloves_status', 'gloves_passed'], ['shoes_status', 'shoes_passed']]) {
    await db.run(`UPDATE inspections SET ${name} = CASE WHEN ${column} = 1 THEN 'PASS' ELSE 'NG' END WHERE ${name} IS NULL`)
  }
}

async function markLegacyRecordSources(db) {
  await db.run(`UPDATE inspections SET source_type = 'ai_demo'
    WHERE source_type = 'legacy' AND instr(COALESCE(ng_reason, ''), '[AI_DEMO:') > 0`)
  await db.run(`UPDATE inspections SET source_type = 'simulation_seed'
    WHERE source_type = 'legacy' AND image_path IN ('/test-images/pass_001.jpg', '/test-images/ng_001.jpg')`)
}

async function requireDatabase() {
  await initializeDatabase()
  return databaseConnection
}

function buildInspectionQuery({ passed, status, startDate, endDate, sourceType, includeSimulated = false } = {}) {
  const conditions = includeSimulated ? [] : ["inspections.source_type NOT IN ('simulation_seed', 'manual_simulation')"]
  const values = []
  const requestedStatus = status ?? (passed === undefined ? null : passed ? 'PASS' : 'NG')
  if (sourceType) {
    conditions.push('inspections.source_type = ?')
    values.push(sourceType)
  }
  if (requestedStatus) {
    conditions.push(`COALESCE(inspections.overall_status, CASE WHEN inspections.passed = 1 THEN 'PASS' ELSE 'NG' END) = ?`)
    values.push(requestedStatus)
  }
  if (startDate) {
    conditions.push('date(inspections.inspect_time) >= date(?)')
    values.push(startDate)
  }
  if (endDate) {
    conditions.push('date(inspections.inspect_time) <= date(?)')
    values.push(endDate)
  }
  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  return {
    sql: `SELECT inspections.*, operators.operator_no, operators.name AS operator_name
      FROM inspections JOIN operators ON operators.id = inspections.operator_id
      ${whereClause}
      ORDER BY inspections.inspect_time DESC, inspections.id DESC`,
    values,
  }
}

export async function getInspections(filters = {}) {
  const db = await requireDatabase()
  const query = buildInspectionQuery(filters)
  const result = await db.query(query.sql, query.values)
  return result.values ?? []
}

export async function getAllInspections(filters = {}) {
  return getInspections(filters)
}

// Bound each SQLite response when exporting long histories. The high-water
// mark keeps newly created records out of an export already in progress.
export async function getInspectionExportSnapshot() {
  const db = await requireDatabase()
  const result = await db.query(`SELECT COALESCE(MAX(inspections.id), 0) AS maxId, COUNT(*) AS total
    FROM inspections JOIN operators ON operators.id = inspections.operator_id
    WHERE inspections.source_type NOT IN ('simulation_seed', 'manual_simulation')`)
  return { maxId: Number(result.values?.[0]?.maxId || 0), total: Number(result.values?.[0]?.total || 0) }
}

export async function* iterateInspectionExportPages(snapshot, pageSize = 24) {
  const db = await requireDatabase()
  const limit = Math.max(1, Math.min(100, Math.floor(Number(pageSize) || 24)))
  let beforeId = Number(snapshot?.maxId || 0) + 1
  while (beforeId > 1) {
    const result = await db.query(`SELECT inspections.*, operators.operator_no, operators.name AS operator_name
      FROM inspections JOIN operators ON operators.id = inspections.operator_id
      WHERE inspections.source_type NOT IN ('simulation_seed', 'manual_simulation') AND inspections.id < ?
      ORDER BY inspections.id DESC LIMIT ?`, [beforeId, limit])
    const rows = result.values ?? []
    if (!rows.length) return
    const nextId = Number(rows[rows.length - 1].id)
    if (!Number.isSafeInteger(nextId) || nextId >= beforeId) throw new Error('匯出紀錄分頁失敗。')
    yield rows
    beforeId = nextId
  }
}

export async function getPassedInspections(filters = {}) {
  return getInspections({ ...filters, status: 'PASS' })
}

export async function getFailedInspections(filters = {}) {
  return getInspections({ ...filters, status: 'NG' })
}

export async function getUnknownInspections(filters = {}) {
  return getInspections({ ...filters, status: 'UNKNOWN' })
}

export async function getSimulatedInspections(filters = {}) {
  return getInspections({ ...filters, sourceType: 'simulation_seed', includeSimulated: true })
}

export async function getInspectionById(id) {
  const db = await requireDatabase()
  const result = await db.query(
    `SELECT inspections.*, operators.operator_no, operators.name AS operator_name
     FROM inspections JOIN operators ON operators.id = inspections.operator_id
     WHERE inspections.id = ? LIMIT 1`,
    [Number(id)],
  )
  return result.values?.[0] ?? null
}

export async function insertInspection(record) {
  if (record?.source === 'manual_simulation' || record?.method === 'manual_simulation') {
    throw new Error('手動模擬結果不會寫入檢查紀錄。')
  }

  const itemStatuses = getInspectionItemStatuses(record)
  if (!hasOnlyKnownInspectionStatuses(itemStatuses) || !hasExplicitInspectionItemStatuses(record)) {
    throw new Error('檢查項目包含無效狀態，無法儲存。')
  }

  const expectedStatus = Object.values(itemStatuses).includes('NG')
    ? 'NG'
    : Object.values(itemStatuses).every((status) => status === 'PASS') ? 'PASS' : 'UNKNOWN'
  const overallStatus = record.overallStatus ?? record.overall_status ?? record.status
  if (overallStatus && overallStatus !== expectedStatus) {
    throw new Error('整體判定與五項檢查結果不一致，無法儲存。')
  }
  const db = await requireDatabase()
  const operatorId = await getOperatorId(Number(record.operatorNo ?? (expectedStatus === 'PASS' ? 0 : 1)))
  const inspectionCode = await getNextInspectionCode()
  const legacyPassed = expectedStatus === 'PASS' ? 1 : 0
  const legacyItemPassed = Object.fromEntries(Object.entries(itemStatuses).map(([key, status]) => [key, status === 'PASS' ? 1 : 0]))
  const sourceType = record.decisionMode === 'demo' ? 'ai_demo' : 'ai'
  const roiJson = serializeInspectionRoiData(record.imageWidth, record.imageHeight, record.roiAnnotations)
  const analysisJson = serializeInspectionAnalysis(record.analysisData ?? record)

  const insert = await db.run(
    `INSERT INTO inspections
      (inspection_code, operator_id, inspect_time, passed, hood_passed, mask_passed, suit_passed, gloves_passed, shoes_passed, overall_status, hood_status, mask_status, suit_status, gloves_status, shoes_status, roi_json, analysis_json, source_type, ng_reason, image_path, inference_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      inspectionCode,
      operatorId,
      localDateTime(),
      legacyPassed,
      legacyItemPassed.hood,
      legacyItemPassed.mask,
      legacyItemPassed.suit,
      legacyItemPassed.gloves,
      legacyItemPassed.shoes,
      expectedStatus,
      itemStatuses.hood,
      itemStatuses.mask,
      itemStatuses.suit,
      itemStatuses.gloves,
      itemStatuses.shoes,
      roiJson,
      analysisJson,
      sourceType,
      encodeInspectionRecordMetadata(record),
      record.imagePath ?? null,
      Number(record.inferenceTime ?? 0),
    ],
  )
  await persistWebDatabase()
  return getInspectionById(insert.changes?.lastId)
}

function serializeInspectionAnalysis(record = {}) {
  const analysis = {
    schemaVersion: 1,
    source: record.source || 'ai',
    modelVersion: record.modelVersion || null,
    decisionMode: record.decisionMode || record.method || null,
    classifierMethod: record.classifierMethod || null,
    overallStatus: record.overallStatus || record.overall_status || record.status || null,
    overallReason: record.overallReason || null,
    items: record.items || null,
    regions: record.regions || null,
    precisionV3: record.precisionV3 || null,
    precisionV4: record.precisionV4 || null,
    timings: record.timings || null,
  }

  try {
    return JSON.stringify(analysis)
  } catch (error) {
    console.warn('儲存檢查分析細節失敗，保留判定摘要：', error)
    return JSON.stringify({
      schemaVersion: 1,
      source: analysis.source,
      modelVersion: analysis.modelVersion,
      decisionMode: analysis.decisionMode,
      classifierMethod: analysis.classifierMethod,
      overallStatus: analysis.overallStatus,
      overallReason: analysis.overallReason,
      items: analysis.items,
    })
  }
}

// Backward-compatible alias for callers using the earlier service name.
export const addInspectionRecord = insertInspection
