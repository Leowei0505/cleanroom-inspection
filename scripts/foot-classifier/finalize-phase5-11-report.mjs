import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const archiveRoot = resolve(process.env.CLEANROOM_ARCHIVE_DIR || `${process.env.USERPROFILE}/Desktop/cleanroom-archive/phase5-evidence`)
const read = (path) => {
  const projectPath = resolve(projectRoot, path)
  const sourcePath = existsSync(projectPath) ? projectPath : resolve(archiveRoot, path)
  return JSON.parse(readFileSync(sourcePath, 'utf8'))
}
const outputPath = resolve(archiveRoot, 'evaluation-data/foot-classifier/phase5-11-analysis.json')
const report = read('evaluation-data/foot-classifier/phase5-11-analysis.json')
const sources = read('scripts/foot-classifier/sources-v2.json').sources
const prior = read('evaluation-data/foot-classifier/phase5-10/phase5-10-analysis.json')
const priorById = new Map(prior.samples.map((sample) => [sample.sourceId, sample]))
const runtimeFiles = {
  'vendor-front-photo': 'v2-vendor-pass.json',
  'pass-001-photo': 'v2-pass-001.json',
  'ng-no-ppe-photo': 'v2-ng-no-ppe.json',
  'phase5-11-black-general-shoe': 'v2-black-general-shoes.json',
  'phase5-11-white-general-shoe': 'v2-white-general-shoes.json',
}
const runtime = Object.fromEntries(Object.entries(runtimeFiles).map(([id, file]) => [
  id, read(`evaluation-data/foot-classifier/phase5-11/${file}`),
]))
const v1Incoming = {
  'phase5-11-black-general-shoe': read('evaluation-data/foot-classifier/phase5-11/v1-black-general-shoes.json'),
  'phase5-11-white-general-shoe': read('evaluation-data/foot-classifier/phase5-11/v1-white-general-shoes.json'),
}
const trainingPredictions = new Map(report.evaluation.allPredictions.map((row) => [`${row.sourceId}:${row.side}`, row]))
const userCases = sources.filter((source) => source.sourceId.startsWith('phase5-11-'))
const incoming = userCases.map((source) => {
  const base = source.sourceId.includes('black') ? 'black-general-shoes' : 'white-general-shoes'
  const imagePath = source.imagePath
  const imageBytes = readFileSync(new URL(`../../${imagePath}`, import.meta.url))
  const v1 = v1Incoming[source.sourceId]
  const v2 = runtime[source.sourceId]
  const inspection = v1
  const size = [inspection.photo.imageWidth, inspection.photo.imageHeight]
  return {
    sourceId: source.sourceId,
    sourceGroup: source.sourceGroup,
    originalImage: imagePath,
    sha256: createHash('sha256').update(imageBytes).digest('hex'),
    imageSizePx: size,
    exifOrientation: null,
    captureSource: '使用者提供的原始手機照片，匯入自桌面路徑；非截圖推估。',
    shoeType: base.startsWith('black') ? '黑色一般鞋' : '白色一般鞋',
    label: { leftFoot: 'NG', rightFoot: 'NG', evidence: source.labelEvidence },
    split: 'known_regression_holdout_not_blind',
    usedForTraining: false,
    usedForV2ModelSelection: false,
    pose: inspection.pose,
    leftRightCoordinateCheck: '前視人物的 leftFoot ROI 位於影像較右側，rightFoot ROI 位於影像較左側；與 MediaPipe 人體解剖左右命名相符。診斷未保存原始 landmark 座標，故不聲稱完成逐點座標審查。',
    cropSheet: 'evaluation-data/foot-classifier/phase5-11/phase5-11-foot-roi-comparison.png',
    roiCrops: Object.fromEntries(['leftFoot', 'rightFoot'].map((side) => {
      const roi = inspection.rois.main.find((row) => row.id === side)
      const details = inspection.decision.regions[side]
      const runtimeResult = v2.decision.regions[side]
      return [side, {
        crop: `evaluation-data/foot-classifier/phase5-11/rois/${base}-${side}.png`,
        pixelBounds: roi.pixels,
        normalizedBounds: roi.normalized,
        cropMetrics: details.cropMetrics,
        roiValidity: roi.validity,
        roiQualityWarning: roi.qualityWarning,
        manualLabel: 'NG',
        v1: {
          modelVersion: details.thresholdVersion,
          method: details.method,
          score: details.score,
          logit: details.scoreDetails.classifier.logit,
          cosineMax: details.scoreDetails.originalMaxCosine,
          bestReference: details.bestReference,
          status: details.effectiveStatus,
          unknownReason: details.reason || null,
          thresholdBand: details.scoreDetails.classifier.confidenceBand,
          totalProcessingMs: inspection.performance.totalProcessingMs,
        },
        v2Android: {
          modelVersion: runtimeResult.thresholdVersion,
          method: runtimeResult.method,
          score: runtimeResult.score,
          logit: runtimeResult.scoreDetails?.classifier?.logit ?? null,
          cosineMax: runtimeResult.scoreDetails?.originalMaxCosine ?? null,
          bestReference: runtimeResult.bestReference,
          status: runtimeResult.effectiveStatus,
          unknownReason: runtimeResult.reason || null,
          thresholdBand: runtimeResult.scoreDetails?.classifier?.confidenceBand ?? null,
          totalProcessingMs: v2.performance.totalProcessingMs,
        },
        patchBank: { status: 'not_run', reason: '一般檢查流程停用局部 Patch 研究運算；無本次圖片的 Patch 異常分數。' },
      }]
    })),
    visualCropAssessment: '四個裁切框皆定位在鞋體附近，解析度偏低（約 43–55 × 68–74 px）；裁切內以鞋子為主，邊緣仍帶少量襪口/褲管及地面。現有 JSON 未包含像素分割，因此不虛構鞋、褲管、地板比例。',
    analysis: 'Pose 人體完整性通過且 33/33 landmarks 可見；左右 Foot ROI 尺寸有效。黑鞋 v1 機率在 UNKNOWN 帶；白鞋 v1 機率略高於 PASS 邊界。這表示主要錯誤在 v1 的特徵分類分界/資料泛化，而非左右 ROI 漏失。只有兩張圖片與這些分數，不能把原因歸因於顏色或背景。',
  }
})

