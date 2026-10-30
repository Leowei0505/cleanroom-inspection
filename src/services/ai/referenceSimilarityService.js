import { createHandRoisFromPose, createInspectionRoiSetFromPose, createRoisFromPose, getShoulderWidth } from './roiService.js'
import { cropRoiImage } from './roiCropService.js'
import { detectPose, getPoseInitializationMetrics, initializePoseLandmarker, POSE_CONFIG } from './poseService.js'
import { compareHandPatchFeatures, compareMobileNetRois, getMobileNetInitializationMetrics, initializeMobileNetFeatureExtractor, inferMobileNetEmbedding, inferMobileNetEmbeddingFromImage, MOBILENET_HAND_FEATURE_LAYER, MOBILENET_HAND_FEATURE_MAP, MOBILENET_HAND_PATCH_VERSION, MOBILENET_MODEL_VERSION, MOBILENET_PREPROCESS_VERSION, MOBILENET_VECTOR_SIZE } from './mobilenetFeatureService.js'

export const REFERENCE_PHOTOS = Object.freeze([
  { id: 'front', fileName: 'vendor_pass_front.jpg', url: `${import.meta.env.BASE_URL}reference/vendor_pass_front.jpg`, active: true },
  { id: 'side', fileName: 'vendor_pass_side.jpg', url: `${import.meta.env.BASE_URL}reference/vendor_pass_side.jpg`, active: false },
  { id: 'back', fileName: 'vendor_pass_back.jpg', url: `${import.meta.env.BASE_URL}reference/vendor_pass_back.jpg`, active: false },
])

export const REFERENCE_CACHE_KEY = 'cleanroom.vendor-pass-front.roi-manifest.v3'
export const PACKAGED_MANIFEST_URL = `${import.meta.env.BASE_URL}reference/vendor_pass_front.manifest.json`
export const PACKAGED_MULTI_REFERENCE_URL = `${import.meta.env.BASE_URL}reference/vendor_pass_front.multiref.json`
export const PACKAGED_HAND_PATCH_BANK_URL = `${import.meta.env.BASE_URL}reference/vendor_pass_hand.patchbank.json`
export const PACKAGED_FOOT_PATCH_BANK_URL = `${import.meta.env.BASE_URL}reference/vendor_pass_foot.patchbank.json`
export const PACKAGED_DEMO_REGION_FEATURES_URL = `${import.meta.env.BASE_URL}reference/vendor_pass_demo_regions.json`
export const DEMO_REGION_FEATURE_SCHEMA_VERSION = 1
export const ROI_PATCH_SIZE = 128
export const HAND_PATCH_BANK_SCHEMA_VERSION = 1
export const HAND_PATCH_BANK_MAX_PATCHES_PER_HAND = 256
export const MOBILE_NET_STATUS = 'torchvision MobileNetV3-Small ImageNet-1K · ONNX Runtime Web WASM SIMD · 576 維特徵；僅供開發實驗，不是 PASS/NG。'

const ROI_LABELS = Object.freeze({
  head: 'HEAD',
  chest: 'CHEST',
  leftHand: 'LEFT HAND',
  rightHand: 'RIGHT HAND',
  leftFoot: 'LEFT FOOT',
  rightFoot: 'RIGHT FOOT',
})

const MANIFEST_VERSION = 3
const SSIM_WINDOW_SIZE = 8
const SSIM_WINDOW_STEP = 4

export async function inspectReferencePhotos() {
  const checks = await Promise.all(REFERENCE_PHOTOS.map(async (photo) => {
    try {
      const response = await fetch(photo.url, { method: 'HEAD', cache: 'no-cache' })
      return { ...photo, available: response.ok }
    } catch {
      return { ...photo, available: false }
    }
  }))
  return checks
}

export function loadCachedReferenceManifest() {
  try {
    const cached = JSON.parse(localStorage.getItem(REFERENCE_CACHE_KEY) || 'null')
    if (cached?.version === MANIFEST_VERSION && cached?.referenceId === 'front' && Array.isArray(cached.rois)) {
      return cached
    }
  } catch (error) {
    console.warn('讀取標準 ROI 快取失敗，將保留原始照片並允許重新建立。', error)
  }
  return null
}

export async function loadPackagedReferenceManifest() {
  try {
    const response = await fetch(PACKAGED_MANIFEST_URL, { cache: 'no-cache' })
    if (!response.ok) return null
    const manifest = await response.json()
    if (manifest?.version !== MANIFEST_VERSION || manifest?.referenceId !== 'front' || !Array.isArray(manifest.rois)) return null
    return manifest
  } catch {
    return null
  }
}

export async function loadPackagedMultiReferenceManifest() {
  try {
    const response = await fetch(PACKAGED_MULTI_REFERENCE_URL, { cache: 'no-cache' })
    if (!response.ok) return null
    const manifest = await response.json()
    if (manifest?.schema_version !== 1
      || manifest?.model_version !== MOBILENET_MODEL_VERSION
      || manifest?.preprocessing_version !== MOBILENET_PREPROCESS_VERSION
      || manifest?.feature_dimension !== MOBILENET_VECTOR_SIZE
      || !manifest?.referenceSet?.front) return null
    return manifest
  } catch {
    return null
  }
}

export async function loadPackagedHandPatchBank() {
  try {
    const response = await fetch(PACKAGED_HAND_PATCH_BANK_URL, { cache: 'no-cache' })
    if (!response.ok) return null
    const manifest = await response.json()
    return validateHandPatchBank(manifest) ? manifest : null
  } catch {
    return null
  }
}

export async function loadPackagedFootPatchBank() {
  try {
    const response = await fetch(PACKAGED_FOOT_PATCH_BANK_URL, { cache: 'force-cache' })
    if (!response.ok) return null
    const manifest = await response.json()
    return validateFootPatchBank(manifest) ? manifest : null
  } catch {
    return null
  }
}

export function validateFootPatchBank(manifest) {
  if (manifest?.schema_version !== 1
    || manifest.status !== 'uncalibrated_demo_diagnostic_only'
    || manifest.model_version !== MOBILENET_MODEL_VERSION
    || manifest.feature_layer !== MOBILENET_HAND_FEATURE_LAYER
    || manifest.preprocessing_version !== MOBILENET_PREPROCESS_VERSION
    || manifest.patch_version !== MOBILENET_HAND_PATCH_VERSION
    || manifest.feature_dimension !== MOBILENET_HAND_FEATURE_MAP.patchDimension
    || manifest.patches_per_roi_source !== MOBILENET_HAND_FEATURE_MAP.patchCount
    || !manifest.referenceSet?.front) return false
  for (const id of ['leftFoot', 'rightFoot']) {
    const bank = manifest.referenceSet.front[id]
    if (bank?.roi_type !== id || !Array.isArray(bank.sources) || !bank.sources.length) return false
    const patches = bank.sources.flatMap((source) => {
      if (source?.roi_type !== id
        || source.model_version !== manifest.model_version
        || source.feature_layer !== manifest.feature_layer
        || source.preprocessing_version !== manifest.preprocessing_version
        || source.patch_version !== manifest.patch_version
        || source.feature_dimension !== manifest.feature_dimension
        || typeof source.source_hash !== 'string'
        || !Array.isArray(source.patches)) return [null]
      return source.patches
    })
    if (patches.length !== bank.patch_count || patches.length > manifest.max_patches_per_foot
      || patches.some((patch) => !patch || !Number.isInteger(patch.x) || !Number.isInteger(patch.y)
        || patch.x < 0 || patch.x >= MOBILENET_HAND_FEATURE_MAP.pooledWidth
        || patch.y < 0 || patch.y >= MOBILENET_HAND_FEATURE_MAP.pooledHeight
        || !isValidHandPatchVector(patch.vector, manifest.feature_dimension))) return false
  }
  return true
}

export async function loadPackagedDemoRegionFeatures() {
  try {
    const response = await fetch(PACKAGED_DEMO_REGION_FEATURES_URL, { cache: 'force-cache' })
    if (!response.ok) return null
    const manifest = await response.json()
    return validateDemoRegionFeatureManifest(manifest) ? manifest : null
  } catch {
    return null
  }
}

