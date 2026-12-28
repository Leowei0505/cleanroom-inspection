import test from 'node:test'
import assert from 'node:assert/strict'
import { buildFormalInspectionOverlays } from '../src/utils/formalInspectionOverlays.js'

test('V3 hides passed groups even without side results', () => {
  const result = { source: 'ai', items: { gloves: { status: 'PASS' }, shoes: { status: 'PASS' } },
    precisionV3: { rois: { wristL: { x: .2, y: .3, width: .1, height: .1 } } } }
  assert.deepEqual(buildFormalInspectionOverlays(result, []), [])
})
test('V3 flags both hand crops using their own bounds', () => {
  const result = { source: 'ai', items: { gloves: { status: 'NG' } },
    precisionV3: { rois: { wristL: { x: .2, y: .3, width: .1, height: .1 }, wristR: { x: .6, y: .3, width: .1, height: .1 } } } }
  const boxes = buildFormalInspectionOverlays(result, [])
  assert.equal(boxes.length, 2)
  assert.deepEqual(boxes.map(({ label, status, x }) => ({ label, status, x })), [
    { label: '手套 NG', status: 'NG', x: .2 },
    { label: '手套 NG', status: 'NG', x: .6 },
  ])
})

test('V4 photo labels match the five item decisions even without legacy region results', () => {
  const box = (x) => ({ x, y: .3, width: .1, height: .1 })
  const result = {
    source: 'ai',
    items: { hood: { status: 'PASS' }, mask: { status: 'PASS' }, suit: { status: 'NG' },
      gloves: { status: 'PASS' }, shoes: { status: 'PASS' } },
    regions: {},
    precisionV4Preview: { rois: { style: box(.3), collar: box(.4), placket: box(.4),
      wristL: box(.2), wristR: box(.6), shoeL: box(.3), shoeR: box(.5) } },
  }
  const overlays = buildFormalInspectionOverlays(result, [{ id: 'leftHand', ...box(.2) }, { id: 'leftFoot', ...box(.3) }])
  assert.deepEqual(overlays.map(({ label, status }) => ({ label, status })), [{ label: '無塵衣 NG', status: 'NG' }])
  result.items.suit.status = 'PASS'
  assert.deepEqual(buildFormalInspectionOverlays(result, []), [])
})
