import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const archiveRoot = resolve(process.env.CLEANROOM_ARCHIVE_DIR || `${process.env.USERPROFILE}/Desktop/cleanroom-archive/phase5-evidence`)
const baselinePath = resolve(archiveRoot, 'evaluation-data/hand/phase5-2-demo-evaluation.json')
const outputPath = resolve(archiveRoot, 'evaluation-data/hand/phase5-3-comparison.json')
const androidPath = resolve(archiveRoot, 'evaluation-data/hand/android-validation/phase5-3-android-diagnostic.json')
const baseline = JSON.parse(await readFile(baselinePath, 'utf8'))
const android = JSON.parse(await readFile(androidPath, 'utf8'))
const rightFootPassThreshold = 0.75
const rightFootRejectBelow = 0.62
function statusAt(score, threshold) {
  if (!Number.isFinite(score)) return 'UNKNOWN'
  return score >= threshold ? 'PASS' : 'NG'
}

function rightFootStatus(score) {
  if (!Number.isFinite(score)) return 'UNKNOWN'
  if (score >= rightFootPassThreshold) return 'PASS'
  if (score < rightFootRejectBelow) return 'NG'
  return 'UNKNOWN'
}

function combine(statuses) {
  if (statuses.includes('NG')) return 'NG'
  if (statuses.length && statuses.every((status) => status === 'PASS')) return 'PASS'
  return 'UNKNOWN'
}

function region(prediction, id) {
  return prediction.regions?.[id]
    || prediction.items?.suit?.regions?.[id]
    || prediction.items?.shoes?.regions?.[id]
    || null
}

const samples = baseline.samples.map((sample) => {
  const prediction = sample.prediction
  const fullSuit = region(prediction, 'fullSuit')
  const zipper = region(prediction, 'zipper')
  const leftFoot = region(prediction, 'leftFoot')
  const rightFoot = region(prediction, 'rightFoot')
  const zipperRaw = zipper?.status || 'UNKNOWN'
  const zipperEffective = fullSuit?.status === 'PASS' ? zipperRaw : 'UNKNOWN'
  const leftFootStatus = statusAt(leftFoot?.score, leftFoot?.threshold ?? 0.70)
  const rightFootEffective = rightFootStatus(rightFoot?.score)
  return {
    sampleId: sample.sampleId,
    source: sample.source,
    sourceGroup: sample.sourceGroup,
    manualLabel: sample.manualLabel,
    before: {
      fullSuit: { score: fullSuit?.score ?? null, threshold: fullSuit?.threshold ?? 0.65, status: fullSuit?.status || 'UNKNOWN' },
      zipper: { score: zipper?.score ?? null, threshold: zipper?.threshold ?? 0.70, rawStatus: zipperRaw, effectiveStatus: zipperRaw, bestReference: zipper?.bestReference || null },
      leftFoot: { score: leftFoot?.score ?? null, threshold: leftFoot?.threshold ?? 0.70, status: leftFoot?.status || 'UNKNOWN', bestReference: leftFoot?.bestReference || null },
      rightFoot: { score: rightFoot?.score ?? null, threshold: rightFoot?.threshold ?? 0.62, status: rightFoot?.status || 'UNKNOWN', bestReference: rightFoot?.bestReference || null },
      suit: prediction.items?.suit?.status || 'UNKNOWN',
      shoes: prediction.items?.shoes?.status || 'UNKNOWN',
    },
    after: {
      fullSuit: { score: fullSuit?.score ?? null, threshold: fullSuit?.threshold ?? 0.65, status: fullSuit?.status || 'UNKNOWN' },
      zipper: { score: zipper?.score ?? null, threshold: zipper?.threshold ?? 0.70, rawStatus: zipperRaw, effectiveStatus: zipperEffective, bestReference: zipper?.bestReference || null },
      leftFoot: { score: leftFoot?.score ?? null, threshold: leftFoot?.threshold ?? 0.70, status: leftFootStatus, bestReference: leftFoot?.bestReference || null },
      rightFoot: { score: rightFoot?.score ?? null, threshold: rightFootPassThreshold, rejectBelow: rightFootRejectBelow, status: rightFootEffective, bestReference: rightFoot?.bestReference || null },
      suit: combine([fullSuit?.status || 'UNKNOWN', zipperEffective]),
      shoes: combine([leftFootStatus, rightFootEffective]),
    },
  }
})