function cosineStatus(side, score) {
  if (!Number.isFinite(score)) return 'UNKNOWN'
  const threshold = side === 'leftFoot' ? 0.70 : 0.75
  if (side === 'rightFoot' && score >= 0.62 && score < threshold) return 'UNKNOWN'
  return score >= threshold ? 'PASS' : 'NG'
}

const comparisons = report.evaluation.allPredictions.map((row) => {
  const priorSample = priorById.get(row.sourceId)
  const newIndex = row.sourceId === 'phase5-11-black-general-shoe' ? 'phase5-11-black-general-shoe'
    : row.sourceId === 'phase5-11-white-general-shoe' ? 'phase5-11-white-general-shoe' : null
  const v1Result = newIndex ? v1Incoming[newIndex].decision.regions[row.side] : priorSample?.regions[row.side]
  const android = runtime[row.sourceId]?.decision.regions[row.side]
  const train = trainingPredictions.get(`${row.sourceId}:${row.side}`)
  const cosine = v1Result?.scoreDetails?.originalMaxCosine ?? v1Result?.scoreDetails?.originalMaxCosine
  const v1Score = newIndex ? v1Result.score : priorSample?.regions[row.side]?.score
  return {
    sourceId: row.sourceId,
    sourceGroup: row.sourceGroup,
    side: row.side,
    manualLabel: row.label,
    split: row.split,
    evidenceType: row.evidenceType,
    roiPx: [row.roiWidthPx, row.roiHeightPx],
    cosine: { score: cosine ?? null, status: cosineStatus(row.side, cosine) },
    patchAnomaly: row.baseline?.patchSpatialTop5Anomaly == null
      ? { status: 'not_run_or_not_saved', score: null }
      : { status: 'diagnostic_only_uncalibrated', score: row.baseline.patchSpatialTop5Anomaly },
    v1: v1Result ? {
      passProbability: newIndex ? v1Result.score : v1Score,
      logit: newIndex ? v1Result.scoreDetails?.classifier?.logit : priorSample?.regions[row.side]?.scoreDetails?.classifier?.logit,
      status: newIndex ? v1Result.effectiveStatus : priorSample?.regions[row.side]?.status,
      cosineScore: cosine ?? null,
    } : null,
    v2: android ? {
      passProbability: android.score,
      logit: android.scoreDetails?.classifier?.logit ?? null,
      status: android.effectiveStatus,
      runtime: 'Android WebView ONNX embedding + bundled v2 JSON head, offline',
    } : {
      passProbability: train?.passProbability ?? null,
      logit: null,
      status: train?.predictedStatus ?? null,
      runtime: row.split === 'train' ? 'training_set_backtest, not generalization evidence' : 'not_run',
    },
    correct: {
      cosine: cosineStatus(row.side, cosine) === row.label,
      v1: (newIndex ? v1Result?.effectiveStatus : priorSample?.regions[row.side]?.status) === row.label,
      v2: (android?.effectiveStatus ?? train?.predictedStatus) === row.label,
    },
    falsePass: row.label === 'NG' && (android?.effectiveStatus ?? train?.predictedStatus) === 'PASS',
    unknownReason: android?.reason || v1Result?.reason || null,
    androidTotalProcessingMs: runtime[row.sourceId]?.performance.totalProcessingMs ?? null,
  }
})

