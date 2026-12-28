import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'

export const POSE_CONFIG = Object.freeze({
  visibilityThreshold: 0.5,
  maxInferenceDimension: 1024,
  numPoses: 1,
})

export const POSE_LANDMARK_INDEX = Object.freeze({
  nose: 0,
  leftEye: 2,
  rightEye: 5,
  mouthLeft: 9,
  mouthRight: 10,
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

export const POSE_INSPECTION_POINT_NAMES = Object.freeze([
  'leftElbow', 'rightElbow', 'leftWrist', 'rightWrist', 'leftPinky', 'rightPinky',
  'leftIndex', 'rightIndex', 'leftThumb', 'rightThumb', 'leftKnee', 'rightKnee',
  'leftAnkle', 'rightAnkle', 'leftHeel', 'rightHeel', 'leftFootIndex', 'rightFootIndex',
])

let poseLandmarker = null
let initializationPromise = null
let initializationSegmentationMasks = null
let poseSegmentationEnabled = false
let activeNumPoses = 1
let initializationNumPoses = 1
let poseInitializationMs = null

export function getPoseInitializationMetrics() {
  return {
    initialized: Boolean(poseLandmarker),
    initializationMs: poseInitializationMs,
  }
}

export async function initializePoseLandmarker({ includeSegmentationMasks = false, maxPoses = 1 } = {}) {
  if (poseLandmarker && poseSegmentationEnabled === includeSegmentationMasks && activeNumPoses === maxPoses) return poseLandmarker
  if (initializationPromise) {
    if (initializationSegmentationMasks === includeSegmentationMasks && initializationNumPoses === maxPoses) return initializationPromise
    try { await initializationPromise } catch { /* retry with the requested options */ }
    return initializePoseLandmarker({ includeSegmentationMasks, maxPoses })
  }

  poseLandmarker?.close()
  poseLandmarker = null
  const promise = (async () => {
    const initializationStart = performance.now()
    // FilesetResolver appends the filename itself; avoid a trailing slash here.
    const wasmRoot = new URL(`${import.meta.env.BASE_URL}mediapipe/wasm`, document.baseURI).toString()
    const modelAssetPath = new URL(`${import.meta.env.BASE_URL}models/pose_landmarker_lite.task`, document.baseURI).toString()
    // Read the bundled weights while the Vision runtime initializes.
    const weights = fetch(modelAssetPath)
      .then(response => response.ok ? response.arrayBuffer() : null)
      .then(bytes => bytes ? new Uint8Array(bytes) : null)
      .catch(() => null)
    const wasmFileset = await FilesetResolver.forVisionTasks(wasmRoot)
    const model = await weights
    const createLandmarker = (fileset) => PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { ...(model ? { modelAssetBuffer: model.slice() } : { modelAssetPath }), delegate: 'CPU' },
      runningMode: 'IMAGE',
      numPoses: maxPoses,
      outputSegmentationMasks: includeSegmentationMasks,
    })
    let landmarker
    try {
      landmarker = await createLandmarker(wasmFileset)
    } catch (primaryError) {
      const noSimdLoader = new URL(`${import.meta.env.BASE_URL}mediapipe/wasm/vision_wasm_nosimd_internal.js`, document.baseURI).toString()
      if (wasmFileset.wasmLoaderPath === noSimdLoader) throw primaryError

      const noSimdFileset = {
        wasmLoaderPath: noSimdLoader,
        wasmBinaryPath: new URL(`${import.meta.env.BASE_URL}mediapipe/wasm/vision_wasm_nosimd_internal.wasm`, document.baseURI).toString(),
      }
      try {
        landmarker = await createLandmarker(noSimdFileset)
      } catch (fallbackError) {
        throw new Error(`SIMD 初始化失敗：${primaryError?.message || primaryError}；非 SIMD 後備也失敗：${fallbackError?.message || fallbackError}`)
      }
    }
    poseLandmarker = landmarker
    poseSegmentationEnabled = includeSegmentationMasks
    activeNumPoses = maxPoses
    poseInitializationMs = performance.now() - initializationStart
    return landmarker
  })()
  initializationPromise = promise
  initializationSegmentationMasks = includeSegmentationMasks
  initializationNumPoses = maxPoses

  try {
    return await promise
  } catch (error) {
    poseInitializationMs = null
    throw error
  } finally {
    if (initializationPromise === promise) {
      initializationPromise = null
      initializationSegmentationMasks = null
    }
  }
}

