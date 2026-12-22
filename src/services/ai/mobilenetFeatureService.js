import * as ort from 'onnxruntime-web/wasm'
import { shouldProxyWasmInference } from './onnxRuntimePreferences.js'
import { compareFootPatchFeatures, compareHandPatchFeatures, compareLocalPatchFeatures } from './localPatchComparison.js'

export { compareFootPatchFeatures, compareHandPatchFeatures, compareLocalPatchFeatures }

export const MOBILENET_MODEL_VERSION = 'torchvision-mobilenet_v3_small-imagenet1k_v1-features-onnx-v1'
export const MOBILENET_PREPROCESS_VERSION = 'rgb-letterbox-224-imagenet-normalize-v1'
export const MOBILENET_MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/mobilenetv3-small-imagenet1k-v1-features.onnx`
export const MOBILENET_VECTOR_SIZE = 576
export const MOBILENET_HAND_FEATURE_LAYER = 'features.6'
export const MOBILENET_HAND_FEATURE_MAP = Object.freeze({ height: 14, width: 14, channels: 40, pooledHeight: 7, pooledWidth: 7, patchCount: 49, patchDimension: 40 })
export const MOBILENET_HAND_PATCH_VERSION = 'mobilenetv3-small-features6-pool2x2-l2-v1'
// Shared names for local features used by both hand and foot patch banks.
export const MOBILENET_LOCAL_FEATURE_LAYER = MOBILENET_HAND_FEATURE_LAYER
export const MOBILENET_LOCAL_FEATURE_MAP = MOBILENET_HAND_FEATURE_MAP
export const MOBILENET_LOCAL_PATCH_VERSION = MOBILENET_HAND_PATCH_VERSION
const INPUT_SIZE = 224
const PATCH_SIZE = 128
const CACHE_KEY_PREFIX = 'cleanroom.mobilenet-reference-features.v1'

let sessionPromise = null
let initializationMetrics = null
let inferenceQueue = Promise.resolve()

export function getMobileNetInitializationMetrics() {
  return initializationMetrics ? { ...initializationMetrics } : null
}

export async function initializeMobileNetFeatureExtractor() {
  if (!sessionPromise) {
    sessionPromise = createSession().catch((error) => {
      sessionPromise = null
      throw error
    })
  }
  return sessionPromise
}

async function createSession() {
  ort.env.wasm.wasmPaths = {
    mjs: new URL('../../assets/onnxruntime/ort-wasm-simd-threaded.mjs', import.meta.url).href,
    wasm: `${import.meta.env?.BASE_URL || '/'}onnxruntime/ort-wasm-simd-threaded.wasm`,
  }
  ort.env.wasm.proxy = shouldProxyWasmInference()
  ort.env.wasm.numThreads = 1
  const downloadStart = performance.now()
  const response = await fetch(MOBILENET_MODEL_URL, { cache: 'force-cache' })
  if (!response.ok) throw new Error(`無法載入本機 MobileNet 模型檔（HTTP ${response.status}）`)
  const modelBuffer = await response.arrayBuffer()
  const modelDownloadMs = roundMs(performance.now() - downloadStart)
  const modelBytes = modelBuffer.byteLength
  const initializationStart = performance.now()
  const session = await ort.InferenceSession.create(new Uint8Array(modelBuffer), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
  const initializationMs = roundMs(performance.now() - initializationStart)
  initializationMetrics = {
    modelDownloadMs,
    initializationMs,
    modelBytes,
    inputName: session.inputNames[0],
    outputName: session.outputNames.find((name) => name === 'features') || session.outputNames[0],
    handFeatureMapOutputName: session.outputNames.find((name) => name === 'hand_feature_map') || null,
  }
  return session
}

export async function inferMobileNetEmbedding(rgbPixels, { includeLocalFeatures = true } = {}) {
  const session = await initializeMobileNetFeatureExtractor()
  const prediction = await infer(session, rgbPixels, includeLocalFeatures)
  return {
    embedding: Array.from(prediction.vector),
    preprocessMs: roundMs(prediction.preprocessMs),
    inferenceMs: roundMs(prediction.inferenceMs),
    modelVersion: MOBILENET_MODEL_VERSION,
    preprocessingVersion: MOBILENET_PREPROCESS_VERSION,
    featureDimension: MOBILENET_VECTOR_SIZE,
    handFeatureExtractionMs: roundMs(prediction.handFeatureExtractionMs),
    handFeatureLayer: MOBILENET_HAND_FEATURE_LAYER,
    handFeatureMap: MOBILENET_HAND_FEATURE_MAP,
    handPatchFeatures: prediction.handPatchFeatures,
  }
}

export async function inferMobileNetEmbeddingFromImage(image, options) {
  return inferMobileNetEmbedding(createMobileNetRgbPatch(image), options)
}

export function createMobileNetRgbPatch(image) {
  const sourceWidth = image?.naturalWidth || image?.videoWidth || image?.width
  const sourceHeight = image?.naturalHeight || image?.videoHeight || image?.height
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth < 1 || sourceHeight < 1) {
    throw new Error('MobileNet ROI 缺少有效影像尺寸。')
  }

  const canvas = document.createElement('canvas')
  canvas.width = PATCH_SIZE
  canvas.height = PATCH_SIZE
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('無法建立 MobileNet ROI 前處理畫布。')
  context.fillStyle = 'rgb(127,127,127)'
  context.fillRect(0, 0, PATCH_SIZE, PATCH_SIZE)
  const scale = Math.min(PATCH_SIZE / sourceWidth, PATCH_SIZE / sourceHeight)
  const width = sourceWidth * scale
  const height = sourceHeight * scale
  context.drawImage(image, (PATCH_SIZE - width) / 2, (PATCH_SIZE - height) / 2, width, height)

  const rgba = context.getImageData(0, 0, PATCH_SIZE, PATCH_SIZE).data
  const rgb = new Uint8Array(PATCH_SIZE * PATCH_SIZE * 3)
  for (let source = 0, target = 0; source < rgba.length; source += 4, target += 3) {
    rgb[target] = rgba[source]
    rgb[target + 1] = rgba[source + 1]
    rgb[target + 2] = rgba[source + 2]
  }
  return rgb
}

export async function compareMobileNetRois(referenceRois, currentRois, sourceHash, multiReferenceManifest = null) {
  const session = await initializeMobileNetFeatureExtractor()
  const cacheKey = `${CACHE_KEY_PREFIX}:${MOBILENET_MODEL_VERSION}:${MOBILENET_PREPROCESS_VERSION}:${sourceHash}`
  let cache = readReferenceCache(cacheKey)
  const results = []
  let referenceInferenceMs = 0
  let referencePreprocessMs = 0
  let currentInferenceMs = 0
  let currentPreprocessMs = 0
  let cosineMs = 0
  let singleCosineMs = 0
  let maxCosineMs = 0
  let topKMeanMs = 0
  let handFeatureExtractionMs = 0

  for (const reference of referenceRois) {
    const current = currentRois.find(({ id }) => id === reference.id)
    if (!reference.available || !reference.rgbPixelsBase64) {
      results.push({ id: reference.id, mobileNetAvailable: false, mobileNetReason: !reference.rgbPixelsBase64
        ? '標準 ROI 缺少 RGB 像素；請重新建立標準 ROI manifest'
        : '標準 ROI 不可用' })
      continue
    }

    try {
      const packagedReferences = getCompatibleReferences(
        multiReferenceManifest?.referenceSet?.front?.[reference.id],
        reference.id,
        sourceHash,
      )
      const packagedPrimary = packagedReferences.find(({ source }) => source === 'vendor_pass_front.jpg')
      let referenceVector = packagedPrimary?.embedding || cache?.vectors?.[reference.id]
      if (!isValidVector(referenceVector)) {
        const prediction = await infer(session, decodeRgb(reference.rgbPixelsBase64))
        referenceVector = prediction.vector
        referencePreprocessMs += prediction.preprocessMs
        referenceInferenceMs += prediction.inferenceMs
        cache = cache || { version: 1, modelVersion: MOBILENET_MODEL_VERSION, preprocessVersion: MOBILENET_PREPROCESS_VERSION, vectors: {} }
        cache.vectors[reference.id] = Array.from(referenceVector)
        writeReferenceCache(cacheKey, cache)
      } else {
        referenceVector = Float32Array.from(referenceVector)
      }

      if (!current?.rgbPixels) {
        results.push({ id: reference.id, mobileNetAvailable: false, referenceVectorReady: true, mobileNetReason: '目前尚未提供現場 ROI' })
        continue
      }

      const prediction = await infer(session, current.rgbPixels)
      const currentVector = prediction.vector
      const currentMs = prediction.inferenceMs
      currentPreprocessMs += prediction.preprocessMs
      currentInferenceMs += currentMs
      if (reference.id === 'leftHand' || reference.id === 'rightHand') handFeatureExtractionMs += prediction.handFeatureExtractionMs
      const singleStart = performance.now()
      const singleCosine = cosineSimilarity(referenceVector, currentVector)
      const oneSingleMs = performance.now() - singleStart
      singleCosineMs += oneSingleMs
      cosineMs += oneSingleMs

      const candidates = [{
        source: 'vendor_pass_front.jpg',
        frame_id: 'vendor_pass_front',
        timestamp_seconds: null,
        roi_type: reference.id,
        model_version: MOBILENET_MODEL_VERSION,
        preprocessing_version: MOBILENET_PREPROCESS_VERSION,
        feature_dimension: MOBILENET_VECTOR_SIZE,
        source_hash: sourceHash,
        embedding: referenceVector,
      }]
      for (const entry of packagedReferences) {
        if (entry.source === 'vendor_pass_front.jpg') continue
        candidates.push(entry)
      }

      const compared = []
      let maxStart = performance.now()
      for (const entry of candidates) {
        const candidateVector = entry === candidates[0] ? referenceVector : Float32Array.from(entry.embedding)
        compared.push({ ...entry, similarity: cosineSimilarity(candidateVector, currentVector) })
      }
      const oneMaxMs = performance.now() - maxStart
      maxCosineMs += oneMaxMs
      cosineMs += oneMaxMs
      const maxMatch = compared.reduce((best, item) => item.similarity > best.similarity ? item : best, compared[0])

      const topK = Math.min(3, compared.length)
      const topStart = performance.now()
      const topEntries = [...compared].sort((a, b) => b.similarity - a.similarity).slice(0, topK)
      const topKMean = topEntries.reduce((sum, item) => sum + item.similarity, 0) / topEntries.length
      const oneTopKMs = performance.now() - topStart
      topKMeanMs += oneTopKMs
      cosineMs += oneTopKMs
      results.push({
        id: reference.id,
        mobileNetAvailable: true,
        referenceVectorReady: true,
        cosine: Number(singleCosine.toFixed(6)),
        singleCosine: Number(singleCosine.toFixed(6)),
        maxCosine: Number(maxMatch.similarity.toFixed(6)),
        topKMeanCosine: Number(topKMean.toFixed(6)),
        singleReferenceCount: 1,
        multiReferenceCount: candidates.length,
        maximumReference: referenceSummary(maxMatch),
        topKReferences: topEntries.map(referenceSummary),
        topK,
        inferenceMs: roundMs(currentMs),
        preprocessMs: roundMs(prediction.preprocessMs),
        cosineMs: roundMs(oneSingleMs),
        singleCompareMs: roundMs(oneSingleMs),
        maxCompareMs: roundMs(oneMaxMs),
        topKMeanMs: roundMs(oneTopKMs),
        vectorDimension: MOBILENET_VECTOR_SIZE,
        ...(reference.id === 'leftHand' || reference.id === 'rightHand'
          ? { handFeatureExtractionMs: roundMs(prediction.handFeatureExtractionMs) }
          : {}),
        ...(reference.id === 'leftHand' || reference.id === 'rightHand'
          ? { handPatchFeatures: prediction.handPatchFeatures }
          : {}),
        referenceVectorCached: Boolean(packagedPrimary || readReferenceCache(cacheKey)?.vectors?.[reference.id]),
      })
    } catch (error) {
      results.push({ id: reference.id, mobileNetAvailable: false, mobileNetReason: error.message || 'MobileNet 特徵推論失敗' })
    }
  }

  return {
    results,
    timings: {
      referenceInferenceMs: roundMs(referenceInferenceMs),
      referencePreprocessMs: roundMs(referencePreprocessMs),
      currentInferenceMs: roundMs(currentInferenceMs),
      currentPreprocessMs: roundMs(currentPreprocessMs),
      cosineSimilarityMs: roundMs(cosineMs),
      singleCosineMs: roundMs(singleCosineMs),
      maxCosineMs: roundMs(maxCosineMs),
      topKMeanMs: roundMs(topKMeanMs),
      handFeatureExtractionMs: roundMs(handFeatureExtractionMs),
      totalRoiInferenceMs: roundMs(currentInferenceMs + referenceInferenceMs),
    },
    model: { version: MOBILENET_MODEL_VERSION, vectorDimension: MOBILENET_VECTOR_SIZE, ...initializationMetrics },
  }
}

function getCompatibleReferences(entries, roiType, sourceHash) {
  if (!Array.isArray(entries)) return []
  return entries.filter((entry) => entry?.roi_type === roiType
    && entry.model_version === MOBILENET_MODEL_VERSION
    && entry.preprocessing_version === MOBILENET_PREPROCESS_VERSION
    && entry.feature_dimension === MOBILENET_VECTOR_SIZE
    && typeof entry.source_hash === 'string'
    && (entry.source === 'vendor_pass_front.jpg' ? entry.source_hash === sourceHash : isValidVector(entry.embedding))
    && isValidVector(entry.embedding))
}

function referenceSummary(entry) {
  return {
    source: entry.source,
    frame_id: entry.frame_id,
    timestamp_seconds: entry.timestamp_seconds,
    similarity: Number(entry.similarity.toFixed(6)),
  }
}

function infer(session, rgbBytes, includeLocalFeatures = true) {
  // Overlapping ROI runs on the shared WASM session can freeze the next photo.
  const prediction = inferenceQueue.then(() => inferSerial(session, rgbBytes, includeLocalFeatures))
  inferenceQueue = prediction.catch(() => {})
  return prediction
}

async function inferSerial(session, rgbBytes, includeLocalFeatures = true) {
  if (!(rgbBytes instanceof Uint8Array) || rgbBytes.length !== PATCH_SIZE * PATCH_SIZE * 3) {
    throw new Error('MobileNet ROI 像素資料尺寸不正確')
  }
  const preprocessStart = performance.now()
  const inputData = preprocessRgb(rgbBytes)
  const preprocessMs = performance.now() - preprocessStart
  const tensor = new ort.Tensor('float32', inputData, [1, 3, INPUT_SIZE, INPUT_SIZE])
  const inferenceStart = performance.now()
  let output
  try {
    output = await session.run({ [session.inputNames[0]]: tensor })
    const inferenceMs = performance.now() - inferenceStart
    const globalOutput = session.outputNames.find((name) => name === 'features') || session.outputNames[0]
    const vector = output[globalOutput]?.data
    if (!isValidVector(vector)) throw new Error('MobileNet 輸出不是有效的 576 維特徵向量')
    const mapOutputName = session.outputNames.find((name) => name === 'hand_feature_map')
    const handMap = mapOutputName ? output[mapOutputName] : null
    const handFeatureStart = includeLocalFeatures ? performance.now() : 0
    const handPatchFeatures = includeLocalFeatures ? toHandPatchFeatures(handMap) : null
    const handFeatureExtractionMs = includeLocalFeatures ? performance.now() - handFeatureStart : 0
    return { vector: l2Normalize(vector), handPatchFeatures, handFeatureExtractionMs, preprocessMs, inferenceMs }
  } finally {
    tensor.dispose()
    Object.values(output || {}).forEach((tensor) => tensor.dispose())
  }
}

function toHandPatchFeatures(tensor) {
  const { height, width, channels, pooledHeight, pooledWidth, patchDimension } = MOBILENET_HAND_FEATURE_MAP
  if (!tensor || tensor.dims?.length !== 4
    || tensor.dims[0] !== 1 || tensor.dims[1] !== channels
    || tensor.dims[2] !== height || tensor.dims[3] !== width
    || tensor.data.length !== channels * height * width) {
    throw new Error('MobileNet hand feature map 輸出尺寸不符：預期 [1,40,14,14]')
  }

  const vectors = []
  for (let gridY = 0; gridY < pooledHeight; gridY += 1) {
    for (let gridX = 0; gridX < pooledWidth; gridX += 1) {
      const vector = new Float32Array(patchDimension)
      for (let channel = 0; channel < channels; channel += 1) {
        let sum = 0
        for (let offsetY = 0; offsetY < 2; offsetY += 1) {
          for (let offsetX = 0; offsetX < 2; offsetX += 1) {
            const sourceIndex = channel * height * width
              + (gridY * 2 + offsetY) * width
              + gridX * 2 + offsetX
            sum += tensor.data[sourceIndex]
          }
        }
        vector[channel] = sum / 4
      }
      vectors.push({ x: gridX, y: gridY, vector: l2Normalize(vector) })
    }
  }
  return {
    layer: MOBILENET_HAND_FEATURE_LAYER,
    map: [height, width, channels],
    grid: [pooledHeight, pooledWidth],
    featureDimension: patchDimension,
    patches: vectors,
  }
}

function preprocessRgb(rgbBytes) {
  const canvas = document.createElement('canvas')
  canvas.width = INPUT_SIZE
  canvas.height = INPUT_SIZE
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('無法建立 MobileNet RGB 前處理畫布')
  const patch = document.createElement('canvas')
  patch.width = PATCH_SIZE
  patch.height = PATCH_SIZE
  const patchContext = patch.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!patchContext) throw new Error('無法解碼 MobileNet ROI 像素')
  const rgba = patchContext.createImageData(PATCH_SIZE, PATCH_SIZE)
  for (let source = 0, target = 0; source < rgbBytes.length; source += 3, target += 4) {
    rgba.data[target] = rgbBytes[source]
    rgba.data[target + 1] = rgbBytes[source + 1]
    rgba.data[target + 2] = rgbBytes[source + 2]
    rgba.data[target + 3] = 255
  }
  patchContext.putImageData(rgba, 0, 0)
  context.drawImage(patch, 0, 0, INPUT_SIZE, INPUT_SIZE)
  const pixels = context.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data
  const normalized = new Float32Array(3 * INPUT_SIZE * INPUT_SIZE)
  const means = [0.485, 0.456, 0.406]
  const standardDeviations = [0.229, 0.224, 0.225]
  const planeSize = INPUT_SIZE * INPUT_SIZE
  for (let pixel = 0; pixel < planeSize; pixel += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const value = pixels[pixel * 4 + channel] / 255
      normalized[channel * planeSize + pixel] = (value - means[channel]) / standardDeviations[channel]
    }
  }
  return normalized
}

function cosineSimilarity(first, second) {
  if (!isValidVector(first) || !isValidVector(second) || first.length !== second.length) {
    throw new Error('MobileNet cosine 輸入向量無效')
  }
  let dot = 0
  for (let index = 0; index < first.length; index += 1) dot += first[index] * second[index]
  if (!Number.isFinite(dot)) throw new Error('MobileNet cosine 結果不是有限數值')
  return dot
}

function l2Normalize(vector) {
  let sumSquares = 0
  for (const value of vector) sumSquares += value * value
  const norm = Math.sqrt(sumSquares)
  if (!Number.isFinite(norm) || norm <= Number.EPSILON) throw new Error('MobileNet 輸出是全零或無效向量')
  return Float32Array.from(vector, (value) => value / norm)
}

function isValidVector(vector) {
  return vector?.length === MOBILENET_VECTOR_SIZE
    && Array.from(vector).every(Number.isFinite)
    && vector.some((value) => Math.abs(value) > Number.EPSILON)
}

function decodeRgb(encoded) {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function readReferenceCache(key) {
  try {
    const cache = JSON.parse(localStorage.getItem(key) || 'null')
    if (cache?.modelVersion === MOBILENET_MODEL_VERSION && cache?.preprocessVersion === MOBILENET_PREPROCESS_VERSION) return cache
  } catch (error) {
    console.warn('讀取 MobileNet 標準向量快取失敗。', error)
  }
  return null
}

function writeReferenceCache(key, cache) {
  try {
    localStorage.setItem(key, JSON.stringify(cache))
  } catch (error) {
    console.warn('無法保存 MobileNet 標準向量快取；將於下次重新計算。', error)
  }
}

function roundMs(value) {
  return Math.round(value * 10) / 10
}
