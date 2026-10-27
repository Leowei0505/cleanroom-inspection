import { compareEmbeddingToDemoReferences, loadPackagedDemoRegionFeatures } from '../src/services/ai/referenceSimilarityService.js'
import { compareFootPatchFeatures, inferMobileNetEmbeddingFromImage, initializeMobileNetFeatureExtractor } from '../src/services/ai/mobilenetFeatureService.js'
import { detectPose } from '../src/services/ai/poseService.js'
import { createRoisFromPose, getShoulderWidth } from '../src/services/ai/roiService.js'
import { cropRoiImage, getRoiPixelBounds } from '../src/services/ai/roiCropService.js'

const $status = document.querySelector('#status')
const $report = document.querySelector('#report')
const FOOT_IDS = ['leftFoot', 'rightFoot']
const FRAMES = [
  'vendor360_024_05.602s.jpg',
  'vendor360_028_06.536s.jpg',
  'vendor360_032_07.469s.jpg',
]
const TESTS = [
  { id: 'vendor-pass-front', source: '/reference/vendor_pass_front.jpg', label: { leftFoot: 'PASS', rightFoot: 'PASS' }, excludeSelfReference: true },
  { id: 'pass-001', source: '/test-images/pass_001.jpg', label: { leftFoot: 'PASS', rightFoot: 'PASS' } },
  { id: 'ng-no-ppe', source: '/dev-evaluation/ng_no_ppe.jpg', label: { leftFoot: 'NG', rightFoot: 'NG' } },
]
const output = {
  schemaVersion: 1,
  phase: '5-4',
  generatedAt: new Date().toISOString(),
  method: 'same MobileNet inference output supplies 576-D embedding and features.6 7x7x40 local patches; original and landmark-focused crops are separate research passes, never both used in the runtime decision.',
  labels: 'Vendor sources: PASS confirmed by vendor. pass-001: manually confirmed PASS on both shoes. ng_no_ppe: manually confirmed NG on both shoes.',
  referenceSources: [],
  rejectedFocusedCrops: [],
  testSamples: [],
  vendorPassLeaveOneSourceOut: {},
  timings: { bankBuildMs: 0, testMs: 0, mobileNetInferenceMs: 0, patchDistanceMs: 0 },
}

