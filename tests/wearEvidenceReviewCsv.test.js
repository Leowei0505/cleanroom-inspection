import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { getManualMaskDecision, getUpwardRoiCandidates, parseCsv, serializeCsv } from '../scripts/samples/wear-evidence-review-server.mjs'

test('wear review CSV preserves quoted commas, quotes, and multiline notes', () => {
  const rows = [{ sourceId: 'abc', notes: '要確認, "領口"\n有遮擋', reviewStatus: 'UNVERIFIED' }]
  const [parsed] = parseCsv(serializeCsv(rows))
  assert.deepEqual(Object.fromEntries(Object.keys(rows[0]).map((key) => [key, parsed[key]])), rows[0])
  assert.ok(Object.hasOwn(parsed, 'imageWidth'))
})

test('wear review CSV keeps every imported sample row and its source path', () => {
  const rows = parseCsv('sourceId,relativePath,maskPresence_manual\nabc,Test1021/OK/01.JPG,\n')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].relativePath, 'Test1021/OK/01.JPG')
  assert.equal(rows[0].maskPresence_manual, '')
})

test('manual mask labels become PASS only when presence and both coverage labels are YES', () => {
  assert.equal(getManualMaskDecision({ maskPresence_manual: 'YES', maskCoversNose_manual: 'YES', maskCoversMouth_manual: 'YES' }), 'PASS')
  assert.equal(getManualMaskDecision({ maskPresence_manual: 'YES', maskCoversNose_manual: 'NO', maskCoversMouth_manual: 'YES' }), 'NG')
  assert.equal(getManualMaskDecision({ maskPresence_manual: 'YES', maskCoversNose_manual: 'UNCERTAIN', maskCoversMouth_manual: 'YES' }), 'UNKNOWN')
})

test('manual upward ROI correction targets are sample-specific and never affect inference', () => {
  const targets = JSON.parse(fs.readFileSync(new URL('../docs/mask-roi-correction-targets-v1.json', import.meta.url), 'utf8'))
  assert.equal(targets.appliesToInference, false)
  assert.deepEqual(targets.samples.map((sample) => sample.manualTarget), ['MOVE_UP', 'MOVE_UP'])
  assert.deepEqual(targets.samples.map((sample) => sample.selectedShiftFraction), [0.1, 0.2])
  assert.ok(targets.samples.every((sample) => sample.status === 'HUMAN_CONFIRMED_TARGET'))
  assert.equal(new Set(targets.samples.map((sample) => sample.sourceId)).size, 2)
})

test('upward ROI options preserve box size and shift only by stated height fractions', () => {
  const candidates = getUpwardRoiCandidates({ x: 0.4, y: 0.5, width: 0.2, height: 0.1 })
  assert.deepEqual(candidates.map((box) => box.y), [0.49, 0.48, 0.47])
  assert.ok(candidates.every((box) => box.x === 0.4 && box.width === 0.2 && box.height === 0.1))
})
