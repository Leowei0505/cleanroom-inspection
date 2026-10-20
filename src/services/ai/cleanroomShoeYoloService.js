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

export function classifyCleanroomShoeV3Foot({ available, detection, pixelBounds }) {
  if (!available || !pixelBounds || pixelBounds.width < 8 || pixelBounds.height < 8) return 'UNKNOWN'
  return detection ? 'PASS' : 'NG'
}
