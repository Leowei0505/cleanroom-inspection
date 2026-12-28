import * as ort from 'onnxruntime-web/wasm'
import { shouldProxyWasmInference } from './onnxRuntimePreferences.js'

export const YOLO_PPE_MODEL_VERSION = 'ppe-six-yolov8n-a2c1a976'
export const YOLO_PPE_MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/ppe-six.onnx`
export const YOLO_PPE_MODEL_SHA256 = '053f4628ae8a0b3d2c2753034048b84aa9372201c1bd5f78cbf304954e908a60'
export const YOLO_PPE_CLASSES = Object.freeze(['Gloves', 'Vest', 'goggles', 'helmet', 'mask', 'safety_shoe'])
export const YOLO_PPE_SHOE_CLASS_ID = 5
export const YOLO_PPE_CONFIG = Object.freeze({ inputSize: 640, confidenceThreshold: 0.25, nmsIouThreshold: 0.45 })

import { Capacitor, registerPlugin } from '@capacitor/core'
const nativeOrt = registerPlugin('InspectionOrt')
const sessionPromises = new Map()

export async function detectPpeShoes(image) {
  return detectYoloPpeModel(image, {
    modelVersion: YOLO_PPE_MODEL_VERSION,
    modelUrl: YOLO_PPE_MODEL_URL,
    modelSha256: YOLO_PPE_MODEL_SHA256,
    classNames: YOLO_PPE_CLASSES,
    targetClassId: YOLO_PPE_SHOE_CLASS_ID,
    config: YOLO_PPE_CONFIG,
  })
}

export async function detectYoloPpeModel(image, modelConfig) {
  const startedAt = performance.now()
  let failureStage = 'session_initialization'
  try {
    const { config, classNames, targetClassId } = modelConfig
    const session = await initializeSession(modelConfig)
    failureStage = 'preprocessing'
    const prepared = preprocessImage(image, config.inputSize, session.native)
    const input = session.native ? prepared.data : new ort.Tensor('float32', prepared.data, [1, 3, config.inputSize, config.inputSize])
    failureStage = 'inference'
    const inferenceStartedAt = performance.now()
    let outputs
    try {
      try {
        outputs = await session.run({ [session.inputNames[0]]: input })
      } catch (error) {
        if (!session.native) throw error
        // Retry once on the original backend, then keep it for this model.
        const key = `${modelConfig.modelUrl}:${modelConfig.modelSha256}`
        sessionPromises.set(key, createSession(modelConfig, false).catch(failure => {
          sessionPromises.delete(key)
          throw failure
        }))
        return detectYoloPpeModel(image, modelConfig)
      }
      const inferenceMs = roundMs(performance.now() - inferenceStartedAt)
      failureStage = 'output_parsing'
      const output = outputs[session.outputNames[0]]
      const detections = parseYoloV8Output(output, prepared.transform, config, classNames)
      return {
        available: true,
        modelVersion: modelConfig.modelVersion,
        modelSha256: modelConfig.modelSha256,
        inputName: session.inputNames[0],
        inputShape: session.inputMetadata?.[session.inputNames[0]]?.dimensions || [1, 3, config.inputSize, config.inputSize],
        outputName: session.outputNames[0],
        outputShape: [...output.dims],
        classNames,
        targetClassId,
        confidenceThreshold: config.confidenceThreshold,
        nmsIouThreshold: config.nmsIouThreshold,
        detections,
        targetDetections: detections.filter(({ classId }) => classId === targetClassId),
        safetyShoeDetections: detections.filter(({ classId }) => classId === targetClassId),
        reasonCode: detections.length ? 'detections_found' : 'zero_detections',
        preprocessMs: prepared.preprocessMs,
        inferenceMs,
        totalMs: roundMs(performance.now() - startedAt),
        sourceSize: prepared.transform.sourceSize,
        letterbox: prepared.transform,
        error: null,
      }
    } finally {
      input.dispose?.()
      Object.values(outputs || {}).forEach((tensor) => tensor.dispose())
    }
  } catch (error) {
    return {
      available: false,
      modelVersion: modelConfig.modelVersion,
      modelSha256: modelConfig.modelSha256,
      classNames: modelConfig.classNames,
      targetClassId: modelConfig.targetClassId,
      detections: [],
      targetDetections: [],
      safetyShoeDetections: [],
      reasonCode: `yolo_${failureStage}_failed`,
      preprocessMs: null,
      inferenceMs: null,
      totalMs: roundMs(performance.now() - startedAt),
      error: error?.message || 'YOLO PPE 模型無法執行。',
    }
  }
}

export async function initializeYoloPpeSession(modelConfig = {
  modelVersion: YOLO_PPE_MODEL_VERSION,
  modelUrl: YOLO_PPE_MODEL_URL,
  modelSha256: YOLO_PPE_MODEL_SHA256,
  classNames: YOLO_PPE_CLASSES,
  targetClassId: YOLO_PPE_SHOE_CLASS_ID,
  config: YOLO_PPE_CONFIG,
}) {
  const session = await initializeSession(modelConfig)
  return {
    modelVersion: modelConfig.modelVersion,
    modelSha256: modelConfig.modelSha256,
    inputName: session.inputNames[0],
    inputShape: session.inputMetadata?.[session.inputNames[0]]?.dimensions || [1, 3, modelConfig.config.inputSize, modelConfig.config.inputSize],
    outputName: session.outputNames[0],
  }
}

function initializeSession(modelConfig) {
  const key = `${modelConfig.modelUrl}:${modelConfig.modelSha256}`
  if (!sessionPromises.has(key)) {
    const promise = createSession(modelConfig).catch((error) => {
      sessionPromises.delete(key)
      throw error
    })
    sessionPromises.set(key, promise)
  }
  return sessionPromises.get(key)
}

async function createSession(modelConfig, allowNative = true) {
  ort.env.wasm.wasmPaths = {
    mjs: new URL('../../assets/onnxruntime/ort-wasm-simd-threaded.mjs', import.meta.url).href,
    wasm: `${import.meta.env.BASE_URL}onnxruntime/ort-wasm-simd-threaded.wasm`,
  }
  ort.env.wasm.proxy = shouldProxyWasmInference()
  ort.env.wasm.numThreads = 1
  const name = modelConfig.modelUrl.split('/').pop()
  if (allowNative && Capacitor.isPluginAvailable('InspectionOrt') && ['person.onnx','roi7-yolo11n-personcrop-v3.onnx'].includes(name)) {
    const options = { name, hash: modelConfig.modelSha256 }
    try {
      await nativeOrt.run(options)
      return {
        native: true, inputNames: ['images'], outputNames: ['output0'],
        async run({ images }) {
          let binary = ''
          for (let i=0; i<images.length; i+=16384) binary += String.fromCharCode(...images.subarray(i,i+16384))
          const result = await nativeOrt.run({ ...options, pixels: btoa(binary) })
          const decoded = atob(result.data)
          const bytes = new Uint8Array(decoded.length)
          for (let i=0; i<bytes.length; i++) bytes[i] = decoded.charCodeAt(i)
          return { output0: new ort.Tensor('float32', new Float32Array(bytes.buffer), result.dims) }
        },
      }
    } catch (error) { console.warn('Using WASM for', name, error) }
  }
  const response = await fetch(modelConfig.modelUrl, { cache: 'force-cache' })
  if (!response.ok) throw new Error(`無法載入 YOLO PPE 模型（HTTP ${response.status}）。`)
  const model = await response.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', model)
  const actualHash = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
  if (actualHash !== modelConfig.modelSha256) throw new Error(`YOLO PPE 模型完整性不符（SHA-256 ${actualHash}）。`)
  return ort.InferenceSession.create(new Uint8Array(model), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
}

function preprocessImage(image, inputSize = YOLO_PPE_CONFIG.inputSize, native = false) {
  const sourceWidth = image?.naturalWidth || image?.videoWidth || image?.width
  const sourceHeight = image?.naturalHeight || image?.videoHeight || image?.height
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth < 1 || sourceHeight < 1) {
    throw new Error('YOLO PPE 推論缺少有效影像尺寸。')
  }

  const startedAt = performance.now()
  const size = inputSize
  const scale = Math.min(size / sourceWidth, size / sourceHeight)
  const resizedWidth = Math.round(sourceWidth * scale)
  const resizedHeight = Math.round(sourceHeight * scale)
  const padLeft = Math.floor((size - resizedWidth) / 2)
  const padTop = Math.floor((size - resizedHeight) / 2)
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('無法建立 YOLO PPE 前處理畫布。')
  context.fillStyle = 'rgb(114,114,114)'
  context.fillRect(0, 0, size, size)
  context.drawImage(image, padLeft, padTop, resizedWidth, resizedHeight)
  const rgba = context.getImageData(0, 0, size, size).data
  const planeSize = size * size
  const chw = native ? rgba : new Float32Array(planeSize * 3)
  if (!native) for (let pixel = 0; pixel < planeSize; pixel += 1) {
    chw[pixel] = rgba[pixel * 4] / 255
    chw[planeSize + pixel] = rgba[pixel * 4 + 1] / 255
    chw[planeSize * 2 + pixel] = rgba[pixel * 4 + 2] / 255
  }
  return {
    data: chw,
    preprocessMs: roundMs(performance.now() - startedAt),
    transform: {
      sourceSize: { width: sourceWidth, height: sourceHeight },
      inputSize: size,
      scale,
      padLeft,
      padTop,
      resizedWidth,
      resizedHeight,
      paddingValue: 114,
      channelOrder: 'RGB',
      tensorLayout: 'NCHW',
      normalization: '0..1',
    },
  }
}

export function parseYoloV8Output(output, transform, config = YOLO_PPE_CONFIG, classNames = YOLO_PPE_CLASSES) {
  const dims = output?.dims || []
  const data = output?.data
  if (dims.length !== 3 || dims[0] !== 1 || !data) throw new Error(`不支援的 YOLO 輸出維度：${dims.join('×') || 'unknown'}。`)
  const transposed = dims[1] !== 4 + classNames.length && dims[2] === 4 + classNames.length
  const channels = transposed ? dims[2] : dims[1]
  const candidates = transposed ? dims[1] : dims[2]
  if (channels !== 4 + classNames.length || data.length !== dims[1] * dims[2]) {
    throw new Error(`YOLO 輸出應含 4 個框座標及 ${classNames.length} 個類別，實際維度為 ${dims.join('×')}。`)
  }
  const valueAt = (channel, candidate) => transposed
    ? data[candidate * channels + channel]
    : data[channel * candidates + candidate]
  const boxes = []
  for (let index = 0; index < candidates; index += 1) {
    let classId = 0
    let confidence = valueAt(4, index)
    for (let candidateClass = 1; candidateClass < classNames.length; candidateClass += 1) {
      const score = valueAt(4 + candidateClass, index)
      if (score > confidence) {
        confidence = score
        classId = candidateClass
      }
    }
    if (!Number.isFinite(confidence) || confidence < config.confidenceThreshold) continue
    const centerX = valueAt(0, index)
    const centerY = valueAt(1, index)
    const width = valueAt(2, index)
    const height = valueAt(3, index)
    if (![centerX, centerY, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue
    const bounds = undoLetterbox(centerX, centerY, width, height, transform)
    if (!bounds) continue
    boxes.push({ classId, className: classNames[classId], confidence, ...bounds })
  }
  return classAwareNms(boxes, config.nmsIouThreshold)
}

function undoLetterbox(centerX, centerY, width, height, transform) {
  if (!transform?.sourceSize || !Number.isFinite(transform.scale) || transform.scale <= 0) return null
  const { sourceSize, scale, padLeft, padTop } = transform
  const x1 = clamp((centerX - width / 2 - padLeft) / scale, 0, sourceSize.width)
  const y1 = clamp((centerY - height / 2 - padTop) / scale, 0, sourceSize.height)
  const x2 = clamp((centerX + width / 2 - padLeft) / scale, 0, sourceSize.width)
  const y2 = clamp((centerY + height / 2 - padTop) / scale, 0, sourceSize.height)
  return x2 > x1 && y2 > y1 ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null
}

function classAwareNms(boxes, threshold) {
  const kept = []
  for (const box of [...boxes].sort((a, b) => b.confidence - a.confidence)) {
    if (!kept.some((previous) => previous.classId === box.classId && intersectionOverUnion(previous, box) > threshold)) kept.push(box)
  }
  return kept
}

export function associateSafetyShoesToFeet(detections, leftFoot, rightFoot) {
  const assigned = { leftFoot: [], rightFoot: [] }
  for (const detection of detections || []) {
    if (detection.classId !== YOLO_PPE_SHOE_CLASS_ID) continue
    const left = scoreRoiAssociation(detection, leftFoot)
    const right = scoreRoiAssociation(detection, rightFoot)
    if (left.score <= 0 && right.score <= 0) continue
    if (left.score > right.score) assigned.leftFoot.push({ ...detection, association: left })
    else if (right.score > left.score) assigned.rightFoot.push({ ...detection, association: right })
  }
  for (const side of ['leftFoot', 'rightFoot']) assigned[side].sort((a, b) => b.confidence - a.confidence)
  return assigned
}

function scoreRoiAssociation(detection, roi) {
  if (!roi) return { score: 0, iou: 0, centerInside: false }
  const centerInside = detection.x + detection.width / 2 >= roi.x
    && detection.x + detection.width / 2 <= roi.x + roi.width
    && detection.y + detection.height / 2 >= roi.y
    && detection.y + detection.height / 2 <= roi.y + roi.height
  const iou = intersectionOverUnion(detection, roi)
  return { score: (centerInside ? 1 : 0) + iou, iou, centerInside }
}

function intersectionOverUnion(a, b) {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top)
  const union = a.width * a.height + b.width * b.height - intersection
  return union > 0 ? intersection / union : 0
}

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)) }
function roundMs(value) { return Math.round(value * 10) / 10 }
