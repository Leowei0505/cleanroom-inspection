import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMultiPointPoseCandidateRois } from '../../src/services/ai/roiService.js'
import { calibrateRoiParameters, ROI_CALIBRATION_TARGETS, scoreRoiCalibration } from '../../src/services/ai/roiCalibrationService.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const targetManifest = JSON.parse(await readFile(path.join(here, 'ground-truth.json'), 'utf8'))
const samplesDir = process.env.CLEANROOM_SAMPLES_DIR || 'C:/Users/user/Desktop/Test1021'
const indexPath = path.join(samplesDir, 'samples-index.json')
const index = JSON.parse(await readFile(indexPath, 'utf8'))
const requestedOutputRoot = process.env.ROI_CALIBRATION_OUTPUT_DIR || path.join(path.dirname(samplesDir), 'Test1021-ROI-calibration-v3')
const outputRoot = await mkdir(requestedOutputRoot, { recursive: false }).then(() => requestedOutputRoot).catch(async (error) => {
  if (error.code !== 'EEXIST') throw error
  const timestamped = `${requestedOutputRoot}-${new Date().toISOString().replace(/[:.]/g, '-')}`
  await mkdir(timestamped, { recursive: false })
  return timestamped
})
const poseIdFor = (key) => ({ headBox: 'head', faceMaskBox: 'mask', zipperBox: 'zipper', leftGloveBox: 'leftHand', rightGloveBox: 'rightHand', leftShoeBox: 'leftFootCandidate', rightShoeBox: 'rightFootCandidate' })[key]

function rectFromRoi(roi) {
  if (!roi) return null
  return { x: roi.x, y: roi.y, width: roi.width, height: roi.height }
}
function candidateRects(analysis) {
  const all = analysis.spatialComparison?.poseCandidateRois || []
  const byId = Object.fromEntries(all.map((candidate) => [candidate.id, candidate]))
  const fullSuit = analysis.roiSet?.subRois?.fullSuit?.roi
  const out = { fullSuit: rectFromRoi(fullSuit) }
  for (const key of Object.keys(ROI_CALIBRATION_TARGETS)) {
    const id = poseIdFor(key) || 'fullSuit'
    out[id] ||= rectFromRoi(byId[id]?.analysisBounds)
  }
  return out
}
function targetRects(sample) {
  const { width, height } = sample.annotatedSize
  return Object.fromEntries(Object.entries(sample.boxes).map(([key, [x, y, w, h]]) => [key, { x: x / width, y: y / height, width: w / width, height: h / height }]))
}
function savedBackgroundRatios(analysis) {
  const values = analysis.spatialComparison?.B?.foregroundRatio || []
  return Object.fromEntries(values.map(({ roiId, ratio }) => [roiId, 1 - ratio]))
}
async function sha256(filePath) {
  return createHash('sha256').update(await readFile(filePath)).digest('hex')
}

const resolved = []
for (const target of targetManifest.samples) {
  if ((await sha256(target.annotatedImage)) !== target.annotatedSha256.toLowerCase()) throw new Error(`人工標註圖雜湊不符：${target.id}`)
  if ((await sha256(target.analysisSource)) !== target.analysisSourceSha256.toLowerCase()) throw new Error(`分析原圖雜湊不符：${target.id}`)
  const expectedHash = target.analysisSourceSha256.toLowerCase()
  const fileName = path.basename(target.analysisSource)
  const entry = index.samples.find((sample) => sample.fileName === fileName && sample.sha256?.toLowerCase() === expectedHash)
  if (!entry) throw new Error(`樣本索引找不到已核對來源：${fileName}`)
  const analysis = entry.analysis
  if (analysis?.status !== 'ANALYZED' || !analysis.pose?.landmarks) throw new Error(`${fileName} 缺少已完成 Pose 推論`)
  const candidateSet = createMultiPointPoseCandidateRois(analysis.pose.landmarks, analysis.pose.sourceSize || { width: entry.width, height: entry.height }, analysis.roiSet)
  const candidates = candidateRects({ ...analysis, spatialComparison: { ...analysis.spatialComparison, poseCandidateRois: candidateSet.candidateRois } })
  resolved.push({
    id: target.id,
    source: target.analysisSource,
    sourceSha256: entry.sha256,
    sourceSize: analysis.pose.sourceSize || { width: entry.width, height: entry.height },
    mappingEvidence: target.mappingEvidence,
    sourceGroup: target.sourceGroup,
    targetStatus: 'USER_DRAWN_RECTANGLES_NEEDS_REVIEW',
    targets: targetRects(target),
    candidates,
    candidateQuality: Object.fromEntries(candidateSet.candidateRois.map(({ id, quality, reasonCode, landmarksUsed }) => [id, { quality: quality || null, reasonCode, landmarksUsed }])),
    backgroundRatios: savedBackgroundRatios(analysis),
    landmarks: analysis.pose.landmarks,
    detections: {
      person: analysis.spatialComparison?.personDetection?.detections || [],
      ppe: analysis.spatialComparison?.ppeDetection?.detections || [],
      shoe: analysis.spatialComparison?.shoeDetection?.detections || [],
    },
    modelVersions: analysis.model || {},
    timing: {
      priorFullAnalysisMs: analysis.elapsedMs ?? null,
      poseInferenceMs: analysis.pose.inferenceMs ?? null,
      personYoloInferenceMs: analysis.spatialComparison?.personDetection?.inferenceMs ?? null,
      ppeYoloInferenceMs: analysis.spatialComparison?.ppeDetection?.inferenceMs ?? null,
      oldRoiGenerationMs: analysis.spatialComparison?.timings?.roiGenerationMs ?? null,
      oldFusionMs: analysis.spatialComparison?.timings?.fusionMs ?? analysis.spatialComparison?.timings?.totalMs ?? null,
      calibrationGeometryMs: 0,
      sourceAnalysisTimestamp: analysis.analyzedAt,
      runtimeFingerprint: analysis.runtimeFingerprint,
    },
    annotatedImage: target.annotatedImage,
    annotatedSha256: target.annotatedSha256,
    annotatedSize: target.annotatedSize,
  })
}

