export function getRoiPixelBounds(roi, imageWidth, imageHeight) {
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth < 1 || imageHeight < 1) {
    throw new Error('裁切影像缺少有效尺寸。')
  }
  if (!Number.isFinite(roi?.x) || !Number.isFinite(roi?.y)
    || !Number.isFinite(roi?.width) || !Number.isFinite(roi?.height)
    || roi.x < 0 || roi.y < 0 || roi.width <= 0 || roi.height <= 0
    || roi.x + roi.width > 1.000001 || roi.y + roi.height > 1.000001) {
    throw new Error('ROI 座標無效，無法裁切影像。')
  }

  const left = clamp(Math.floor(roi.x * imageWidth), 0, imageWidth - 1)
  const top = clamp(Math.floor(roi.y * imageHeight), 0, imageHeight - 1)
  const right = clamp(Math.ceil((roi.x + roi.width) * imageWidth), left + 1, imageWidth)
  const bottom = clamp(Math.ceil((roi.y + roi.height) * imageHeight), top + 1, imageHeight)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

// Crops the already-oriented source image without resizing or changing its aspect ratio.
export function cropRoiImage(sourceImage, roi, canvasFactory = createCanvas) {
  const imageWidth = sourceImage?.naturalWidth || sourceImage?.videoWidth || sourceImage?.width
  const imageHeight = sourceImage?.naturalHeight || sourceImage?.videoHeight || sourceImage?.height
  if (!sourceImage || !Number.isFinite(imageWidth) || !Number.isFinite(imageHeight)) {
    throw new Error('裁切來源不是已解碼的影像。')
  }

  const pixelBounds = getRoiPixelBounds(roi, imageWidth, imageHeight)
  const canvas = canvasFactory()
  canvas.width = pixelBounds.width
  canvas.height = pixelBounds.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('無法建立 ROI 裁切畫布。')
  context.drawImage(
    sourceImage,
    pixelBounds.x,
    pixelBounds.y,
    pixelBounds.width,
    pixelBounds.height,
    0,
    0,
    pixelBounds.width,
    pixelBounds.height,
  )

  return {
    image: canvas,
    pixelBounds,
    sourceSize: { width: imageWidth, height: imageHeight },
    aspectRatio: pixelBounds.width / pixelBounds.height,
  }
}

function createCanvas() {
  if (typeof document === 'undefined') throw new Error('目前環境無法建立 ROI 裁切畫布。')
  return document.createElement('canvas')
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}
