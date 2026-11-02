import test from 'node:test'
import assert from 'node:assert/strict'
import reviews from '../scripts/samples/codex-visual-review.json' with { type: 'json' }
import { getCodexVisualReview, getReviewSuggestion, getModelSupport } from '../scripts/samples/review-guidance.js'

const sample = (name) => {
  const review = reviews.samples.find((entry) => entry.fileName === name)
  return { ...review, equipmentCategory: review.category, labelEvidence: 'UNVERIFIED', trainingUseRights: 'UNKNOWN' }
}

test('all 65 visual observations are hash-bound, separate from human and model labels', () => {
  assert.equal(reviews.samples.length, 65)
  assert.equal(new Set(reviews.samples.map((entry) => entry.sha256)).size, 65)
  assert.equal(reviews.samples.filter((entry) => entry.basicSuitCandidate).length, 18)
  assert.equal(reviews.samples.filter((entry) => entry.suitType === 'ONE_PIECE').length, 14)
  for (const entry of reviews.samples) {
    const input = sample(entry.fileName)
    const before = structuredClone(input)
    const suggestion = getReviewSuggestion(input)
    assert.equal(suggestion.basicEquipment[suggestion.primaryEquipment], 'PRESENT')
    assert.equal('analysis' in getCodexVisualReview(input), false)
    assert.deepEqual(input, before)
    assert.equal(getReviewSuggestion({ ...input, sha256: 'a'.repeat(64), sampleId: 'a'.repeat(64) }), null)
    assert.equal(getReviewSuggestion({ fileName: entry.fileName, equipmentCategory: entry.category }), null)
  }
})

test('suit presence, wearing, exposed skin and product appearance remain separate', () => {
  const clothes = getReviewSuggestion(sample('clothes-019.jpg'))
  assert.equal(clothes.basicEquipment.suit, 'PRESENT')
  assert.equal(clothes.basicEquipment.mask, 'ABSENT')
  assert.equal(getCodexVisualReview(sample('clothes-019.jpg')).suitType, 'TWO_PIECE')
  assert.deepEqual(getReviewSuggestion(sample('glove-09.png')).wearCorrectness.gloves, ['EXPOSED_SKIN_VISIBLE', 'WEARING_PROCESS_FINAL_STATE_UNKNOWN'])
  assert.equal(getCodexVisualReview(sample('glove-05.jpg')).equipment.gloves.worn, 'NO')
  const shoes = getCodexVisualReview(sample('shoes-05.jpg'))
  assert.equal(shoes.photoType, 'PARTIAL_WORN')
  assert.equal(shoes.equipment.shoes.worn, 'YES')
  assert.equal(shoes.equipment.suit.present, 'UNCERTAIN')
  assert.equal(getCodexVisualReview(sample('hat-18.jpg')).equipment.mask.present, 'UNCERTAIN')
  assert.deepEqual(getReviewSuggestion(sample('hat-01.jpg')).wearCorrectness.hood, ['UNAPPROVED_HEADWEAR_TYPE'])
  assert.match(getReviewSuggestion(sample('hat-01.jpg')).reason, /頭髮露出可接受/)
  assert.deepEqual(getReviewSuggestion(sample('clothes-18.jpg')).wearCorrectness.hood, ['UNAPPROVED_HEADWEAR_TYPE', 'HAIR_EXPOSED'])
  assert.equal(reviews.samples.filter((entry) => entry.detailQuestions.length).length, 17)
})

test('model availability requires actual results and never derives inference from Codex labels', () => {
  const clothing = sample('clothes-02.jpg')
  assert.equal(getModelSupport(clothing).status, 'NOT_SUPPORTED')
  assert.equal(getModelSupport({ ...clothing, analysis: { status: 'ANALYZED', fullBodyPoseCompatible: true, result: { items: { suit: { status: 'NG' } } } } }).status, 'CACHED_INFERENCE_AVAILABLE')
  assert.equal(getModelSupport({ ...sample('glove-09.png'), analysis: { status: 'ANALYZED', fullBodyPoseCompatible: false, result: null } }).status, 'NOT_SUPPORTED')
  assert.equal(getModelSupport(clothing).basicSuitPresenceClassifier, 'NOT_SUPPORTED')
})
