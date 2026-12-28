import test from 'node:test'
import assert from 'node:assert/strict'
import { buildFormalInspectionOverlays } from '../src/utils/formalInspectionOverlays.js'

const roi = (id, x = 0.1) => ({ id, x, y: 0.1, width: 0.1, height: 0.1 })

test('formal overlay omits PASS regions and uses one broad garment ROI for NG', () => {
  const result = { source: 'ai', items: { hood: { status: 'PASS' }, suit: { status: 'NG' } } }
  const overlays = buildFormalInspectionOverlays(result, [roi('hood'), roi('fullSuit'), roi('collar'), roi('leftSleeve')])
  assert.deepEqual(overlays.map(({ id, label, status }) => ({ id, label, status })), [
    { id: 'formal-suit', label: '無塵衣 NG', status: 'NG' },
  ])
})

test('formal glove NG marks both hand ROIs with the item-level status', () => {
  const result = {
    source: 'ai',
    items: { gloves: { status: 'NG', regions: { leftHand: { status: 'PASS' }, rightHand: { status: 'NG' } } } },
  }
  const overlays = buildFormalInspectionOverlays(result, [roi('leftHand', .2), roi('rightHand', .6)])
  assert.deepEqual(overlays.map(({ id, label, status }) => ({ id, label, status })), [
    { id: 'formal-gloves-left', label: '手套 NG', status: 'NG' },
    { id: 'formal-gloves-right', label: '手套 NG', status: 'NG' },
  ])
})

test('formal overlays frame UNKNOWN items for review', () => {
  const result = { source: 'ai', items: { mask: { status: 'UNKNOWN' }, hood: { status: 'NG' } } }
  const overlays = buildFormalInspectionOverlays(result, [roi('mask')])
  assert.deepEqual(overlays.map(({ id, label, status }) => ({ id, label, status })), [
    { id: 'formal-mask', label: '口罩 待複核', status: 'UNKNOWN' },
  ])
})

test('shoe NG marks both feet and identical ROIs are drawn once', () => {
  const result = { source: 'ai', items: { shoes: { status: 'NG', regions: { leftFoot: { status: 'NG' }, rightFoot: { status: 'NG' } } } } }
  const overlays = buildFormalInspectionOverlays(result, [roi('leftFoot'), roi('rightFoot')])
  assert.deepEqual(overlays.map(({ label, status }) => ({ label, status })), [{ label: '無塵鞋 NG', status: 'NG' }])
})

test('shoe review marks both feet with a review label', () => {
  const result = { source: 'ai', items: { shoes: { status: 'UNKNOWN' } } }
  const overlays = buildFormalInspectionOverlays(result, [roi('leftFoot', .2), roi('rightFoot', .6)])
  assert.deepEqual(overlays.map(({ label, status }) => ({ label, status })), [
    { label: '無塵鞋 待複核', status: 'UNKNOWN' },
    { label: '無塵鞋 待複核', status: 'UNKNOWN' },
  ])
})

test('one hand NG marks the paired hand ROI with the shared item status', () => {
  const result = { source: 'ai', items: { gloves: { regions: { leftHand: { status: 'UNKNOWN' }, rightHand: { status: 'NG' } } } } }
  const overlays = buildFormalInspectionOverlays(result, [roi('leftHand', .2), roi('rightHand', .6)])
  assert.equal(overlays.length, 2)
  assert.deepEqual(overlays.map(({ label, status }) => ({ label, status })), [
    { label: '手套 NG', status: 'NG' },
    { label: '手套 NG', status: 'NG' },
  ])
})