/**
 * Runs one IMAGE-mode pose inference on an oriented photo/preview. The input is
 * reduced to a 1024px longest edge; landmarks stay normalized to the full image.
 * @param {string|Blob|HTMLImageElement|HTMLCanvasElement|ImageBitmap} image
 */
export async function detectPose(image, { includeSegmentationMasks = false, maxPoses = 1 } = {}) {
  let canvas
  let imageGeometry = null
  let inferenceStartTime
  let result
  let segmentationMaskError = null
  let segmentationMasksUsed = includeSegmentationMasks

  try {
    const preparedImage = await createInferenceCanvas(image)
    canvas = preparedImage.canvas
    imageGeometry = preparedImage.geometry
    let landmarker
    try {
      landmarker = await initializePoseLandmarker({ includeSegmentationMasks, maxPoses })
    } catch (error) {
      if (!includeSegmentationMasks) throw error
      segmentationMaskError = error?.message || '人體遮罩模式初始化失敗。'
      segmentationMasksUsed = false
      landmarker = await initializePoseLandmarker()
    }
    inferenceStartTime = performance.now()
    try {
      result = landmarker.detect(canvas)
    } catch (error) {
      if (!segmentationMasksUsed) throw error
      segmentationMaskError = error?.message || '人體遮罩模式推論失敗。'
      segmentationMasksUsed = false
      disposePoseLandmarker()
      result = (await initializePoseLandmarker()).detect(canvas)
    }
    let paddedRetry = false
    if (!result.landmarks?.[0]?.length && !includeSegmentationMasks) {
      const retryCanvas = document.createElement('canvas')
      retryCanvas.width = canvas.width
      retryCanvas.height = canvas.height
      const retryContext = retryCanvas.getContext('2d', { alpha: false })
      if (retryContext) {
        retryContext.fillStyle = '#808080'
        retryContext.fillRect(0, 0, retryCanvas.width, retryCanvas.height)
        retryContext.drawImage(canvas, retryCanvas.width * .08, retryCanvas.height * .08,
          retryCanvas.width * .84, retryCanvas.height * .84)
        result.close()
        result = landmarker.detect(retryCanvas)
        paddedRetry = Boolean(result.landmarks?.[0]?.length)
      }
    }
    const inferenceMs = Math.round(performance.now() - inferenceStartTime)
    const rawLandmarks = result.landmarks?.[0]?.map((landmark) => {
      const point = normalizePoseLandmark(landmark)
      return paddedRetry ? { ...point, x: (point.x - .08) / .84, y: (point.y - .08) / .84 } : point
    }) ?? []
    const mask = segmentationMasksUsed ? result.segmentationMasks?.[0] : null
    const maskCopyStart = performance.now()
    let personSegmentationMask = null
    try {
      if (mask) personSegmentationMask = { width: mask.width, height: mask.height, data: mask.getAsFloat32Array().slice() }
    } catch (error) {
      segmentationMaskError = error?.message || '無法讀取 Pose 人體遮罩。'
    }
    if (segmentationMasksUsed && !mask) segmentationMaskError = 'Pose 未輸出人體分割遮罩。'
    const segmentationMaskCopyMs = mask ? Math.round((performance.now() - maskCopyStart) * 10) / 10 : 0

    if (rawLandmarks.length === 0) {
      return {
        detected: false,
        reason: 'no_person',
        landmarks: null,
        rawLandmarks: [],
        ...imageGeometry,
        personSegmentationMask,
        segmentationMaskError,
        segmentationMaskCopyMs,
        inferenceMs,
        paddedRetry,
      }
    }

    return {
      detected: true,
      poseCount: result.landmarks?.length || 0,
      reason: null,
      landmarks: Object.fromEntries(Object.entries(POSE_LANDMARK_INDEX).map(([name, index]) => [name, rawLandmarks[index] ?? null])),
      rawLandmarks,
      ...imageGeometry,
      personSegmentationMask,
      segmentationMaskError,
      segmentationMaskCopyMs,
      inferenceMs,
      paddedRetry,
    }
  } catch (error) {
    console.error('MediaPipe Pose 初始化或推論失敗：', error)
    return {
      detected: false,
      reason: canvas ? 'model_error' : 'image_error',
      landmarks: null,
      rawLandmarks: [],
      ...imageGeometry,
      inferenceMs: inferenceStartTime ? Math.round(performance.now() - inferenceStartTime) : 0,
      error,
    }
  } finally {
    result?.close()
  }
}

