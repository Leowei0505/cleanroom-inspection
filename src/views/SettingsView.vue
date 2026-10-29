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

    <section class="settings-card panel settings-demo-thresholds" aria-labelledby="demo-thresholds-title">
      <div class="settings-icon settings-icon--blue">AI</div>
      <div class="settings-demo-thresholds__content">
        <span class="section-kicker">AI DEMO MODE</span>
        <h2 id="demo-thresholds-title">各 ROI 展示門檻</h2>
          <p>目前判定功能仍在測試階段，辨識準確率尚未完成驗證。</p>
        <div class="settings-demo-thresholds__grid">
          <label v-for="config in Object.values(demoThresholds).filter(({ roiId }) => roiId !== 'mask')" :key="config.roiId">
            <span>{{ config.label }} <small>{{ config.roiId }}</small></span>
            <input type="number" min="0" max="1" step="0.01" :value="config.threshold" :aria-label="`${config.label} Demo 相似度門檻`" @change="updateDemoThreshold(config.roiId, $event)">
            <small>{{ config.calibrationStatus }} · max cosine</small>
          </label>
        </div>
        <p>口罩鼻部遮覆使用 v2 分類模型內建門檻，不使用相似度展示門檻。</p>
        <p v-if="thresholdStatus" class="settings-feedback" role="status">{{ thresholdStatus }}</p>
        <button class="action-button action-button--compact" type="button" @click="resetDemoThresholdConfig">還原展示預設值</button>
      </div>
    </section>

    <details v-if="isDevelopmentBuild" class="settings-card panel settings-developer">
      <summary class="settings-developer__summary" aria-labelledby="developer-title">
      <span class="settings-icon settings-icon--blue">⌁</span>
      <div class="settings-developer__heading">
        <div class="settings-developer__body">
          <span class="section-kicker">DEVELOPER TOOLS</span>
          <h2 id="developer-title">開發工具</h2>
          <p>調試、手動測試、研究驗證。</p>
        </div>
      </div>
      <span class="settings-developer__chevron" aria-hidden="true">⌄</span>
      </summary>
      <div class="settings-developer__content">
        <p>調試顯示與手動測試只在此區使用，不會當成正式 AI 判定或寫入歷史。</p>

        <div class="settings-foot-classifier">
          <h3>無塵鞋判定方法</h3>
          <label>
            <span>鞋類分類器</span>
            <select v-model="footDecisionMethod" @change="saveFootClassifierMethod">
              <option value="cosine">原本 MobileNet Cosine</option>
              <option value="logistic_experiment">線性分類器（實驗）</option>
              <option value="logistic_v2_experiment">線性分類器 v2（實驗，未校正）</option>
              <option value="hybrid_experiment">鞋類混合分析（實驗，PASS／NG／REVIEW）</option>
              <option value="teacher_yolo_experiment">老師 YOLO 鞋類實驗</option>
              <option value="cleanroom_yolo_experiment">無塵鞋 YOLO 微調實驗 v2</option>
              <option value="cleanroom_yolo_v3_experiment">指定鞋型 YOLO 微調 v3（實驗）</option>
              <option value="pose_roi_classifier">Pose 腳部 ROI 直接分類（ResNet18）</option>
            </select>
          </label>
          <p v-if="footDecisionMethod === 'teacher_yolo_experiment'">老師 YOLO 只回報鞋類偵測，safety_shoe 不代表符合原廠無塵鞋標準，因此鞋類結果保留無法判定。</p>
          <p v-else-if="footDecisionMethod === 'cleanroom_yolo_experiment'">微調模型只偵測訓練資料中的鞋型，偵測不代表合格；所有結果保留 REVIEW／無法判定，模型尚無獨立 PASS 來源驗證。</p>
          <p v-else-if="footDecisionMethod === 'cleanroom_yolo_v3_experiment'">v3 實驗規則：有效 ROI 偵測到目標鞋型為候選 PASS，未偵測到為候選 NG，ROI／模型不足則無法判定。未經獨立來源驗證，不可作門禁放行依據。</p>
          <p v-else-if="footDecisionMethod === 'pose_roi_classifier'">直接分析 Pose 左右腳 ROI：信心 ≥ 0.99 判 PASS；其餘、ROI 不足或模型失敗一律列 NG。</p>
          <p v-else>實驗方法只影響左右鞋；人體前景比例、白色比例與 Cosine 證據一致時輸出 PASS 或 NG，品質不足或證據衝突時保留無法判定。此規則尚未校正。</p>
          <p v-if="footMethodStatus" class="settings-feedback" role="status">{{ footMethodStatus }}</p>
        </div>

        <div class="settings-foot-classifier">
          <h3>人物定位與 PPE 融合</h3>
          <label>
            <span>YOLO＋Pose 實驗模式</span>
            <input v-model="yoloPoseExperimentEnabled" type="checkbox" @change="saveYoloPoseExperiment">
          </label>
          <p>啟用後即時顯示人物框與站位提示，拍照結果使用 YOLO 與 Pose 位置佐證。無法配對或證據衝突會標示 REVIEW；保存紀錄會標記實驗模式。此功能不代表 PPE 穿戴合格。</p>
          <p v-if="yoloPoseStatus" class="settings-feedback" role="status">{{ yoloPoseStatus }}</p>
        </div>

        <div class="settings-toggle-list">
          <label><span>顯示人體骨架</span><input v-model="showPoseDebug" type="checkbox"></label>
          <label><span>顯示 ROI 標籤與調試框</span><input v-model="showRoiDebug" type="checkbox"></label>
        </div>

        <div class="settings-manual-test">
          <h3>Rule Engine 手動模擬</h3>
          <p>結果預覽與正式檢查流程隔離。</p>
          <div class="settings-manual-test__fields">
            <label v-for="region in manualRegions" :key="region.id">
              {{ region.label }}
              <select v-model="manualStatuses[region.id]">
                <option value="UNKNOWN">無法判定</option><option value="PASS">通過</option><option value="NG">未通過</option>
              </select>
            </label>
          </div>
          <button class="action-button action-button--compact" type="button" @click="runManualSimulation">預覽模擬結果</button>
          <p v-if="simulationResult" class="settings-simulation-result" role="status">
            手動模擬（非 AI）：整體 {{ statusLabel(simulationResult.overallStatus) }}；
            {{ inspectionItems.map((label, index) => `${label} ${statusLabel(Object.values(simulationResult.items)[index]?.status)}`).join(' · ') }}
          </p>
        </div>

        <details class="settings-research" @toggle="researchOpen = $event.target.open">
          <summary>AI 研究與驗證工具</summary>
          <ReferenceRoiComparison v-if="researchOpen" @comparison-report="handleComparisonReport" @validation-report="handleValidationReport" />
        </details>
      </div>
    </details>

    <div class="settings-card panel">
      <div class="settings-icon settings-icon--blue">⌁</div><div><span class="section-kicker">ABOUT</span><h2>關於系統</h2><p>無塵衣穿戴檢查系統 · v0.1.0</p></div><span class="version-label">v0.1.0</span>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import ReferenceRoiComparison from '../components/inspection/ReferenceRoiComparison.vue'