try {
  await initializeMobileNetFeatureExtractor()
  const [multiRefResponse, frontImage, frameImages, testImages] = await Promise.all([
    fetch('/reference/vendor_pass_front.multiref.json').then((r) => r.json()),
    loadImage('/reference/vendor_pass_front.jpg'),
    Promise.all(FRAMES.map((frame) => loadImage(`/dev-evaluation/vendor_pass_360_frames/${frame}`))),
    Promise.all(TESTS.map((sample) => loadImage(sample.source))),
  ])
  const demoManifest = await loadPackagedDemoRegionFeatures()
  if (!demoManifest) throw new Error('無法讀取既有廠商特徵 manifest。')
  const vendorSources = [
    { id: 'vendor-pass-front', source: '/reference/vendor_pass_front.jpg', image: frontImage, frameId: 'vendor_pass_front', confirmedLabel: 'PASS' },
    ...frameImages.map((image, index) => ({ id: `vendor360_${['024', '028', '032'][index]}`, source: `/dev-evaluation/vendor_pass_360_frames/${FRAMES[index]}`, image, frameId: ['vendor360_024', 'vendor360_028', 'vendor360_032'][index], confirmedLabel: 'PASS' })),
  ]
  await Promise.all(vendorSources.map(async (source) => { source.sourceHash = await hashUrl(source.source) }))

  const bankStart = performance.now()
  const banks = Object.fromEntries(['original', 'focused'].map((cropMode) => [cropMode, Object.fromEntries(FOOT_IDS.map((id) => [id, { roi_type: id, patch_count: 0, sources: [] }]))]))
  const referenceEmbeddings = Object.fromEntries(['original', 'focused'].map((mode) => [mode, Object.fromEntries(FOOT_IDS.map((id) => [id, []]))]))
  for (const source of vendorSources) {
    const pose = await detectPose(source.image)
    if (!pose.detected) throw new Error(`${source.id}: Pose 失敗 (${pose.reason})`)
    const mainRois = createRoisFromPose(pose.landmarks, pose.sourceSize)
    const shoulderWidth = getShoulderWidth(pose.landmarks)
    for (const id of FOOT_IDS) {
      const mainRoi = mainRois.find((roi) => roi.id === id)
      const focusRoi = makeFootFocusRoi(id, pose.landmarks, mainRoi, shoulderWidth, source.image.naturalWidth, source.image.naturalHeight)
      for (const mode of ['original', 'focused']) {
        if (mode === 'focused' && !focusRoi) {
          output.rejectedFocusedCrops.push({ source: source.id, roiType: id, reason: 'ankle/heel/footIndex focused crop is below 24x24 source pixels' })
          continue
        }
        const roi = mode === 'original' ? mainRoi : focusRoi
        const crop = cropRoiImage(source.image, roi)
        const features = await inferMobileNetEmbeddingFromImage(crop.image)
        output.timings.mobileNetInferenceMs += features.inferenceMs
        const entry = {
          source: source.id,
          sourceHash: source.sourceHash,
          frameId: source.frameId,
          roiType: id,
          mode,
          roi: roi,
          pixels: crop.pixelBounds,
          embedding: features.embedding,
          localPatches: features.handPatchFeatures,
          modelVersion: features.modelVersion,
          preprocessingVersion: features.preprocessingVersion,
          featureDimension: features.featureDimension,
          roiType: id,
        }
        referenceEmbeddings[mode][id].push(entry)
        banks[mode][id].sources.push({
          source_image: source.source,
          frame_id: source.frameId,
          source_hash: source.sourceHash,
          roi_type: id,
          model_version: features.modelVersion,
          feature_layer: features.handPatchFeatures.layer,
          preprocessing_version: features.preprocessingVersion,
          patch_version: features.handPatchFeatures.layer === 'features.6' ? 'mobilenetv3-small-features6-pool2x2-l2-v1' : null,
          feature_dimension: features.handPatchFeatures.featureDimension,
          patch_grid: features.handPatchFeatures.grid,
          patches: features.handPatchFeatures.patches.map(({ x, y, vector }) => ({ x, y, vector: [...vector] })),
        })
        banks[mode][id].patch_count += features.handPatchFeatures.patches.length
        output.referenceSources.push({ id: source.id, label: source.confirmedLabel, roiType: id, mode, crop: crop.pixelBounds, cropNormalized: roi })
      }
    }
  }
  output.timings.bankBuildMs = round(performance.now() - bankStart)
  for (const mode of ['original', 'focused']) {
    output.vendorPassLeaveOneSourceOut[mode] = {}
    for (const id of FOOT_IDS) {
      const records = referenceEmbeddings[mode][id]
      const loo = records.map((heldOut) => {
        const remaining = records.filter((entry) => entry.frameId !== heldOut.frameId)
        const cosine = compareEmbeddingToDemoReferences(heldOut.embedding, remaining.map(toDemoEntry))
        const patch = compareFootPatchFeatures(heldOut.localPatches, { sources: banks[mode][id].sources.filter((entry) => entry.frame_id !== heldOut.frameId) })
        return { source: heldOut.source, cosineMax: cosine.score ?? null, patchSpatialTop5: patch.spatial?.topKPatchAnomaly ?? null }
      })
      output.vendorPassLeaveOneSourceOut[mode][id] = {
        samples: loo,
        cosineMax: stats(loo.map((entry) => entry.cosineMax)),
        patchSpatialTop5: stats(loo.map((entry) => entry.patchSpatialTop5)),
        warning: 'Four sources only; three video frames are from one continuous video and not independent validation samples.',
      }
    }
  }
  const testsStart = performance.now()
  for (let index = 0; index < TESTS.length; index += 1) {
    const sample = TESTS[index]
    const image = testImages[index]
    const excludedSourceHash = sample.excludeSelfReference ? vendorSources.find((source) => source.source === sample.source)?.sourceHash : null
    const pose = await detectPose(image)
    if (!pose.detected) throw new Error(`${sample.id}: Pose 失敗 (${pose.reason})`)
    const mainRois = createRoisFromPose(pose.landmarks, pose.sourceSize)
    const shoulderWidth = getShoulderWidth(pose.landmarks)
    const testResult = { id: sample.id, source: sample.source, manualLabel: sample.label, sides: {} }
    for (const id of FOOT_IDS) {
      const mainRoi = mainRois.find((roi) => roi.id === id)
      const focusRoi = makeFootFocusRoi(id, pose.landmarks, mainRoi, shoulderWidth, image.naturalWidth, image.naturalHeight)
      testResult.sides[id] = {}
      for (const mode of ['original', 'focused']) {
        if (mode === 'focused' && !focusRoi) {
          testResult.sides[id][mode] = { status: 'UNKNOWN', reason: 'landmark-focused crop is below 24x24 source pixels' }
          continue
        }
        const roi = mode === 'original' ? mainRoi : focusRoi
        const crop = cropRoiImage(image, roi)
        const features = await inferMobileNetEmbeddingFromImage(crop.image)
        output.timings.mobileNetInferenceMs += features.inferenceMs
        const availableReferences = referenceEmbeddings[mode][id].filter((entry) => !excludedSourceHash || entry.sourceHash !== excludedSourceHash)
        const cosine = compareEmbeddingToDemoReferences(features.embedding, availableReferences.map(toDemoEntry))
        const patchStart = performance.now()
        const availablePatchSources = banks[mode][id].sources.filter((entry) => !excludedSourceHash || entry.source_hash !== excludedSourceHash)
        const patch = compareFootPatchFeatures(features.handPatchFeatures, { sources: availablePatchSources })
        output.timings.patchDistanceMs += patch.timings?.patchDistanceMs || 0
        const demoScore = compareEmbeddingToDemoReferences(features.embedding, demoManifest.referenceSet.front[id], excludedSourceHash)
        testResult.sides[id][mode] = {
          crop: crop.pixelBounds,
          cropNormalized: roi,
          cosineExistingManifest: { score: demoScore.score ?? null, bestReference: demoScore.bestReference?.source || null, referenceCount: demoScore.referenceCount || 0, excludedSelfReference: Boolean(excludedSourceHash) },
          cosineExploratoryBank: cosine.available ? { score: cosine.score, referenceCount: cosine.referenceCount, bestReference: cosine.bestReference?.source || null } : { status: 'unavailable', reason: cosine.reason },
          patchSpatialTop5: patch.available ? patch.spatial.topKPatchAnomaly : null,
          patchGlobalTop5: patch.available ? patch.global.topKPatchAnomaly : null,
          patchReferenceCount: patch.referenceSourceCount || 0,
          patchDistanceMs: round(performance.now() - patchStart),
          features: { layer: features.handFeatureLayer, grid: features.handFeatureMap, patchCount: features.handPatchFeatures?.patches.length || 0 },
        }
      }
    }
    output.testSamples.push(testResult)
  }
  for (const sample of output.testSamples) {
    for (const id of FOOT_IDS) {
      for (const mode of ['original', 'focused']) {
        const result = sample.sides[id][mode]
        if (result?.status === 'UNKNOWN') continue
        const loo = output.vendorPassLeaveOneSourceOut[mode][id]
        const cosineStats = loo.cosineMax
        const patchStats = loo.patchSpatialTop5
        const cosineZ = zscore(result.cosineExploratoryBank?.score, cosineStats)
        const patchZ = zscore(result.patchSpatialTop5, patchStats, true)
        result.combinationCosinePlusPatch = Number.isFinite(cosineZ) && Number.isFinite(patchZ)
          ? { method: 'mean of vendor-LOO standardized cosine and inverse spatial top5 anomaly', score: round((cosineZ + patchZ) / 2, 4), cosineZ: round(cosineZ, 4), patchZ: round(patchZ, 4), calibrated: false }
          : { status: 'unavailable', reason: 'insufficient non-zero vendor PASS LOO score spread' }
      }
    }
  }
  output.timings.testMs = round(performance.now() - testsStart)
  output.footPatchBank = {
    schemaVersion: 1,
    status: 'exploratory_uncalibrated',
    referenceSet: banks,
    referenceManifest: '/reference/vendor_pass_front.multiref.json',
    sources: vendorSources.map(({ id, source, frameId, confirmedLabel }) => ({ id, source, frameId, manualLabel: confirmedLabel })),
    model: { layer: 'features.6', featureMap: [14, 14, 40], pooling: '2x2 average to 7x7; per-patch L2 normalize', preprocessing: 'same ROI crop and letterbox/RGB ImageNet normalization as runtime MobileNet' },
  }
  $status.textContent = 'Completed. Report and patch bank are being saved.'
  await fetch('http://127.0.0.1:4174/phase5-4-result', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(output) })
  $report.textContent = JSON.stringify({ timings: output.timings, rejectedFocusedCrops: output.rejectedFocusedCrops, vendorPassLeaveOneSourceOut: output.vendorPassLeaveOneSourceOut, testSamples: output.testSamples }, null, 2)
  $status.textContent = 'Completed; artifacts saved by the local research sink.'
} catch (error) {
  $status.textContent = `Failed: ${error?.stack || error}`
  $report.textContent = JSON.stringify(output, null, 2)
}

