<template>
  <section class="page-view settings-view">
    <RouterLink v-if="!embedded" class="back-link" to="/statistics">{{ $tr("← 返回統計總覽") }}</RouterLink>
    <div v-if="!embedded" class="page-heading">
      <div><p class="eyebrow">{{ $tr("DEVICE PREFERENCES") }}</p><h1>{{ $tr("系統設定") }}</h1><p>{{ $tr("管理此裝置的基本設定與分析資料。") }}</p></div>
    </div>

    <section class="settings-card panel display-settings" aria-labelledby="display-title">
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

        <div class="settings-export">
          <div>
            <h3>{{ $tr("檢查照片與分析資料") }}</h3>
            <p>{{ $tr("匯出本機保留的檢查照片、每筆判定 JSON 與辨識耗時 JSON，整理成 ZIP。") }}</p>
          </div>
          <button class="action-button action-button--primary" type="button" :disabled="isExporting" @click="exportInspectionData">
            {{ $tr((isExporting ? '正在整理檢查資料…' : '匯出檢查資料')) }}
          </button>
          <p v-if="exportState === 'empty'" class="settings-feedback" role="status">{{ $tr("目前沒有可匯出的檢查紀錄。") }}</p>
          <p v-else-if="exportState === 'error'" class="settings-export__error" role="alert">{{ $tr("匯出失敗，請確認儲存空間後再試。") }}</p>
          <p v-else-if="exportSummary" class="settings-feedback" role="status">
            {{ $tr((exportSummary.status === 'shared' ? '已準備匯出資料' : '檢查資料已下載')) }}
            · {{ $tr("紀錄") }} {{ $tr((exportSummary.recordCount)) }} {{ $tr("筆") }}
            · {{ $tr("照片") }} {{ $tr((exportSummary.photoCount)) }} {{ $tr("張") }}
            <template v-if="exportSummary.missingPhotoCount">· {{ $tr("未附照片") }} {{ $tr((exportSummary.missingPhotoCount)) }} {{ $tr("筆") }}</template>
          </p>
        </div>
      </div>
    </section>

    <section class="settings-card panel settings-relay" aria-labelledby="relay-title">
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

    <details v-if="isDevelopmentBuild" class="settings-card panel settings-developer">
      <summary class="settings-developer__summary" aria-labelledby="developer-title">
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
      <div><span class="section-kicker">{{ $tr("ABOUT") }}</span><h2>{{ $tr("關於系統") }}</h2><p>{{ $tr("無塵衣穿戴檢查系統 · v0.1.0") }}</p></div><span class="version-label">v0.1.0</span>
    </div>
  </section>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue'
import { cleanupExpiredInspections, getAllInspections } from '../services/database'
import { configureGalleryAutoSave, configureHistoryRetention, getHistoryRetentionDays, shouldAutoSaveCapturedPhoto } from '../services/historyRetentionService'
import { exportInspectionArchive } from '../services/inspectionExportService.js'
import '../assets/styles/SettingsView.css'
import { theme, language } from '../services/displayPreferences.js'
import { getRelayConnectionSettings, saveRelayConnectionSettings as persistRelayConnectionSettings } from '../services/relayConnectionSettings.js'

defineProps({ embedded: { type: Boolean, default: false } })

const isDevelopmentBuild = import.meta.env.DEV || import.meta.env.VITE_ENABLE_HAND_VALIDATION === 'true'
const retentionDays = ref(0)
const autoSaveGallery = ref(false)
const retentionStatus = ref('')
const isExporting = ref(false)
const exportState = ref('')
const exportSummary = ref(null)
const relaySettings = reactive(getRelayConnectionSettings())
const relayStatus = ref('連線設定尚未儲存。')
const activeDecisionMethods = [
  { id: 'hood', label: '頭套判定方法', value: 'MobileNet 特徵 + KNN（headwear-knn-v9）' },
  { id: 'mask', label: '口罩判定方法', value: 'MobileNet 嘴部覆蓋分類 v1（鼻子露出可接受）' },
  { id: 'garment', label: '無塵衣判定方法', value: 'ResNet18 ROI 分類 v2' },
  { id: 'gloves', label: '手套判定方法', value: 'MobileNet 手部原型分類 v10' },
  { id: 'shoes', label: '無塵鞋判定方法', value: 'Pose 腳部 ROI + ResNet18 v6' },
]
onMounted(async () => {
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

async function exportInspectionData() {
  if (isExporting.value) return
  isExporting.value = true
  exportState.value = ''
  exportSummary.value = null
  try {
    const result = await exportInspectionArchive({ records: await getAllInspections() })
    if (result.status === 'empty') {
      exportState.value = 'empty'
    } else {
      exportSummary.value = result
    }
  } catch (error) {
    console.error('匯出檢查資料失敗：', error)
    exportState.value = 'error'
  } finally {
    isExporting.value = false
  }
}

</script>