import { createManualInspectionSimulation, MANUAL_SIMULATION_STATUSES } from '../services/ai/inspectionDecisionService'
import { getLatestDiagnosticReport, exportLatestDiagnosticReport, copyLatestDiagnosticReport, recordDiagnosticFeatureAnalysis, recordDiagnosticValidation } from '../services/diagnostics/diagnosticReportService'
import { getDemoThresholdConfig, saveDemoThreshold, resetDemoThresholds } from '../config/demoThresholds'
import { FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT, FOOT_DECISION_METHOD_COSINE, FOOT_DECISION_METHOD_HYBRID_EXPERIMENT, FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT, FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER, FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, getFootDecisionMethod, saveFootDecisionMethod } from '../config/footDecisionMethod.js'
import { isYoloPoseExperimentEnabled, saveYoloPoseExperimentEnabled } from '../config/yoloPoseExperiment.js'
import { inspectionItems } from '../services/database'
import '../assets/styles/SettingsView.css'

const isDevelopmentBuild = import.meta.env.DEV || import.meta.env.VITE_ENABLE_HAND_VALIDATION === 'true'
const manualRegions = [
  { id: 'hood', label: '無塵帽' }, { id: 'mask', label: '口罩' }, { id: 'fullSuit', label: '連身衣' }, { id: 'zipper', label: '拉鍊' },
  { id: 'leftHand', label: '左手套' }, { id: 'rightHand', label: '右手套' }, { id: 'leftFoot', label: '左無塵鞋' }, { id: 'rightFoot', label: '右無塵鞋' },
]
const showPoseDebug = ref(localStorage.getItem('cleanroom.debug.showPose') === 'true')
const showRoiDebug = ref(localStorage.getItem('cleanroom.debug.showRoi') === 'true')
const manualStatuses = ref({ ...MANUAL_SIMULATION_STATUSES })
const simulationResult = ref(null)
const latestReport = ref(null)
const exporting = ref(false)
const reportStatus = ref('')
const demoThresholds = ref(getDemoThresholdConfig())
const thresholdStatus = ref('')
const footDecisionMethod = ref(getFootDecisionMethod())
const footMethodStatus = ref('')
const yoloPoseExperimentEnabled = ref(isYoloPoseExperimentEnabled())
const yoloPoseStatus = ref('')
const researchOpen = ref(false)
const hasReport = computed(() => Boolean(latestReport.value))
const reportDescription = computed(() => latestReport.value
  ? `${latestReport.value.generatedAt || '最近一次分析'} · ${latestReport.value.system?.platform || 'unknown'} · 不包含原始照片`
  : '尚無可匯出的分析報告。完成照片分析後，診斷資料會暫存在本次 App 執行期間。')

