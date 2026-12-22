import * as ort from 'onnxruntime-web/wasm'
import { shouldProxyWasmInference } from './onnxRuntimePreferences.js'

export const CLEANROOM_GARMENT_MODEL_VERSION = 'cleanroom-garment-resnet18-v2'
export const CLEANROOM_GARMENT_MODEL_SHA256 = 'cce7b20d5ee6bab696b88903ff982ca847b33b5250c15a408b027255202a0d68'
export const CLEANROOM_GARMENT_PASS_THRESHOLD = 0.99

const MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/${CLEANROOM_GARMENT_MODEL_VERSION}.onnx`
const IMAGE_SIZE = 224
const PIXELS = IMAGE_SIZE * IMAGE_SIZE
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
const HEAD_BY_REGION = { fullSuit: 'body', upperGarment: 'upper', lowerGarment: 'lower', collar: 'collar', leftSleeve: 'sleeve', rightSleeve: 'sleeve' }
let sessionPromise = null
let inferenceQueue = Promise.resolve()

export async function classifyCleanroomGarmentRoi(image, regionId, pixelBounds) {
  const head = HEAD_BY_REGION[regionId]
  if (!head) return { status: 'UNKNOWN', reason: `無塵衣分類器不支援 ${regionId}。` }
  if (!Number.isFinite(pixelBounds?.width) || !Number.isFinite(pixelBounds?.height)
    || pixelBounds.width < 8 || pixelBounds.height < 8) {
    return { status: 'UNKNOWN', reason: '衣物 ROI 像素不足，無法分析。', modelVersion: CLEANROOM_GARMENT_MODEL_VERSION }
  }

  const session = await initializeSession()
  const input = new ort.Tensor('float32', preprocess(image), [1, 3, IMAGE_SIZE, IMAGE_SIZE])
  const startedAt = performance.now()
  const prediction = inferenceQueue.then(() => session.run({ [session.inputNames[0]]: input }))
  inferenceQueue = prediction.catch(() => {})
  let outputs
  try {
    outputs = await prediction
    const logits = outputs[`${head}_logits`]?.data
    if (!logits || logits.length !== 2 || !Number.isFinite(logits[0]) || !Number.isFinite(logits[1])) {
      throw new Error('無塵衣模型輸出格式錯誤。')
    }
    const maxLogit = Math.max(logits[0], logits[1])
    const ngScore = Math.exp(logits[0] - maxLogit)
    const passScore = Math.exp(logits[1] - maxLogit)
    const passProbability = passScore / (passScore + ngScore)
    const status = passProbability >= CLEANROOM_GARMENT_PASS_THRESHOLD ? 'PASS' : 'NG'
    let garmentType = 'UNKNOWN'
    let garmentTypeScore = null
    if (regionId === 'fullSuit') {
      const typeLogits = outputs.garmentType_logits?.data
      if (typeLogits?.length === 2 && [...typeLogits].every(Number.isFinite)) {
        const typeMax = Math.max(typeLogits[0], typeLogits[1])
        const typeScores = typeLogits.map((value) => Math.exp(value - typeMax))
        garmentTypeScore = Math.max(...typeScores) / typeScores.reduce((sum, value) => sum + value, 0)
        if (garmentTypeScore >= 0.8) garmentType = typeScores[0] > typeScores[1] ? 'ONE_PIECE' : 'TWO_PIECE'
      }
    }
    return {
      status,
      score: passProbability,
      threshold: CLEANROOM_GARMENT_PASS_THRESHOLD,
      rejectBelow: CLEANROOM_GARMENT_PASS_THRESHOLD,
      method: 'cleanroom_garment_roi_resnet18',
      classifierMethod: '衣服型態＋衣身／上衣／領口／袖子 ResNet18 分類（褲子不列入判定；PASS 門檻 0.99，其餘 NG）',
      thresholdVersion: CLEANROOM_GARMENT_MODEL_VERSION,
      calibrationStatus: 'limited_test1021_and_vendor_reference_fail_closed',
      comparisonMethod: 'supervised_garment_roi_classification',
      inferenceMs: Math.round((performance.now() - startedAt) * 10) / 10,
      reviewRequired: false,
      scoreDetails: { ngProbability: ngScore / (passScore + ngScore), passProbability },
      analysisEvidence: { garmentRegion: { region: regionId, modelVersion: CLEANROOM_GARMENT_MODEL_VERSION,
        score: passProbability, threshold: CLEANROOM_GARMENT_PASS_THRESHOLD, cropPixelBounds: pixelBounds } },
      garmentType,
      garmentTypeScore,
      reason: status === 'NG' ? `PASS 信心未達 ${CLEANROOM_GARMENT_PASS_THRESHOLD}，依無塵衣規則列為 NG。` : '',
    }
  } finally {
    input.dispose()
    Object.values(outputs || {}).forEach((tensor) => tensor.dispose())
  }
}

export { initializeSession as preloadGarment }
async function initializeSession() {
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
  const response = await fetch(MODEL_URL, { cache: 'force-cache' })
  if (!response.ok) throw new Error(`無法載入無塵衣模型（HTTP ${response.status}）。`)
  const buffer = await response.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  const actualHash = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
  if (actualHash !== CLEANROOM_GARMENT_MODEL_SHA256) throw new Error('無塵衣模型完整性檢查失敗。')
  return ort.InferenceSession.create(new Uint8Array(buffer), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
}

function preprocess(image) {
  const width = image?.naturalWidth || image?.videoWidth || image?.width
  const height = image?.naturalHeight || image?.videoHeight || image?.height
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    throw new Error('衣物 ROI 影像尺寸無效。')
  }
  const scale = Math.min(IMAGE_SIZE / width, IMAGE_SIZE / height)
  const resizedWidth = Math.max(1, Math.round(width * scale))
  const resizedHeight = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = IMAGE_SIZE
  canvas.height = IMAGE_SIZE
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('無法建立無塵衣 ROI 前處理畫布。')
  context.fillStyle = 'rgb(127, 127, 127)'
  context.fillRect(0, 0, IMAGE_SIZE, IMAGE_SIZE)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, (IMAGE_SIZE - resizedWidth) / 2, (IMAGE_SIZE - resizedHeight) / 2, resizedWidth, resizedHeight)
  const rgba = context.getImageData(0, 0, IMAGE_SIZE, IMAGE_SIZE).data
  const chw = new Float32Array(PIXELS * 3)
  for (let pixel = 0; pixel < PIXELS; pixel += 1) {
    chw[pixel] = (rgba[pixel * 4] / 255 - MEAN[0]) / STD[0]
    chw[PIXELS + pixel] = (rgba[pixel * 4 + 1] / 255 - MEAN[1]) / STD[1]
    chw[PIXELS * 2 + pixel] = (rgba[pixel * 4 + 2] / 255 - MEAN[2]) / STD[2]
  }
  return chw
}
