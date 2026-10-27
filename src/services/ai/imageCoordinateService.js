export function createImageCoordinateTransform(sourceSize, inferenceSize, metadata = {}) {
  const sourceWidth = Number(sourceSize?.width)
  const sourceHeight = Number(sourceSize?.height)
  const inferenceWidth = Number(inferenceSize?.width)
  const inferenceHeight = Number(inferenceSize?.height)
  if (![sourceWidth, sourceHeight, inferenceWidth, inferenceHeight].every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error('影像座標轉換缺少有效尺寸。')
  }
  return {
    coordinateSystem: 'oriented-source-pixels',
    sourceSize: { width: sourceWidth, height: sourceHeight },
    inferenceSize: { width: inferenceWidth, height: inferenceHeight },
    scaleX: sourceWidth / inferenceWidth,
    scaleY: sourceHeight / inferenceHeight,
    captureRotationApplied: metadata.captureRotationApplied ?? 0,
    captureMirrorApplied: metadata.captureMirrorApplied ?? false,
    sourceOrientation: metadata.sourceOrientation ?? 'browser-decoded',
  }
}

export function mapImageBoundsToSource(bounds, transform) {
  if (!bounds || !transform?.scaleX || !transform?.scaleY) throw new Error('缺少有效的影像座標轉換。')
  return {
    ...bounds,
    x: bounds.x * transform.scaleX,
    y: bounds.y * transform.scaleY,
    width: bounds.width * transform.scaleX,
    height: bounds.height * transform.scaleY,
  }
}
