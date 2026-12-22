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

test('stage-one review labels and paired ROI notes are translated', () => {
  assert.equal(translateText('待複核', 'en'), 'Needs review')
  assert.equal(translateText('待複核', 'vi'), 'Cần xem lại')
  assert.equal(translateText('左右手各一框', 'en'), 'One box per hand')
  assert.equal(translateText('左右腳各一框', 'vi'), 'Mỗi chân một khung')
  assert.equal(translateText('部分項目需要人工複核', 'en'), 'Some items need manual review')
  assert.equal(translateText('1 項待複核', 'en'), '1 item needs review')
  assert.equal(translateText('2 項待複核', 'vi'), '2 mục cần xem lại')
})

test('debug hand ROI source labels are translated in English and Vietnamese', () => {
  assert.equal(translateText('ROI 來源', 'en'), 'ROI source')
  assert.equal(translateText('YOLO11n 直接定位', 'en'), 'Located directly by YOLO11n')
  assert.equal(translateText('Pose 備援', 'vi'), 'Dự phòng Pose')
  assert.equal(translateText('來源未記錄', 'en'), 'Source not recorded')
})
