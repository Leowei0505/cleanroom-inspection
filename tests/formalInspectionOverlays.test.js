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

test('formal glove overlays preserve independent left and right statuses', () => {
  const result = {
    source: 'ai',
    items: { gloves: { status: 'NG', regions: { leftHand: { status: 'PASS' }, rightHand: { status: 'NG' } } } },
  }
  const overlays = buildFormalInspectionOverlays(result, [roi('leftHand'), roi('rightHand')])
  assert.deepEqual(overlays.map(({ id, label }) => ({ id, label })), [
    { id: 'formal-rightHand', label: '右手套 NG' },
  ])
})

test('formal overlays leave UNKNOWN items to the result list instead of drawing them as violations', () => {
  const result = { source: 'ai', items: { mask: { status: 'UNKNOWN' }, hood: { status: 'NG' } } }
  const overlays = buildFormalInspectionOverlays(result, [roi('mask')])
  assert.deepEqual(overlays, [])
})

test('identical bilateral shoe NG ROIs share one combined visual label', () => {
  const result = { source: 'ai', items: { shoes: { status: 'NG', regions: { leftFoot: { status: 'NG' }, rightFoot: { status: 'NG' } } } } }
  const overlays = buildFormalInspectionOverlays(result, [roi('leftFoot'), roi('rightFoot')])
  assert.deepEqual(overlays.map(({ label }) => label), ['無塵鞋 NG'])
})

test('an NG item keeps its visible violation overlay when another side is UNKNOWN', () => {
  const result = { source: 'ai', items: { gloves: { regions: { leftHand: { status: 'UNKNOWN' }, rightHand: { status: 'NG' } } } } }
  const overlays = buildFormalInspectionOverlays(result, [roi('leftHand'), roi('rightHand')])
  assert.equal(overlays.length, 1)
  assert.equal(overlays[0].status, 'NG')
  assert.equal(overlays[0].label, '右手套 NG')
})
