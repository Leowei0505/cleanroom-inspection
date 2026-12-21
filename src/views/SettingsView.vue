<template>
  <section class="page-view settings-view">
    <RouterLink class="back-link" to="/statistics">{{ $tr("← 返回統計總覽") }}</RouterLink>
    <div class="page-heading">
      <div><p class="eyebrow">{{ $tr("DEVICE PREFERENCES") }}</p><h1>{{ $tr("系統設定") }}</h1><p>{{ $tr("管理此裝置的基本設定與分析資料。") }}</p></div>
    </div>

    <section class="settings-card panel display-settings" aria-labelledby="display-title">
      <div class="settings-icon">◐</div>
      <div class="settings-retention__content">
        <h2 id="display-title">{{ $tr("顯示與語言") }}</h2>
        <fieldset class="theme-options">
          <legend>{{ $tr("介面主題") }}</legend>
          <label :class="{ selected: theme === 'dark' }"><input v-model="theme" type="radio" value="dark"> {{ $tr("深色") }}</label>
          <label :class="{ selected: theme === 'light' }"><input v-model="theme" type="radio" value="light"> {{ $tr("白色") }}</label>
        </fieldset>
        <label class="settings-control language-control">
          <span>{{ $tr("介面語言") }}</span>
          <select v-model="language">
            <option value="zh-TW">{{ $tr("繁體中文") }}</option>
            <option value="en">English</option>
            <option value="vi">Tiếng Việt</option>
          </select>
        </label>
      </div>
    </section>

    <section class="settings-card panel settings-retention" aria-labelledby="retention-title">
      <div class="settings-icon">▣</div>
      <div class="settings-retention__content">
        <span class="section-kicker">{{ $tr("PHOTO STORAGE") }}</span>
        <h2 id="retention-title">{{ $tr("照片與歷史紀錄") }}</h2>
        <label class="settings-control">
          <span>{{ $tr("保留期限") }}</span>
          <select v-model.number="retentionDays" @change="saveRetention">
            <option :value="0">{{ $tr("永久保留") }}</option>
            <option :value="30">{{ $tr("30 天") }}</option>
            <option :value="90">{{ $tr("90 天") }}</option>
            <option :value="180">{{ $tr("180 天") }}</option>
          </select>
        </label>
        <label class="settings-toggle">
          <span><strong>{{ $tr("拍照後自動存入平板相簿") }}</strong><small>{{ $tr("只儲存相機拍攝的照片，預設關閉。") }}</small></span>
          <input v-model="autoSaveGallery" type="checkbox" @change="saveGallerySetting">
        </label>
        <p>{{ $tr("到期時會一併刪除歷史紀錄與 App 內照片；相簿副本不受此期限影響。") }}</p>
        <p v-if="retentionStatus" class="settings-feedback" role="status">{{ $tr((retentionStatus)) }}</p>
      </div>
    </section>

    <section class="settings-card panel settings-relay" aria-labelledby="relay-title">
      <div class="settings-icon settings-icon--blue" aria-hidden="true">⌁</div>
      <div class="settings-relay__content">
        <span class="section-kicker">{{ $tr("EXTERNAL DEVICE") }}</span>
        <h2 id="relay-title">{{ $tr("外部設備連線") }}</h2>
        <p>{{ $tr("預留繼電器連線設定。儲存資料不會直接連線或控制設備。") }}</p>

        <fieldset class="relay-mode-options">
          <legend>{{ $tr("連線方式") }}</legend>
          <label :class="{ selected: relaySettings.mode === 'lan' }">
            <input v-model="relaySettings.mode" type="radio" value="lan">
            {{ $tr("區域網路 IP／PORT") }}
          </label>
          <label :class="{ selected: relaySettings.mode === 'bluetooth' }">
            <input v-model="relaySettings.mode" type="radio" value="bluetooth">
            {{ $tr("藍牙") }}
          </label>
        </fieldset>

        <div v-if="relaySettings.mode === 'lan'" class="relay-lan-fields">
          <label class="settings-control">
            <span>{{ $tr("設備 IP 位址") }}</span>
            <input v-model.trim="relaySettings.ipAddress" type="text" inputmode="decimal" autocomplete="off" placeholder="192.168.1.100" :aria-label="$tr('設備 IP 位址')">
          </label>
          <label class="settings-control">
            <span>PORT</span>
            <input v-model.trim="relaySettings.port" type="number" inputmode="numeric" min="1" max="65535" placeholder="例如 5000" :aria-label="$tr('通訊埠 PORT')">
          </label>
        </div>

        <div v-else class="relay-bluetooth-note" role="status">
          <span class="relay-status-dot" aria-hidden="true"></span>
          <div>
            <strong>{{ $tr("藍牙連線功能已預留") }}</strong>
            <p>{{ $tr("待確認控制器的藍牙規格與通訊協定，目前不會搜尋或連接設備。") }}</p>
          </div>
        </div>

        <div class="relay-actions">
          <button class="action-button action-button--primary" type="button" @click="saveRelaySettings">
            {{ $tr("儲存連線設定") }}
          </button>
          <span class="relay-saved-state" role="status">{{ $tr(relayStatus) }}</span>
        </div>
      </div>
    </section>

    <section class="settings-card panel settings-diagnostics" aria-labelledby="diagnostics-title">
      <div class="settings-icon">↗</div>
      <div class="settings-diagnostics__copy">
        <span class="section-kicker">{{ $tr("DIAGNOSTICS") }}</span>
        <h2 id="diagnostics-title">{{ $tr("最近一次 AI 分析報告") }}</h2>
        <p>{{ $tr((reportDescription)) }}</p>
        <p v-if="reportStatus" class="settings-feedback" role="status">{{ $tr((reportStatus)) }}</p>
      </div>
      <button class="action-button action-button--primary" type="button" :disabled="!hasReport || exporting" @click="exportReport">
        {{ $tr((exporting ? '準備檔案中…' : '匯出 JSON')) }}
      </button>
      <button class="action-button action-button--compact" type="button" :disabled="!hasReport" @click="copyReport">{{ $tr("複製 JSON") }}</button>
    </section>

    <details v-if="isDevelopmentBuild" class="settings-card panel settings-developer">
      <summary class="settings-developer__summary" aria-labelledby="developer-title">
      <span class="settings-icon settings-icon--blue">⌁</span>
      <div class="settings-developer__heading">
        <div class="settings-developer__body">
          <span class="section-kicker">{{ $tr("DEVELOPER TOOLS") }}</span>
          <h2 id="developer-title">{{ $tr("開發工具") }}</h2>
          <p>{{ $tr("查看目前正式使用的 PPE 判定方法。") }}</p>
        </div>
      </div>
      <span class="settings-developer__chevron" aria-hidden="true">⌄</span>
      </summary>
      <div class="settings-developer__content">
        <div class="settings-method-list" :aria-label="$tr(&quot;正式 PPE 判定方法&quot;)">
          <div v-for="method in activeDecisionMethods" :key="method.id">
            <span>{{ $tr((method.label)) }}</span>
            <strong>{{ $tr((method.value)) }}</strong>
          </div>
        </div>
      </div>
    </details>

    <div class="settings-card panel">
      <div class="settings-icon settings-icon--blue">⌁</div><div><span class="section-kicker">{{ $tr("ABOUT") }}</span><h2>{{ $tr("關於系統") }}</h2><p>{{ $tr("無塵衣穿戴檢查系統 · v0.1.0") }}</p></div><span class="version-label">v0.1.0</span>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { getLatestDiagnosticReport, exportLatestDiagnosticReport, copyLatestDiagnosticReport } from '../services/diagnostics/diagnosticReportService'