const warmFiles = Array.from({ length: 5 }, (_, index) => read(`evaluation-data/foot-classifier/phase5-11/v2-warm-${String(index + 1).padStart(2, '0')}.json`))
const warmTimes = warmFiles.map((entry) => entry.performance.totalProcessingMs)
const sortedTimes = [...warmTimes].sort((a, b) => a - b)
report.phase5_11 = {
  incomingCases: incoming,
  modelComparison: comparisons,
  holdoutRegressionSummary: {
    split: 'known_regression_holdout_not_blind',
    sourceGroups: [...new Set(comparisons.filter((row) => row.split === 'independent_test').map((row) => row.sourceGroup))],
    passRois: comparisons.filter((row) => row.split === 'independent_test' && row.manualLabel === 'PASS').length,
    ngRois: comparisons.filter((row) => row.split === 'independent_test' && row.manualLabel === 'NG').length,
    v2ConfusionMatrix: report.evaluation.independentTest.confusionMatrix,
    v2FalsePassCount: comparisons.filter((row) => row.split === 'independent_test' && row.falsePass).length,
    v2PassCorrectCount: comparisons.filter((row) => row.split === 'independent_test' && row.manualLabel === 'PASS' && row.v2?.status === 'PASS').length,
    v2PassNgCount: comparisons.filter((row) => row.split === 'independent_test' && row.manualLabel === 'PASS' && row.v2?.status === 'NG').length,
    v2UnknownCount: comparisons.filter((row) => row.split === 'independent_test' && row.v2?.status === 'UNKNOWN').length,
    warning: 'Each side is an ROI, not an independent person. pass_001 and the new photos were already reviewed during development; these are regression checks, not blind benchmark evidence.',
  },
  androidOfflineValidation: {
    device: 'Android 14 emulator sdk_gphone64_x86_64, WebView 113, installed debug APK',
    model: 'footwear-logistic-head-v2 bundled JSON; MobileNetV3-Small ONNX reused for normal Foot ROI inference',
    offline: true,
    offlineProcedure: 'During inference, Wi-Fi and mobile data were disabled with adb; model and feature assets were served from the installed app. Connectivity was restored afterward.',
    warmedCompleteFlowMs: warmTimes,
    firstV2BlackPhotoRunMs: runtime['phase5-11-black-general-shoe'].performance.totalProcessingMs,
    firstV2RunExceeded2000Ms: runtime['phase5-11-black-general-shoe'].performance.totalProcessingMs > 2000,
    medianMs: sortedTimes[2],
    slowestMs: Math.max(...warmTimes),
    over2000MsCount: warmTimes.filter((value) => value > 2000).length,
    whiteGeneralShoeResultsConsistent: warmFiles.every((entry) => ['leftFoot', 'rightFoot'].every((side) => entry.decision.regions[side].effectiveStatus === 'UNKNOWN')),
  },
  dataPolicy: {
    v2TrainingSourceGroups: Object.fromEntries(['PASS', 'NG'].map((label) => [label, [...new Set(sources.filter((row) => row.split === 'train' && row.label === label).map((row) => row.sourceGroup))]])),
    holdoutNewPhotosIncludedInTraining: false,
    phase5_10OrdinaryShoeExamples: 'Used for v2 training only after prior v1 diagnostic analysis; they are no longer represented as independent test evidence.',
    patchDiagnostics: 'Patch Bank was not executed during ordinary/v1/v2 full inspection, so new-photo Patch anomaly scores are null/not_run rather than fabricated.',
    pass001: 'Held out of v2 training and shown as known regression evidence; its right ROI is a false NG, so the current v2 model must not become default.',
  },
}
mkdirSync(resolve(archiveRoot, 'evaluation-data/foot-classifier'), { recursive: true })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')

