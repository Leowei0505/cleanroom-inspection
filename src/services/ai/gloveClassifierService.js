import { inferMobileNetEmbeddingFromImage } from './mobilenetFeatureService.js'
import { associatePpeDetectionsToPose } from './ppePoseFusionService.js'
import { isSkinColor, measureWristEvidence } from './wristEvidenceService.js'

export const GLOVE_CLASSIFIER_VERSION = 'glove-hand-prototypes-v12'
const MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/${GLOVE_CLASSIFIER_VERSION}.json`
const FEATURE_SIZE = 576
let modelPromise = null

export function decideGloveEvidence({ roiAvailable, detectorAvailable, gloveMatched, skinRatio, wristEvidence = null, wristEvidenceRequired = false, visibleFingerCount = 0, wristVisible = false, sleeveRoiFallback = false, mobileNet = null, thresholds = {} } = {}) {
  if (!roiAvailable) return { status: 'UNKNOWN', reasonCode: 'hand_roi_unavailable', reason: '手部位置不清楚，請人工覆核。' }

  const minBareSimilarity = thresholds.bareSimilarityMin ?? 0.78
  const minSleeveSimilarity = thresholds.sleeveSimilarityMin ?? 0.9
  const mobileBare = mobileNet?.label === 'BARE' && mobileNet.similarity >= minBareSimilarity
  const mobileSleeve = mobileNet?.label === 'SLEEVE_HIDDEN' && mobileNet.similarity >= minSleeveSimilarity
  const mobileGloved = mobileNet?.label === 'GLOVED'
    && mobileNet.similarity >= Math.max(thresholds.glovedSimilarityMin ?? Number.POSITIVE_INFINITY, 0.83)
    && mobileNet.vote >= Math.max(thresholds.glovedVoteMin ?? 0.6, 0.6)
  const handVisible = wristVisible && visibleFingerCount >= 1
  const bareSkinRatioMin = thresholds.bareSkinRatioMin ?? 0.2
  const bareHandVisible = visibleFingerCount >= 2
    && Number.isFinite(skinRatio) && skinRatio >= bareSkinRatioMin
  const barePrototypeConfirmed = mobileBare && mobileNet.similarity >= (thresholds.bareSimilarityConfirm ?? 0.88)
    && wristVisible && visibleFingerCount >= 2
  const coveredVisibleHand = handVisible && Number.isFinite(skinRatio) && skinRatio < bareSkinRatioMin
  const handCoveredBySleeve = sleeveRoiFallback && !wristVisible && visibleFingerCount === 0
    && (!Number.isFinite(skinRatio) || skinRatio <= (thresholds.glovedMaxSkinRatio ?? 0.12))
  const sleeveHidesHand = mobileSleeve && Number.isFinite(skinRatio)
    && skinRatio <= (thresholds.glovedMaxSkinRatio ?? 0.12)

  if (wristEvidence?.coherentSkin) return { status: 'NG', reasonCode: 'wrist_skin_gap', reason: '手腕與袖口區域出現連續疑似皮膚，依露膚規則判 NG。' }
  if (wristEvidence?.accessoryCandidate) return { status: 'UNKNOWN', reasonCode: 'wrist_accessory_review', reason: '手腕區域有疑似錶面或飾物輪廓，請人工覆核。' }
  if (handCoveredBySleeve) return { status: 'PASS', reasonCode: 'sleeve_covers_hand_accepted', reason: '手部未露出且手臂 ROI 顯示為無塵衣袖，依廠商規則視為符合手套要求。' }
  if (sleeveHidesHand) return { status: 'PASS', reasonCode: 'sleeve_covers_hand_accepted', reason: '手被無塵衣袖遮住且露膚比例低，依廠商規則視為符合手套要求。' }
  if (wristEvidenceRequired && handVisible && !wristEvidence) return { status: 'UNKNOWN', reasonCode: 'wrist_crop_unavailable', reason: '袖口區域無法可靠裁切，請人工覆核露膚與飾物。' }
  if (gloveMatched && handVisible && bareHandVisible) return { status: 'UNKNOWN', reasonCode: 'conflicting_hand_evidence', reason: '手套框與掌指露膚證據衝突，請人工覆核。' }
  if (gloveMatched && handVisible) return { status: 'PASS', reasonCode: 'glove_matched_to_visible_hand', reason: '手套框已配對到可見手部。' }
  if (barePrototypeConfirmed) return { status: 'NG', reasonCode: 'bare_hand_without_glove', reason: '裸手模型提供強烈佐證，判定未戴手套。' }
  if (mobileGloved && handVisible) return { status: 'PASS', reasonCode: 'high_confidence_glove_prototype', reason: '高信心手套辨識已確認手部有戴手套；露膚估算不覆蓋手套判定。' }
  if (bareHandVisible) return { status: 'NG', reasonCode: 'bare_hand_without_glove', reason: '手掌或手指露膚明顯，且沒有手套模型佐證。' }
  if (coveredVisibleHand) return { status: 'PASS', reasonCode: 'visible_hand_has_no_distal_skin', reason: '手腕以外的手掌與手指未見明顯露膚，依手套穿戴規則判定通過。' }
  if (mobileBare) return { status: 'UNKNOWN', reasonCode: 'mobilenet_bare_unconfirmed', reason: '輔助模型懷疑是裸手，但沒有足夠掌指露膚證據，請人工覆核。' }
  if (!detectorAvailable && !mobileNet) return { status: 'UNKNOWN', reasonCode: 'glove_detector_unavailable', reason: '手套偵測模型無法執行，且輔助模型沒有結果，請人工覆核。' }
  if (gloveMatched && !handVisible) return { status: 'UNKNOWN', reasonCode: 'hand_visibility_insufficient', reason: '手套框有配到手部區域，但手指或手腕不夠清楚，請人工覆核。' }
  return { status: 'UNKNOWN', reasonCode: 'insufficient_glove_evidence', reason: '目前沒有足夠證據確認有戴手套或手被袖子藏住。' }
}

export async function classifyGloveRoi({ image, sourceImage, roi, roiSet, regionId, landmarks, detectionPromise } = {}) {
  const startedAt = performance.now()
  const detector = await detectionPromise
  const size = detector?.sourceSize || getImageSize(sourceImage)
  const roiValid = Boolean(roi?.quality?.valid && Number(roi.quality.qualityScore) >= 0.25
    && Number(roi.width) > 0 && Number(roi.height) > 0 && size.width > 0 && size.height > 0)
  const association = detector?.available
    ? associatePpeDetectionsToPose(detector.detections || [], roiSet, size.width, size.height).matchedRegions?.[regionId]
    : null
  let mobileNet = null
  let model = null
  let skinRatio = null
  let fingerCount = 0
  const side = regionId === 'leftHand' ? 'left' : 'right'
  const wrist = landmarks?.[`${side}Wrist`]
  const fingers = ['Thumb', 'Index', 'Pinky'].map((name) => landmarks?.[`${side}${name}`])
    .filter((point) => isVisible(point))
  fingerCount = fingers.length
  const wristVisible = isVisible(wrist)
  let wristEvidence = null
  try {
    wristEvidence = measureWristEvidence(sourceImage, wrist, landmarks?.[`${side}Elbow`])
  } catch { /* An unreadable wrist crop is unavailable evidence. */ }

  if (image && roiValid) {
    const classifierImage = expandHandCrop(sourceImage, roi) || image
    skinRatio = measurePalmSkinRatio(image, roi, wrist, fingers) ?? measureCenterSkinRatio(image)
    const [loadedModel, tightFeature, expandedFeature] = await Promise.all([
      loadModel().catch(() => null),
      inferMobileNetEmbeddingFromImage(image, { includeLocalFeatures: false }).catch(() => null),
      inferMobileNetEmbeddingFromImage(classifierImage, { includeLocalFeatures: false }).catch(() => null),
    ])
    model = loadedModel
    if (model) {
      const candidates = [tightFeature, expandedFeature].filter((feature) => feature?.embedding)
        .map((feature) => classifyPrototype(model.classifier, feature.embedding))
      const sleeve = candidates.filter(({ label, similarity }) => label === 'SLEEVE_HIDDEN'
        && similarity >= model.decisionPolicy?.sleeveSimilarityMin && skinRatio <= model.decisionPolicy?.glovedMaxSkinRatio)
      const gloved = candidates.filter(({ label, similarity, vote }) => label === 'GLOVED'
        && similarity >= model.decisionPolicy?.glovedSimilarityMin && vote >= model.decisionPolicy?.glovedVoteMin)
      mobileNet = (sleeve.length ? sleeve : gloved.length ? gloved : candidates)
        .sort((a, b) => b.similarity * b.vote - a.similarity * a.vote)[0] || null
    }
  }

  const decision = decideGloveEvidence({
    roiAvailable: roiValid,
    detectorAvailable: Boolean(detector?.available),
    gloveMatched: Boolean(association),
    skinRatio,
    wristEvidence,
    wristEvidenceRequired: true,
    visibleFingerCount: fingerCount,
    wristVisible,
    sleeveRoiFallback: Boolean(roi?.id?.endsWith('Sleeve')),
    mobileNet,
    thresholds: {
      bareSkinRatioMin: 0.2,
      bareSimilarityMin: 0.78,
      bareSimilarityConfirm: 0.88,
      sleeveSimilarityMin: model?.decisionPolicy?.sleeveSimilarityMin ?? 0.9,
      glovedSimilarityMin: model?.decisionPolicy?.glovedSimilarityMin,
      glovedVoteMin: model?.decisionPolicy?.glovedVoteMin,
      glovedMaxSkinRatio: model?.decisionPolicy?.glovedMaxSkinRatio,
    },
  })
  const elapsed = round(performance.now() - startedAt)
  const reason = decision.reason
  return {
    status: decision.status,
    reason,
    method: GLOVE_CLASSIFIER_VERSION,
    classifierMethod: '手套配對、掌指辨識與袖口露膚檢查；疑似飾物需覆核',
    thresholdVersion: GLOVE_CLASSIFIER_VERSION,
    calibrationStatus: 'small_local_prototype_not_independently_validated',
    comparisonMethod: 'glove_detection_and_prototype_primary_with_skin_fallback',
    reviewRequired: decision.status === 'UNKNOWN',
    inferenceMs: elapsed,
    analysisEvidence: {
      gloveClassifier: {
        ...decision,
        implementationStatus: 'IMPLEMENTED',
        modelVersion: GLOVE_CLASSIFIER_VERSION,
        ppeModelVersion: detector?.modelVersion || null,
        ppeModelAvailable: Boolean(detector?.available),
        gloveDetection: association,
        mobileNet,
        palmFingerSkinRatio: skinRatio === null ? null : round(skinRatio, 4),
        analysisRoiId: roi?.id || regionId,
        sleeveRoiFallback: Boolean(roi?.id?.endsWith('Sleeve')),
        wristSkinUsedForDecision: Boolean(wristEvidence),
        wristEvidence,
        accessoryDetection: 'unvalidated_rectangular_candidate_review_only',
        distalSkinPassThreshold: 0.2,
        wristExclusionFraction: 0.38,
        visibleFingerCount: fingerCount,
        visibleHand: wristVisible && fingerCount >= 1,
        wristVisible,
        handRoiQuality: roi?.quality?.qualityScore ?? null,
        reason,
        reasonCode: decision.reasonCode,
        reviewRequired: decision.status === 'UNKNOWN',
        inferenceMs: elapsed,
      },
    },
  }
}

async function loadModel() {
  if (!modelPromise) {
    modelPromise = fetch(MODEL_URL, { cache: 'force-cache' }).then(async (response) => {
      if (!response.ok) throw new Error(`手套輔助原型無法載入（HTTP ${response.status}）。`)
      const model = await response.json()
      validateModel(model)
      return model
    }).catch((error) => {
      modelPromise = null
      throw error
    })
  }
  return modelPromise
}

function validateModel(model) {
  const classifier = model?.classifier
  if (model?.modelVersion !== GLOVE_CLASSIFIER_VERSION || classifier?.method !== 'cosine_top_k_soft_vote'
    || !Number.isInteger(classifier.k) || classifier.k < 1 || classifier.k > classifier.gallery?.length
    || !Number.isFinite(classifier.temperature) || classifier.temperature <= 0
    || !Array.isArray(classifier.gallery) || classifier.gallery.length < classifier.k
    || classifier.gallery.some(({ label, embedding }) => !['GLOVED', 'BARE', 'SLEEVE_HIDDEN'].includes(label)
      || !Array.isArray(embedding) || embedding.length !== FEATURE_SIZE || !embedding.every(Number.isFinite))
    || (model.decisionPolicy?.mobileNetCanSupportPass && !Number.isFinite(model.decisionPolicy.glovedSimilarityMin))) {
    throw new Error('手套輔助原型檔案格式不正確。')
  }
}

function classifyPrototype(classifier, embedding) {
  const norm = Math.sqrt(embedding.reduce((sum, value) => sum + value * value, 0)) || 1
  const nearest = classifier.gallery.map((item) => {
    let similarity = 0
    for (let index = 0; index < FEATURE_SIZE; index += 1) similarity += embedding[index] / norm * item.embedding[index]
    return { label: item.label, similarity }
  }).sort((a, b) => b.similarity - a.similarity).slice(0, classifier.k)
  const weights = new Map()
  const maximum = nearest[0].similarity
  for (const item of nearest) weights.set(item.label, (weights.get(item.label) || 0) + Math.exp((item.similarity - maximum) / classifier.temperature))
  const [label, weight] = [...weights].sort((a, b) => b[1] - a[1])[0]
  const similarities = Object.fromEntries(['GLOVED', 'BARE', 'SLEEVE_HIDDEN'].map((className) => [
    className, nearest.find(({ label: candidate }) => candidate === className)?.similarity ?? null,
  ]))
  return { label, similarity: nearest[0].similarity, vote: weight / [...weights.values()].reduce((sum, value) => sum + value, 0), classSimilarities: similarities, appliedAs: 'supporting_evidence' }
}

function measurePalmSkinRatio(image, roi, wrist, fingers) {
  if (!isVisible(wrist) || fingers.length < 2 || !image?.getContext) return null
  const width = image.width
  const height = image.height
  if (!width || !height) return null
  const toCrop = (point) => ({ x: (point.x - roi.x) / roi.width * width, y: (point.y - roi.y) / roi.height * height })
  const wristPoint = toCrop(wrist)
  const fingerPoints = fingers.map(toCrop)
  const center = { x: fingerPoints.reduce((sum, p) => sum + p.x, 0) / fingerPoints.length, y: fingerPoints.reduce((sum, p) => sum + p.y, 0) / fingerPoints.length }
  const polygon = convexHull([wristPoint, ...fingerPoints])
  if (polygon.length < 3) return null
  const context = image.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  const data = context.getImageData(0, 0, width, height).data
  let sampled = 0
  let skin = 0
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!insidePolygon(x + 0.5, y + 0.5, polygon)) continue
    const along = ((x + 0.5 - wristPoint.x) * (center.x - wristPoint.x) + (y + 0.5 - wristPoint.y) * (center.y - wristPoint.y))
      / Math.max(1, (center.x - wristPoint.x) ** 2 + (center.y - wristPoint.y) ** 2)
    if (along < 0.38 || along > 1.08) continue
    const offset = (y * width + x) * 4
    sampled += 1
    if (isSkinColor(data[offset], data[offset + 1], data[offset + 2])) skin += 1
  }
  return sampled >= 20 ? skin / sampled : null
}

function expandHandCrop(sourceImage, roi) {
  const sourceWidth = sourceImage?.naturalWidth || sourceImage?.videoWidth || sourceImage?.width
  const sourceHeight = sourceImage?.naturalHeight || sourceImage?.videoHeight || sourceImage?.height
  if (!sourceImage || !Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight)) return null
  const centerX = (roi.x + roi.width / 2) * sourceWidth
  const centerY = (roi.y + roi.height / 2) * sourceHeight
  const width = Math.min(sourceWidth, roi.width * sourceWidth * 1.4)
  const height = Math.min(sourceHeight, roi.height * sourceHeight * 2)
  const left = Math.max(0, Math.min(sourceWidth - width, centerX - width / 2))
  const top = Math.max(0, Math.min(sourceHeight - height, centerY - height / 2))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const context = canvas.getContext('2d')
  if (!context) return null
  context.drawImage(sourceImage, left, top, width, height, 0, 0, canvas.width, canvas.height)
  return canvas
}

function measureCenterSkinRatio(image) {
  if (!image?.getContext || !image.width || !image.height) return null
  const context = image.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  const left = Math.floor(image.width * 0.2), top = Math.floor(image.height * 0.2)
  const width = Math.max(1, Math.ceil(image.width * 0.6)), height = Math.max(1, Math.ceil(image.height * 0.6))
  const pixels = context.getImageData(left, top, width, height).data
  let skin = 0
  for (let index = 0; index < pixels.length; index += 4) {
    if (isSkinColor(pixels[index], pixels[index + 1], pixels[index + 2])) skin += 1
  }
  return skin / (pixels.length / 4)
}

function convexHull(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower = []
  for (const point of sorted) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 0) lower.pop(); lower.push(point) }
  const upper = []
  for (const point of sorted.reverse()) { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 0) upper.pop(); upper.push(point) }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

function insidePolygon(x, y, polygon) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j]
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function isVisible(point) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.y) && Number(point.visibility) >= 0.5
}

function getImageSize(image) {
  return { width: image?.naturalWidth || image?.videoWidth || image?.width || 0, height: image?.naturalHeight || image?.videoHeight || image?.height || 0 }
}

function round(value, digits = 1) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}