import { cleanupExpiredInspections } from '../services/database'
import { configureGalleryAutoSave, configureHistoryRetention, getHistoryRetentionDays, shouldAutoSaveCapturedPhoto } from '../services/historyRetentionService'
import '../assets/styles/SettingsView.css'
import { theme, language } from '../services/displayPreferences.js'
import { getRelayConnectionSettings, saveRelayConnectionSettings as persistRelayConnectionSettings } from '../services/relayConnectionSettings.js'

const isDevelopmentBuild = import.meta.env.DEV || import.meta.env.VITE_ENABLE_HAND_VALIDATION === 'true'
const latestReport = ref(null)
const exporting = ref(false)
const reportStatus = ref('')
const retentionDays = ref(0)
const autoSaveGallery = ref(false)
const retentionStatus = ref('')
const relaySettings = reactive(getRelayConnectionSettings())
const relayStatus = ref('連線設定尚未儲存。')
const activeDecisionMethods = [
  { id: 'hood', label: '頭套判定方法', value: 'MobileNet 特徵 + KNN（headwear-knn-v9）' },
  { id: 'mask', label: '口罩判定方法', value: 'MobileNet 嘴部覆蓋分類 v1（鼻子露出可接受）' },
  { id: 'garment', label: '無塵衣判定方法', value: 'ResNet18 ROI 分類 v2' },
  { id: 'gloves', label: '手套判定方法', value: 'MobileNet 手部原型分類 v10' },
  { id: 'shoes', label: '無塵鞋判定方法', value: 'Pose 腳部 ROI + ResNet18 v6' },
]
const hasReport = computed(() => Boolean(latestReport.value))
const reportDescription = computed(() => latestReport.value
  ? `${latestReport.value.generatedAt || '最近一次分析'} · ${latestReport.value.system?.platform || 'unknown'} · 不包含原始照片`
  : '尚無可匯出的分析報告。完成照片分析後，診斷資料會暫存在本次 App 執行期間。')

onMounted(async () => {
  latestReport.value = getLatestDiagnosticReport()
  retentionDays.value = getHistoryRetentionDays()
  autoSaveGallery.value = shouldAutoSaveCapturedPhoto()
  try {
    await configureHistoryRetention(retentionDays.value)
    await cleanupExpiredInspections()
  } catch (error) {
    retentionStatus.value = `排程設定失敗：${error?.message || '請重新開啟 App 後再試。'}`
  }
})

async function saveRetention() {
  retentionStatus.value = ''
  try {
    await configureHistoryRetention(retentionDays.value)
    const removed = await cleanupExpiredInspections()
    retentionStatus.value = retentionDays.value
      ? removed ? `已更新；已清除 ${removed} 筆到期紀錄。` : '已更新；到期紀錄會每日自動清除。'
      : '已設定為永久保留。'
  } catch (error) {
    retentionStatus.value = `設定失敗：${error?.message || '請稍後再試。'}`
  }
}

function saveGallerySetting() {
  configureGalleryAutoSave(autoSaveGallery.value)
  retentionStatus.value = autoSaveGallery.value ? '拍攝照片會在確認檢查結果時一併存入相簿。' : '相簿自動儲存已關閉。'
}

function saveRelaySettings() {
  const result = persistRelayConnectionSettings(relaySettings)
  relayStatus.value = result.ok
    ? relaySettings.mode === 'bluetooth'
      ? '已儲存藍牙模式；設備尚未連線。'
      : relaySettings.ipAddress && relaySettings.port
        ? '連線資料已儲存在此裝置，尚未連接繼電器。'
        : '已儲存區網模式，請補上 IP 與 PORT 後再設定。'
    : result.error
}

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
