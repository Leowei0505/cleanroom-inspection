<template>
  <section class="page-view inspection-view">
    <div class="inspection-layout">
      <section class="camera-panel panel">
        <div class="panel-heading">
          <div>
            <span class="section-kicker">LIVE VIEW</span>
            <h2>拍攝區域</h2>
          </div>
          <span class="camera-state"><i></i>{{ simulationResult ? '測試照片預覽' : '相機尚未啟用' }}</span>
        </div>

        <div class="camera-placeholder" :class="{ 'camera-placeholder--with-image': simulationResult && !imageUnavailable }">
          <img
            v-if="simulationResult?.imagePath && !imageUnavailable"
            class="inspection-preview-image"
            :src="simulationResult.imagePath"
            alt="模擬檢查照片"
            @error="imageUnavailable = true"
          >
          <div v-else class="camera-frame">
            <span class="camera-frame__corner camera-frame__corner--top-left"></span>
            <span class="camera-frame__corner camera-frame__corner--top-right"></span>
            <span class="camera-frame__corner camera-frame__corner--bottom-left"></span>
            <span class="camera-frame__corner camera-frame__corner--bottom-right"></span>
            <div class="camera-glyph">{{ simulationResult ? '▧' : '＋' }}</div>
            <strong>{{ simulationResult ? '尚未放入測試圖片' : '相機 / 拍攝照片區域' }}</strong>
            <small>{{ simulationResult ? '請將照片放在 public/test-images 資料夾' : '目前使用開發測試模式，不會啟用相機' }}</small>
          </div>
        </div>

        <div class="camera-footer">
          <span><b class="tiny-dot"></b>影像僅使用本機測試照片</span>
          <span>{{ simulationResult ? (imageUnavailable ? '測試圖片尚未放入' : '測試照片') : '尚無影像' }}</span>
        </div>
      </section>

      <section class="checklist-panel panel">
        <div class="panel-heading">
          <div>
            <span class="section-kicker">PROTECTIVE EQUIPMENT</span>
            <h2>檢查項目 <span>05</span></h2>
          </div>
          <span class="pending-badge" :class="simulationResult?.passed === false ? 'pending-badge--failed' : simulationResult ? 'pending-badge--passed' : ''">
            {{ simulationResult ? (simulationResult.passed ? '模擬通過' : '模擬未通過') : '待檢查' }}
          </span>
        </div>

        <p class="checklist-hint">選擇測試結果，確認後才會寫入本機資料庫</p>
        <ol class="inspection-list">
          <li v-for="(item, index) in inspectionItems" :key="item" :class="itemResultClass(index)">
            <span class="inspection-item__index">0{{ index + 1 }}</span>
            <span class="inspection-item__name">{{ item }}</span>
            <span class="inspection-item__pending">{{ itemResult(index) }}</span>
            <span class="inspection-item__status-indicator">{{ itemResult(index) === '通過' ? '✓' : itemResult(index) === '未通過' ? '!' : '' }}</span>
          </li>
        </ol>

        <div class="inspection-test-controls" aria-label="開發測試模式">
          <button class="button inspection-test-button" type="button" :disabled="isSaving" @click="simulateInspection(true)">模擬通過</button>
          <button class="button inspection-test-button inspection-test-button--failed" type="button" :disabled="isSaving" @click="simulateInspection(false)">模擬未通過</button>
        </div>

        <p v-if="saveError" class="inspection-save-error" role="alert">{{ saveError }}</p>
        <div v-if="simulationResult" class="checklist-bottom">
          <p>{{ simulationResult.passed ? '五項穿戴檢查皆通過。' : `未通過原因：${simulationResult.ngReason}` }}</p>
          <div class="inspection-result-actions">
            <button class="button inspection-retry-button" type="button" :disabled="isSaving" @click="resetInspection">重新測試</button>
            <button class="button button-primary button-full" type="button" :disabled="isSaving" @click="confirmInspection">
              {{ isSaving ? '儲存中…' : '確認結果' }} <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
        <div v-else class="checklist-bottom">
          <p>這是開發測試模式，尚未啟用相機或 AI 辨識。</p>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup>
import { ref } from 'vue'
import { addInspectionRecord, inspectionItems } from '../services/database'
import '../assets/styles/InspectionView.css'

const simulationResult = ref(null)
const imageUnavailable = ref(false)
const isSaving = ref(false)
const saveError = ref('')

function simulateInspection(passed) {
  imageUnavailable.value = false
  saveError.value = ''
  simulationResult.value = {
    passed,
    operatorNo: passed ? 0 : 1,
    imagePath: passed ? '/test-images/pass_001.jpg' : '/test-images/ng_001.jpg',
    ngReason: passed ? null : '無塵鞋未通過',
    results: { hood: true, mask: true, suit: true, gloves: true, shoes: passed },
  }
}

function itemResult(index) {
  if (!simulationResult.value) return '等待檢查'
  return Object.values(simulationResult.value.results)[index] ? '通過' : '未通過'
}

function itemResultClass(index) {
  if (!simulationResult.value) return ''
  return Object.values(simulationResult.value.results)[index]
    ? 'inspection-item--passed'
    : 'inspection-item--failed'
}

function resetInspection() {
  simulationResult.value = null
  imageUnavailable.value = false
  saveError.value = ''
}

async function confirmInspection() {
  if (!simulationResult.value || isSaving.value) return

  isSaving.value = true
  saveError.value = ''
  try {
    await addInspectionRecord(simulationResult.value)
    resetInspection()
  } catch (error) {
    console.error('儲存檢查紀錄失敗：', error)
    saveError.value = '儲存失敗，請確認本機資料庫後再試一次。'
  } finally {
    isSaving.value = false
  }
}
</script>
