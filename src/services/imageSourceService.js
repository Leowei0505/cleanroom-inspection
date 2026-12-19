import { createImageCoordinateTransform } from './ai/imageCoordinateService.js'

const passTestImage = '/test-images/pass_001.jpg'
const ngTestImage = '/test-images/ng_001.jpg'
const captureTransforms = new WeakMap()

/**
 * Convert a selected JPG/PNG into a local preview; persistence happens after confirmation.
 */
export async function selectImage(file) {
  if (!file) return null

  validateImageFile(file)

  const preview = await createPreviewData(file, 1600, 0.82, { sourceOrientation: 'browser-decoded' })
  return {
    previewUrl: preview.previewUrl,
    drawable: preview.drawable,
    sourceBlob: file,
    width: preview.width,
    height: preview.height,
    inferenceWidth: preview.drawable.width,
    inferenceHeight: preview.drawable.height,
    coordinateTransform: preview.coordinateTransform,
    fileName: file.name ?? 'inspection-photo',
    imagePath: null,
    source: 'selected-image',
  }
}

export async function createCapturedImage(file) {
  if (!file) return null
  validateImageFile(file)

  const preview = await createPreviewData(file, Number.MAX_SAFE_INTEGER, 0.92, {
    sourceOrientation: 'capture-canonical',
    captureRotationApplied: captureTransforms.get(file)?.rotationApplied ?? 0,
    captureMirrorApplied: captureTransforms.get(file)?.mirrorApplied ?? false,
  })
  return {
    previewUrl: preview.previewUrl,
    drawable: preview.drawable,
    sourceBlob: file,
    width: preview.width,
    height: preview.height,
    inferenceWidth: preview.drawable.width,
    inferenceHeight: preview.drawable.height,
    coordinateTransform: preview.coordinateTransform,
    fileName: file.name ?? 'inspection-capture.jpg',
    imagePath: null,
    source: 'camera-capture',
  }
}

export function getPassTestImage() {
  return passTestImage
}

export function getNgTestImage() {
  return ngTestImage
}

function oppositeFacingMode(facingMode) {
  return facingMode === 'user' ? 'environment' : 'user'
}

function getTrackFacingMode(stream, fallback) {
  return stream.getVideoTracks()[0]?.getSettings?.().facingMode || fallback
}

export function getCameraVideoConstraints(facingMode, portraitViewport = window.matchMedia('(orientation: portrait)').matches) {
  return {
    facingMode: { ideal: facingMode },
    width: { ideal: portraitViewport ? 720 : 1280 },
    height: { ideal: portraitViewport ? 1280 : 720 },
    aspectRatio: { ideal: portraitViewport ? 9 / 16 : 16 / 9 },
    resizeMode: { ideal: 'none' },
  }
}

async function requestCameraStream(facingMode) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('iPad 即時相機需要 HTTPS 網址；目前連線無法使用相機串流。')
  }

  const portraitViewport = window.matchMedia?.('(orientation: portrait)').matches
    ?? window.innerHeight > window.innerWidth

  const preferred = getCameraVideoConstraints(facingMode, portraitViewport)
  if (portraitViewport) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { ...preferred, aspectRatio: { exact: 9 / 16 }, resizeMode: { exact: 'none' } },
      })
    } catch (error) {
      if (error.name !== 'OverconstrainedError' && error.name !== 'NotFoundError') throw error
    }
  }
  return navigator.mediaDevices.getUserMedia({ audio: false, video: preferred })
}

async function attachCameraStream(stream, videoElement) {
  if (!videoElement) return
  videoElement.srcObject = stream
  try {
    await videoElement.play()
  } catch (error) {
    stopCameraPreview(stream, videoElement)
    throw error
  }
}

export async function startCameraPreview(facingMode = 'environment', videoElement) {
  const preferredMode = facingMode === 'user' ? 'user' : 'environment'
  let lastError

  for (const mode of [preferredMode, oppositeFacingMode(preferredMode)]) {
    try {
      const stream = await requestCameraStream(mode)
      try {
        await attachCameraStream(stream, videoElement)
      } catch (error) {
        stopCameraPreview(stream, videoElement)
        throw error
      }
      return { stream, facingMode: getTrackFacingMode(stream, mode) }
    } catch (error) {
      lastError = error
    }
  }

  throw lastError ?? new Error('找不到可用的相機。')
}

