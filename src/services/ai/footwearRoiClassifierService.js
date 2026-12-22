import * as ort from 'onnxruntime-web/wasm'
import { shouldProxyWasmInference } from './onnxRuntimePreferences.js'
import { decideFootwearRoi, FOOTWEAR_ROI_NG_THRESHOLD, FOOTWEAR_ROI_PASS_THRESHOLD } from './footwearRoiClassifierMath.js'

export const FOOTWEAR_ROI_CLASSIFIER_VERSION = 'pose-foot-roi-resnet18-v7'
export const FOOTWEAR_ROI_CLASSIFIER_SHA256 = 'a6b4e7ca2cc84dba5c7ef65e6a98a624626466eaacac044d44c6c0f1ac3b0700'
const MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/${FOOTWEAR_ROI_CLASSIFIER_VERSION}.onnx`
const IMAGE_SIZE = 224
const PIXELS = IMAGE_SIZE * IMAGE_SIZE
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
let sessionPromise = null
let inferenceQueue = Promise.resolve()

export async function classifyFootwearRoiImage(image, pixelBounds) {
  if (!Number.isFinite(pixelBounds?.width) || !Number.isFinite(pixelBounds?.height)
    || pixelBounds.width < 24 || pixelBounds.height < 40) {
    return { status: 'NG', reason: '腳部 ROI 像素不足，依規則列為 NG。', modelVersion: FOOTWEAR_ROI_CLASSIFIER_VERSION }
  }
  const session = await initializeSession()
  const input = new ort.Tensor('float32', await preprocess(image), [1, 3, IMAGE_SIZE, IMAGE_SIZE])
  const startedAt = performance.now()
  const prediction = inferenceQueue.then(() => session.run({ [session.inputNames[0]]: input }))
  inferenceQueue = prediction.catch(() => {})
  let outputs
  try {
    outputs = await prediction
    const logits = outputs[session.outputNames[0]]?.data
    if (!logits || logits.length !== 2 || !Number.isFinite(logits[0]) || !Number.isFinite(logits[1])) {
      throw new Error('鞋子 ROI 模型輸出格式錯誤。')
    }
    const maxLogit = Math.max(logits[0], logits[1])
    const ngScore = Math.exp(logits[0] - maxLogit)
    const passScore = Math.exp(logits[1] - maxLogit)
    const passProbability = passScore / (passScore + ngScore)
    const status = decideFootwearRoi(passProbability, pixelBounds)
    return {
      status,
      score: passProbability,
      threshold: FOOTWEAR_ROI_PASS_THRESHOLD,
      rejectBelow: FOOTWEAR_ROI_NG_THRESHOLD,
      method: 'pose_foot_roi_resnet18_classifier',
      classifierMethod: `ResNet18 直接分類 Pose 腳部 ROI（PASS 門檻 ${FOOTWEAR_ROI_PASS_THRESHOLD}，其餘 NG）`,
      thresholdVersion: FOOTWEAR_ROI_CLASSIFIER_VERSION,
      calibrationStatus: 'limited_data_binary_ng_fallback',
      comparisonMethod: 'supervised_foot_roi_classification',
      inferenceMs: Math.round((performance.now() - startedAt) * 10) / 10,
      reviewRequired: false,
      scoreDetails: { ngProbability: ngScore / (passScore + ngScore), passProbability },
      reason: status === 'NG'
        ? `PASS 信心低於 ${FOOTWEAR_ROI_PASS_THRESHOLD}，依規則列為 NG。`
        : '',
    }
  } finally {
    input.dispose()
    Object.values(outputs || {}).forEach((tensor) => tensor.dispose())
  }
}

export { initializeSession as preloadFootwear }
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
  if (!response.ok) throw new Error(`無法載入鞋子 ROI 分類模型（HTTP ${response.status}）。`)
  const buffer = await response.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  const actualHash = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
  if (actualHash !== FOOTWEAR_ROI_CLASSIFIER_SHA256) throw new Error('鞋子 ROI 分類模型完整性檢查失敗。')
  return ort.InferenceSession.create(new Uint8Array(buffer), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
}

function preprocess(image) {
  const width = image?.naturalWidth || image?.videoWidth || image?.width
  const height = image?.naturalHeight || image?.videoHeight || image?.height
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    throw new Error('腳部 ROI 影像尺寸無效。')
  }
  const canvas = document.createElement('canvas')
  canvas.width = IMAGE_SIZE
  canvas.height = IMAGE_SIZE
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('無法建立鞋子 ROI 前處理畫布。')
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, IMAGE_SIZE, IMAGE_SIZE)
  const rgba = context.getImageData(0, 0, IMAGE_SIZE, IMAGE_SIZE).data
  const chw = new Float32Array(PIXELS * 3)
  for (let pixel = 0; pixel < PIXELS; pixel += 1) {
    chw[pixel] = (rgba[pixel * 4] / 255 - MEAN[0]) / STD[0]
    chw[PIXELS + pixel] = (rgba[pixel * 4 + 1] / 255 - MEAN[1]) / STD[1]
    chw[PIXELS * 2 + pixel] = (rgba[pixel * 4 + 2] / 255 - MEAN[2]) / STD[2]
  }
  return chw
}