export function validateDemoRegionFeatureManifest(manifest) {
  if (manifest?.schema_version !== DEMO_REGION_FEATURE_SCHEMA_VERSION
    || manifest.model_version !== MOBILENET_MODEL_VERSION
    || manifest.preprocessing_version !== MOBILENET_PREPROCESS_VERSION
    || manifest.feature_dimension !== MOBILENET_VECTOR_SIZE
    || !Array.isArray(manifest.sources)
    || !manifest.referenceSet?.front) return false
  return ['hood', 'mask', 'fullSuit', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']
    .every((regionId) => Array.isArray(manifest.referenceSet.front[regionId])
      && manifest.referenceSet.front[regionId].length > 0
      && manifest.referenceSet.front[regionId].every((entry) => entry.roi_type === regionId
        && entry.model_version === MOBILENET_MODEL_VERSION
        && entry.preprocessing_version === MOBILENET_PREPROCESS_VERSION
        && entry.feature_dimension === MOBILENET_VECTOR_SIZE
        && isValidDemoEmbedding(entry.embedding)))
}

export async function buildDemoRegionFeatureManifest(sources, onProgress = () => {}) {
  if (!Array.isArray(sources) || !sources.length) throw new Error('建立 Demo 標準特徵需要至少一個 PASS 參考來源。')
  await initializePoseLandmarker()
  await initializeMobileNetFeatureExtractor()
  const regionIds = ['hood', 'mask', 'fullSuit', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot']
  const referenceSet = { front: Object.fromEntries(regionIds.map((id) => [id, []])) }
  const records = []
  const failures = []
  const startedAt = performance.now()

  for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex += 1) {
    const source = sources[sourceIndex]
    const sourceId = String(source.id || source.fileName || `pass-${sourceIndex + 1}`)
    const sourceBlob = source.blob || await fetchSourceBlob(source.url)
    const decoded = await decodeImage(sourceBlob)
    const sourceHash = await sha256(sourceBlob)
    const pose = await detectPose(decoded.image)
    const record = {
      source_id: sourceId,
      source: String(source.fileName || sourceId),
      source_hash: sourceHash,
      source_group: String(source.sourceGroup || sourceId),
      timestamp_seconds: Number.isFinite(source.timestampSeconds) ? source.timestampSeconds : null,
      width: decoded.width,
      height: decoded.height,
      pose_status: pose.detected ? 'success' : 'failed',
      rejection_reason: null,
      included_regions: [],
    }
    records.push(record)
    onProgress({ sourceId, sourceIndex: sourceIndex + 1, sourceCount: sources.length, stage: 'pose' })
    if (!pose.detected) {
      record.rejection_reason = pose.reason || 'Pose 未偵測到人物。'
      continue
    }
    const facing = validateFrontFacingPose(pose.landmarks)
    if (!facing.valid) {
      record.pose_status = 'failed_front_pose_check'
      record.rejection_reason = facing.reason
      continue
    }

    let roiSet
    try {
      roiSet = createInspectionRoiSetFromPose(pose.landmarks, pose.sourceSize)
    } catch (error) {
      record.pose_status = 'failed_roi_generation'
      record.rejection_reason = error.message || 'Dynamic ROI 建立失敗。'
      continue
    }
    const roiById = Object.fromEntries(roiSet.mainRois.map((roi) => [roi.id, roi]))
    for (const id of ['hood', 'mask', 'fullSuit', 'zipper']) {
      const entry = roiSet.subRois[id]
      roiById[id] = entry?.status === 'available' ? entry.roi : null
      if (!roiById[id]) failures.push({ source_id: sourceId, roi_id: id, reason: entry?.reason || 'Sub-ROI 不可用。' })
    }

    for (const regionId of regionIds) {
      const roi = roiById[regionId]
      if (!roi) continue
      try {
        const cropped = cropRoiImage(decoded.image, roi)
        const feature = await inferMobileNetEmbeddingFromImage(cropped.image)
        if (!isValidDemoEmbedding(feature.embedding)) throw new Error('MobileNet 沒有產生有效的 576 維 Embedding。')
        referenceSet.front[regionId].push({
          source: record.source,
          source_id: sourceId,
          source_group: record.source_group,
          timestamp_seconds: record.timestamp_seconds,
          roi_type: regionId,
          source_hash: sourceHash,
          model_version: MOBILENET_MODEL_VERSION,
          preprocessing_version: MOBILENET_PREPROCESS_VERSION,
          feature_dimension: MOBILENET_VECTOR_SIZE,
          embedding: feature.embedding,
        })
        record.included_regions.push(regionId)
        onProgress({ sourceId, sourceIndex: sourceIndex + 1, sourceCount: sources.length, stage: 'feature', roiId: regionId })
      } catch (error) {
        failures.push({ source_id: sourceId, roi_id: regionId, reason: error.message || 'MobileNet 特徵抽取失敗。' })
      }
    }
  }

  const manifest = {
    schema_version: DEMO_REGION_FEATURE_SCHEMA_VERSION,
    manifest_version: 'vendor-pass-demo-regions-v2-pixel-roi',
    roi_geometry_version: 'source-pixel-geometry-v2',
    created_at: new Date().toISOString(),
    classifier_method: 'MobileNetV3-Small 576-d embedding max cosine similarity',
    model_version: MOBILENET_MODEL_VERSION,
    preprocessing_version: MOBILENET_PREPROCESS_VERSION,
    feature_dimension: MOBILENET_VECTOR_SIZE,
    roi_preprocessing: 'Dynamic ROI → same pixel crop and aspect-ratio-preserving gray letterbox to 128x128 → MobileNet rgb-letterbox-224 ImageNet normalization',
    sources: records,
    referenceSet,
    rejected_regions: failures,
    timings: { total_ms: roundMs(performance.now() - startedAt) },
  }
  manifest.counts = Object.fromEntries(regionIds.map((id) => [id, referenceSet.front[id].length]))
  return { manifest, valid: validateDemoRegionFeatureManifest(manifest) }
}

export function compareEmbeddingToDemoReferences(embedding, references, sourceHashToExclude = null) {
  if (!isValidDemoEmbedding(embedding) || !Array.isArray(references)) {
    return { available: false, reason: '缺少有效 MobileNet Embedding 或參考特徵。' }
  }
  const candidates = references.filter((entry) => isValidDemoEmbedding(entry?.embedding)
    && (!sourceHashToExclude || entry.source_hash !== sourceHashToExclude))
  if (!candidates.length) return { available: false, reason: '排除相同影像後沒有可比較的 PASS 參考特徵。' }
  const scores = candidates.map((entry) => ({
    source: entry.source,
    sourceId: entry.source_id,
    similarity: cosineSimilarity(embedding, entry.embedding),
  })).sort((a, b) => b.similarity - a.similarity)
  return {
    available: true,
    method: 'max_cosine_similarity',
    score: scores[0].similarity,
    singleCosine: scores.find(({ sourceId }) => sourceId === 'vendor-pass-front')?.similarity ?? null,
    maxCosine: scores[0].similarity,
    topKMeanCosine: scores.slice(0, Math.min(3, scores.length)).reduce((sum, item) => sum + item.similarity, 0) / Math.min(3, scores.length),
    referenceCount: scores.length,
    bestReference: scores[0],
    scores,
  }
}

function emptyHandBank(roiType) {
  return { roi_type: roiType, patch_count: 0, sources: [] }
}

function validateHandPatchBank(manifest) {
  if (manifest?.schema_version !== HAND_PATCH_BANK_SCHEMA_VERSION
    || manifest.model_version !== MOBILENET_MODEL_VERSION
    || manifest.feature_layer !== MOBILENET_HAND_FEATURE_LAYER
    || manifest.preprocessing_version !== MOBILENET_PREPROCESS_VERSION
    || manifest.patch_version !== MOBILENET_HAND_PATCH_VERSION
    || manifest.feature_dimension !== MOBILENET_HAND_FEATURE_MAP.patchDimension
    || manifest.patches_per_roi_source !== MOBILENET_HAND_FEATURE_MAP.patchCount
    || !manifest.referenceSet?.front) return false
  for (const roiType of ['leftHand', 'rightHand']) {
    const bank = manifest.referenceSet.front[roiType]
    if (bank?.roi_type !== roiType || !Array.isArray(bank.sources)) return false
    const patches = bank.sources.flatMap((source) => {
      if (source?.roi_type !== roiType
        || source.model_version !== manifest.model_version
        || source.feature_layer !== manifest.feature_layer
        || source.preprocessing_version !== manifest.preprocessing_version
        || source.patch_version !== manifest.patch_version
        || source.feature_dimension !== manifest.feature_dimension
        || typeof source.source_hash !== 'string'
        || !Array.isArray(source.patches)) return [null]
      return source.patches
    })
    if (!patches.length || patches.length > HAND_PATCH_BANK_MAX_PATCHES_PER_HAND
      || patches.some((patch) => !patch || !Number.isInteger(patch.x) || !Number.isInteger(patch.y)
        || patch.x < 0 || patch.x >= MOBILENET_HAND_FEATURE_MAP.pooledWidth
        || patch.y < 0 || patch.y >= MOBILENET_HAND_FEATURE_MAP.pooledHeight
        || !isValidHandPatchVector(patch.vector, manifest.feature_dimension))) return false
    if (bank.patch_count !== patches.length) return false
  }
  return true
}

function isValidHandPatchVector(vector, dimension) {
  if (!vector || vector.length !== dimension) return false
  let squaredNorm = 0
  for (const value of vector) {
    if (!Number.isFinite(value)) return false
    squaredNorm += value * value
  }
  return Math.abs(Math.sqrt(squaredNorm) - 1) <= 0.02
}

export function saveReferenceManifestLocally(manifest) {
  try {
    localStorage.setItem(REFERENCE_CACHE_KEY, JSON.stringify(manifest))
  } catch (error) {
    console.warn('無法保存標準 ROI 快取；本次頁面仍可使用已建立的 ROI。', error)
  }
}

export function downloadReferenceManifest(manifest) {
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' })
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = 'vendor_pass_front.manifest.json'
  link.click()
  URL.revokeObjectURL(objectUrl)
}

export async function createReferenceManifest() {
  const reference = REFERENCE_PHOTOS.find(({ active }) => active)
  if (!reference) throw new Error('目前沒有啟用的正面廠商標準照片。')

  const response = await fetch(reference.url, { cache: 'no-cache' })
  if (!response.ok) throw new Error(`找不到廠商正面參考照片：${reference.fileName}`)
  const blob = await response.blob()
  const sourceHash = await sha256(blob)
  const { image, width, height, decodeMs } = await decodeImage(blob)

  const initializationBefore = getPoseInitializationMetrics()
  const initializationStart = performance.now()
  await initializePoseLandmarker()
  const initializationCallMs = performance.now() - initializationStart
  const initializationAfter = getPoseInitializationMetrics()

  const poseStart = performance.now()
  const poseResult = await detectPose(image)
  const poseWallMs = performance.now() - poseStart
  if (!poseResult.detected) {
    throw new Error(`廠商正面照 Pose 失敗：${poseResult.reason || '未偵測到人體'}`)
  }
  const referenceView = validateFrontFacingPose(poseResult.landmarks)
  if (!referenceView.valid) throw new Error(`廠商參考圖必須是正面照：${referenceView.reason}`)

  let rois
  const roiBuildStart = performance.now()
  try {
    rois = createRoisFromPose(poseResult.landmarks, poseResult.sourceSize)
  } catch (error) {
    throw new Error(`廠商正面照無法可靠定位完整身體 ROI：${error.message}`)
  }
  const roiGenerationMs = performance.now() - roiBuildStart

  const roiStart = performance.now()
  const patches = []
  for (const [id, label] of Object.entries(ROI_LABELS)) {
    const roi = rois.find((candidate) => candidate.id === id)
    const reliabilityReason = getRegionReliabilityReason(id, poseResult.landmarks)
    if (reliabilityReason) {
      patches.push({ id, label, available: false, reason: reliabilityReason })
      continue
    }
    if (!roi || !isUsableRoi(roi)) {
      patches.push({ id, label, available: false, reason: 'ROI 座標無效或範圍為空' })
      continue
    }
    try {
      const patch = prepareRoiPatch(image, roi)
      patches.push({
        id,
        label,
        available: true,
        normalizedRoi: roi,
        previewUrl: patch.previewUrl,
        pixelsBase64: encodeBytes(patch.pixels),
        rgbPixelsBase64: encodeBytes(patch.rgbPixels),
      })
    } catch (error) {
      patches.push({ id, label, available: false, reason: error.message || '原圖裁切失敗' })
    }
  }
  const roiPreparationMs = performance.now() - roiStart

  const manifest = {
    version: MANIFEST_VERSION,
    referenceId: 'front',
    referenceFile: reference.fileName,
    sourceHash,
    createdAt: new Date().toISOString(),
    sourceWidth: width,
    sourceHeight: height,
    pose: {
      detected: poseResult.detected,
      inferenceMs: poseResult.inferenceMs,
      wallMs: roundMs(poseWallMs),
      initializationMs: initializationAfter.initializationMs,
      initializationState: initializationBefore.initialized ? 'warm' : 'cold-start',
      initializationCallMs: roundMs(initializationCallMs),
    },
    timings: {
      photoDecodeMs: roundMs(decodeMs),
      roiGenerationMs: roundMs(roiGenerationMs),
      roiPreparationMs: roundMs(roiPreparationMs),
    },
    rois: patches,
  }

  saveReferenceManifestLocally(manifest)
  return manifest
}

export async function compareImageToManifest(imageSource, currentRois, manifest, landmarks, multiReferenceManifest = null, handPatchBank = null) {
  const totalStart = performance.now()
  const { image, width, height, decodeMs } = await decodeImage(imageSource)
  return compareDecodedImage(image, width, height, decodeMs, currentRois, manifest, totalStart, landmarks, multiReferenceManifest, handPatchBank)
}

export async function createVideoMultiReferenceManifest(metadata, frameFiles, baseManifest, onProgress = () => {}) {
  if (!metadata || !Array.isArray(metadata.frames)) throw new Error('影片 metadata.json 格式不正確。')
  if (!baseManifest || !Array.isArray(baseManifest.rois)) throw new Error('缺少原有 vendor_pass_front.jpg ROI manifest。')
  const selectedFrames = metadata.frames.filter((frame) => frame.selected === true && frame.view === 'front')
  if (!selectedFrames.length) throw new Error('metadata.json 尚未勾選任何人工確認的正面影格。')

  const fileByName = new Map(frameFiles.map((file) => [file.name.toLowerCase(), file]))
  const missing = selectedFrames.filter((frame) => !fileByName.has(String(frame.image_file || '').toLowerCase()))
  if (missing.length) throw new Error(`影格資料夾缺少檔案：${missing.map((frame) => frame.image_file).join('、')}`)

  const totalStart = performance.now()
  const poseInitBefore = getPoseInitializationMetrics()
  await initializePoseLandmarker()
  const poseInitializationMs = getPoseInitializationMetrics().initializationMs
  const mobileInitBefore = getMobileNetInitializationMetrics()
  await initializeMobileNetFeatureExtractor()
  const mobileNetInitializationMs = getMobileNetInitializationMetrics().initializationMs
  const referenceSet = { front: Object.fromEntries(Object.keys(ROI_LABELS).map((id) => [id, []])) }
  const baseEmbeddingStart = performance.now()
  let embeddingPreprocessMs = 0
  let embeddingInferenceMs = 0
  let baseEmbeddingCount = 0

  for (const roi of baseManifest.rois) {
    if (!roi.available || !roi.rgbPixelsBase64) continue
    const result = await inferMobileNetEmbedding(decodeBytes(roi.rgbPixelsBase64))
    embeddingPreprocessMs += result.preprocessMs
    embeddingInferenceMs += result.inferenceMs
    referenceSet.front[roi.id].push(makeFeatureEntry({
      source: 'vendor_pass_front.jpg',
      frameId: 'vendor_pass_front',
      timestamp: null,
      roiType: roi.id,
      sourceHash: baseManifest.sourceHash,
      embedding: result.embedding,
    }))
    baseEmbeddingCount += 1
  }
  const baseEmbeddingMs = performance.now() - baseEmbeddingStart

  let poseMs = 0
  let roiCropMs = 0
  let videoEmbeddingCount = 0
  const reviewedFrames = []
  for (let index = 0; index < selectedFrames.length; index += 1) {
    const frame = selectedFrames[index]
    const file = fileByName.get(String(frame.image_file).toLowerCase())
    const record = {
      frame_id: frame.frame_id,
      source_video: frame.source_video || metadata.source_video,
      timestamp_seconds: Number(frame.timestamp_seconds),
      view: 'front',
      image_file: frame.image_file,
      image_width: Number(frame.image_width) || null,
      image_height: Number(frame.image_height) || null,
      sharpness_score: Number.isFinite(Number(frame.sharpness_score)) ? Number(frame.sharpness_score) : null,
      selected: true,
      pose_status: 'running',
      rejection_reason: null,
      included_rois: [],
    }
    reviewedFrames.push(record)
    onProgress({ index: index + 1, total: selectedFrames.length, frameId: frame.frame_id, stage: 'pose' })
    try {
      const sourceHash = await sha256(file)
      const decoded = await decodeImage(file)
      record.image_width = decoded.width
      record.image_height = decoded.height
      const poseStart = performance.now()
      const pose = await detectPose(decoded.image)
      poseMs += performance.now() - poseStart
      if (!pose.detected) {
        record.pose_status = 'failed'
        record.rejection_reason = pose.reason || 'Pose 未偵測到人體'
        continue
      }
      const frontCheck = validateFrontFacingPose(pose.landmarks)
      if (!frontCheck.valid) {
        record.pose_status = 'failed_front_pose_check'
        record.rejection_reason = frontCheck.reason
        continue
      }
      record.pose_status = 'success'
      let rois
      try {
        rois = createRoisFromPose(pose.landmarks, pose.sourceSize)
      } catch (error) {
        record.rejection_reason = `Dynamic ROI 失敗：${error.message}`
        continue
      }

      for (const id of Object.keys(ROI_LABELS)) {
        const regionReason = getRegionReliabilityReason(id, pose.landmarks)
        if (regionReason) {
          record.roi_rejections = { ...(record.roi_rejections || {}), [id]: regionReason }
          continue
        }
        const roi = rois.find((candidate) => candidate.id === id)
        if (!roi || !isUsableRoi(roi)) {
          record.roi_rejections = { ...(record.roi_rejections || {}), [id]: 'ROI 座標無效' }
          continue
        }
        if (roi.width * decoded.width < 24 || roi.height * decoded.height < 24) {
          record.roi_rejections = { ...(record.roi_rejections || {}), [id]: '裁切解析度不足 24×24 原始像素' }
          continue
        }
        try {
          const cropStart = performance.now()
          const patch = prepareRoiPatch(decoded.image, roi)
          roiCropMs += performance.now() - cropStart
          const embedding = await inferMobileNetEmbedding(patch.rgbPixels)
          embeddingPreprocessMs += embedding.preprocessMs
          embeddingInferenceMs += embedding.inferenceMs
          referenceSet.front[id].push(makeFeatureEntry({
            source: frame.source_video || metadata.source_video || 'vendor_pass_360.mp4',
            frameId: frame.frame_id,
            timestamp: Number(frame.timestamp_seconds),
            roiType: id,
            sourceHash,
            embedding: embedding.embedding,
          }))
          record.included_rois.push(id)
          videoEmbeddingCount += 1
        } catch (error) {
          record.roi_rejections = { ...(record.roi_rejections || {}), [id]: error.message || 'ROI 特徵推論失敗' }
        }
      }
    } catch (error) {
      record.pose_status = 'failed'
      record.rejection_reason = error.message || '影格處理失敗'
    }
  }

  const frontCounts = Object.fromEntries(Object.entries(referenceSet.front).map(([id, entries]) => [id, entries.length]))
  return {
    schema_version: 1,
    reference_set: 'front',
    created_at: new Date().toISOString(),
    source_video: metadata.source_video,
    video_metadata: {
      duration_seconds: metadata.duration_seconds,
      fps: metadata.fps,
      image_width: metadata.image_width,
      image_height: metadata.image_height,
    },
    model_version: MOBILENET_MODEL_VERSION,
    preprocessing_version: MOBILENET_PREPROCESS_VERSION,
    feature_dimension: MOBILENET_VECTOR_SIZE,
    top_k: 3,
    notes: 'Similarity is feature closeness only; it is not a PASS probability or garment compliance decision.',
    base_reference: { source: baseManifest.referenceFile, source_hash: baseManifest.sourceHash, embedding_count: baseEmbeddingCount },
    referenceSet,
    frame_records: reviewedFrames,
    timings: {
      pose_initialization_ms: roundMs(poseInitializationMs),
      pose_initialization_state: poseInitBefore.initialized ? 'warm' : 'cold-start',
      mobilenet_initialization_ms: roundMs(mobileNetInitializationMs),
      mobilenet_initialization_state: mobileInitBefore ? 'warm' : 'cold-start',
      base_embedding_preparation_ms: roundMs(baseEmbeddingMs),
      video_pose_ms: roundMs(poseMs),
      video_roi_crop_ms: roundMs(roiCropMs),
      embedding_preprocess_ms: roundMs(embeddingPreprocessMs),
      embedding_inference_ms: roundMs(embeddingInferenceMs),
      total_ms: roundMs(performance.now() - totalStart),
    },
    counts: {
      selected_front_frames: selectedFrames.length,
      pose_failed_frames: reviewedFrames.filter((frame) => frame.pose_status !== 'success').length,
      video_embeddings: videoEmbeddingCount,
      per_roi: frontCounts,
    },
  }
}

export async function createHandPatchBank(baseManifest, multiReferenceManifest, frameFiles, onProgress = () => {}, options = {}) {
  if (!baseManifest?.rois || !multiReferenceManifest?.referenceSet?.front) {
    throw new Error('建立 Hand Patch Bank 需要正面 ROI 與多參考 manifest。')
  }
  const includeBaseReference = options.includeBaseReference !== false
  const includeFrameIds = Array.isArray(options.includeFrameIds) ? new Set(options.includeFrameIds) : null
  const videoSources = (multiReferenceManifest.frame_records || []).filter((frame) => frame.view === 'front'
    && frame.selected === true
    && frame.pose_status === 'success'
    && Array.isArray(frame.included_rois)
    && (!includeFrameIds || includeFrameIds.has(frame.frame_id))
    && (frame.included_rois.includes('leftHand') || frame.included_rois.includes('rightHand')))
  if (!videoSources.length && !includeBaseReference) throw new Error('此暫存 Patch Bank 沒有可用的選取來源。')

  const fileByName = new Map((frameFiles || []).map((file) => [file.name.toLowerCase(), file]))
  const missing = videoSources.filter((frame) => !fileByName.has(String(frame.image_file || '').toLowerCase()))
  if (missing.length) throw new Error(`Patch Bank 缺少影片來源影格：${missing.map((frame) => frame.image_file).join('、')}`)

  const totalStart = performance.now()
  const initializationBefore = getMobileNetInitializationMetrics()
  await initializeMobileNetFeatureExtractor()
  const modelInitializationMs = getMobileNetInitializationMetrics()?.initializationMs ?? null
  const referenceSet = { front: { leftHand: emptyHandBank('leftHand'), rightHand: emptyHandBank('rightHand') } }
  const rejectedSources = []
  let sourceCount = 0
  let poseMs = 0
  let cropMs = 0
  let handPatchPreprocessMs = 0
  let handPatchInferenceMs = 0
  let handPatchConversionMs = 0

  const appendSource = async (roiType, rgbPixels, metadata) => {
    const bank = referenceSet.front[roiType]
    if (bank.patch_count + MOBILENET_HAND_FEATURE_MAP.patchCount > HAND_PATCH_BANK_MAX_PATCHES_PER_HAND) {
      rejectedSources.push({ roi_type: roiType, source_image: metadata.source_image, reason: '達到每手 Patch 數量上限' })
      return false
    }
    const embedding = await inferMobileNetEmbedding(rgbPixels)
    handPatchPreprocessMs += embedding.preprocessMs
    handPatchInferenceMs += embedding.inferenceMs
    handPatchConversionMs += embedding.handFeatureExtractionMs
    if (!embedding.handPatchFeatures?.patches?.length) throw new Error(`${roiType} 未取得 MobileNet ${MOBILENET_HAND_FEATURE_LAYER} 局部特徵`)
    const source = {
      ...metadata,
      roi_type: roiType,
      model_version: MOBILENET_MODEL_VERSION,
      feature_layer: MOBILENET_HAND_FEATURE_LAYER,
      preprocessing_version: MOBILENET_PREPROCESS_VERSION,
      patch_version: MOBILENET_HAND_PATCH_VERSION,
      feature_dimension: MOBILENET_HAND_FEATURE_MAP.patchDimension,
      patch_grid: [...embedding.handPatchFeatures.grid],
      patches: embedding.handPatchFeatures.patches.map(({ x, y, vector }) => ({ x, y, vector: Array.from(vector) })),
    }
    bank.sources.push(source)
    bank.patch_count += source.patches.length
    sourceCount += 1
    return true
  }

  if (includeBaseReference) {
    for (const roiType of ['leftHand', 'rightHand']) {
      const roi = baseManifest.rois.find((item) => item.id === roiType)
      if (!roi?.available || !roi.rgbPixelsBase64) {
        rejectedSources.push({ roi_type: roiType, source_image: baseManifest.referenceFile, reason: roi?.reason || '原廠正面 ROI 不可用' })
        continue
      }
      await appendSource(roiType, decodeBytes(roi.rgbPixelsBase64), {
        source_image: baseManifest.referenceFile,
        source_video: null,
        frame_id: 'vendor_pass_front',
        timestamp_seconds: null,
        source_hash: baseManifest.sourceHash,
      })
    }
  }

  for (let index = 0; index < videoSources.length; index += 1) {
    const frame = videoSources[index]
    const file = fileByName.get(frame.image_file.toLowerCase())
    onProgress({ stage: 'pose', index: index + 1, total: videoSources.length, frameId: frame.frame_id })
    try {
      const decoded = await decodeImage(file)
      const poseStart = performance.now()
      const pose = await detectPose(decoded.image)
      poseMs += performance.now() - poseStart
      if (!pose.detected) throw new Error(pose.reason || 'Pose 未偵測到人體')
      const facing = validateFrontFacingPose(pose.landmarks)
      if (!facing.valid) throw new Error(`不是可靠正面姿勢：${facing.reason}`)
      const rois = createRoisFromPose(pose.landmarks, pose.sourceSize)

      for (const roiType of ['leftHand', 'rightHand']) {
        if (!frame.included_rois.includes(roiType)) {
          rejectedSources.push({ roi_type: roiType, source_image: frame.image_file, reason: frame.roi_rejections?.[roiType] || '原多參考流程未納入此手 ROI' })
          continue
        }
        const reliabilityReason = getRegionReliabilityReason(roiType, pose.landmarks)
        const roi = rois.find((candidate) => candidate.id === roiType)
        if (reliabilityReason || !roi || !isUsableRoi(roi)) {
          rejectedSources.push({ roi_type: roiType, source_image: frame.image_file, reason: reliabilityReason || 'Dynamic ROI 座標無效' })
          continue
        }
        const cropStart = performance.now()
        const patch = prepareRoiPatch(decoded.image, roi)
        cropMs += performance.now() - cropStart
        const referenceEntry = multiReferenceManifest.referenceSet.front[roiType]
          ?.find((entry) => entry.frame_id === frame.frame_id && entry.source_hash)
        await appendSource(roiType, patch.rgbPixels, {
          source_image: frame.image_file,
          source_video: frame.source_video || multiReferenceManifest.source_video || null,
          frame_id: frame.frame_id,
          timestamp_seconds: frame.timestamp_seconds,
          source_hash: referenceEntry?.source_hash || await sha256(file),
        })
      }
    } catch (error) {
      rejectedSources.push({ source_image: frame.image_file, frame_id: frame.frame_id, reason: error.message || '影片影格處理失敗' })
    }
  }

  const bank = {
    schema_version: HAND_PATCH_BANK_SCHEMA_VERSION,
    reference_set: 'front',
    created_at: new Date().toISOString(),
    model_version: MOBILENET_MODEL_VERSION,
    feature_layer: MOBILENET_HAND_FEATURE_LAYER,
    preprocessing_version: MOBILENET_PREPROCESS_VERSION,
    patch_version: MOBILENET_HAND_PATCH_VERSION,
    feature_map: { height: MOBILENET_HAND_FEATURE_MAP.height, width: MOBILENET_HAND_FEATURE_MAP.width, channels: MOBILENET_HAND_FEATURE_MAP.channels },
    pooling: { method: 'average', kernel: [2, 2], stride: 2, output_grid: [MOBILENET_HAND_FEATURE_MAP.pooledHeight, MOBILENET_HAND_FEATURE_MAP.pooledWidth], l2_normalized: true },
    feature_dimension: MOBILENET_HAND_FEATURE_MAP.patchDimension,
    patches_per_roi_source: MOBILENET_HAND_FEATURE_MAP.patchCount,
    max_patches_per_hand: HAND_PATCH_BANK_MAX_PATCHES_PER_HAND,
    referenceSet,
    rejected_sources: rejectedSources,
    source_manifest: 'vendor_pass_front.multiref.json',
    timings: {
      model_initialization_ms: roundMs(modelInitializationMs),
      model_initialization_state: initializationBefore ? 'warm' : 'cold-start',
      pose_ms: roundMs(poseMs),
      roi_crop_ms: roundMs(cropMs),
      feature_preprocess_ms: roundMs(handPatchPreprocessMs),
      feature_inference_ms: roundMs(handPatchInferenceMs),
      patch_conversion_ms: roundMs(handPatchConversionMs),
      total_ms: roundMs(performance.now() - totalStart),
    },
    counts: {
      source_count: sourceCount,
      left_hand_sources: referenceSet.front.leftHand.sources.length,
      right_hand_sources: referenceSet.front.rightHand.sources.length,
      left_hand_patches: referenceSet.front.leftHand.patch_count,
      right_hand_patches: referenceSet.front.rightHand.patch_count,
      rejected_source_count: rejectedSources.length,
    },
    notes: 'Experimental local anomaly scores are feature distances, not NG probabilities. Left and right hand banks are isolated; no PASS/NG threshold is configured.',
  }
  if (!validateHandPatchBank(bank)) throw new Error('建立的 Hand Patch Bank 未通過版本、尺寸或向量正規化檢查。')
  return bank
}

export function downloadHandPatchBank(bank) {
  const blob = new Blob([JSON.stringify(bank)], { type: 'application/json' })
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = 'vendor_pass_hand.patchbank.json'
  link.click()
  URL.revokeObjectURL(objectUrl)
}

export async function compareReferenceSample(imageSource, manifest, multiReferenceManifest = null, handPatchBank = null) {
  const totalStart = performance.now()
  const decoded = await decodeImage(imageSource)
  const poseStart = performance.now()
  const pose = await detectPose(decoded.image)
  const poseWallMs = performance.now() - poseStart
  if (!pose.detected) return { available: false, reason: pose.reason || 'Pose 未偵測到人體', timings: { photoDecodeMs: roundMs(decoded.decodeMs), poseWallMs: roundMs(poseWallMs), totalMs: roundMs(performance.now() - totalStart) } }
  const facing = validateFrontFacingPose(pose.landmarks)
  if (!facing.valid) return { available: false, reason: `正面姿勢不可靠：${facing.reason}`, timings: { photoDecodeMs: roundMs(decoded.decodeMs), poseWallMs: roundMs(poseWallMs), totalMs: roundMs(performance.now() - totalStart) } }
  const roiStart = performance.now()
  let currentRois
  let completeBody = true
  try {
    currentRois = createRoisFromPose(pose.landmarks, pose.sourceSize)
  } catch (error) {
    const shoulderWidth = getShoulderWidth(pose.landmarks)
    if (!Number.isFinite(shoulderWidth) || shoulderWidth <= 0) {
      return { available: false, reason: error.message || '無法建立可靠手部 ROI', timings: { photoDecodeMs: roundMs(decoded.decodeMs), poseWallMs: roundMs(poseWallMs), roiBuildMs: roundMs(performance.now() - roiStart), totalMs: roundMs(performance.now() - totalStart) } }
    }
    currentRois = createHandRoisFromPose(pose.landmarks, shoulderWidth)
    completeBody = false
  }
  const roiBuildMs = performance.now() - roiStart
  const comparison = await compareDecodedImage(decoded.image, decoded.width, decoded.height, decoded.decodeMs, currentRois, manifest, totalStart, pose.landmarks, multiReferenceManifest, handPatchBank)
  return {
    available: true,
    pose: { detected: true, front: true, complete_body: completeBody, inference_ms: pose.inferenceMs },
    comparison,
    timings: { photoDecodeMs: roundMs(decoded.decodeMs), poseWallMs: roundMs(poseWallMs), poseInferenceMs: roundMs(pose.inferenceMs), roiBuildMs: roundMs(roiBuildMs), totalMs: roundMs(performance.now() - totalStart) },
  }
}

export async function compareHandSampleStrict(imageSource, handPatchBank) {
  const totalStart = performance.now()
  const decoded = await decodeImage(imageSource)
  const poseStart = performance.now()
  const pose = await detectPose(decoded.image)
  const poseWallMs = performance.now() - poseStart
  const timings = {
    photoDecodeMs: roundMs(decoded.decodeMs),
    poseWallMs: roundMs(poseWallMs),
    poseInferenceMs: roundMs(pose.inferenceMs),
  }
  if (!pose.detected) {
    return { available: false, status: 'pose_failed', reason: pose.reason || 'Pose 未偵測到人體', imageHash: await sha256(imageSource), timings: { ...timings, totalMs: roundMs(performance.now() - totalStart) } }
  }

  const facing = validateFrontFacingPose(pose.landmarks)
  if (!facing.valid) {
    return { available: false, status: 'front_pose_invalid', reason: facing.reason, imageHash: await sha256(imageSource), timings: { ...timings, totalMs: roundMs(performance.now() - totalStart) } }
  }

  const roiStart = performance.now()
  let currentRois
  try {
    // createRoisFromPose retains the unchanged complete-body validation used by formal inspection.
    currentRois = createRoisFromPose(pose.landmarks, pose.sourceSize)
  } catch (error) {
    return {
      available: false,
      status: 'complete_body_validation_failed',
      reason: error.reason ? `${error.message} (${error.reason}${error.missing?.length ? `: ${error.missing.join(', ')}` : ''})` : error.message || '未通過完整人體檢查',
      imageHash: await sha256(imageSource),
      timings: { ...timings, roiBuildMs: roundMs(performance.now() - roiStart), totalMs: roundMs(performance.now() - totalStart) },
    }
  }
  const roiBuildMs = performance.now() - roiStart
  const results = []
  let inferenceMs = 0
  let handFeatureExtractionMs = 0
  let patchDistanceMs = 0
  let patchAggregationMs = 0

  for (const id of ['leftHand', 'rightHand']) {
    const reliabilityReason = getRegionReliabilityReason(id, pose.landmarks)
    const roi = currentRois.find((candidate) => candidate.id === id)
    if (reliabilityReason || !roi || !isUsableRoi(roi)) {
      results.push({ id, available: false, reason: reliabilityReason || '完整人體 ROI 中缺少有效手部區域。' })
      continue
    }
    try {
      const cropStart = performance.now()
      const crop = prepareRoiPatch(decoded.image, roi)
      const cropMs = performance.now() - cropStart
      const embedding = await inferMobileNetEmbedding(crop.rgbPixels)
      inferenceMs += embedding.inferenceMs
      handFeatureExtractionMs += embedding.handFeatureExtractionMs
      const bank = handPatchBank?.referenceSet?.front?.[id]
      const anomaly = bank ? compareHandPatchFeatures(embedding.handPatchFeatures, bank) : null
      if (!anomaly?.available) {
        results.push({ id, available: false, reason: anomaly?.reason || '暫存 Patch Bank 不完整。', timings: { cropMs: roundMs(cropMs), preprocessMs: embedding.preprocessMs, inferenceMs: embedding.inferenceMs } })
        continue
      }
      patchDistanceMs += anomaly.timings.patchDistanceMs
      patchAggregationMs += anomaly.timings.anomalyAggregationMs
      results.push({
        id,
        available: true,
        scores: {
          globalMean: anomaly.global.meanPatchAnomaly,
          globalTop5: anomaly.global.topKPatchAnomaly,
          spatialMean: anomaly.spatial.meanPatchAnomaly,
          spatialTop5: anomaly.spatial.topKPatchAnomaly,
        },
        patchCount: anomaly.patchCount,
        referencePatchCount: anomaly.referencePatchCount,
        referenceSourceCount: anomaly.referenceSourceCount,
        timings: {
          cropMs: roundMs(cropMs),
          preprocessMs: embedding.preprocessMs,
          inferenceMs: embedding.inferenceMs,
          handFeatureExtractionMs: embedding.handFeatureExtractionMs,
          patchDistanceMs: anomaly.timings.patchDistanceMs,
          patchAggregationMs: anomaly.timings.anomalyAggregationMs,
          totalMs: roundMs(performance.now() - cropStart),
        },
      })
    } catch (error) {
      results.push({ id, available: false, reason: error.message || '手部 ROI 推論失敗。' })
    }
  }

  const available = results.some((result) => result.available)
  timings.roiBuildMs = roundMs(roiBuildMs)
  timings.inferenceMs = roundMs(inferenceMs)
  timings.handFeatureExtractionMs = roundMs(handFeatureExtractionMs)
  timings.patchDistanceMs = roundMs(patchDistanceMs)
  timings.patchAggregationMs = roundMs(patchAggregationMs)
  timings.totalMs = roundMs(performance.now() - totalStart)
  return { available, status: available ? 'evaluated' : 'hand_roi_unavailable', imageHash: await sha256(imageSource), imageWidth: decoded.width, imageHeight: decoded.height, results, timings }
}

export async function runHandPatchCrossValidation(baseManifest, multiReferenceManifest, frameFiles, samples, onProgress = () => {}) {
  if (!baseManifest?.rois || !multiReferenceManifest?.frame_records || !Array.isArray(frameFiles)) {
    throw new Error('交叉驗證需要正面 ROI manifest、多參考來源與影片影格檔案。')
  }
  const startedAt = performance.now()
  const selectedFrames = multiReferenceManifest.frame_records.filter((frame) => frame.view === 'front' && frame.selected === true && frame.pose_status === 'success')
  if (selectedFrames.length !== 3) throw new Error(`目前應有 3 個已確認的成功正面影格，實際為 ${selectedFrames.length} 個。`)
  const selectedFrameIds = selectedFrames.map((frame) => frame.frame_id)
  const sampleById = new Map((samples || []).map((sample) => [sample.id, sample]))
  const passPhoto = sampleById.get('pass-photo')
  if (!passPhoto?.blob) throw new Error('缺少原廠正面 PASS 照片的測試檔案。')
  const ngSamples = ['ng-no-ppe', 'ng-green'].map((id) => sampleById.get(id)).filter(Boolean)
  if (ngSamples.length !== 2 || ngSamples.some((sample) => !sample.blob)) throw new Error('兩張實際 NG 測試照片都必須載入後才能執行。')

  const allSources = [
    { id: 'A', name: baseManifest.referenceFile || 'vendor_pass_front.jpg', kind: 'vendor_photo', frameId: 'vendor_pass_front', sourceHash: baseManifest.sourceHash },
    ...selectedFrames.map((frame, index) => ({
      id: ['B', 'C', 'D'][index],
      name: frame.image_file,
      kind: 'vendor_video_frame',
      frameId: frame.frame_id,
      timestampSeconds: frame.timestamp_seconds,
      sourceVideo: frame.source_video || multiReferenceManifest.source_video || null,
      sourceHash: multiReferenceManifest.referenceSet.front.leftHand.find((entry) => entry.frame_id === frame.frame_id)?.source_hash || null,
      extractionRejectionReason: frame.extraction_rejection_reason ?? frame.rejection_reason ?? null,
      duplicateDistanceFromPreviousKept: frame.extraction_duplicate_distance ?? frame.duplicate_distance_from_previous_kept ?? null,
      sharpnessScore: frame.sharpness_score ?? null,
    })),
  ]
  const configs = [
    ...allSources.map((heldOut, index) => ({
      evaluationType: 'Leave-One-Out',
      round: index + 1,
      roundId: `LOO-${index + 1}`,
      excludedSourceIds: [heldOut.id],
      includedSources: allSources.filter((source) => source.id !== heldOut.id),
      includeBaseReference: heldOut.id !== 'A',
      includeFrameIds: selectedFrameIds.filter((frameId) => allSources.find((source) => source.frameId === frameId)?.id !== heldOut.id),
      passSamples: [heldOut.id === 'A' ? passPhoto : sampleById.get(`pass-${heldOut.id.toLowerCase()}`)],
    })),
    {
      evaluationType: 'Leave-Video-Group-Out',
      round: 1,
      roundId: 'GROUP-VIDEO-OUT',
      excludedSourceIds: ['B', 'C', 'D'],
      includedSources: [allSources[0]],
      includeBaseReference: true,
      includeFrameIds: [],
      passSamples: selectedFrames.map((frame, index) => sampleById.get(`pass-${['b', 'c', 'd'][index]}`)),
    },
    {
      evaluationType: 'Leave-Photo-Out',
      round: 1,
      roundId: 'GROUP-PHOTO-OUT',
      excludedSourceIds: ['A'],
      includedSources: allSources.slice(1),
      includeBaseReference: false,
      includeFrameIds: selectedFrameIds,
      passSamples: [passPhoto],
    },
  ]

  const report = {
    schema_version: 1,
    report_type: 'hand-patch-cross-validation',
    created_at: new Date().toISOString(),
    model_version: MOBILENET_MODEL_VERSION,
    feature_layer: MOBILENET_HAND_FEATURE_LAYER,
    preprocessing_version: MOBILENET_PREPROCESS_VERSION,
    patch_version: MOBILENET_HAND_PATCH_VERSION,
    patch_feature_dimension: MOBILENET_HAND_FEATURE_MAP.patchDimension,
    patches_per_roi_source: MOBILENET_HAND_FEATURE_MAP.patchCount,
    spatial_radius: 1,
    top_fraction: 0.1,
    top_k_patches: Math.ceil(MOBILENET_HAND_FEATURE_MAP.patchCount * 0.1),
    score_interpretation: 'Cosine anomaly distance (1 - normalized cosine similarity); lower is more similar to that bank. Not a PASS/NG probability. No threshold configured.',
    source_groups: {
      vendor_photo: [{ id: 'A', name: allSources[0].name, group: 'vendor-still-photo', sourceHash: baseManifest.sourceHash }],
      vendor_video: allSources.slice(1).map((source) => ({ ...source, group: 'same-vendor-video-session' })),
      dependency_warning: 'The still and video frames may share the same person, garments, camera, lighting, and environment. Three video frames are one source group, not three independent people. All three selected frames carry extraction metadata rejection_reason=near_duplicate and come from one 7.78-second clip; temporal/pixel similarity and shared capture conditions create substantial data-dependency risk.',
    },
    sample_metadata: [...sampleById.values()].map(({ id, label, name, sourceGroup }) => ({ id, label, name, sourceGroup })),
    evaluations: [],
    summaries: [],
    limitations: ['This dataset is very small and not person-independent.', 'No similarity cutoff or formal inspection outcome is produced.', 'The development evaluation does not count toward tablet single-photo latency.', 'Any image rejected by Pose/front-facing/complete-body validation is reported unavailable and is not treated as a glove NG.'],
  }

  const expectedSourceNames = (sources) => sources.map((source) => source.name)
  for (let configIndex = 0; configIndex < configs.length; configIndex += 1) {
    const config = configs[configIndex]
    const bankStart = performance.now()
    let tempBank = null
    let evaluation
    try {
      onProgress({ stage: 'bank', evaluationType: config.evaluationType, roundId: config.roundId, index: configIndex + 1, total: configs.length })
      tempBank = await createHandPatchBank(baseManifest, multiReferenceManifest, frameFiles, (progress) => {
        onProgress({ ...progress, stage: 'bank-source', evaluationType: config.evaluationType, roundId: config.roundId })
      }, { includeBaseReference: config.includeBaseReference, includeFrameIds: config.includeFrameIds })
      const bankBuildMs = roundMs(performance.now() - bankStart)
      const usedSourceNamesByHand = Object.fromEntries(['leftHand', 'rightHand'].map((hand) => [hand,
        [...new Set(tempBank.referenceSet.front[hand].sources.map((source) => source.source_image))],
      ]))
      const usedSourceNames = [...new Set(Object.values(usedSourceNamesByHand).flat())]
      const heldOutNames = allSources.filter((source) => config.excludedSourceIds.includes(source.id)).map((source) => source.name)
      const unexpectedSource = Object.values(usedSourceNamesByHand).some((names) => names.some((name) => heldOutNames.includes(name)))
      const missingSource = Object.fromEntries(Object.entries(usedSourceNamesByHand).map(([hand, names]) => [hand,
        expectedSourceNames(config.includedSources).filter((name) => !names.includes(name)),
      ]))
      const passSamples = config.passSamples.filter(Boolean)
      const testSamples = [...passSamples.map((sample) => ({ ...sample, label: 'PASS' })), ...ngSamples.map((sample) => ({ ...sample, label: 'NG' }))]
      const sampleResults = []
      for (let sampleIndex = 0; sampleIndex < testSamples.length; sampleIndex += 1) {
        const sample = testSamples[sampleIndex]
        onProgress({ stage: 'sample', evaluationType: config.evaluationType, roundId: config.roundId, sampleId: sample.id, index: sampleIndex + 1, total: testSamples.length })
        const result = unexpectedSource
          ? { available: false, status: 'source_exclusion_failed', reason: '暫存 Patch Bank 內含被排除來源；本輪取消計分。', timings: { totalMs: 0 } }
          : await compareHandSampleStrict(sample.blob, tempBank)
        sampleResults.push({
          sampleId: sample.id,
          testImage: sample.name,
          label: sample.label,
          sourceGroup: sample.sourceGroup,
          expectedSourceIds: sample.sourceIds || [],
          imageHash: result.imageHash || null,
          available: result.available,
          status: result.status,
          reason: result.reason || null,
          hands: result.results || [],
          timings: result.timings || {},
        })
      }
      evaluation = {
        evaluationType: config.evaluationType,
        round: config.round,
        roundId: config.roundId,
        excludedSourceIds: config.excludedSourceIds,
        excludedSources: allSources.filter((source) => config.excludedSourceIds.includes(source.id)),
        includedSources: config.includedSources.map((source) => {
          const left = tempBank.referenceSet.front.leftHand.sources.find((entry) => entry.source_image === source.name)
          const right = tempBank.referenceSet.front.rightHand.sources.find((entry) => entry.source_image === source.name)
          return { ...source, sourceHash: left?.source_hash || right?.source_hash || source.sourceHash, leftHandPatches: left?.patches.length || 0, rightHandPatches: right?.patches.length || 0 }
        }),
        actualBankSources: usedSourceNames,
        actualBankSourcesByHand: usedSourceNamesByHand,
        unexpectedExcludedSource: unexpectedSource,
        missingExpectedSourcesByHand: missingSource,
        rejectedSources: tempBank.rejected_sources,
        bankPatchCount: { leftHand: tempBank.counts.left_hand_patches, rightHand: tempBank.counts.right_hand_patches },
        bankSourceCount: { leftHand: tempBank.counts.left_hand_sources, rightHand: tempBank.counts.right_hand_sources },
        bankBuildMs,
        bankTimings: { ...tempBank.timings },
        expectedPassSampleCount: config.passSamples.length,
        expectedNgSampleCount: ngSamples.length,
        sampleResults,
        totalMs: null,
      }
      evaluation.totalMs = roundMs(performance.now() - bankStart)
    } catch (error) {
      evaluation = {
        evaluationType: config.evaluationType,
        round: config.round,
        roundId: config.roundId,
        excludedSourceIds: config.excludedSourceIds,
        includedSources: config.includedSources,
        actualBankSources: tempBank ? [...new Set(['leftHand', 'rightHand'].flatMap((hand) => tempBank.referenceSet.front[hand].sources.map((source) => source.source_image)))] : [],
        actualBankSourcesByHand: tempBank ? Object.fromEntries(['leftHand', 'rightHand'].map((hand) => [hand, [...new Set(tempBank.referenceSet.front[hand].sources.map((source) => source.source_image))]])) : {},
        unexpectedExcludedSource: false,
        missingExpectedSourcesByHand: { leftHand: expectedSourceNames(config.includedSources), rightHand: expectedSourceNames(config.includedSources) },
        rejectedSources: tempBank?.rejected_sources || [],
        bankPatchCount: tempBank ? { leftHand: tempBank.counts.left_hand_patches, rightHand: tempBank.counts.right_hand_patches } : null,
        bankSourceCount: tempBank ? { leftHand: tempBank.counts.left_hand_sources, rightHand: tempBank.counts.right_hand_sources } : null,
        bankBuildMs: roundMs(performance.now() - bankStart),
        bankTimings: tempBank?.timings || null,
        expectedPassSampleCount: config.passSamples.length,
        expectedNgSampleCount: ngSamples.length,
        sampleResults: [],
        error: error.message || '暫存 Patch Bank 建立失敗。',
        totalMs: roundMs(performance.now() - bankStart),
      }
    } finally {
      // Drop this round's only temporary bank reference before constructing the next one.
      tempBank = null
    }
    report.evaluations.push(evaluation)
  }

  const metricDefinitions = [
    ['globalMean', 'Global Mean'],
    ['globalTop5', 'Global Top-5'],
    ['spatialMean', 'Spatial Mean'],
    ['spatialTop5', 'Spatial Top-5'],
  ]
  for (const evaluation of report.evaluations) {
    for (const hand of ['leftHand', 'rightHand']) {
      for (const [metric, label] of metricDefinitions) {
        const values = evaluation.sampleResults.map((sample) => {
          const handResult = sample.hands.find((entry) => entry.id === hand && entry.available)
          return handResult ? { sampleId: sample.sampleId, label: sample.label, score: handResult.scores[metric], sourceGroup: sample.sourceGroup } : null
        }).filter(Boolean)
        const passScores = values.filter(({ label: sampleLabel }) => sampleLabel === 'PASS')
        const ngScores = values.filter(({ label: sampleLabel }) => sampleLabel === 'NG')
        const expectedPassSampleCount = evaluation.expectedPassSampleCount ?? evaluation.sampleResults.filter((sample) => sample.label === 'PASS').length
        const expectedNgSampleCount = evaluation.expectedNgSampleCount ?? evaluation.sampleResults.filter((sample) => sample.label === 'NG').length
        const evaluable = passScores.length === expectedPassSampleCount && ngScores.length === expectedNgSampleCount && expectedPassSampleCount > 0 && expectedNgSampleCount > 0
        const passMax = evaluable ? Math.max(...passScores.map(({ score }) => score)) : null
        const ngMin = evaluable ? Math.min(...ngScores.map(({ score }) => score)) : null
        const gap = evaluable ? Math.round((ngMin - passMax) * 1_000_000) / 1_000_000 : null
        const unavailableSamples = evaluation.sampleResults.filter((sample) => {
          const handResult = sample.hands.find((entry) => entry.id === hand && entry.available)
          return (sample.label === 'PASS' || sample.label === 'NG') && !handResult
        })
        report.summaries.push({
          evaluationType: evaluation.evaluationType,
          roundId: evaluation.roundId,
          hand,
          metric,
          metricLabel: label,
          passSampleCount: passScores.length,
          ngSampleCount: ngScores.length,
          expectedPassSampleCount,
          expectedNgSampleCount,
          passScores,
          ngScores,
          passMax,
          ngMin,
          separationGap: gap,
          separation: !evaluable ? 'unavailable' : gap > 0 ? 'separated' : 'overlap',
          unavailableReason: !evaluable ? unavailableSamples.map((sample) => `${sample.testImage}: ${sample.reason || sample.hands.find((entry) => entry.id === hand)?.reason || '該手沒有可用分數'}`).join('；') || `可用 PASS/NG 數量不足（PASS ${passScores.length}/${expectedPassSampleCount}，NG ${ngScores.length}/${expectedNgSampleCount}）。` : null,
          note: evaluation.evaluationType === 'Leave-Photo-Out' && passScores.length > 1 ? '影片 PASS 影格屬同一影片來源群組，不視為獨立人物樣本。' : null,
        })
      }
    }
  }
  report.total_ms = roundMs(performance.now() - startedAt)
  return report
}

export function downloadHandPatchCrossValidationReport(report, format = 'json') {
  const rows = []
  for (const evaluation of report.evaluations || []) {
    for (const sample of evaluation.sampleResults || []) {
      for (const hand of sample.hands || []) {
        rows.push({
          evaluationType: evaluation.evaluationType,
          roundId: evaluation.roundId,
          excludedSourceIds: evaluation.excludedSourceIds.join('|'),
          bankSources: evaluation.actualBankSources.join('|'),
          leftPatchCount: evaluation.bankPatchCount?.leftHand ?? '',
          rightPatchCount: evaluation.bankPatchCount?.rightHand ?? '',
          testImage: sample.testImage,
          testImageHash: sample.imageHash || '',
          label: sample.label,
          status: hand.available ? 'evaluated' : sample.status || 'unavailable',
          hand: hand.id,
          globalMean: hand.scores?.globalMean ?? '',
          globalTop5: hand.scores?.globalTop5 ?? '',
          spatialMean: hand.scores?.spatialMean ?? '',
          spatialTop5: hand.scores?.spatialTop5 ?? '',
          bankBuildMs: evaluation.bankBuildMs,
          photoDecodeMs: sample.timings.photoDecodeMs ?? '',
          poseWallMs: sample.timings.poseWallMs ?? '',
          roiBuildMs: sample.timings.roiBuildMs ?? '',
          preprocessMs: hand.timings?.preprocessMs ?? '',
          inferenceMs: hand.timings?.inferenceMs ?? '',
          patchDistanceMs: hand.timings?.patchDistanceMs ?? '',
          aggregationMs: hand.timings?.patchAggregationMs ?? '',
          sampleTotalMs: sample.timings.totalMs ?? '',
          unavailableReason: hand.reason || sample.reason || '',
        })
      }
      if (!(sample.hands || []).length) {
        rows.push({ evaluationType: evaluation.evaluationType, roundId: evaluation.roundId, excludedSourceIds: evaluation.excludedSourceIds.join('|'), bankSources: evaluation.actualBankSources.join('|'), testImage: sample.testImage, testImageHash: sample.imageHash || '', label: sample.label, status: sample.status || 'unavailable', unavailableReason: sample.reason || '' })
      }
    }
  }
  const columns = Object.keys(rows[0] || { evaluationType: '', roundId: '' })
  const escapeCsv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`
  const csv = [columns.map(escapeCsv).join(','), ...rows.map((row) => columns.map((column) => escapeCsv(row[column])).join(','))].join('\r\n')
  const content = format === 'csv' ? csv : JSON.stringify(report, null, 2)
  const mimeType = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json'
  const blob = new Blob([content], { type: mimeType })
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = `hand-patch-cross-validation-${new Date().toISOString().replaceAll(':', '-')}.${format}`
  link.click()
  URL.revokeObjectURL(objectUrl)
}

export async function benchmarkHandPatchOverhead(manifest, multiReferenceManifest, handPatchBank, repetitions = 2) {
  if (!manifest || !multiReferenceManifest || !handPatchBank) throw new Error('效能比較需要正面標準、多參考 manifest 和 Hand Patch Bank。')
  const totalStart = performance.now()
  const reference = REFERENCE_PHOTOS.find(({ active }) => active)
  const decoded = await decodeImage(reference.url)
  const poseStart = performance.now()
  const pose = await detectPose(decoded.image)
  const poseWallMs = performance.now() - poseStart
  if (!pose.detected) throw new Error(`配對效能測試 Pose 失敗：${pose.reason || '未偵測到人體'}`)
  const facing = validateFrontFacingPose(pose.landmarks)
  if (!facing.valid) throw new Error(`配對效能測試停止：${facing.reason}`)
  const roiStart = performance.now()
  const rois = createRoisFromPose(pose.landmarks, pose.sourceSize)
  const roiBuildMs = performance.now() - roiStart
  const runs = []
  const count = Math.max(1, Math.min(3, Math.floor(repetitions)))
  for (let index = 0; index < count; index += 1) {
    const includePatchBankFirst = index % 2 === 1
    const compare = async (bank) => compareDecodedImage(
      decoded.image,
      decoded.width,
      decoded.height,
      decoded.decodeMs,
      rois,
      manifest,
      performance.now(),
      pose.landmarks,
      multiReferenceManifest,
      bank,
    )
    const first = await compare(includePatchBankFirst ? handPatchBank : null)
    const second = await compare(includePatchBankFirst ? null : handPatchBank)
    const baseline = includePatchBankFirst ? second : first
    const withPatch = includePatchBankFirst ? first : second
    runs.push({
      baselineMobileNetCompareMs: baseline.timings.mobileNetCompareMs,
      withPatchMobileNetCompareMs: withPatch.timings.mobileNetCompareMs,
      patchDistanceMs: withPatch.timings.handPatchDistanceMs,
      patchAggregationMs: withPatch.timings.handPatchAggregationMs,
      baselineTotalMs: baseline.timings.totalMs,
      withPatchTotalMs: withPatch.timings.totalMs,
    })
  }
  const average = (key) => roundMs(runs.reduce((sum, run) => sum + run[key], 0) / runs.length)
  return {
    repetitions: runs.length,
    runs,
    average: {
      baselineMobileNetCompareMs: average('baselineMobileNetCompareMs'),
      withPatchMobileNetCompareMs: average('withPatchMobileNetCompareMs'),
      additionalMobileNetCompareMs: roundMs(average('withPatchMobileNetCompareMs') - average('baselineMobileNetCompareMs')),
      patchDistanceMs: average('patchDistanceMs'),
      patchAggregationMs: average('patchAggregationMs'),
      baselineTotalMs: average('baselineTotalMs'),
      withPatchTotalMs: average('withPatchTotalMs'),
      comparisonStageDeltaMs: roundMs(average('withPatchTotalMs') - average('baselineTotalMs')),
    },
    commonTimings: {
      photoDecodeMs: roundMs(decoded.decodeMs),
      poseWallMs: roundMs(poseWallMs),
      poseInferenceMs: roundMs(pose.inferenceMs),
      roiBuildMs: roundMs(roiBuildMs),
      totalBenchmarkMs: roundMs(performance.now() - totalStart),
    },
    notes: 'Alternating paired runs use the same decoded vendor front image, Pose landmarks, and ROIs; each run performs its own six-region inference. Comparison-stage deltas isolate patch-search overhead better than end-to-end capture timing.',
  }
}

export function downloadMultiReferenceManifest(manifest) {
  const blob = new Blob([JSON.stringify(manifest)], { type: 'application/json' })
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = 'vendor_pass_front.multiref.json'
  link.click()
  URL.revokeObjectURL(objectUrl)
}

async function compareDecodedImage(image, width, height, decodeMs, currentRois, manifest, totalStart, landmarks, multiReferenceManifest = null, handPatchBank = null) {
  const roiStart = performance.now()
  const output = []

  for (const referenceRoi of manifest.rois) {
    if (!referenceRoi.available) {
      output.push({ id: referenceRoi.id, label: referenceRoi.label, available: false, reason: referenceRoi.reason || '廠商標準 ROI 無法建立' })
      continue
    }

    const currentRoi = currentRois?.find(({ id }) => id === referenceRoi.id)
    const reliabilityReason = getRegionReliabilityReason(referenceRoi.id, landmarks)
    if (reliabilityReason) {
      output.push({ id: referenceRoi.id, label: referenceRoi.label, available: false, reason: reliabilityReason })
      continue
    }
    if (!currentRoi || !isUsableRoi(currentRoi)) {
      output.push({ id: referenceRoi.id, label: referenceRoi.label, available: false, reason: '目前照片此部位無可靠定位' })
      continue
    }

    try {
      const currentPatch = prepareRoiPatch(image, currentRoi)
      output.push({
        id: referenceRoi.id,
        label: referenceRoi.label,
        available: true,
        currentPreviewUrl: currentPatch.previewUrl,
        referencePreviewUrl: referenceRoi.previewUrl,
        currentPixels: currentPatch.pixels,
        referencePixels: decodeBytes(referenceRoi.pixelsBase64),
        rgbPixels: currentPatch.rgbPixels,
        rgbPixelsBase64: encodeBytes(currentPatch.rgbPixels),
      })
    } catch (error) {
      output.push({ id: referenceRoi.id, label: referenceRoi.label, available: false, reason: error.message || 'ROI 裁切失敗' })
    }
  }
  const roiPreparationMs = performance.now() - roiStart
  const ssimStart = performance.now()
  const results = output.map((region) => region.available
    ? { ...region, ssim: calculateSsim(region.currentPixels, region.referencePixels) }
    : region)
  const ssimMs = performance.now() - ssimStart

  const featureStart = performance.now()
  const mobileNetStateAtStart = getMobileNetInitializationMetrics() ? 'warm' : 'cold-start'
  let featureComparison = null
  let featureError = null
  try {
    featureComparison = await compareMobileNetRois(manifest.rois, output, manifest.sourceHash, multiReferenceManifest)
  } catch (error) {
    featureError = error.message || 'MobileNet 特徵比較失敗'
  }
  const mobileNetCompareMs = performance.now() - featureStart
  const featureById = new Map((featureComparison?.results || []).map((region) => [region.id, region]))
  const handPatchById = new Map()
  let handPatchDistanceMs = 0
  let handPatchAggregationMs = 0
  let handPatchTotalMs = 0
  for (const id of ['leftHand', 'rightHand']) {
    const feature = featureById.get(id)
    if (!feature?.handPatchFeatures) continue
    const bank = handPatchBank?.referenceSet?.front?.[id]
    const patchResult = bank
      ? compareHandPatchFeatures(feature.handPatchFeatures, bank)
      : { available: false, reason: '尚未載入廠商手套 Patch Bank。' }
    handPatchById.set(id, patchResult)
    if (patchResult.available) {
      handPatchDistanceMs += patchResult.timings.patchDistanceMs
      handPatchAggregationMs += patchResult.timings.anomalyAggregationMs
      handPatchTotalMs += patchResult.timings.totalMs
    }
  }

  return {
    results: results.map(({ currentPixels, referencePixels, rgbPixels, rgbPixelsBase64, ...region }) => {
      const feature = featureById.get(region.id)
      const { handPatchFeatures, ...safeFeature } = feature || {}
      return {
      ...region,
      ...safeFeature,
      ...(handPatchById.has(region.id) ? { handPatchAnomaly: handPatchById.get(region.id) } : {}),
      ...(region.id === 'leftHand' || region.id === 'rightHand' ? { handPatchReason: handPatchById.get(region.id)?.reason || null } : {}),
    }}),
    timings: {
      photoDecodeMs: roundMs(decodeMs),
      roiPreparationMs: roundMs(roiPreparationMs),
      ssimMs: roundMs(ssimMs),
      mobileNetDownloadMs: getMobileNetInitializationMetrics()?.modelDownloadMs ?? null,
      mobileNetInitializationMs: getMobileNetInitializationMetrics()?.initializationMs ?? null,
      mobileNetInitializationState: mobileNetStateAtStart,
      mobileNetModelBytes: getMobileNetInitializationMetrics()?.modelBytes ?? null,
      mobileNetReferenceInferenceMs: featureComparison?.timings.referenceInferenceMs ?? null,
      mobileNetInferenceMs: featureComparison?.timings.currentInferenceMs ?? null,
      mobileNetPreprocessMs: featureComparison?.timings.currentPreprocessMs ?? null,
      mobileNetReferencePreprocessMs: featureComparison?.timings.referencePreprocessMs ?? null,
      mobileNetInferenceTotalMs: featureComparison?.timings.totalRoiInferenceMs ?? null,
      handFeatureExtractionMs: featureComparison?.timings.handFeatureExtractionMs ?? null,
      handPatchDistanceMs: roundMs(handPatchDistanceMs),
      handPatchAggregationMs: roundMs(handPatchAggregationMs),
      handPatchTotalMs: roundMs(handPatchTotalMs),
      mobileNetCosineMs: featureComparison?.timings.cosineSimilarityMs ?? null,
      singleCosineMs: featureComparison?.timings.singleCosineMs ?? null,
      maxCosineMs: featureComparison?.timings.maxCosineMs ?? null,
      topKMeanMs: featureComparison?.timings.topKMeanMs ?? null,
      mobileNetCompareMs: roundMs(mobileNetCompareMs),
      mobileNetVectorDimension: featureComparison?.model.vectorDimension ?? null,
      totalMs: roundMs(performance.now() - totalStart),
      imageWidth: width,
      imageHeight: height,
    },
  }
}

export async function compareReferenceToItself(manifest, multiReferenceManifest = null, handPatchBank = null) {
  const reference = REFERENCE_PHOTOS.find(({ active }) => active)
  const totalStart = performance.now()
  const { image, width, height, decodeMs } = await decodeImage(reference.url)
  const initializationBefore = getPoseInitializationMetrics()
  const poseStart = performance.now()
  const pose = await detectPose(image)
  const poseWallMs = performance.now() - poseStart
  const initializationAfter = getPoseInitializationMetrics()
  if (!pose.detected) throw new Error(`正面標準照片自身 Pose 失敗：${pose.reason || '未偵測到人體'}`)
  const referenceView = validateFrontFacingPose(pose.landmarks)
  if (!referenceView.valid) throw new Error(`正面標準照片自身比對停止：${referenceView.reason}`)

  const roiStart = performance.now()
  const currentRois = createRoisFromPose(pose.landmarks, pose.sourceSize)
  const roiBuildMs = performance.now() - roiStart
  const comparison = await compareDecodedImage(image, width, height, decodeMs, currentRois, manifest, totalStart, pose.landmarks, multiReferenceManifest, handPatchBank)
  return {
    ...comparison,
    timings: {
      ...comparison.timings,
      poseWallMs: roundMs(poseWallMs),
      poseInferenceMs: roundMs(pose.inferenceMs),
      modelInitializationMs: initializationAfter.initializationMs,
      modelInitializationState: initializationBefore.initialized ? 'warm' : 'cold-start',
      roiBuildMs: roundMs(roiBuildMs),
      totalMs: roundMs(performance.now() - totalStart),
    },
  }
}

export async function initializeMobileNetForReference(manifest, multiReferenceManifest = null) {
  const before = getMobileNetInitializationMetrics()
  const start = performance.now()
  await initializeMobileNetFeatureExtractor()
  const after = getMobileNetInitializationMetrics()
  let referenceInferenceMs = 0
  let cacheHitCount = 0
  let referenceVectorFailures = []
  if (manifest) {
    const initialization = await compareMobileNetRois(manifest.rois, [], manifest.sourceHash, multiReferenceManifest)
    referenceInferenceMs = initialization.timings.referenceInferenceMs
    cacheHitCount = initialization.results.filter(({ referenceVectorReady }) => referenceVectorReady).length
    referenceVectorFailures = initialization.results
      .filter(({ referenceVectorReady }) => !referenceVectorReady)
      .map(({ id, mobileNetReason }) => ({ id, reason: mobileNetReason }))
  }
  return {
    ...after,
    initializationState: before ? 'warm' : 'cold-start',
    initializationCallMs: roundMs(performance.now() - start),
    referenceInferenceMs,
    referenceVectorCount: cacheHitCount,
    referenceVectorFailures,
  }
}

export function validateFrontFacingPose(landmarks) {
  const required = ['nose', 'leftEye', 'rightEye', 'leftShoulder', 'rightShoulder']
  const missing = required.filter((name) => {
    const point = landmarks?.[name]
    return !point || point.visibility <= POSE_CONFIG.visibilityThreshold
  })
  if (missing.length) return { valid: false, reason: `正面關鍵點不完整（${missing.join('、')}）` }

  const eyeDistance = Math.abs(landmarks.leftEye.x - landmarks.rightEye.x)
  const shoulderDistance = Math.hypot(
    landmarks.leftShoulder.x - landmarks.rightShoulder.x,
    landmarks.leftShoulder.y - landmarks.rightShoulder.y,
  )
  if (!shoulderDistance || eyeDistance / shoulderDistance < 0.1) {
    return { valid: false, reason: '雙眼未呈現足夠正面間距' }
  }

  const eyeCenterX = (landmarks.leftEye.x + landmarks.rightEye.x) / 2
  const shoulderCenterX = (landmarks.leftShoulder.x + landmarks.rightShoulder.x) / 2
  if (Math.abs(landmarks.nose.x - eyeCenterX) > shoulderDistance * 0.2
    || Math.abs(landmarks.nose.x - shoulderCenterX) > shoulderDistance * 0.3) {
    return { valid: false, reason: '臉部關鍵點不像正面對齊' }
  }
  return { valid: true, reason: null }
}

export function getRegionReliabilityReason(id, landmarks) {
  const visible = (name) => Boolean(landmarks?.[name])
    && landmarks[name].visibility > POSE_CONFIG.visibilityThreshold
  if (id === 'head') {
    const visibleFacePoints = ['leftEye', 'rightEye', 'leftEar', 'rightEar'].filter(visible).length
    if (!visible('nose') || visibleFacePoints < 2) return '頭部定位不可靠：鼻部與至少兩個眼/耳關鍵點需清楚可見'
  } else if (id === 'chest') {
    if (!['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip'].every(visible)) return '胸口定位不可靠：肩部或髖部關鍵點不完整'
  } else if (id === 'leftHand' || id === 'rightHand') {
    const side = id.startsWith('left') ? 'left' : 'right'
    const visibleHandPoints = ['Thumb', 'Index', 'Pinky'].filter((part) => visible(`${side}${part}`)).length
    if (!visible(`${side}Wrist`) || !visible(`${side}Elbow`) || visibleHandPoints < 2) {
      return `${side === 'left' ? '左' : '右'}手定位不可靠：需要手腕、手肘及至少兩個手部關鍵點`
    }
  } else if (id === 'leftFoot' || id === 'rightFoot') {
    const side = id.startsWith('left') ? 'left' : 'right'
    if (![`${side}Ankle`, `${side}Heel`, `${side}FootIndex`].every(visible)) {
      return `${side === 'left' ? '左' : '右'}腳定位不可靠：腳踝、腳跟或腳尖關鍵點不完整`
    }
  }
  return null
}

function makeFeatureEntry({ source, frameId, timestamp, roiType, sourceHash, embedding }) {
  return {
    source,
    frame_id: frameId,
    timestamp_seconds: timestamp,
    roi_type: roiType,
    model_version: MOBILENET_MODEL_VERSION,
    preprocessing_version: MOBILENET_PREPROCESS_VERSION,
    feature_dimension: MOBILENET_VECTOR_SIZE,
    embedding,
    source_hash: sourceHash,
  }
}

function decodeImage(source) {
  const start = performance.now()
  return new Promise((resolve, reject) => {
    const image = new Image()
    let objectUrl = null
    if (source instanceof Blob) {
      objectUrl = URL.createObjectURL(source)
      image.src = objectUrl
    } else {
      image.src = source
    }
    image.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      if (!image.naturalWidth || !image.naturalHeight) {
        reject(new Error('照片沒有有效尺寸'))
        return
      }
      resolve({
        image,
        width: image.naturalWidth,
        height: image.naturalHeight,
        decodeMs: performance.now() - start,
      })
    }
    image.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      reject(new Error('照片解碼失敗'))
    }
  })
}

function prepareRoiPatch(image, roi) {
  if (!isUsableRoi(roi)) throw new Error('ROI 座標無效')
  const sourceWidth = image.naturalWidth || image.width
  const sourceHeight = image.naturalHeight || image.height
  const left = Math.max(0, Math.floor(roi.x * sourceWidth))
  const top = Math.max(0, Math.floor(roi.y * sourceHeight))
  const right = Math.min(sourceWidth, Math.ceil((roi.x + roi.width) * sourceWidth))
  const bottom = Math.min(sourceHeight, Math.ceil((roi.y + roi.height) * sourceHeight))
  const cropWidth = right - left
  const cropHeight = bottom - top
  if (cropWidth < 1 || cropHeight < 1) throw new Error('ROI 對應到空白像素範圍')

  const canvas = document.createElement('canvas')
  canvas.width = ROI_PATCH_SIZE
  canvas.height = ROI_PATCH_SIZE
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('無法建立 ROI 前處理畫布')
  context.fillStyle = 'rgb(127,127,127)'
  context.fillRect(0, 0, ROI_PATCH_SIZE, ROI_PATCH_SIZE)

  const scale = Math.min(ROI_PATCH_SIZE / cropWidth, ROI_PATCH_SIZE / cropHeight)
  const destinationWidth = cropWidth * scale
  const destinationHeight = cropHeight * scale
  const destinationX = (ROI_PATCH_SIZE - destinationWidth) / 2
  const destinationY = (ROI_PATCH_SIZE - destinationHeight) / 2
  context.drawImage(image, left, top, cropWidth, cropHeight, destinationX, destinationY, destinationWidth, destinationHeight)

  const imageData = context.getImageData(0, 0, ROI_PATCH_SIZE, ROI_PATCH_SIZE)
  const rgbPixels = new Uint8Array(ROI_PATCH_SIZE * ROI_PATCH_SIZE * 3)
  for (let source = 0, target = 0; source < imageData.data.length; source += 4, target += 3) {
    rgbPixels[target] = imageData.data[source]
    rgbPixels[target + 1] = imageData.data[source + 1]
    rgbPixels[target + 2] = imageData.data[source + 2]
  }
  const pixels = normalizeLuminance(imageData.data)
  const normalizedData = context.createImageData(ROI_PATCH_SIZE, ROI_PATCH_SIZE)
  for (let index = 0; index < pixels.length; index += 1) {
    const value = pixels[index]
    const offset = index * 4
    normalizedData.data[offset] = value
    normalizedData.data[offset + 1] = value
    normalizedData.data[offset + 2] = value
    normalizedData.data[offset + 3] = 255
  }
  context.putImageData(normalizedData, 0, 0)
  return { pixels, rgbPixels, previewUrl: canvas.toDataURL('image/png') }
}

function normalizeLuminance(rgba) {
  const pixels = new Uint8Array(ROI_PATCH_SIZE * ROI_PATCH_SIZE)
  let sum = 0
  for (let pixel = 0; pixel < pixels.length; pixel += 1) {
    const offset = pixel * 4
    const value = 0.2126 * rgba[offset] + 0.7152 * rgba[offset + 1] + 0.0722 * rgba[offset + 2]
    pixels[pixel] = value
    sum += value
  }
  const mean = sum / pixels.length
  let squaredDifference = 0
  for (const value of pixels) squaredDifference += (value - mean) ** 2
  const standardDeviation = Math.sqrt(squaredDifference / pixels.length)
  const scale = Math.min(3, 45 / Math.max(standardDeviation, 15))
  for (let index = 0; index < pixels.length; index += 1) {
    pixels[index] = Math.round(Math.max(0, Math.min(255, (pixels[index] - mean) * scale + 127.5)))
  }
  return pixels
}

function calculateSsim(first, second) {
  if (first.length !== ROI_PATCH_SIZE ** 2 || second.length !== ROI_PATCH_SIZE ** 2) {
    throw new Error('SSIM 輸入尺寸不符')
  }
  const c1 = (0.01 * 255) ** 2
  const c2 = (0.03 * 255) ** 2
  const n = SSIM_WINDOW_SIZE ** 2
  let total = 0
  let windows = 0

  for (let top = 0; top <= ROI_PATCH_SIZE - SSIM_WINDOW_SIZE; top += SSIM_WINDOW_STEP) {
    for (let left = 0; left <= ROI_PATCH_SIZE - SSIM_WINDOW_SIZE; left += SSIM_WINDOW_STEP) {
      let sumA = 0
      let sumB = 0
      let sumAA = 0
      let sumBB = 0
      let sumAB = 0
      for (let row = 0; row < SSIM_WINDOW_SIZE; row += 1) {
        const offset = (top + row) * ROI_PATCH_SIZE + left
        for (let column = 0; column < SSIM_WINDOW_SIZE; column += 1) {
          const a = first[offset + column]
          const b = second[offset + column]
          sumA += a
          sumB += b
          sumAA += a * a
          sumBB += b * b
          sumAB += a * b
        }
      }
      const meanA = sumA / n
      const meanB = sumB / n
      const varianceA = Math.max(0, sumAA / n - meanA * meanA)
      const varianceB = Math.max(0, sumBB / n - meanB * meanB)
      const covariance = sumAB / n - meanA * meanB
      const numerator = (2 * meanA * meanB + c1) * (2 * covariance + c2)
      const denominator = (meanA * meanA + meanB * meanB + c1) * (varianceA + varianceB + c2)
      total += numerator / denominator
      windows += 1
    }
  }
  return Number((total / windows).toFixed(4))
}

function isUsableRoi(roi) {
  return Boolean(roi)
    && [roi.x, roi.y, roi.width, roi.height].every(Number.isFinite)
    && roi.width > 0
    && roi.height > 0
    && roi.x >= 0
    && roi.y >= 0
    && roi.x + roi.width <= 1.000001
    && roi.y + roi.height <= 1.000001
}

async function sha256(blob) {
  if (!crypto?.subtle) return 'sha256-unavailable'
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function encodeBytes(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

function decodeBytes(encoded) {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function roundMs(value) {
  return Math.round(value * 10) / 10
}

async function fetchSourceBlob(url) {
  if (!url) throw new Error('Demo 參考來源缺少影像檔案或 URL。')
  const response = await fetch(url, { cache: 'force-cache' })
  if (!response.ok) throw new Error(`讀取 Demo 參考影像失敗（HTTP ${response.status}）：${url}`)
  return response.blob()
}

function isValidDemoEmbedding(embedding) {
  if ((!Array.isArray(embedding) && !(embedding instanceof Float32Array))
    || embedding.length !== MOBILENET_VECTOR_SIZE) return false
  let squaredNorm = 0
  for (const value of embedding) {
    if (!Number.isFinite(value)) return false
    squaredNorm += value * value
  }
  return Math.abs(Math.sqrt(squaredNorm) - 1) <= 0.02
}

function cosineSimilarity(first, second) {
  if (!isValidDemoEmbedding(first) || !isValidDemoEmbedding(second)) {
    throw new Error('Demo cosine 相似度輸入 Embedding 無效。')
  }
  let dot = 0
  for (let index = 0; index < MOBILENET_VECTOR_SIZE; index += 1) dot += first[index] * second[index]
  if (!Number.isFinite(dot)) throw new Error('Demo cosine 相似度不是有效數值。')
  return Math.max(-1, Math.min(1, Number(dot.toFixed(6))))
}
