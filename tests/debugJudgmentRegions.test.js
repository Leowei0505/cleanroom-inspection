import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDebugJudgmentItems, buildDebugJudgmentRois } from '../src/config/debugJudgmentRegions.js'

test('debug judgment view limits the photo overlays to the primary decision crops', () => {
  const rois = buildDebugJudgmentRois([
    { id: 'cap', x: .4, y: .1, width: .2, height: .12 },
    { id: 'fringe', x: .39, y: .1, width: .22, height: .04 },
    { id: 'mask', x: .43, y: .18, width: .12, height: .07 },
    { id: 'handL', x: .3, y: .42, width: .08, height: .1 },
    { id: 'handR', x: .6, y: .42, width: .08, height: .1 },
    { id: 'body', x: .36, y: .24, width: .28, height: .43 },
    { id: 'shoeL', x: .42, y: .83, width: .07, height: .1 },
    { id: 'shoeR', x: .51, y: .83, width: .07, height: .1 },
  ], { hood: 'PASS', mask: 'PASS', suit: 'NG', gloves: 'PASS', shoes: 'PASS' })

  assert.deepEqual(rois.map(({ id, label, status }) => [id, label, status]), [
    ['hood', '01', 'PASS'],
    ['mask', '02', 'PASS'],
    ['suit', '03', 'NG'],
    ['leftHand', '04L', 'PASS'],
    ['rightHand', '04R', 'PASS'],
    ['leftFoot', '05L', 'PASS'],
    ['rightFoot', '05R', 'PASS'],
  ])
})

test('paired ROI boxes show their own status while the item remains grouped', () => {
  const rois = buildDebugJudgmentRois([
    { id: 'handL', x: .3, y: .42, width: .08, height: .1 },
    { id: 'handR', x: .6, y: .42, width: .08, height: .1 },
    { id: 'shoeL', x: .42, y: .83, width: .07, height: .1 },
    { id: 'shoeR', x: .51, y: .83, width: .07, height: .1 },
  ], { gloves: 'NG', shoes: 'UNKNOWN' }, {
    leftHand: { status: 'PASS' },
    rightHand: { status: 'NG' },
    leftFoot: { status: 'PASS' },
    rightFoot: { status: 'UNKNOWN' },
  })
  const rows = buildDebugJudgmentItems({ gloves: 'NG', shoes: 'UNKNOWN' }, rois)

  assert.deepEqual(rois.map(({ id, status }) => [id, status]), [
    ['leftHand', 'PASS'], ['rightHand', 'NG'], ['leftFoot', 'PASS'], ['rightFoot', 'UNKNOWN'],
  ])
  assert.equal(rows.find(({ key }) => key === 'gloves').status, 'NG')
  assert.equal(rows.find(({ key }) => key === 'shoes').reviewRequired, true)
})

test('debug judgment rows expose location and wear status independently', () => {
  const rois = buildDebugJudgmentRois([
    { id: 'cap', x: .4, y: .1, width: .2, height: .12 },
    { id: 'mask', x: .43, y: .18, width: .12, height: .07 },
    { id: 'handL', x: .3, y: .42, width: .08, height: .1 },
    { id: 'handR', x: .6, y: .42, width: .08, height: .1 },
    { id: 'body', x: .36, y: .24, width: .28, height: .43 },
    { id: 'shoeL', x: .42, y: .83, width: .07, height: .1 },
    { id: 'shoeR', x: .51, y: .83, width: .07, height: .1 },
  ], { hood: 'PASS', mask: 'PASS', suit: 'NG', gloves: 'PASS', shoes: 'PASS' })
  const rows = buildDebugJudgmentItems({ hood: 'PASS', mask: 'PASS', suit: 'NG', gloves: 'PASS', shoes: 'UNKNOWN' }, rois)

  assert.deepEqual(rows.map(({ index, label, locationStatus, status, completed }) => [index, label, locationStatus, status, completed]), [
    ['01', '無塵帽', '定位正常', 'PASS', true],
    ['02', '口罩', '定位正常', 'PASS', true],
    ['03', '無塵衣', '定位正常', 'NG', true],
    ['04', '手套', '定位正常', 'PASS', true],
    ['05', '無塵鞋', '定位正常', 'UNKNOWN', false],
  ])
  assert.equal(rows.find(({ key }) => key === 'shoes').reviewRequired, true)
})

test('partial hand location is surfaced instead of appearing fully located', () => {
  const rois = buildDebugJudgmentRois([
    { id: 'handL', x: .3, y: .42, width: .08, height: .1 },
  ], { gloves: 'UNKNOWN' })
  const row = buildDebugJudgmentItems({ gloves: 'UNKNOWN' }, rois).find(({ key }) => key === 'gloves')

  assert.equal(row.locationStatus, '部分定位')
  assert.equal(row.roiId, 'leftHand')
})

test('small detail fragments do not substitute for a complete primary ROI', () => {
  const rois = buildDebugJudgmentRois([
    { id: 'fringe', x: .39, y: .1, width: .22, height: .04 },
    { id: 'nose', x: .45, y: .19, width: .04, height: .03 },
    { id: 'wristL', x: .3, y: .5, width: .04, height: .04 },
  ])

  assert.deepEqual(rois, [])
})
