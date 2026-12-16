import maskModel from '../../assets/models/garment-parts-v1/mask-review-v1.json'
import shirtModel from '../../assets/models/garment-parts-v1/shirt-review-v1.json'
import { inferMobileNetEmbeddingFromImage } from './mobilenetFeatureService.js'
import { cropRoiImage } from './roiCropService.js'

export function scoreReviewFeatures(model, vectors) {
  if (!Array.isArray(vectors) || !vectors.length || vectors.some(v => !v || v.length !== 576
    || !Array.from(v).every(Number.isFinite))) throw new Error('候選特徵格式不正確。')
  const mean = Array.from({ length: 576 }, (_, i) => vectors.reduce((sum, v) => sum + v[i], 0) / vectors.length)
  const norm = Math.hypot(...mean)
  if (!norm) throw new Error('候選特徵長度不足。')
  const logit = mean.reduce((sum, value, i) => sum + value / norm * model.weights[i], model.bias)
  return 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, logit))))
}

export async function evaluateMaskReview(image, firstEmbedding) {
  try {
    const inner = cropRoiImage(image, { x: .08, y: .04, width: .84, height: .89 }).image
    const second = await inferMobileNetEmbeddingFromImage(inner, { includeLocalFeatures: false })
    return { score: scoreReviewFeatures(maskModel, [firstEmbedding, second.embedding]),
      threshold: maskModel.passThreshold, status: 'UNKNOWN', reason: '口罩重訓候選，供比對使用。' }
  } catch (error) {
    return { status: 'UNKNOWN', reason: String(error?.message || error) }
  }
}

export async function evaluateShirtReview(source, frontRoi, bodyRoi) {
  try {
    if (!frontRoi || !bodyRoi) throw new Error('衣襟定位不足。')
    const front = cropRoiImage(source, frontRoi).image
    const body = cropRoiImage(source, bodyRoi).image
    const crops = [
      cropRoiImage(front, { x: .17, y: 0, width: .66, height: .46 }).image,
      cropRoiImage(front, { x: .30, y: .27, width: .40, height: .55 }).image,
      cropRoiImage(body, { x: .32, y: .12, width: .36, height: .81 }).image,
    ]
    const vectors = []
    for (const crop of crops) vectors.push((await inferMobileNetEmbeddingFromImage(crop, { includeLocalFeatures: false })).embedding)
    return { score: scoreReviewFeatures(shirtModel, vectors), threshold: shirtModel.passThreshold,
      status: 'UNKNOWN', reason: '襯衫式驗證組缺少 NG，門檻尚未校準。' }
  } catch (error) {
    return { status: 'UNKNOWN', reason: String(error?.message || error) }
  }
}