function makeFootFocusRoi(id, landmarks, mainRoi, shoulderWidth, imageWidth, imageHeight) {
  const side = id.startsWith('left') ? 'left' : 'right'
  const points = [`${side}Ankle`, `${side}Heel`, `${side}FootIndex`].map((name) => landmarks[name])
  if (!mainRoi || points.some((point) => !point || point.visibility < 0.5) || !Number.isFinite(shoulderWidth) || shoulderWidth <= 0) return null
  const padX = shoulderWidth * 0.10
  const padTop = shoulderWidth * 0.035
  const padBottom = shoulderWidth * 0.075
  const minX = Math.max(mainRoi.x, Math.min(...points.map((p) => p.x)) - padX)
  const maxX = Math.min(mainRoi.x + mainRoi.width, Math.max(...points.map((p) => p.x)) + padX)
  const minY = Math.max(mainRoi.y, Math.min(...points.map((p) => p.y)) - padTop)
  const maxY = Math.min(mainRoi.y + mainRoi.height, Math.max(...points.map((p) => p.y)) + padBottom)
  const focus = { id, label: `${id} focused`, x: minX, y: minY, width: maxX - minX, height: maxY - minY }
  const pixels = getRoiPixelBounds(focus, imageWidth, imageHeight)
  if (focus.width <= 0 || focus.height <= 0 || pixels.width < 24 || pixels.height < 24) return null
  return focus
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`Image load failed: ${src}`))
    image.src = src
  })
}

function toDemoEntry({ embedding, source: sourceId, frameId, modelVersion, preprocessingVersion, featureDimension, roiType }) {
  return { embedding, source_id: sourceId, source: sourceId, frame_id: frameId, roi_type: roiType, model_version: modelVersion, preprocessing_version: preprocessingVersion, feature_dimension: featureDimension }
}

async function hashUrl(url) {
  const buffer = await fetch(url).then((response) => response.arrayBuffer())
  const hash = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, '0')).join('')
}

function stats(values) {
  const valid = values.filter(Number.isFinite)
  const mean = valid.reduce((sum, value) => sum + value, 0) / (valid.length || 1)
  const std = valid.length > 1 ? Math.sqrt(valid.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (valid.length - 1)) : 0
  return { count: valid.length, mean: round(mean), sampleStdDev: round(std), min: round(Math.min(...valid)), max: round(Math.max(...valid)) }
}

function zscore(value, distribution, inverse = false) {
  if (!Number.isFinite(value) || !(distribution.sampleStdDev > 1e-9)) return null
  return (inverse ? distribution.mean - value : value - distribution.mean) / distribution.sampleStdDev
}

function round(value) { return Math.round(value * 10) / 10 }