const geometry = JSON.parse(await readFile(resolve(archiveRoot, 'evaluation-data/hand/android-validation/phase5-2-android-diagnostic-prewarmed.json'), 'utf8'))
const footRoiGeometryAudit = Object.fromEntries(geometry.rois.main.filter(({ id }) => id === 'leftFoot' || id === 'rightFoot').map((roi) => {
  const { width, height } = roi.pixels
  const area = width * height
  return [roi.id, {
    pixels: roi.pixels,
    aspectRatio: Number((width / height).toFixed(3)),
    percentOfPhotoArea: Number((area / (geometry.photo.imageWidth * geometry.photo.imageHeight) * 100).toFixed(2)),
  }]
}))
const androidRegions = android.decision.regions
const androidSuitRegions = android.decision.items.suit.regions
const androidShoeRegions = android.decision.items.shoes.regions
const actualAndroidValidation = {
  source: 'ng_no_ppe.jpg selected in Android emulator; single end-to-end run, not an independent accuracy estimate',
  platform: android.system.platform,
  imageSize: { width: android.photo.imageWidth, height: android.photo.imageHeight },
  beforeAndAfter: {
    fullSuit: { score: androidSuitRegions.fullSuit.score, threshold: androidSuitRegions.fullSuit.threshold, status: androidSuitRegions.fullSuit.status },
    zipper: { score: androidSuitRegions.zipper.score, threshold: androidSuitRegions.zipper.threshold, beforeEffectiveStatus: androidSuitRegions.zipper.rawStatus, rawStatus: androidSuitRegions.zipper.rawStatus, afterEffectiveStatus: androidSuitRegions.zipper.effectiveStatus, bestReference: androidSuitRegions.zipper.bestReference?.source || null },
    leftFoot: { score: androidShoeRegions.leftFoot.score, threshold: androidShoeRegions.leftFoot.threshold, status: androidShoeRegions.leftFoot.status, bestReference: androidShoeRegions.leftFoot.bestReference?.source || null, cropMetrics: androidShoeRegions.leftFoot.cropMetrics },
    rightFoot: { score: androidShoeRegions.rightFoot.score, beforeThreshold: androidShoeRegions.rightFoot.previousThreshold, beforeStatus: statusAt(androidShoeRegions.rightFoot.score, androidShoeRegions.rightFoot.previousThreshold), afterThreshold: androidShoeRegions.rightFoot.threshold, rejectBelow: androidShoeRegions.rightFoot.rejectBelow, afterStatus: androidShoeRegions.rightFoot.status, bestReference: androidShoeRegions.rightFoot.bestReference?.source || null, cropMetrics: androidShoeRegions.rightFoot.cropMetrics },
    suitOverall: { before: androidSuitRegions.fullSuit.status === 'PASS' ? androidSuitRegions.zipper.rawStatus : androidSuitRegions.fullSuit.status, after: android.decision.items.suit.status },
    shoesOverall: { before: combine([androidShoeRegions.leftFoot.status, statusAt(androidShoeRegions.rightFoot.score, androidShoeRegions.rightFoot.previousThreshold)]), after: android.decision.items.shoes.status },
  },
  endToEndMs: android.performance.totalProcessingMs,
  limitation: 'The right-foot result changed from PASS to UNKNOWN through a conservative decision band; the underlying MobileNet score did not improve. Left-foot score still supports NG on this image.',
}

const report = {
  schemaVersion: 1,
  phase: '5-3',
  baselineReport: 'phase5-2-demo-evaluation.json',
  evaluationMethod: 'Recomputed decision status from the saved, unchanged MobileNet cosine scores; no model inference was rerun for this static comparison.',
  thresholdChanges: {
    fullSuit: { before: 0.65, after: 0.65 },
    zipper: { before: 0.70, after: 0.70, effectiveStatusRequires: 'fullSuit PASS' },
    leftFoot: { before: 0.70, after: 0.70 },
    rightFoot: { before: 0.62, afterPassAtOrAbove: rightFootPassThreshold, ngBelow: rightFootRejectBelow, between: 'UNKNOWN' },
  },
  samples,
  actualAndroidValidation,
  footRoiGeometryAudit: {
    sampleSource: 'phase5-2-android-diagnostic-prewarmed.json; a separately captured Android green-suit sample, not ng_no_ppe.jpg',
    imageSize: { width: geometry.photo.imageWidth, height: geometry.photo.imageHeight },
    regions: footRoiGeometryAudit,
    limitation: 'These are ROI rectangle dimensions and whole-photo area shares. Shoe, trouser, and floor pixel shares need segmented labels or saved crops and are not inferred from the rectangle alone.',
  },
  patchBankAssessment: {
    featureLayer: 'features.6',
    currentReferenceBank: 'The packaged feature.6 patch bank is Hand-only; the demo foot references contain 576-D embeddings, not foot patch vectors.',
    status: 'not_applied',
    reason: 'Foot-specific PASS patch bank requires extracting and validating features.6 patches from the vendor foot ROIs. No footwear NG patch bank or footwear-specific calibrated anomaly scores exist yet.',
  },
  claims: { accuracyClaimed: false, thresholdsFormallyCalibrated: false, cosineScoresChanged: false },
}

await mkdir(resolve(archiveRoot, 'evaluation-data/hand'), { recursive: true })
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(`Wrote ${outputPath}`)
