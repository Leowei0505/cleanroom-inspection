<template>
  <section class="page-view settings-view">
    <div class="page-heading">
      <div><p class="eyebrow">DEVICE PREFERENCES</p><h1>系統設定</h1><p>管理此裝置的基本設定與分析資料。</p></div>
    </div>

    <section class="settings-card panel settings-diagnostics" aria-labelledby="diagnostics-title">
      <div class="settings-icon">↗</div>
      <div class="settings-diagnostics__copy">
        <span class="section-kicker">DIAGNOSTICS</span>
        <h2 id="diagnostics-title">最近一次 AI 分析報告</h2>
        <p>{{ reportDescription }}</p>
        <p v-if="reportStatus" class="settings-feedback" role="status">{{ reportStatus }}</p>
      </div>
      <button class="action-button action-button--primary" type="button" :disabled="!hasReport || exporting" @click="exportReport">
        {{ exporting ? '準備檔案中…' : '匯出 JSON' }}
      </button>
      <button class="action-button action-button--compact" type="button" :disabled="!hasReport" @click="copyReport">複製 JSON</button>
    </section>

    <details v-if="isDevelopmentBuild" class="settings-card panel settings-developer">
      <summary class="settings-developer__summary" aria-labelledby="developer-title">
      <span class="settings-icon settings-icon--blue">⌁</span>
      <div class="settings-developer__heading">
        <div class="settings-developer__body">
          <span class="section-kicker">DEVELOPER TOOLS</span>
          <h2 id="developer-title">開發工具</h2>
          <p>查看目前正式使用的 PPE 判定方法。</p>
        </div>
      </div>
      <span class="settings-developer__chevron" aria-hidden="true">⌄</span>
      </summary>
      <div class="settings-developer__content">
        <div class="settings-method-list" aria-label="正式 PPE 判定方法">
          <div v-for="method in activeDecisionMethods" :key="method.id">
            <span>{{ method.label }}</span>
            <strong>{{ method.value }}</strong>
          </div>
        </div>
      </div>
    </details>

    <div class="settings-card panel">
      <div class="settings-icon settings-icon--blue">⌁</div><div><span class="section-kicker">ABOUT</span><h2>關於系統</h2><p>無塵衣穿戴檢查系統 · v0.1.0</p></div><span class="version-label">v0.1.0</span>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { getLatestDiagnosticReport, exportLatestDiagnosticReport, copyLatestDiagnosticReport } from '../services/diagnostics/diagnosticReportService'
import '../assets/styles/SettingsView.css'

const isDevelopmentBuild = import.meta.env.DEV || import.meta.env.VITE_ENABLE_HAND_VALIDATION === 'true'
const latestReport = ref(null)
const exporting = ref(false)
const reportStatus = ref('')
const activeDecisionMethods = [
  { id: 'hood', label: '頭套判定方法', value: 'MobileNet 特徵 + KNN（headwear-knn-v1）' },
  { id: 'mask', label: '口罩判定方法', value: 'MobileNet 嘴部覆蓋分類 v1（鼻子露出可接受）' },
  { id: 'garment', label: '無塵衣判定方法', value: 'ResNet18 ROI 分類 v2' },
  { id: 'gloves', label: '手套判定方法', value: 'MobileNet 手部原型分類 v10' },
  { id: 'shoes', label: '無塵鞋判定方法', value: 'Pose 腳部 ROI + ResNet18 v5' },
]
const hasReport = computed(() => Boolean(latestReport.value))
const reportDescription = computed(() => latestReport.value
  ? `${latestReport.value.generatedAt || '最近一次分析'} · ${latestReport.value.system?.platform || 'unknown'} · 不包含原始照片`
  : '尚無可匯出的分析報告。完成照片分析後，診斷資料會暫存在本次 App 執行期間。')

onMounted(() => { latestReport.value = getLatestDiagnosticReport() })

async function exportReport() {
  exporting.value = true
  reportStatus.value = ''
  try {
    const result = await exportLatestDiagnosticReport()
    if (result.status === 'empty') reportStatus.value = '尚無可匯出的分析報告。'
    else {
      reportStatus.value = result.status === 'shared' ? `已開啟分享面板：${result.filename}` : `已下載：${result.filename}`
      latestReport.value = getLatestDiagnosticReport()
    }
  } catch (error) {
    reportStatus.value = /cancel/i.test(error?.message || '')
      ? '已取消分享；報告仍可再次匯出。'
      : `匯出失敗：${error?.message || '請稍後重試。'}`
  } finally {
    exporting.value = false
  }
}
async function copyReport() {
  reportStatus.value = ''
  try {
    const result = await copyLatestDiagnosticReport()
    reportStatus.value = result.status === 'copied' ? '診斷 JSON 已複製。' : '尚無可複製的分析報告。'
  } catch (error) {
    reportStatus.value = error?.message || '複製診斷 JSON 失敗。'
  }
}
</script>
