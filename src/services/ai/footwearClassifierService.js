import { MOBILENET_MODEL_VERSION, MOBILENET_PREPROCESS_VERSION, MOBILENET_VECTOR_SIZE } from './mobilenetFeatureService.js'
import { predictFootwear } from './footwearClassifierMath.js'

const modelPromises = new Map()

export async function loadFootwearClassifier(version = 'v1') {
  if (!['v1', 'v2'].includes(version)) throw new Error(`未知鞋類分類器版本：${version}`)
  if (!modelPromises.has(version)) {
    const modelUrl = `${import.meta.env.BASE_URL}models/footwear-linear-classifier-${version}.json`
    const modelPromise = fetch(modelUrl, { cache: 'force-cache' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`鞋類分類器 ${version} 尚未訓練或無法載入（HTTP ${response.status}）。`)
        const model = await response.json()
        validateModel(model, version)
        return model
      })
      .catch((error) => {
        modelPromises.delete(version)
        throw error
      })
    modelPromises.set(version, modelPromise)
  }
  return modelPromises.get(version)
}

export async function classifyFootwearEmbedding(embedding, pixelBounds, version = 'v1') {
  const model = await loadFootwearClassifier(version)
  return { ...predictFootwear(model, embedding, pixelBounds), modelVersion: model.modelVersion }
}

function validateModel(model, version) {
  if (model?.modelVersion !== `footwear-logistic-head-${version}`
    || model?.backboneVersion !== MOBILENET_MODEL_VERSION
    || model?.preprocessingVersion !== MOBILENET_PREPROCESS_VERSION
    || model?.featureDimension !== MOBILENET_VECTOR_SIZE
    || !Array.isArray(model.weights) || model.weights.length !== MOBILENET_VECTOR_SIZE
    || !model.weights.every(Number.isFinite) || !Number.isFinite(model.bias)
    || !Number.isFinite(model.decision?.passAtOrAbove)
    || !Number.isFinite(model.decision?.ngAtOrBelow)
    || !Number.isFinite(model.decision?.minimumRoiWidthPx)
    || !Number.isFinite(model.decision?.minimumRoiHeightPx)) {
    throw new Error('鞋類分類頭與目前 MobileNet 特徵版本不相容。')
  }
}

