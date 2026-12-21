import assert from 'node:assert/strict'
import test from 'node:test'
import { createLegacyInspectionRoiAnnotations, getFailedInspectionRois, parseInspectionRoiData, serializeInspectionRoiData } from '../src/utils/inspectionRoiAnnotations.js'

test('serializes and validates persisted normalized ROI overlays', () => {
  const json = serializeInspectionRoiData(640, 1280, [
    { id: 'head', label: '頭部', x: 0.2, y: 0.1, width: 0.4, height: 0.2, status: 'PASS' },
    { id: 'feet', x: 0.3, y: 0.8, width: 0.5, height: 0.15, status: 'OTHER' },
    { id: 'outside', x: 0.8, y: 0.8, width: 0.4, height: 0.2, status: 'NG' },
  ])

  assert.deepEqual(parseInspectionRoiData(json), {
    imageWidth: 640,
    imageHeight: 1280,
    rois: [
      { id: 'head', label: '頭部', x: 0.2, y: 0.1, width: 0.4, height: 0.2, status: 'PASS' },
      { id: 'feet', label: 'feet', x: 0.3, y: 0.8, width: 0.5, height: 0.15, status: 'UNKNOWN' },
    ],
  })
  assert.equal(parseInspectionRoiData('{bad json'), null)
})

test('rebuilds broad grouped overlays for older records without inventing left/right status', () => {
  const rois = createLegacyInspectionRoiAnnotations({
    mainRois: [
      { id: 'head', x: 0.4, y: 0.1, width: 0.2, height: 0.15 },
      { id: 'chest', x: 0.3, y: 0.3, width: 0.4, height: 0.3 },
      { id: 'leftHand', x: 0.2, y: 0.5, width: 0.1, height: 0.1 },
      { id: 'rightHand', x: 0.7, y: 0.5, width: 0.1, height: 0.1 },
      { id: 'leftFoot', x: 0.4, y: 0.8, width: 0.1, height: 0.1 },
      { id: 'rightFoot', x: 0.5, y: 0.8, width: 0.1, height: 0.1 },
    ],
  }, { hood: 'PASS', mask: 'NG', suit: 'UNKNOWN', gloves: 'NG', shoes: 'PASS' })

  assert.deepEqual(rois.map(({ id, status }) => [id, status]), [
    ['head', 'NG'], ['chest', 'UNKNOWN'], ['hands', 'NG'], ['feet', 'PASS'],
  ])
  assert.equal(rois[2].x, 0.2)
  assert.ok(Math.abs(rois[2].width - 0.6) < 1e-12)
})

test('marks every failed item when one saved ROI is already marked NG', () => {
  const items = ['hood', 'mask', 'suit', 'gloves', 'shoes'].map((key) => ({ key, label: key, status: 'NG' }))
  const savedRois = [
    { id: 'head', label: '頭部', x: 0.4, y: 0.05, width: 0.2, height: 0.2, status: 'PASS' },
    { id: 'chest', label: '胸口', x: 0.3, y: 0.28, width: 0.4, height: 0.3, status: 'NG' },
    { id: 'leftHand', label: '左手', x: 0.25, y: 0.48, width: 0.1, height: 0.15, status: 'UNKNOWN' },
    { id: 'rightHand', label: '右手', x: 0.65, y: 0.48, width: 0.1, height: 0.15, status: 'PASS' },
    { id: 'formal-shoes', label: '無塵鞋 NG', x: 0.4, y: 0.78, width: 0.2, height: 0.14, status: 'NG' },
  ]

  const failed = getFailedInspectionRois(items, savedRois)
  assert.equal(failed.length, 5)
  assert.ok(failed.every(({ status }) => status === 'NG'))
  assert.deepEqual(new Set(failed.flatMap(({ itemKeys }) => itemKeys)), new Set(['hood', 'mask', 'suit', 'gloves', 'shoes']))
  assert.ok(failed.find(({ id }) => id === 'head')?.label.includes('hood、mask'))
  assert.ok(failed.some(({ id }) => id === 'formal-shoes'))
})

test('does not invent photo boxes when the saved record has no ROI geometry', () => {
  const items = [{ key: 'shoes', label: '無塵鞋', status: 'NG' }]
  assert.deepEqual(getFailedInspectionRois(items, []), [])
})