/**
 * Run Pose only inside the YOLO-selected primary person's crop, then map all
 * normalized landmarks back to the full oriented source image.
 */
export async function detectPoseForPerson(image, personBox, {
  personCrop = null,
  includeSegmentationMasks = false,
  maxPoses = 1,
  horizontalMargin = 0.23,
  verticalMargin = 0.12,
} = {}) {
  const source = await resolveImageSource(image)
  const sourceWidth = source.naturalWidth || source.videoWidth || source.width
  const sourceHeight = source.naturalHeight || source.videoHeight || source.height
  const invalid = !Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight)
    || ![personBox?.x, personBox?.y, personBox?.width, personBox?.height].every(Number.isFinite)
    || personBox.width <= 0 || personBox.height <= 0
  if (invalid) {
    return {
      detected: false,
      reason: 'person_crop_invalid',
      landmarks: null,
      rawLandmarks: [],
      coordinateSystem: 'normalized-0-1-of-oriented-source',
      sourceSize: { width: sourceWidth || 0, height: sourceHeight || 0 },
      inferenceMs: 0,
      personCrop: null,
    }
  }

  const marginX = Math.max(0, Math.min(0.25, horizontalMargin))
  const marginY = Math.max(0, Math.min(0.25, verticalMargin))
  const left = Math.max(0, Math.floor(personBox.x - personBox.width * marginX))
  const top = Math.max(0, Math.floor(personBox.y - personBox.height * marginY))
  const right = Math.min(sourceWidth, Math.ceil(personBox.x + personBox.width * (1 + marginX)))
  const bottom = Math.min(sourceHeight, Math.ceil(personBox.y + personBox.height * (1 + marginY)))
  const cropWidth = right - left
  const cropHeight = bottom - top
  if (cropWidth < 2 || cropHeight < 2) {
    return {
      detected: false,
      reason: 'person_crop_invalid',
      landmarks: null,
      rawLandmarks: [],
      coordinateSystem: 'normalized-0-1-of-oriented-source',
      sourceSize: { width: sourceWidth, height: sourceHeight },
      inferenceMs: 0,
      personCrop: null,
    }
  }

  const shared = personCrop?.x === left && personCrop.y === top &&
    personCrop.width === cropWidth && personCrop.height === cropHeight && personCrop.canvas
  const cropCanvas = shared || document.createElement('canvas')
  if (!shared) {
    cropCanvas.width = cropWidth
    cropCanvas.height = cropHeight
    const context = cropCanvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('無法建立 YOLO 人物裁切畫布。')
    context.drawImage(source, left, top, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight)
  }

  const cropResult = await detectPose(cropCanvas, { includeSegmentationMasks, maxPoses })
  const mapPoint = (point) => point ? {
    ...point,
    x: (left + point.x * cropWidth) / sourceWidth,
    y: (top + point.y * cropHeight) / sourceHeight,
    z: Number.isFinite(point.z) ? point.z * cropWidth / sourceWidth : point.z,
  } : null
  const rawLandmarks = (cropResult.rawLandmarks || []).map(mapPoint)
  const landmarks = cropResult.landmarks
    ? Object.fromEntries(Object.entries(cropResult.landmarks).map(([name, point]) => [name, mapPoint(point)]))
    : null
  const personSegmentationMask = mapSegmentationMaskToSource(cropResult.personSegmentationMask, {
    x: left, y: top, width: cropWidth, height: cropHeight,
  }, { width: sourceWidth, height: sourceHeight })

  return {
    ...cropResult,
    coordinateSystem: 'normalized-0-1-of-oriented-source',
    sourceSize: { width: sourceWidth, height: sourceHeight },
    landmarks,
    rawLandmarks,
    personSegmentationMask,
    personCrop: { x: left, y: top, width: cropWidth, height: cropHeight },
  }
}

