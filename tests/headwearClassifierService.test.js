import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyHeadwearProbability, predictHeadwearPassProbability } from '../src/services/ai/headwearClassifierService.js'

test('headwear passes above the grouped validation pass threshold', () => {
  assert.equal(classifyHeadwearProbability({ passProbability: 0.9 }).status, 'PASS')
})

test('headwear is NG below the grouped validation NG threshold', () => {
  assert.equal(classifyHeadwearProbability({ passProbability: 0.2 }).status, 'NG')
})

test('scores below the PASS threshold are NG with binary headwear decisions', () => {
  assert.equal(classifyHeadwearProbability({ passProbability: 0.7 }).status, 'NG')
})

test('similarity voting gives more weight to closer labeled headwear examples', () => {
  const pass = Array(576).fill(0)
  const ng = Array(576).fill(0)
  pass[0] = 1
  ng[0] = 0.5
  ng[1] = Math.sqrt(0.75)
  assert.ok(predictHeadwearPassProbability({
    method: 'cosine_top_k_soft_vote', k: 2, temperature: 0.2,
    gallery: [{ label: 'PASS', embedding: pass }, { label: 'NG', embedding: ng }],
  }, pass) > 0.5)
})

test('similarity to a confirmed PASS reference does not bypass NG votes', () => {
  const pass = Array(576).fill(0)
  const ng = Array(576).fill(0)
  pass[0] = 1
  ng[0] = 0.99
  ng[1] = Math.sqrt(1 - 0.99 ** 2)
  const probability = predictHeadwearPassProbability({
    method: 'cosine_top_k_soft_vote', k: 2, temperature: 0.2,
    gallery: [
      { label: 'PASS', embedding: pass, confirmedPassOverrideSimilarity: 0.98 },
      { label: 'NG', embedding: ng },
    ],
  }, pass)
  assert.ok(probability < 0.79)
})
