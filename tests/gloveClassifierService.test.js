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

test('a clearly sleeve-covered hand is PASS when neither YOLO nor Pose detects the hand or glove', () => {
  const result = decideGloveEvidence({
    roiAvailable: true, detectorAvailable: false, gloveMatched: false, visibleFingerCount: 0, wristVisible: false,
    mobileNet: { label: 'SLEEVE_HIDDEN', similarity: 0.93 },
    skinRatio: 0.02,
    thresholds: { sleeveSimilarityMin: 0.7773, glovedMaxSkinRatio: 0.12 },
  })
  assert.equal(result.status, 'PASS')
  assert.equal(result.reasonCode, 'sleeve_covers_hand_accepted')
})

test('a strong sleeve-covered match is PASS when pose hallucinates fingers but skin remains covered', () => {
  const result = decideGloveEvidence({
    ...available,
    gloveMatched: false,
    visibleFingerCount: 2,
    wristVisible: false,
    mobileNet: { label: 'SLEEVE_HIDDEN', similarity: 0.84 },
    skinRatio: 0.02,
    thresholds: { sleeveSimilarityMin: 0.7773, glovedMaxSkinRatio: 0.12 },
  })
  assert.equal(result.status, 'PASS')
  assert.equal(result.reasonCode, 'sleeve_covers_hand_accepted')
})

test('visible bare skin remains NG even when the sleeve classifier predicts hidden hands', () => {
  const result = decideGloveEvidence({
    ...available, gloveMatched: false, wristVisible: true, visibleFingerCount: 3,
    mobileNet: { label: 'SLEEVE_HIDDEN', similarity: 0.93 },
    skinRatio: 0.42,
    thresholds: { sleeveSimilarityMin: 0.7773, bareSkinRatioMin: 0.25, glovedMaxSkinRatio: 0.12 },
  })
  assert.equal(result.status, 'NG')
  assert.equal(result.reasonCode, 'bare_hand_without_glove')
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

test('weak bare-hand similarity cannot override low distal skin evidence', () => {
  const result = decideGloveEvidence({
    ...available, gloveMatched: false, wristVisible: true, visibleFingerCount: 2, skinRatio: 0.08,
    mobileNet: { label: 'BARE', similarity: 0.82 },
  })
  assert.equal(result.status, 'PASS')
  assert.equal(result.reasonCode, 'visible_hand_has_no_distal_skin')
})

test('palm and finger exposure is NG while exposed wrist skin alone does not fail a glove', () => {
  assert.equal(decideGloveEvidence({ ...available, wristVisible: true, visibleFingerCount: 3, skinRatio: 0.2 }).status, 'NG')
  assert.equal(decideGloveEvidence({ ...available, wristVisible: true, visibleFingerCount: 3, skinRatio: 0.195 }).status, 'PASS')
})

test('strong bare-hand prototype can reject a borderline low-skin bare hand', () => {
  const result = decideGloveEvidence({
    ...available, wristVisible: true, visibleFingerCount: 3, skinRatio: 0.173,
    mobileNet: { label: 'BARE', similarity: 0.9018 },
  })
  assert.equal(result.status, 'NG')
  assert.equal(result.reasonCode, 'bare_hand_without_glove')
})

test('MobileNet glove resemblance cannot pass below the calibrated threshold', () => {
  const result = decideGloveEvidence({ ...available, gloveMatched: false, mobileNet: { label: 'GLOVED', similarity: 0.99 } })
  assert.equal(result.status, 'UNKNOWN')
})

test('a high-confidence glove match passes despite skin-ratio false positives', () => {
  const evidence = { label: 'GLOVED', similarity: 0.85, vote: 0.71 }
  const thresholds = { glovedSimilarityMin: 0.759, glovedVoteMin: 0.6, glovedMaxSkinRatio: 0.12 }
  assert.equal(decideGloveEvidence({ ...available, mobileNet: evidence, wristVisible: true, visibleFingerCount: 2, skinRatio: 0.195, thresholds }).status, 'PASS')
  const falseSkinEvidence = decideGloveEvidence({
    ...available, mobileNet: { ...evidence, similarity: 0.927, vote: 1 },
    wristVisible: true, visibleFingerCount: 3, skinRatio: 0.351, thresholds,
  })
  assert.equal(falseSkinEvidence.status, 'PASS')
  assert.equal(falseSkinEvidence.reasonCode, 'high_confidence_glove_prototype')
  assert.equal(decideGloveEvidence({ ...available, mobileNet: { ...evidence, similarity: 0.8285 }, wristVisible: true, visibleFingerCount: 2, skinRatio: 0.394, thresholds }).status, 'NG')
})

test('a glove prototype alone cannot pass when pose misses hand landmarks', () => {
  const result = decideGloveEvidence({
    roiAvailable: true,
    detectorAvailable: false,
    mobileNet: { label: 'GLOVED', similarity: 0.87, vote: 0.98 },
    wristVisible: false,
    visibleFingerCount: 0,
    skinRatio: 0.02,
    thresholds: { glovedSimilarityMin: 0.759, glovedVoteMin: 0.6, glovedMaxSkinRatio: 0.12 },
  })
  assert.equal(result.status, 'UNKNOWN')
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