function mapSegmentationMaskToSource(mask, crop, source) {
  if (!mask?.data?.length || !mask.width || !mask.height || !crop?.width || !crop?.height) return null
  const maskScale = Math.min(mask.width / crop.width, mask.height / crop.height)
  const width = Math.max(1, Math.round(source.width * maskScale))
  const height = Math.max(1, Math.round(source.height * maskScale))
  const data = new Float32Array(width * height)
  for (let y = 0; y < height; y += 1) {
    const sourceY = (y + 0.5) * source.height / height
    const cropY = (sourceY - crop.y) / crop.height
    if (cropY < 0 || cropY >= 1) continue
    const maskY = Math.min(mask.height - 1, Math.floor(cropY * mask.height))
    for (let x = 0; x < width; x += 1) {
      const sourceX = (x + 0.5) * source.width / width
      const cropX = (sourceX - crop.x) / crop.width
      if (cropX < 0 || cropX >= 1) continue
      const maskX = Math.min(mask.width - 1, Math.floor(cropX * mask.width))
      const value = mask.data[maskY * mask.width + maskX]
      data[y * width + x] = Number.isFinite(value) ? value : 0
    }
  }
  return { width, height, data }
}

export function disposePoseLandmarker() {
  poseLandmarker?.close()
  poseLandmarker = null
  poseSegmentationEnabled = false
  initializationPromise = null
  initializationSegmentationMasks = null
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
  return {
    canvas,
    geometry: {
      coordinateSystem: 'normalized-0-1-of-oriented-source',
      sourceSize: { width: sourceWidth, height: sourceHeight },
      inferenceSize: { width: canvas.width, height: canvas.height },
      scaleX: sourceWidth / canvas.width,
      scaleY: sourceHeight / canvas.height,
    },
  }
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
    || (typeof HTMLVideoElement !== 'undefined' && image instanceof HTMLVideoElement)
    || (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap)
  )) {
    return image
  }
  throw new Error('不支援的 Pose 圖片格式')
}

export function normalizePoseLandmark(landmark = {}) {
  return {
    // Keep off-frame evidence; ROI validation must see it before crop bounds are clipped.
    x: Number.isFinite(landmark.x) ? landmark.x : null,
    y: Number.isFinite(landmark.y) ? landmark.y : null,
    z: Number.isFinite(landmark.z) ? landmark.z : 0,
    visibility: Number.isFinite(landmark.visibility) ? landmark.visibility : 0,
    presence: Number.isFinite(landmark.presence) ? landmark.presence : null,
  }
}

export function createPoseLandmarkDiagnostics(landmarks, sourceSize = {}) {
  const width = Number(sourceSize.width) || 0
  const height = Number(sourceSize.height) || 0
  return POSE_INSPECTION_POINT_NAMES.map((name) => {
    const point = landmarks?.[name]
    const x = Number.isFinite(point?.x) ? point.x : null
    const y = Number.isFinite(point?.y) ? point.y : null
    const inFrame = x !== null && y !== null && x >= 0 && x <= 1 && y >= 0 && y <= 1
    const confidenceValid = Number(point?.visibility) >= POSE_CONFIG.visibilityThreshold
    const valid = Boolean(point && inFrame && confidenceValid)
    return {
      name,
      index: POSE_LANDMARK_INDEX[name],
      normalized: { x, y },
      pixel: { x: x === null || !width ? null : x * width, y: y === null || !height ? null : y * height },
      visibility: Number.isFinite(point?.visibility) ? point.visibility : null,
      presence: Number.isFinite(point?.presence) ? point.presence : null,
      inFrame,
      valid,
      reasonCode: !point ? 'landmark_missing' : !inFrame ? 'landmark_out_of_frame' : !confidenceValid ? 'visibility_low' : 'ok',
    }
  })
}
