import test from 'node:test'
import assert from 'node:assert/strict'
import { translateText } from '../src/services/translations.js'

test('display translations preserve original values in Traditional Chinese', () => {
  assert.equal(translateText('統計總覽', 'zh-TW'), '統計總覽')
  assert.equal(translateText(128, 'en'), 128)
})

test('main navigation, settings and captions support English and Vietnamese', () => {
  assert.equal(translateText('穿戴檢查', 'en'), 'PPE inspection')
  assert.equal(translateText('歷史紀錄', 'vi'), 'Lịch sử')
  assert.equal(translateText('介面主題', 'vi'), 'Giao diện')
  assert.equal(translateText('STATISTICS OVERVIEW', 'vi'), 'TỔNG QUAN THỐNG KÊ')
  assert.equal(translateText('照片顯示比例', 'en'), 'Photo / result balance')
  assert.equal(translateText('照片', 'vi'), 'Ảnh')
})

test('dynamic inspection reasons are translated for display', () => {
  assert.equal(translateText('口罩需要人工確認', 'en'), 'Mask needs manual review')
  assert.equal(translateText('手套未符合規範', 'vi'), 'Găng tay không đạt yêu cầu')
  assert.equal(translateText('相機已啟用 · 前鏡頭', 'en'), 'Camera active · Front camera')
})