const start = performance.now()
const prepared = resolved.map((sample) => ({ id: sample.id, imageSize: sample.sourceSize, candidates: sample.candidates, targets: sample.targets, backgroundRatios: sample.backgroundRatios }))
const calibrated = calibrateRoiParameters(prepared, 8)
const calibrationGeometryMs = Math.round((performance.now() - start) * 10) / 10
for (const sample of resolved) sample.timing.calibrationGeometryMs = Math.round(calibrationGeometryMs / resolved.length * 10) / 10
const report = {
  schemaVersion: 'phase-roi-calibration-report-v1',
  createdAt: new Date().toISOString(),
  status: 'NEEDS_HUMAN_REVIEW',
  targetPolicy: 'Only developer overlay/experiment; does not change formal analysis ROI, models, thresholds, or decisions.',
  groundTruthStatus: 'USER_DRAWN_RECTANGLES_NEEDS_REVIEW',
  targetCount: resolved.length,
  sourceIndex: indexPath,
  samples: resolved,
  calibration: calibrated,
  timing: { geometryAndSearchMs: calibrationGeometryMs, inferenceWasReused: true },
  limitations: [
    'All three images are calibration targets, not independent test samples.',
    'The 05 boxes were transcribed from the supplied annotated preview and need human review.',
    'Background ratios are prior Pose-mask measurements for baseline ROIs; the segmentation mask was not persisted, so calibrated boxes have no recomputed background ratio.',
    'The source analysis is reused from the sample index and its model/runtime timestamp is recorded; this run does not rerun inference.',
  ],
}
report.calibration.baseline = scoreRoiCalibration(prepared, {}, 0)
await mkdir(outputRoot, { recursive: true })
await writeFile(path.join(outputRoot, 'phase-roi-calibration-report.json'), JSON.stringify(report, null, 2))
await writeFile(path.join(outputRoot, 'calibrated-parameters.json'), JSON.stringify(calibrated.parameters, null, 2))
const finalRound = calibrated.rounds.at(-1)
const summaryRows = Object.entries(finalRound.regions).map(([key, region]) => `| ${key} | ${region.meanIou === null ? '—' : `${(region.meanIou * 100).toFixed(1)}%`} | ${(region.targetIou * 100).toFixed(0)}% | ${region.status} |`).join('\n')
const summary = [
  '# ROI 人工目標校正摘要', '',
  `狀態：${report.status}（校正資料僅供開發疊圖；非獨立測試集）`,
  `樣本：${resolved.map(({ id }) => id).join('、')}；有限搜尋 ${calibrated.rounds.length - 1}/8 輪（另含 baseline）`,
  '', '| ROI | 平均 IoU | 目標 | 結果 |', '|---|---:|---:|---|', summaryRows, '',
  `幾何校正耗時：${calibrationGeometryMs} ms；Pose、Person YOLO、PPE YOLO 重用既有索引結果，不重跑推論。`,
  '人體遮罩未保存：背景比例僅列既有 ROI 的 Pose 遮罩量測值；校正後 ROI 背景比例為不可用。',
  '人工框以附圖目測轉錄，特別是 05 的框尚待人工核對；不得把 IoU 結果視為模型辨識準確率。', '',
  '三張對照圖：`roi-overlay-02.jpg`、`roi-overlay-03.jpg`、`roi-overlay-05.jpg`。顏色：紅=人工框、黃=基準 ROI、青=校正候選。',
].join('\n')
await writeFile(path.join(outputRoot, 'phase-roi-calibration-summary.md'), summary)
for (const sample of resolved) {
  const name = `roi-overlay-${sample.id}.jpg`
  await writeFile(path.join(outputRoot, `.overlay-input-${sample.id}.json`), JSON.stringify({
    id: sample.id,
    sourcePath: sample.source,
    sourceSize: sample.sourceSize,
    candidates: sample.candidates,
    targets: sample.targets,
    parameters: calibrated.parameters,
    outputPath: path.join(outputRoot, name),
  }, null, 2))
}
execFileSync(process.env.PYTHON || 'python', [path.join(here, 'render-overlays.py'), ...resolved.map(({ id }) => path.join(outputRoot, `.overlay-input-${id}.json`))], { stdio: 'inherit' })
console.log(JSON.stringify({ outputRoot, rounds: calibrated.rounds.length, finalMeanObjective: calibrated.rounds.at(-1)?.meanObjective, regions: Object.fromEntries(Object.entries(calibrated.rounds.at(-1)?.regions || {}).map(([key, value]) => [key, { meanIou: value.meanIou, status: value.status }])) }, null, 2))