const failedNew = comparisons.filter((row) => row.sourceId.startsWith('phase5-11-') && !row.correct.v2)
const summary = [
  '# Phase 5-11：鞋類分類器 v2 初步驗證',
  '',
  '## 結果',
  '',
  '- v1 在 Android 上重現：黑色一般鞋左右 UNKNOWN；白色一般鞋左右 False PASS。兩份診斷都確認實際使用 footwear-logistic-head-v1。',
  '- v2 已用凍結 MobileNetV3-Small 576D embedding + L2 Logistic 訓練；v1 JSON 未覆蓋。訓練使用 2 個 PASS 群組、3 個 NG 群組（同影片影格合併為一群）。',
  '- 新拍黑鞋：v2 左右 NG；白鞋：v2 左右 UNKNOWN，沒有錯誤 PASS，但仍未達明確 NG。',
  '- vendor_person_01 左右仍 PASS；pass_001 左 PASS、右 NG（錯誤）；ng_no_ppe 左右 NG。v2 不可取代 Cosine/v1 作預設。',
  `- v2 新拍回歸案例錯誤：${failedNew.length ? failedNew.map((row) => `${row.sourceId}/${row.side}=${row.v2?.status}`).join('、') : '無'}。白鞋的 UNKNOWN 仍是未解決項。`,
  '- `pass_001` 和新照片都曾於開發期間檢視，所有 held-out 成績均標為已知回歸測試，不是盲測。左右 ROI 也不能當成獨立受測者。',
  '',
  '## Android 離線效能',
  '',
  `- 五次完整流程：${warmTimes.map((time) => `${time} ms`).join('、')}。中位數 ${sortedTimes[2]} ms，最慢 ${Math.max(...warmTimes)} ms，超過 2000 ms：${warmTimes.filter((value) => value > 2000).length} 次。`,
  `- 首次 v2 黑鞋流程 ${runtime['phase5-11-black-general-shoe'].performance.totalProcessingMs} ms（${runtime['phase5-11-black-general-shoe'].performance.totalProcessingMs > 2000 ? '高於' : '低於'} 2000 ms）；之後暖機五次全部低於目標。`,
  '- 飛航測試時關閉 Wi-Fi 和行動數據；分類器 JSON 與 ONNX 都由安裝包本機載入。',
  '',
  '## 已知限制',
  '',
  '- NG 來源只有 3 個照片群組，PASS 訓練資料主要來自廠商同一套裝備/人物來源；資料無法證明換人物、鞋款和背景後的泛化率。',
  '- v2 能壓低兩張新照片的分數，但白鞋仍在 UNKNOWN；將 UNKNOWN 強制改成 NG 會造成未證實的判定。',
  '- 黑/白照片裁切皆定位在鞋體附近，但只有約 43–55 × 68–74 px。尚無鞋部 segmentation，不能可靠量化鞋、襪/褲管、地面比例。',
  '- Patch anomaly 未在一般檢查執行，報告不提供不存在的 Patch 分數。',
  '- 暖機模擬器的 5 次都低於 2 秒；這不能代表實際 iPad 效能。',
  '',
  '完整診斷：`phase5-11-analysis.json`。ROI 對照：`phase5-11/phase5-11-foot-roi-comparison.png`。',
].join('\n') + '\n'
writeFileSync(resolve(archiveRoot, 'evaluation-data/foot-classifier/phase5-11-summary.md'), summary, 'utf8')
console.log('Finalized Phase 5-11 JSON and Markdown reports.')
