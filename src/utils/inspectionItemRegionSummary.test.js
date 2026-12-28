import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectionItemRegionSummary } from './inspectionItemRegionSummary.js'

test('shows individual ROI7 glove statuses and hand localization source', () => {
  const result = {
    items: {
      gloves: {
        status: 'UNKNOWN',
        regions: {
          leftHand: { status: 'UNKNOWN' },
          rightHand: { status: 'PASS' },
        },
      },
    },
    handRoiLocalization: {
      poseFallbackRoiIds: ['leftHand'],
      directRoiIds: ['rightHand'],
    },
  }

  assert.equal(
    inspectionItemRegionSummary(result, 'gloves', 'UNKNOWN'),
    '左手套 待複核（Pose 推估框） · 右手套 通過（YOLO 直接定位）',
  )
})

test('keeps an honest aggregate note when a legacy result has no side decisions', () => {
  const result = { items: { gloves: { status: 'UNKNOWN' } }, precisionV4: { rois: {} } }
  assert.equal(
    inspectionItemRegionSummary(result, 'gloves', 'UNKNOWN'),
    '手套整體 待複核 · 無左右側分項判定',
  )
})

test('shows independent shoe statuses without inventing localization details', () => {
  const result = {
    items: { shoes: { status: 'NG' } },
    regions: { leftFoot: { status: 'PASS' }, rightFoot: { status: 'NG' } },
  }
  assert.equal(
    inspectionItemRegionSummary(result, 'shoes', 'NG'),
    '左無塵鞋 通過 · 右無塵鞋 未通過',
  )
})
