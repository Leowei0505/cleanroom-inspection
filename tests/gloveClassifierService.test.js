import test from 'node:test'
import assert from 'node:assert/strict'
import { decideGloveEvidence } from '../src/services/ai/gloveClassifierService.js'

const available = { roiAvailable: true, detectorAvailable: true }

test('a glove detection associated with a visible hand is PASS', () => {
  assert.equal(decideGloveEvidence({ ...available, gloveMatched: true, wristVisible: true, visibleFingerCount: 2 }).status, 'PASS')
})

test('visible bare palm or fingers with no glove are NG', () => {
  const result = decideGloveEvidence({ ...available, gloveMatched: false, visibleFingerCount: 3, skinRatio: 0.42 })
  assert.equal(result.status, 'NG')
  assert.equal(result.reasonCode, 'bare_hand_without_glove')
})

test('a sleeve-hidden hand stays NG even if YOLO mistook the sleeve for a glove', () => {
  const result = decideGloveEvidence({
    ...available, gloveMatched: true, visibleFingerCount: 0, wristVisible: true,
    mobileNet: { label: 'SLEEVE_HIDDEN', similarity: 0.93 },
    skinRatio: 0.02,
    thresholds: { sleeveSimilarityMin: 0.7773, glovedMaxSkinRatio: 0.12 },
  })
  assert.equal(result.status, 'NG')
  assert.equal(result.reasonCode, 'sleeve_hides_hand')
})

test('a strong sleeve-hidden match is NG even when pose hallucinates fingers on the sleeve', () => {
  const result = decideGloveEvidence({
    ...available,
    gloveMatched: false,
    visibleFingerCount: 2,
    wristVisible: false,
    mobileNet: { label: 'SLEEVE_HIDDEN', similarity: 0.84 },
    skinRatio: 0.02,
    thresholds: { sleeveSimilarityMin: 0.7773, glovedMaxSkinRatio: 0.12 },
  })
  assert.equal(result.status, 'NG')
  assert.equal(result.reasonCode, 'sleeve_hides_hand')
})

test('weak sleeve evidence remains UNKNOWN', () => {
  const result = decideGloveEvidence({
    ...available,
    visibleFingerCount: 0,
    wristVisible: false,
    mobileNet: { label: 'SLEEVE_HIDDEN', similarity: 0.75 },
    thresholds: { sleeveSimilarityMin: 0.7773, glovedMaxSkinRatio: 0.12 },
  })
  assert.equal(result.status, 'UNKNOWN')
})

test('sleeve prediction with high exposed-skin evidence does not become sleeve-hidden NG', () => {
  const result = decideGloveEvidence({
    ...available,
    visibleFingerCount: 2,
    mobileNet: { label: 'SLEEVE_HIDDEN', similarity: 0.9 },
    skinRatio: 0.2,
    thresholds: { sleeveSimilarityMin: 0.7773, bareSkinRatioMin: 0.3, glovedMaxSkinRatio: 0.12 },
  })
  assert.equal(result.status, 'UNKNOWN')
})

test('an unmatched hand or unrelated occlusion stays UNKNOWN', () => {
  assert.equal(decideGloveEvidence({ ...available, gloveMatched: false, visibleFingerCount: 0, wristVisible: true }).status, 'UNKNOWN')
})

test('MobileNet bare-hand guess alone cannot mark a gloved hand NG', () => {
  const result = decideGloveEvidence({
    ...available, gloveMatched: false, wristVisible: true, visibleFingerCount: 2, skinRatio: 0.08,
    mobileNet: { label: 'BARE', similarity: 0.91 },
  })
  assert.equal(result.status, 'UNKNOWN')
  assert.equal(result.reasonCode, 'mobilenet_bare_unconfirmed')
})

test('MobileNet glove resemblance cannot pass below the calibrated threshold', () => {
  const result = decideGloveEvidence({ ...available, gloveMatched: false, mobileNet: { label: 'GLOVED', similarity: 0.99 } })
  assert.equal(result.status, 'UNKNOWN')
})

test('a calibrated glove match can support PASS only with a visible hand and low skin ratio', () => {
  const evidence = { label: 'GLOVED', similarity: 0.9, vote: 0.98 }
  const thresholds = { glovedSimilarityMin: 0.759, glovedVoteMin: 0.6, glovedMaxSkinRatio: 0.12 }
  assert.equal(decideGloveEvidence({ ...available, mobileNet: evidence, wristVisible: true, visibleFingerCount: 2, skinRatio: 0.06, thresholds }).status, 'PASS')
  assert.equal(decideGloveEvidence({ ...available, mobileNet: evidence, wristVisible: true, visibleFingerCount: 2, skinRatio: 0.18, thresholds }).status, 'UNKNOWN')
})

test('a strong glove prototype can pass with a valid ROI when pose misses hand landmarks', () => {
  const result = decideGloveEvidence({
    roiAvailable: true,
    detectorAvailable: false,
    mobileNet: { label: 'GLOVED', similarity: 0.87, vote: 0.98 },
    wristVisible: false,
    visibleFingerCount: 0,
    skinRatio: 0.02,
    thresholds: { glovedSimilarityMin: 0.759, glovedVoteMin: 0.6, glovedMaxSkinRatio: 0.12 },
  })
  assert.equal(result.status, 'PASS')
})

test('a matched glove cannot PASS when hand landmarks are not visible', () => {
  const result = decideGloveEvidence({ ...available, gloveMatched: true, wristVisible: true, visibleFingerCount: 0 })
  assert.equal(result.status, 'UNKNOWN')
  assert.equal(result.reasonCode, 'hand_visibility_insufficient')
})

test('missing hand ROI or detector never passes by default', () => {
  assert.equal(decideGloveEvidence({ roiAvailable: false, detectorAvailable: true, gloveMatched: true }).status, 'UNKNOWN')
  assert.equal(decideGloveEvidence({ roiAvailable: true, detectorAvailable: false, gloveMatched: false }).status, 'UNKNOWN')
})
