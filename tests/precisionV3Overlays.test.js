import test from 'node:test'
import assert from 'node:assert/strict'
import { buildFormalInspectionOverlays } from '../src/utils/formalInspectionOverlays.js'

test('V3 hides passed groups even without side results', () => {
  const result = { source: 'ai', items: { gloves: { status: 'PASS' }, shoes: { status: 'PASS' } },
    precisionV3: { rois: { wristL: { x: .2, y: .3, width: .1, height: .1 } } } }
  assert.deepEqual(buildFormalInspectionOverlays(result, []), [])
})
test('V3 flags the group using its crop bounds', () => {
  const result = { source: 'ai', items: { gloves: { status: 'NG' } },
    precisionV3: { rois: { wristL: { x: .2, y: .3, width: .1, height: .1 }, wristR: { x: .6, y: .3, width: .1, height: .1 } } } }
  const boxes = buildFormalInspectionOverlays(result, [])
  assert.equal(boxes.length, 1)
  assert.equal(boxes[0].label, '手套 NG')
  assert.equal(boxes[0].x, .2)
})
