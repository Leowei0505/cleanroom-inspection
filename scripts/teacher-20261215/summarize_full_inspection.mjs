import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const dir = path.join(os.homedir(), 'Desktop/無塵一新版本', process.argv[2] || '全域誤判率評估-v1')
const rows = JSON.parse(await readFile(path.join(dir, 'results.json'), 'utf8'))
// Apply the same crossed-arms override used by InspectionView to earlier raw records.
for (const row of rows) {
  if (row.reason === 'arms_crossed' && !row.items?.gloves) {
    row.items = { gloves: {status: 'NG', reason: 'pose_posture_rule'} }
    row.overall = 'NG'
  }
}
const keys = ['hood', 'mask', 'suit', 'gloves', 'shoes', 'overall']
function summarize(records, key) {
  const counts = {total:0, correct:0, falseReject:0, falseAccept:0, unknown:0, expectedPass:0, expectedNg:0}
  for (const r of records) {
    const expected = key === 'overall' ? (Object.values(r.labels).includes('NG') ? 'NG' : 'PASS') : r.labels[key]
    if (!['PASS','NG'].includes(expected)) continue
    const predicted = key === 'overall' ? r.overall : r.items?.[key]?.status
    counts.total++
    counts[expected === 'PASS' ? 'expectedPass' : 'expectedNg']++
    if (!['PASS','NG'].includes(predicted)) counts.unknown++
    else if (predicted === expected) counts.correct++
    else counts[expected === 'PASS' ? 'falseReject' : 'falseAccept']++
  }
  const resolved = counts.total - counts.unknown
  return {...counts, resolved, errorRateResolved: resolved ? (counts.falseReject + counts.falseAccept) / resolved : null,
    unknownRate: counts.total ? counts.unknown / counts.total : null,
    falseRejectRate: counts.expectedPass ? counts.falseReject / counts.expectedPass : null,
    falseAcceptRate: counts.expectedNg ? counts.falseAccept / counts.expectedNg : null}
}
const report = {generatedAt: new Date().toISOString(), sampleCount: rows.length,
  notes: ['Only single-person photos; labels are per photo and item.', 'Overall expected NG if any item is NG.', 'All includes training and validation photos; test split is reported separately.', 'UNKNOWN is reported separately and excluded from resolved error rate.', 'Camera live positioning and UI experimental overrides are not included.'],
  all: Object.fromEntries(keys.map(k => [k, summarize(rows,k)])),
  test: Object.fromEntries(keys.map(k => [k, summarize(rows.filter(r => r.split === 'test'),k)])),
  bySplit: Object.fromEntries(['train','validation','test'].map(s => [s, Object.fromEntries(keys.map(k => [k,summarize(rows.filter(r => r.split === s),k)]))]))}
await writeFile(path.join(dir, 'report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify({all:report.all,test:report.test}, null, 2))