export async function switchCamera(videoElement, currentStream, currentFacingMode) {
  const previousMode = currentFacingMode === 'user' ? 'user' : 'environment'
  const nextMode = oppositeFacingMode(previousMode)

  stopCameraPreview(currentStream, videoElement)
  try {
    const stream = await requestCameraStream(nextMode)
    const detectedMode = stream.getVideoTracks()[0]?.getSettings?.().facingMode
    if (detectedMode && detectedMode !== nextMode) {
      stopCameraPreview(stream, videoElement)
      throw new Error('裝置未提供要求的前後鏡頭。')
    }
    await attachCameraStream(stream, videoElement)
    return { stream, facingMode: detectedMode || nextMode, error: null }
  } catch (switchError) {
    stopCameraPreview(null, videoElement)
    try {
      const stream = await requestCameraStream(previousMode)
      await attachCameraStream(stream, videoElement)
      return { stream, facingMode: getTrackFacingMode(stream, previousMode), error: switchError }
    } catch (restoreError) {
      stopCameraPreview(null, videoElement)
      const error = new Error('無法切換鏡頭，也無法恢復原本的相機。')
      error.cause = restoreError
      throw error
    }
  }
}

export function stopCameraPreview(stream, videoElement) {
  stream?.getTracks().forEach((track) => track.stop())
  if (videoElement && (!stream || videoElement.srcObject === stream)) {
    videoElement.srcObject = null
  }
}

export async function capturePhoto(videoElement, { mirror = false, zoom = 1, rotate = false } = {}) {
  const width = videoElement?.videoWidth ?? 0
  const height = videoElement?.videoHeight ?? 0
  if (!width || !height) throw new Error('相機畫面尚未準備好，請稍候再拍。')

  const canvas = document.createElement('canvas')
  canvas.width = rotate ? height : width
  canvas.height = rotate ? width : height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('無法處理拍攝畫面，請再試一次。')

  // Front-camera frames can be mirrored by the browser/device; normalize the saved photo.
  if (mirror) {
    context.translate(canvas.width, 0)
    context.scale(-1, 1)
  }
  if (rotate) {
    context.translate(height, 0)
    context.rotate(Math.PI / 2)
  }
  // Match the centered preview zoom when the user explicitly zooms in.
  const factor = Number.isFinite(zoom) ? Math.min(5, Math.max(1, zoom)) : 1
  const cropWidth = width / factor
  const cropHeight = height / factor
  context.drawImage(videoElement, (width - cropWidth) / 2, (height - cropHeight) / 2,
    cropWidth, cropHeight, 0, 0, width, height)
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
  if (!blob) throw new Error('拍攝照片失敗，請再試一次。')
  const file = new File([blob], `inspection-${Date.now()}.jpg`, { type: 'image/jpeg' })
  captureTransforms.set(file, { rotationApplied: rotate ? 90 : 0, mirrorApplied: mirror })
  return file
}

function validateImageFile(file) {
  const allowedExtensions = /\.(jpe?g|png|heic|heif|webp)$/i
  if (!file.type?.startsWith('image/') && !allowedExtensions.test(file.name ?? '')) {
    throw new Error('請選擇圖片檔案。')
  }
}

function createPreviewData(file, maxDimension = 1600, quality = 0.82, coordinateMetadata = {}) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      const context = canvas.getContext('2d')
      if (!context) {
        URL.revokeObjectURL(objectUrl)
        reject(new Error('無法處理這張照片。'))
        return
      }

      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(objectUrl)
      resolve({
        previewUrl: canvas.toDataURL('image/jpeg', quality),
        drawable: canvas,
        width: image.naturalWidth,
        height: image.naturalHeight,
        coordinateTransform: createImageCoordinateTransform(
          { width: image.naturalWidth, height: image.naturalHeight },
          { width: canvas.width, height: canvas.height },
          coordinateMetadata,
        ),
      })
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('瀏覽器無法解碼這張照片，請改用 JPG 或 PNG。'))
    }
    image.src = objectUrl
  })
}
