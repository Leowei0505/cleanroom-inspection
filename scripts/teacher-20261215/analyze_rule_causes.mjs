import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const dir = path.join(os.homedir(), 'Desktop/無塵一新版本/全域誤判率評估-v2')
const rows = JSON.parse(await readFile(path.join(dir, 'results.json'), 'utf8'))
const conflicts = rows.filter(row => row.labels.gloves === 'PASS'
  && ['leftHand','rightHand'].some(side => row.regions?.[side]?.reasonCode === 'wrist_skin_gap'))
  .map(row => ({ photo: row.photo, split: row.split,
    status: row.photo === '20261202-161339.jpg' ? 'confirmed_policy_conflict' : 'needs_visual_review',
    note: 'PPT glove PASS conflicts with the later skin-gap NG rule when skin evidence is genuine.',
    sides: ['leftHand','rightHand'].filter(side => row.regions?.[side]?.reasonCode === 'wrist_skin_gap'),
  }))

function proposedSuit(row, threshold) {
  if (!row.regions) return 'UNKNOWN'
  const type = row.garmentType
  const active = type === 'ONE_PIECE' ? ['fullSuit','collar']
    : type === 'TWO_PIECE' ? ['upperGarment','collar'] : ['fullSuit','upperGarment','collar']
  const statuses = active.map(key => {
    const region = row.regions[key]
    return Number.isFinite(region?.score) ? (region.score >= threshold ? 'PASS' : 'NG') : 'UNKNOWN'
  })
  return statuses.includes('NG') ? 'NG' : statuses.every(x => x === 'PASS') ? 'PASS' : 'UNKNOWN'
}
const thresholds = [0.5, 0.7, 0.8, 0.9, 0.95, 0.97, 0.99].map(threshold => {
  const splits = Object.fromEntries(['train','validation','test'].map(split => {
    const subset = rows.filter(row => row.split === split)
    const counts = { passCorrect:0, passRejected:0, ngCorrect:0, ngAccepted:0, unknown:0 }
    for (const row of subset) {
      const prediction = proposedSuit(row, threshold)
      if (prediction === 'UNKNOWN') counts.unknown++
      else if (row.labels.suit === 'PASS') counts[prediction === 'PASS' ? 'passCorrect' : 'passRejected']++
      else counts[prediction === 'NG' ? 'ngCorrect' : 'ngAccepted']++
    }
    return [split, counts]
  }))
  return {threshold, splits}
})
const modelThresholds = Object.fromEntries(['hood','mask'].map(key => {
  const scored = rows.filter(row => Number.isFinite(row.regions?.[key]?.score))
  const values = [...new Set(scored.map(row => row.regions[key].score))].sort((a,b) => a-b)
  const options = [0, ...values, 1].map(threshold => {
    const splits = Object.fromEntries(['validation','test'].map(split => {
      const counts = {passCorrect:0,passRejected:0,ngCorrect:0,ngAccepted:0}
      for (const row of scored.filter(row => row.split === split)) {
        const result = row.regions[key].score >= threshold ? 'PASS' : 'NG'
        const label = row.labels[key]
        counts[label === 'PASS' ? (result === 'PASS' ? 'passCorrect' : 'passRejected')
          : (result === 'NG' ? 'ngCorrect' : 'ngAccepted')]++
      }
      return [split, counts]
    }))
    return {threshold,splits}
  })
  return [key, options]
}))
const reviewQueue = rows.filter(row => ['hood','mask','suit','gloves','shoes'].some(key =>
  row.items?.[key]?.status && row.labels[key] !== row.items[key].status))
  .map(row => ({photo:row.photo,split:row.split,labels:row.labels,
    errors:['hood','mask','suit','gloves','shoes'].filter(key =>
      row.items?.[key]?.status && row.labels[key] !== row.items[key].status)
      .map(key => ({item:key,predicted:row.items[key].status,reason:row.items[key].reason})),
    garmentType:row.garmentType,
    scores:Object.fromEntries(['hood','mask','fullSuit','upperGarment','collar'].map(key => [key,row.regions?.[key]?.score ?? null])),
  }))
const report = {generatedAt:new Date().toISOString(), rows:rows.length, conflicts,
  note:'Threshold comparison is exploratory. Validation and test groups have been viewed in earlier experiments, so they cannot establish a new independent performance claim.',
  thresholds, modelThresholds}
await writeFile(path.join(dir, 'rule-causes.json'), JSON.stringify(report, null, 2))
await writeFile(path.join(dir, 'review-queue.json'), JSON.stringify(reviewQueue, null, 2))
const csvCell = value => '"' + String(value ?? '').replaceAll('"', '""') + '"'
const csvRows = [['照片','資料分組','檢查項目','PPT判讀','系統判讀','系統原因','模型分數','腕部規則待覆核']]
for (const row of reviewQueue) {
  for (const error of row.errors) {
    const conflict = conflicts.find(item => item.photo === row.photo)
    csvRows.push([row.photo,row.split,error.item,row.labels[error.item],error.predicted,
      error.reason,row.scores[error.item] ?? '',error.item === 'gloves' && conflict ? '是' : ''])
  }
}
await writeFile(path.join(dir, 'review-queue.csv'), '\uFEFF' + csvRows.map(row => row.map(csvCell).join(',')).join('\r\n'))
console.log(JSON.stringify({conflicts:conflicts.length, thresholds}, null, 2))
