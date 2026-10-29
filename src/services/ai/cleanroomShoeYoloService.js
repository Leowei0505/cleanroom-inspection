import { detectYoloPpeModel } from './yoloPpeDetectionService.js'

export const CLEANROOM_SHOE_YOLO_VERSION = 'cleanroom-shoe-yolov8n-poc-v2b'
export const CLEANROOM_SHOE_YOLO_SHA256 = 'fe5c0e951b1e43ac47cd595721d84a83e045a87086d88d99b9b133a86e9f9a00'
export const CLEANROOM_SHOE_YOLO_CLASSES = Object.freeze(['Gloves', 'Vest', 'goggles', 'helmet', 'mask', 'cleanroom_shoe'])
export const CLEANROOM_SHOE_YOLO_CONFIG = Object.freeze({ inputSize: 960, confidenceThreshold: 0.25, nmsIouThreshold: 0.45 })
export const CLEANROOM_SHOE_YOLO_V3_VERSION = 'cleanroom-shoe-yolov8n-poc-v3'
export const CLEANROOM_SHOE_YOLO_V3_SHA256 = 'a955477c1c687530cac1e100cea17c728179380e0ed74b97c16fbeb6587a31fd'

const modelConfig = {
  modelVersion: CLEANROOM_SHOE_YOLO_VERSION,
  modelUrl: `${import.meta.env?.BASE_URL || '/'}models/${CLEANROOM_SHOE_YOLO_VERSION}.onnx`,
  modelSha256: CLEANROOM_SHOE_YOLO_SHA256,
  classNames: CLEANROOM_SHOE_YOLO_CLASSES,
  targetClassId: 5,
  config: CLEANROOM_SHOE_YOLO_CONFIG,
}

export function detectCleanroomShoes(image) {
  return detectYoloPpeModel(image, modelConfig)
}

export function detectCleanroomShoesV3(image) {
  return detectYoloPpeModel(image, {
    ...modelConfig,
    modelVersion: CLEANROOM_SHOE_YOLO_V3_VERSION,
    modelUrl: `${import.meta.env?.BASE_URL || '/'}models/${CLEANROOM_SHOE_YOLO_V3_VERSION}.onnx`,
    modelSha256: CLEANROOM_SHOE_YOLO_V3_SHA256,
  })
}

export function classifyCleanroomShoeV3Foot({ available, detection, roiClassifier, pixelBounds }) {
  if (!available || !pixelBounds || pixelBounds.width < 8 || pixelBounds.height < 8) return 'UNKNOWN'
  // Only a high-confidence ROI PASS can rescue a detector miss; negative or uncertain crop scores are not NG evidence.
  return detection || roiClassifier?.status === 'PASS' ? 'PASS' : 'UNKNOWN'
}

export function mapFootCropDetectionToSource(detection, pixelBounds) {
  if (!detection || !pixelBounds || ![detection.x, detection.y, detection.width, detection.height, pixelBounds.x, pixelBounds.y].every(Number.isFinite)) return null
  return { ...detection, x: detection.x + pixelBounds.x, y: detection.y + pixelBounds.y }
}

export function expandFootRoi(roi, scale = 2.4) {
  if (!roi || ![roi.x, roi.y, roi.width, roi.height, scale].every(Number.isFinite) || roi.width <= 0 || roi.height <= 0 || scale < 1) return null
  const width = Math.min(1, roi.width * scale)
  const height = Math.min(1, roi.height * scale)
  const centerX = roi.x + roi.width / 2
  const centerY = roi.y + roi.height / 2
  const x = Math.max(0, Math.min(1 - width, centerX - width / 2))
  const y = Math.max(0, Math.min(1 - height, centerY - height / 2))
  return { ...roi, x, y, width, height }
}

export function detectionCenterInRoi(detection, pixelBounds) {
  if (!detection || !pixelBounds || ![detection.x, detection.y, detection.width, detection.height, pixelBounds.x, pixelBounds.y, pixelBounds.width, pixelBounds.height].every(Number.isFinite)) return false
  const centerX = detection.x + detection.width / 2
  const centerY = detection.y + detection.height / 2
  return centerX >= pixelBounds.x && centerX <= pixelBounds.x + pixelBounds.width
    && centerY >= pixelBounds.y && centerY <= pixelBounds.y + pixelBounds.height
}
