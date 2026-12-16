import front from '../../assets/models/garment-parts-v1/front-model.json'
import collar from '../../assets/models/garment-parts-v1/collar-model.json'
import body from '../../assets/models/garment-parts-v1/body-model.json'
import waist from '../../assets/models/garment-parts-v1/waist-model.json'
import placketStyle from '../../assets/models/garment-parts-v1/placket-style-candidate-v1.json'
import { inferMobileNetEmbeddingFromImage } from './mobilenetFeatureService.js'
import { cropRoiImage } from './roiCropService.js'
import { getTeacherGarmentFrontRoi } from './teacherGarmentFrontCrop.js'
import { evaluateShirtReview } from './regionReviewCandidateService.js'

export function getGarmentPartRois(landmarks, width, height) {
  const result = { front: getTeacherGarmentFrontRoi(landmarks, width, height) }
  const names = ['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip']
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 8 || height < 8
    || !names.every(name => Number.isFinite(landmarks?.[name]?.x) && Number.isFinite(landmarks?.[name]?.y) && landmarks[name].visibility >= .5)) return result
  const [ls, rs, lh, rh] = names.map(name => [landmarks[name].x * width, landmarks[name].y * height])
  const cx = (ls[0] + rs[0]) / 2, cy = (ls[1] + rs[1]) / 2
  const hx = (lh[0] + rh[0]) / 2, hy = (lh[1] + rh[1]) / 2
  const span = Math.abs(ls[0] - rs[0]), torso = hy - cy
  if (span < 12 || torso < 12) return result
  const box = (l, t, r, b) => {
    const x1 = Math.max(0, Math.round(l)), y1 = Math.max(0, Math.round(t))
    const x2 = Math.min(width, Math.round(r)), y2 = Math.min(height, Math.round(b))
    return x2 - x1 >= 8 && y2 - y1 >= 8 ? { x: x1 / width, y: y1 / height, width: (x2 - x1) / width, height: (y2 - y1) / height } : null
  }
  result.collar = box(cx - .36 * span, cy - .30 * span, cx + .36 * span, cy + .20 * span)
  result.body = box(Math.min(cx, hx) - .38 * span, cy - .08 * span, Math.max(cx, hx) + .38 * span, hy + .05 * span)
  result.waist = box(hx - .42 * span, hy - .30 * torso, hx + .42 * span, hy + .35 * torso)
  return result
}

export async function evaluateGarmentParts(image, landmarks) {
  const width = image?.naturalWidth || image?.videoWidth || image?.width
  const height = image?.naturalHeight || image?.videoHeight || image?.height
  const rois = getGarmentPartRois(landmarks, width, height)
  const results = {}
  for (const [part, model] of Object.entries({ front, collar, body, waist })) {
    try {
      if (!rois[part]) throw new Error('肩膀或髖部定位不足。')
      const crop = cropRoiImage(image, rois[part])
      const { embedding } = await inferMobileNetEmbeddingFromImage(crop.image, { includeLocalFeatures: false })
      if (model.reference) {
        const score = model.reference.reduce((sum, value, i) => sum + value * embedding[i], 0)
        results[part] = { status: 'UNKNOWN', score, threshold: model.training.threshold, referenceOnly: true }
      } else {
        const logit = model.weights.reduce((sum, weight, i) => sum + weight * embedding[i], model.bias)
        const score = 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, logit))))
        results[part] = { status: score >= model.passThreshold ? 'PASS' : 'NG', score, threshold: model.passThreshold }
      }
    } catch (error) {
      results[part] = { status: 'UNKNOWN', reason: String(error?.message || error) }
    }
  }
  try {
    if (!rois.front) throw new Error('雙肩定位不足。')
    const frontCrop = cropRoiImage(image, rois.front).image
    const necklineCrop = cropRoiImage(frontCrop, { x: .17, y: 0, width: .66, height: .46 }).image
    const { embedding } = await inferMobileNetEmbeddingFromImage(necklineCrop, { includeLocalFeatures: false })
    const logit = placketStyle.weights.reduce((sum, weight, i) => sum + weight * embedding[i], placketStyle.bias)
    const score = 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, logit))))
    const styleCandidate = Math.abs(score - placketStyle.shirtThreshold) < .06
      ? null : score >= placketStyle.shirtThreshold ? 'SHIRT' : 'ADHESIVE'
    results.style = { status: 'UNKNOWN', styleCandidate,
      score, threshold: placketStyle.shirtThreshold, modelVersion: placketStyle.version,
      reason: styleCandidate ? '樣式候選，尚未有足夠衣襟閉合樣本供正式判定。' : '樣式分數接近門檻，請人工覆核。' }
  } catch (error) {
    results.style = { status: 'UNKNOWN', reason: String(error?.message || error) }
  }
  results.shirtReview = await evaluateShirtReview(image, rois.front, rois.body)
  return results
}
