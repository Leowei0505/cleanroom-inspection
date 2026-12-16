import { inferMobileNetEmbeddingFromImage } from './mobilenetFeatureService.js'
import { cropRoiImage } from './roiCropService.js'
import { getTeacherMaskRoi } from './teacherMaskCropService.js'
import { getTeacherGarmentFrontRoi } from './teacherGarmentFrontCrop.js'

const files = import.meta.glob('../../assets/models/teacher-regions-v1/*-candidate.json', { eager: true, import: 'default' })
const models = Object.fromEntries(Object.values(files).map(model => [model.region, model]))
export const TEACHER_REGION_VERSION = 'teacher-20261215-v5-garment-front'

export function scoreTeacherRegion(model, embedding) {
  if (model?.featureDimension !== 576 || !Array.isArray(model.weights) || model.weights.length !== 576
    || !Array.isArray(embedding) || embedding.length !== 576 || !embedding.every(Number.isFinite)
    || !model.weights.every(Number.isFinite) || !Number.isFinite(model.bias)
    || !Number.isFinite(model.passThreshold)) throw new Error('區域模型或特徵格式不正確。')
  const logit = model.weights.reduce((sum, weight, i) => sum + weight * embedding[i], model.bias)
  const score = 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, logit))))
  return { status: score >= model.passThreshold ? 'PASS' : 'NG', score, threshold: model.passThreshold }
}

export async function classifyCurrentPptRegion(id, image, sourceImage, roi, landmarks) {
  const model = models[id]
  if (!['hood', 'mask', 'garmentFront'].includes(id) || !model) throw new Error('缺少部位模型。')
  if (id === 'garmentFront') {
    const width = sourceImage?.naturalWidth || sourceImage?.videoWidth || sourceImage?.width
    const height = sourceImage?.naturalHeight || sourceImage?.videoHeight || sourceImage?.height
    const front = getTeacherGarmentFrontRoi(landmarks, width, height)
    if (!front) return { status: 'UNKNOWN', reason: '肩膀定位不足，無法裁切衣襟。' }
    image = cropRoiImage(sourceImage, front).image
  }
  if (id === 'hood' && sourceImage && roi) {
    const x = Math.max(0, roi.x - roi.width * 0.22)
    const y = Math.max(0, roi.y - roi.height * 0.32)
    const right = Math.min(1, roi.x + roi.width * 1.22)
    const bottom = Math.min(1, roi.y + roi.height * 1.27)
    image = cropRoiImage(sourceImage, { x, y, width: right - x, height: bottom - y }).image
  }
  let maskCrop = 'provided_roi'
  if (id === 'mask' && sourceImage) {
    const width = sourceImage.naturalWidth || sourceImage.videoWidth || sourceImage.width
    const height = sourceImage.naturalHeight || sourceImage.videoHeight || sourceImage.height
    const tightRoi = getTeacherMaskRoi(landmarks, width, height)
    if (tightRoi) {
      image = cropRoiImage(sourceImage, tightRoi).image
      maskCrop = 'pose_eye_nose_geometry'
    }
  }
  const feature = await inferMobileNetEmbeddingFromImage(image, { includeLocalFeatures: false })
  const decision = scoreTeacherRegion(model, feature.embedding)
  return {
    ...decision,
    method: 'current_ppt_mobilenet_linear',
    thresholdVersion: TEACHER_REGION_VERSION,
    calibrationStatus: 'small_dataset_not_independently_validated',
    classifierMethod: 'MobileNetV3 特徵與本批照片線性分類器',
    reason: decision.status === 'PASS' ? '符合本批照片模型合格門檻。' : '未達本批照片模型合格門檻。',
    analysisEvidence: { currentPptClassifier: { region: id, ...decision, version: TEACHER_REGION_VERSION, crop: id === 'mask' ? maskCrop : undefined } },
  }
}

export async function evaluateTeacherRegions(image, roiSet, landmarks) {
  const results = {}
  const entries = new Map((roiSet?.mainRois || []).map(roi => [roi.id, roi]))
  for (const [id, entry] of Object.entries(roiSet?.subRois || {})) {
    if (entry?.status === 'available') entries.set(id, entry.roi || entry.displayRoi)
  }
  // Run in sequence to avoid competing for the shared MobileNet inference session.
  for (const [id, model] of Object.entries(models)) {
    if (id === 'garmentFront') {
      try {
        const width = image.naturalWidth || image.videoWidth || image.width
        const height = image.naturalHeight || image.videoHeight || image.height
        const roi = getTeacherGarmentFrontRoi(landmarks, width, height)
        if (!roi) throw new Error('肩膀定位不足。')
        const feature = await inferMobileNetEmbeddingFromImage(cropRoiImage(image, roi).image, { includeLocalFeatures: false })
        results[id] = scoreTeacherRegion(model, feature.embedding)
      } catch (error) {
        results[id] = { status: 'UNKNOWN', reason: String(error?.message || error) }
      }
      continue
    }
    const roi = entries.get(id)
    if (!roi || roi.quality?.valid === false) {
      results[id] = { status: 'UNKNOWN', reason: '區域定位不足。' }
      continue
    }
    try {
      const imageWidth = image.naturalWidth || image.videoWidth || image.width
      const imageHeight = image.naturalHeight || image.videoHeight || image.height
      const tightRoi = id === 'mask' ? getTeacherMaskRoi(landmarks, imageWidth, imageHeight) : null
      const crop = cropRoiImage(image, tightRoi || roi)
      if (crop.pixelBounds.width < 8 || crop.pixelBounds.height < 8) throw new Error('區域像素不足。')
      const feature = await inferMobileNetEmbeddingFromImage(crop.image, { includeLocalFeatures: false })
      results[id] = scoreTeacherRegion(model, feature.embedding)
    } catch (error) {
      results[id] = { status: 'UNKNOWN', reason: String(error?.message || error) }
    }
  }
  for (const id of ['leftSleeve', 'rightSleeve']) {
    results[id] = { status: 'UNKNOWN', reason: '袖子資料依本次標註規則全為合格，沒有 NG 樣本。' }
  }
  return { version: TEACHER_REGION_VERSION, diagnosticOnly: true, regions: results }
}