watch(showPoseDebug, (enabled) => localStorage.setItem('cleanroom.debug.showPose', String(enabled)))
watch(showRoiDebug, (enabled) => localStorage.setItem('cleanroom.debug.showRoi', String(enabled)))
onMounted(() => { latestReport.value = getLatestDiagnosticReport() })

function statusLabel(status) { return status === 'PASS' ? '通過' : status === 'NG' ? '未通過' : '無法判定' }
function runManualSimulation() { simulationResult.value = createManualInspectionSimulation(manualStatuses.value) }
function updateDemoThreshold(regionId, event) {
  try {
    demoThresholds.value = saveDemoThreshold(regionId, event.target.value)
    thresholdStatus.value = '展示門檻已保存在本機設定。'
  } catch (error) {
    event.target.value = demoThresholds.value[regionId]?.threshold ?? ''
    thresholdStatus.value = error.message || '門檻設定無效。'
  }
}
function resetDemoThresholdConfig() {
  demoThresholds.value = resetDemoThresholds()
  thresholdStatus.value = '已還原各 ROI 的未校正展示預設值。'
}
function saveFootClassifierMethod() {
  try {
    saveFootDecisionMethod(footDecisionMethod.value)
    footMethodStatus.value = footDecisionMethod.value === FOOT_DECISION_METHOD_COSINE
      ? '已使用原本的 Cosine 鞋類判定。'
      : footDecisionMethod.value === FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT
        ? '已使用老師 YOLO 鞋類實驗；偵測結果僅供比較，不會判定為合格。'
      : footDecisionMethod.value === FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT
        ? '已使用微調鞋型 YOLO 實驗；偵測結果只供分析，仍保留無法判定。'
      : footDecisionMethod.value === FOOT_DECISION_METHOD_CLEANROOM_YOLO_V3_EXPERIMENT
        ? '已使用指定鞋型 v3 實驗；候選 PASS／NG 僅供研究，未驗證前不作通行依據。'
      : footDecisionMethod.value === FOOT_DECISION_METHOD_POSE_ROI_CLASSIFIER
        ? '已使用 Pose 腳部 ROI 直接分類；信心未達 0.99 一律列為 NG。'
      : footDecisionMethod.value === FOOT_DECISION_METHOD_HYBRID_EXPERIMENT
        ? '已切換至鞋類混合實驗；一致證據輸出 PASS／NG，證據不足時輸出 REVIEW（無法判定）。'
        : footDecisionMethod.value === FOOT_DECISION_METHOD_LOGISTIC_V2_EXPERIMENT
          ? '已切換至 v2 實驗分類器；權重未校正，請勿作為正式判定依據。'
          : '已切換至實驗性線性分類器。'
  } catch (error) {
    footDecisionMethod.value = getFootDecisionMethod()
    footMethodStatus.value = error.message || '無法保存鞋類判定方法。'
  }
}
function saveYoloPoseExperiment() {
  yoloPoseExperimentEnabled.value = saveYoloPoseExperimentEnabled(yoloPoseExperimentEnabled.value)
  yoloPoseStatus.value = yoloPoseExperimentEnabled.value ? '已啟用 YOLO＋Pose 實驗模式。' : '已關閉 YOLO＋Pose 實驗模式。'
}
function handleValidationReport(report) {
  recordDiagnosticValidation(report)
  latestReport.value = getLatestDiagnosticReport()
}
function handleComparisonReport(report) {
  recordDiagnosticFeatureAnalysis(report)
  latestReport.value = getLatestDiagnosticReport()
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
