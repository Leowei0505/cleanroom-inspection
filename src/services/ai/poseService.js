import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'

export const POSE_CONFIG = Object.freeze({
  visibilityThreshold: 0.5,
  topBoundaryMargin: 0.04,
  bottomBoundaryMargin: 0.035,
  maxInferenceDimension: 1024,
  numPoses: 1,
})

const LANDMARK_INDEX = Object.freeze({
  nose: 0,
  leftEye: 2,
  rightEye: 5,
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftPinky: 17,
  rightPinky: 18,
  leftIndex: 19,
  rightIndex: 20,
  leftThumb: 21,
  rightThumb: 22,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftFootIndex: 31,
  rightFootIndex: 32,
})

let poseLandmarker = null
let initializationPromise = null
let poseInitializationMs = null

export function getPoseInitializationMetrics() {
  return {
    initialized: Boolean(poseLandmarker),
    initializationMs: poseInitializationMs,
  }
}

export async function initializePoseLandmarker() {
  if (poseLandmarker) return poseLandmarker
  if (initializationPromise) return initializationPromise

  initializationPromise = (async () => {
    const initializationStart = performance.now()
    // FilesetResolver appends the filename itself; avoid a trailing slash here.
    const wasmRoot = new URL(`${import.meta.env.BASE_URL}mediapipe/wasm`, document.baseURI).toString()
    const modelAssetPath = new URL(`${import.meta.env.BASE_URL}models/pose_landmarker_lite.task`, document.baseURI).toString()
    const wasmFileset = await FilesetResolver.forVisionTasks(wasmRoot)
    const landmarker = await PoseLandmarker.createFromOptions(wasmFileset, {
      baseOptions: { modelAssetPath },
      runningMode: 'IMAGE',
      numPoses: POSE_CONFIG.numPoses,
      outputSegmentationMasks: false,
    })
    poseLandmarker = landmarker
    poseInitializationMs = performance.now() - initializationStart
    return landmarker
  })()

  try {
    return await initializationPromise
  } catch (error) {
    initializationPromise = null
    poseInitializationMs = null
    throw error
  }
}

/**
 * Runs one IMAGE-mode pose inference on an oriented photo/preview. The input is
 * reduced to a 1024px longest edge; landmarks stay normalized to the full image.
 * @param {string|Blob|HTMLImageElement|HTMLCanvasElement|ImageBitmap} image
 */
export async function detectPose(image) {
  let canvas
  let inferenceStartTime

  try {
    canvas = await createInferenceCanvas(image)
    const landmarker = await initializePoseLandmarker()
    inferenceStartTime = performance.now()
    const result = landmarker.detect(canvas)
    const inferenceMs = Math.round(performance.now() - inferenceStartTime)
    const rawLandmarks = result.landmarks?.[0]?.map(normalizeLandmark) ?? []

    if (rawLandmarks.length === 0) {
      return {
        detected: false,
        reason: 'no_person',
        landmarks: null,
        rawLandmarks: [],
        inferenceMs,
      }
    }

    return {
      detected: true,
      reason: null,
      landmarks: Object.fromEntries(Object.entries(LANDMARK_INDEX).map(([name, index]) => [name, rawLandmarks[index] ?? null])),
      rawLandmarks,
      inferenceMs,
    }
  } catch (error) {
    console.error('MediaPipe Pose 初始化或推論失敗：', error)
    return {
      detected: false,
      reason: canvas ? 'model_error' : 'image_error',
      landmarks: null,
      rawLandmarks: [],
      inferenceMs: inferenceStartTime ? Math.round(performance.now() - inferenceStartTime) : 0,
      error,
    }
  }
}

export function disposePoseLandmarker() {
  poseLandmarker?.close()
  poseLandmarker = null
  initializationPromise = null
}

async function createInferenceCanvas(image) {
  const source = await resolveImageSource(image)
  const sourceWidth = source.naturalWidth || source.videoWidth || source.width
  const sourceHeight = source.naturalHeight || source.videoHeight || source.height
  if (!sourceWidth || !sourceHeight) throw new Error('圖片沒有有效尺寸')

  const scale = Math.min(1, POSE_CONFIG.maxInferenceDimension / Math.max(sourceWidth, sourceHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(sourceWidth * scale))
  canvas.height = Math.max(1, Math.round(sourceHeight * scale))
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('無法建立 Pose 縮圖')
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function resolveImageSource(image) {
  if (typeof image === 'string' || image instanceof Blob) {
    const sourceUrl = typeof image === 'string' ? image : URL.createObjectURL(image)
    const shouldRevoke = image instanceof Blob
    try {
      const element = new Image()
      element.decoding = 'async'
      element.src = sourceUrl
      await element.decode()
      return element
    } finally {
      if (shouldRevoke) URL.revokeObjectURL(sourceUrl)
    }
  }

  if (image && (
    image instanceof HTMLImageElement
    || image instanceof HTMLCanvasElement
    || (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap)
  )) {
    return image
  }
  throw new Error('不支援的 Pose 圖片格式')
}

function normalizeLandmark(landmark = {}) {
  return {
    x: clampUnit(landmark.x),
    y: clampUnit(landmark.y),
    z: Number.isFinite(landmark.z) ? landmark.z : 0,
    visibility: Number.isFinite(landmark.visibility) ? landmark.visibility : 0,
  }
}

function clampUnit(value) {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))
}
