import { Capacitor } from '@capacitor/core'
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite'
import { createInspectionCode, formatInspectionDate } from '../utils/inspectionCode'

export const DATABASE_NAME = 'cleanroom_inspection'
export const inspectionItems = ['無塵帽', '口罩', '無塵衣', '手套', '無塵鞋']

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
    console.info('[SQLite] initialize', Capacitor.getPlatform())
    if (Capacitor.getPlatform() === 'web') {
      await sqlite.initWebStore()
      console.info('[SQLite] web store ready')
    }

    const consistency = await sqlite.checkConnectionsConsistency()
    const existing = await sqlite.isConnection(DATABASE_NAME, false)
    console.info('[SQLite] connections', JSON.stringify(consistency), JSON.stringify(existing))
    if (consistency.result && existing.result) {
      databaseConnection = await sqlite.retrieveConnection(DATABASE_NAME, false)
    } else {
      console.info('[SQLite] creating connection')
      databaseConnection = await sqlite.createConnection(DATABASE_NAME, false, 'no-encryption', 1, false)
      console.info('[SQLite] connection created')
    }

    console.info('[SQLite] opening database')
    await databaseConnection.open()
    console.info('[SQLite] database opened')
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
    console.info('[SQLite] schema ready')
    await seedInitialDataOnce()
    await persistWebDatabase()
    return databaseConnection
  })().catch((error) => {
    initializationPromise = undefined
    throw error
  })

  return initializationPromise
}

async function requireDatabase() {
  return databaseConnection ?? initializeDatabase()
}

function buildInspectionQuery({ passed, startDate, endDate } = {}) {
  const conditions = []
  const values = []
  if (passed !== undefined) {
    conditions.push('inspections.passed = ?')
    values.push(passed ? 1 : 0)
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

export async function getPassedInspections(filters = {}) {
  return getInspections({ ...filters, passed: true })
}

export async function getFailedInspections(filters = {}) {
  return getInspections({ ...filters, passed: false })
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

export async function addInspectionRecord(record) {
  const db = await requireDatabase()
  const passed = Boolean(record.passed)
  const operatorId = await getOperatorId(Number(record.operatorNo ?? (passed ? 0 : 1)))
  const inspectionCode = await getNextInspectionCode()
  const results = record.results ?? {}

  const insert = await db.run(
    `INSERT INTO inspections
      (inspection_code, operator_id, inspect_time, passed, hood_passed, mask_passed, suit_passed, gloves_passed, shoes_passed, ng_reason, image_path, inference_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      inspectionCode,
      operatorId,
      localDateTime(),
      passed ? 1 : 0,
      results.hood ? 1 : 0,
      results.mask ? 1 : 0,
      results.suit ? 1 : 0,
      results.gloves ? 1 : 0,
      results.shoes ? 1 : 0,
      record.ngReason ?? null,
      record.imagePath ?? null,
      Number(record.inferenceTime ?? 0),
    ],
  )
  await persistWebDatabase()
  return getInspectionById(insert.changes?.lastId)
}
