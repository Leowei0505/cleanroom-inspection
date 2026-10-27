<template>
  <section class="inspection-view">
    <div class="inspection-workspace">
      <section class="camera-section" aria-labelledby="camera-section-title">
        <div class="panel-heading">
          <h2 id="camera-section-title">拍攝區域</h2>
          <span class="camera-state" :class="{ 'camera-state--active': cameraStream }" role="status">
            <i aria-hidden="true"></i>{{ cameraStatus }}
          </span>
        </div>

        <div ref="cameraStage" class="camera-stage" :class="{
          'camera-stage--active': (displayedImage && !imageUnavailable) || cameraStream,
          'camera-stage--live': cameraStream,
          'camera-stage--photo': !cameraStream && selectedImage && !imageUnavailable,
          'camera-stage--portrait': !cameraStream && isPortraitPhoto,
          'camera-stage--roi-selected': Boolean(selectedRoi),
        }">
          <video
            v-show="cameraStream"
            ref="cameraVideo"
            class="inspection-camera-video"
            :class="{ 'inspection-camera-video--mirrored': currentFacingMode === 'user' }"
            autoplay
            muted
            playsinline
            aria-label="即時相機畫面"
          ></video>
          <div
            v-if="cameraStream"
            ref="cameraGuide"
            class="camera-guide camera-guide--live"
            aria-hidden="true"
          >
            <span class="camera-guide__corner camera-guide__corner--top-left"></span>
            <span class="camera-guide__corner camera-guide__corner--top-right"></span>
            <span class="camera-guide__corner camera-guide__corner--bottom-left"></span>
            <span class="camera-guide__corner camera-guide__corner--bottom-right"></span>
            <span class="camera-guide-caption">{{ yoloPoseExperimentEnabled ? '固定站位框' : '請將全身置於框線範圍內' }}</span>
          </div>
          <DetectionOverlay
            v-if="cameraStream && yoloPoseExperimentEnabled"
            :source-width="cameraVideo?.videoWidth || 1"
            :source-height="cameraVideo?.videoHeight || 1"
            :position="livePositioning"
            :pose="livePoseResult"
            :roi-set="livePositioning.roiSet"
            :mirrored="currentFacingMode === 'user'"
          />
          <div
          v-if="!cameraStream && displayedImage && !imageUnavailable && selectedImage?.width && selectedImage?.height"
            class="inspection-image-stage"
          >
            <img
              class="inspection-preview-image"
              :src="displayedImage"
              alt="穿戴檢查照片預覽"
              @error="imageUnavailable = true"
            >
            <RoiOverlay
              v-if="overlayViewMode === 'parts' && analysisOverlayRois.length"
              :rois="calibrationAnalysisOverlayRois"
              :image-width="selectedImage.width"
              :image-height="selectedImage.height"
              :show-labels="false"
              :selected-roi-id="selectedRoiId"
              :interactive="overlayViewMode === 'parts'"
              layer="analysis"
              @select="selectRoi"
              @clear="clearRoiSelection"
            />
            <PoseOverlay
              v-if="overlayViewMode === 'skeleton' && poseResult?.landmarks"
              :landmarks="poseResult.landmarks"
              :raw-landmarks="poseResult.rawLandmarks"
              :visibility-threshold="POSE_CONFIG.visibilityThreshold"
            />
            <DetectionOverlay
              v-if="(yoloPoseExperimentEnabled && spatialComparison) || (overlayViewMode !== 'skeleton' && calibrationOverlayRois.length)"
              :source-width="selectedImage.width"
              :source-height="selectedImage.height"
              :pose="poseResult"
              :detections="inspectionResult?.yoloPoseFusion?.detections || []"
              :associations="inspectionResult?.yoloPoseFusion?.associations || []"
              :comparison="spatialComparison"
              :layers="spatialOverlayLayers"
              :baseline-rois="calibrationBaselineRois"
              :manual-targets="calibrationTargetBoxes"
              :calibration-rois="calibrationOverlayRois"
            />
          </div>
          <p v-if="cameraStream && yoloPoseExperimentEnabled" class="camera-position-status" :class="`camera-position-status--${livePositioning.status}`" role="status" aria-live="polite">
            {{ livePositioning.message }}<small v-if="livePositioning.stableFrameCount"> · 穩定 {{ livePositioning.stableFrameCount }}/{{ positioningConfig.stableFramesRequired }} 幀</small>
          </p>
          <img
            v-if="!cameraStream && displayedImage && !imageUnavailable && !(selectedImage?.width && selectedImage?.height)"
            class="inspection-preview-image"
            :src="displayedImage"
            alt="穿戴檢查照片預覽"
            @error="imageUnavailable = true"
          >
          <div v-if="!cameraStream && (!displayedImage || imageUnavailable)" class="camera-empty-state">
            <div class="camera-guide" aria-hidden="true">
              <span class="camera-guide__corner camera-guide__corner--top-left"></span>
              <span class="camera-guide__corner camera-guide__corner--top-right"></span>
              <span class="camera-guide__corner camera-guide__corner--bottom-left"></span>
              <span class="camera-guide__corner camera-guide__corner--bottom-right"></span>
            </div>
            <button class="camera-glyph" type="button" aria-label="啟用相機" :disabled="inspectionState === 'analyzing' || cameraStarting" @click="startCamera">＋</button>
            <strong>{{ cameraMessage ? '無法啟用即時相機' : imageUnavailable ? '測試圖片尚未放入' : '相機 / 拍攝照片區域' }}</strong>
            <small>{{ cameraMessage || (imageUnavailable ? '請確認 public/test-images 測試照片' : '請將全身置於框線範圍內') }}</small>
          </div>
          <div v-if="cameraStream" class="camera-live-controls">
            <button class="camera-control-button" type="button" aria-label="切換前後鏡頭" :disabled="cameraSwitching" @click="handleSwitchCamera">
              {{ cameraSwitching ? '…' : '↻' }}
            </button>
            <button class="camera-control-button" type="button" aria-label="關閉相機" :disabled="cameraSwitching" @click="stopCamera">×</button>
          </div>
          <p v-if="cameraMessage && cameraStream" class="camera-notice" role="alert">{{ cameraMessage }}</p>
          <div v-if="!cameraStream && displayedImage && !imageUnavailable" class="camera-overlay" aria-hidden="true"></div>
        </div>
        <div v-if="isDevelopmentBuild && selectedImage && !cameraStream" class="inspection-overlay-controls" role="group" aria-label="開發影像檢視模式">
          <button
            v-for="mode in overlayViewModes"
            :key="mode.id"
            class="inspection-overlay-mode-button"
            :class="{ 'inspection-overlay-mode-button--active': overlayViewMode === mode.id }"
            type="button"
            :aria-pressed="overlayViewMode === mode.id"
            @click="overlayViewMode = mode.id"
          >{{ mode.label }}</button>
          <label v-if="overlayViewMode === 'parts'" class="inspection-overlay-toggle">
            <input v-model="showOtherRoiLines" type="checkbox">
            顯示其他 ROI 線（共四種）
          </label>
          <small v-if="shoeRoiModeDescription" class="inspection-shoe-roi-mode" :title="shoeRoiModeDetails">
            {{ shoeRoiModeDescription }}
          </small>
          <div v-if="overlayViewMode === 'parts' && calibrationOverlayRois.length" class="inspection-roi-legend" aria-label="ROI 顏色圖例">
            <span v-if="showOtherRoiLines"><i class="inspection-roi-legend__target"></i>紅色：人工目標（限已標註原圖）</span>
            <span v-if="showOtherRoiLines"><i class="inspection-roi-legend__baseline"></i>黃色虛線：校正前候選</span>
            <span v-if="showOtherRoiLines"><i class="inspection-roi-legend__calibrated"></i>青色實線：校正後候選</span>
            <span><i class="inspection-roi-legend__analysis"></i>紫色虛線：實際 Analysis ROI</span>
          </div>
        </div>
        <section v-if="selectedRoi" class="roi-info-panel" aria-live="polite" aria-label="ROI 區域資訊">
          <div class="roi-info-panel__heading">
            <div>
              <strong>{{ selectedRoi.label }}</strong>
              <span>對應項目：{{ selectedRoiItems }}</span>
            </div>
            <button class="roi-info-panel__close" type="button" aria-label="關閉 ROI 資訊" @click="clearRoiSelection">×</button>
          </div>
          <div class="roi-info-panel__details">
            <span>人體定位：{{ selectedRoiPositionLabel }}</span>
            <span>穿戴判定：{{ statusLabel(selectedRoi.status) }}</span>
            <small v-if="selectedRoi.id === 'collar'">此框只定位領口；尚無專用扣合判定模型。</small>
            <div v-if="isDevelopmentBuild && selectedRoi.id === 'collar'" class="collar-style-control" role="group" aria-label="領口 ROI 樣式">
              <span>領口框樣式</span>
              <button v-for="(style, id) in collarRoiStyles" :key="id" type="button"
                :aria-pressed="collarRoiStyle === id" :class="{ 'collar-style-control__button--active': collarRoiStyle === id }"
                @click="collarRoiStyle = id">{{ style.label }}</button>
              <small>依照片選擇樣式；此版本不會自動辨識領口款式。</small>
            </div>
            <img v-if="selectedRoiPreview" :src="selectedRoiPreview" alt="選取 ROI 裁切預覽">
          </div>
        </section>
        <div v-if="poseState !== 'idle'" class="pose-feedback" :class="`pose-feedback--${poseState}`" role="status" aria-live="polite">
          <strong>{{ poseMessage }}</strong>
          <span v-if="poseState === 'failed'">請確認頭部、雙手及雙腳皆完整位於拍攝框內</span>
          <small v-if="isDevelopmentBuild && showPoseDebug && poseInferenceMs !== null">Pose：{{ poseInferenceMs }} ms</small>
        </div>
        <p v-if="gallerySaveMessage" class="gallery-save-message" :class="`gallery-save-message--${gallerySaveState}`" role="status">
          {{ gallerySaveMessage }}
        </p>
        <input
          ref="imageInput"
          class="camera-file-input"
          type="file"
          accept=".jpg,.jpeg,.png,image/jpeg,image/png"
          aria-label="選擇 JPG 或 PNG 照片"
          @change="handleImageSelected"
        >
      </section>

        <div class="camera-actions" aria-label="相機操作">
          <template v-if="cameraStream">
            <button class="action-button action-button--primary" type="button" :disabled="cameraSwitching" @click="captureCameraPhoto">拍照</button>
            <button class="action-button" type="button" :disabled="cameraSwitching" @click="stopCamera">關閉相機</button>
          </template>
        <template v-else-if="poseState === 'failed'">
          <button class="action-button action-button--primary" type="button" @click="retakePhoto">重新拍攝</button>
          <button class="action-button" type="button" @click="selectImage">重新選擇照片</button>
        </template>
        <template v-else-if="inspectionState === 'result'">
            <button class="action-button" type="button" :disabled="isSaving" @click="resetInspection">重新拍攝</button>
          <button
            v-if="capturedPhotoFile && (!isNativeApp || gallerySaveState === 'failed')"
            class="action-button action-button--compact"
            type="button"
            :disabled="gallerySaveState === 'saving'"
            @click="saveCurrentPhotoToGallery"
          >
            {{ gallerySaveButtonLabel }}
          </button>
          </template>
          <template v-else>
            <button class="action-button action-button--primary" type="button" :disabled="cameraStarting || poseState === 'processing' || inspectionState === 'analyzing'" @click="startCamera">
              {{ cameraStarting ? '正在啟動…' : '啟動相機' }}
            </button>
            <button class="action-button" type="button" :disabled="poseState === 'processing' || inspectionState === 'analyzing'" @click="selectImage">選擇照片</button>
            <button
              v-if="selectedImage && poseState === 'success' && inspectionState === 'preview'"
              class="action-button action-button--primary"
              type="button"
              :disabled="isSaving"
              @click="runFormalInspection"
            >執行穿戴判定</button>
            <button
              v-if="capturedPhotoFile && (!isNativeApp || gallerySaveState === 'failed')"
              class="action-button action-button--compact"
              type="button"
              :disabled="gallerySaveState === 'saving'"
              @click="saveCurrentPhotoToGallery"
            >
              {{ gallerySaveButtonLabel }}
            </button>
          </template>
        </div>

      <aside class="inspection-panel" aria-labelledby="inspection-panel-title">
        <div class="panel-heading">
          <div>
            <h2 id="inspection-panel-title">檢查項目 <span>05</span></h2>
          </div>
        </div>
        <div class="inspection-result-summary">
          <span class="pending-badge" :class="resultBadgeClass" role="status" aria-live="polite">
            <span class="pending-badge__icon" aria-hidden="true">{{ resultIcon }}</span>
            <span class="pending-badge__copy">
              <strong class="pending-badge__title">{{ resultTitle }}</strong>
              <small class="pending-badge__description">{{ resultDescription }}</small>
            </span>
          </span>
        </div>
        <p v-if="inspectionResult?.source === 'manual_simulation'" class="decision-source-note" role="note">
          手動模擬結果，非 AI 判定；不會寫入正式檢查紀錄。
        </p>
        <p v-else-if="inspectionResult?.source === 'ai' && inspectionResult.overallStatus === 'UNKNOWN'" class="decision-source-note" role="note">
          {{ poseState === 'failed' ? '照片品質或人體定位不足，請重新拍攝。' : inspectionResult.overallReason || '有項目缺少可分析的 ROI、模型特徵或有效分數。' }}
        </p>

        <ol class="inspection-items">
          <li v-for="(item, index) in inspectionItems" :key="item" :class="itemResultClass(itemKeys[index])">
            <span class="inspection-item__index">0{{ index + 1 }}</span>
            <span class="inspection-item__name">
              {{ item }}
              <small v-if="itemStatus(itemKeys[index]) === 'NG'" class="inspection-item__reason">
                <b>✕ 未通過</b><span>{{ itemReason(itemKeys[index]) }}</span>
              </small>
              <small v-else class="inspection-item__state" :class="`inspection-item__state--${itemStatus(itemKeys[index]).toLowerCase()}`">
                {{ itemResult(itemKeys[index]) }}
              </small>
              <small v-if="['suit', 'gloves', 'shoes'].includes(itemKeys[index])" class="inspection-item__subresults">
                {{ itemRegionSummary(itemKeys[index]) }}
              </small>
            </span>
            <span class="inspection-item__status-indicator" :class="`inspection-item__status-indicator--${itemStatus(itemKeys[index]).toLowerCase()}`" aria-hidden="true">{{ itemIndicator(itemKeys[index]) || '○' }}</span>
          </li>
        </ol>

        <section v-if="isDevelopmentBuild && experimentalRuleResult" class="wear-rule-experiment" aria-label="六項穿戴證據規則實驗">
          <h3>穿戴證據規則實驗 <small>不影響正式判定／不保存</small></h3>
          <p>實驗整體：{{ statusLabel(experimentalRuleResult.overallStatus) }} · 未實作必要條件 {{ experimentalRuleResult.summary.notImplementedCount }}</p>
          <ul>
            <li v-for="rule in experimentalRuleRows" :key="rule.id">
              <span>{{ rule.label }}</span>
              <b>{{ rule.applicability === 'NOT_APPLICABLE' ? 'N/A' : statusLabel(rule.status) }}</b>
              <small>{{ rule.implementationStatus }} · {{ rule.unknownReason }}</small>
              <small v-if="rule.observedEvidence.detector">YOLO {{ rule.observedEvidence.detector.state }}<template v-if="rule.observedEvidence.detector.associated"> · 已與部位配對（僅存在候選）</template></small>
              <template v-if="rule.id === 'mask' && rule.observedEvidence.maskCoverageGeometry">
                <small>口鼻遮覆實驗候選：{{ maskCoverageLabel(rule.observedEvidence.maskCoverageGeometry) }}</small>
                <small>鼻 {{ statusLabel(rule.observedEvidence.maskCoverageGeometry.noseCovered === 'PASS_CANDIDATE' ? 'PASS' : rule.observedEvidence.maskCoverageGeometry.noseCovered === 'NG_CANDIDATE' ? 'NG' : 'UNKNOWN') }} · 嘴 {{ statusLabel(rule.observedEvidence.maskCoverageGeometry.mouthCovered === 'PASS_CANDIDATE' ? 'PASS' : rule.observedEvidence.maskCoverageGeometry.mouthCovered === 'NG_CANDIDATE' ? 'NG' : 'UNKNOWN') }} · {{ maskCoverageReason(rule.observedEvidence.maskCoverageGeometry.reasonCode) }}</small>
              </template>
            </li>
          </ul>
        </section>

        <section v-if="isDevelopmentBuild && maskNoseCoverageEvidence" class="wear-rule-experiment mask-nose-experiment" aria-label="口罩鼻部遮覆分類實驗">
          <h3>鼻部遮覆分類器 <small>只判斷鼻部遮覆，不代表完整口罩合格</small></h3>
          <p>實驗結果：<b>{{ statusLabel(maskNoseCoverageEvidence.status) }}</b> · {{ maskNoseCoverageEvidence.modelVersion }}</p>
          <small>分數 {{ maskNoseCoverageEvidence.score ?? '—' }} · logit {{ maskNoseCoverageEvidence.logit ?? '—' }} · ROI {{ maskNoseCoverageEvidence.roi?.widthPx ?? '—' }} × {{ maskNoseCoverageEvidence.roi?.heightPx ?? '—' }} px · 分類頭 {{ maskNoseCoverageEvidence.inferenceMs }} ms</small>
          <small>{{ maskNoseCoverageEvidence.reason }}</small>
          <small>正式口罩結果仍為 {{ statusLabel(inspectionResult?.items?.mask?.status || 'UNKNOWN') }}；實驗不覆寫正式結果。</small>
        </section>

        <p v-if="saveError" class="inspection-save-error" role="alert">{{ saveError }}</p>
        <p v-if="saveSuccess" class="inspection-inline-message inspection-inline-message--success" role="status">{{ saveSuccess }}</p>
      </aside>

      <div class="inspection-actions">
        <template v-if="inspectionState === 'result'">
          <button v-if="canSaveResult" class="action-button action-button--primary" type="button" :disabled="isSaving" @click="confirmInspection">
            {{ isSaving ? '儲存中…' : '確認結果' }}
          </button>
          <template v-else>
            <p class="decision-persistence-note" role="note">
              {{ inspectionResult?.source === 'manual_simulation' ? '模擬結果不會保存至歷史紀錄' : poseState === 'failed' ? '照片品質或人體定位不足，請重新拍攝。' : '辨識功能尚未完成，這張照片目前無法判定。' }}
            </p>
            <button v-if="inspectionResult?.source !== 'manual_simulation' && inspectionResult?.overallStatus === 'UNKNOWN' && poseState === 'failed'" class="action-button action-button--primary" type="button" :disabled="cameraStarting || isSaving" @click="retakePhoto">
              重新拍攝
            </button>
          </template>
        </template>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { Capacitor } from '@capacitor/core'
import RoiOverlay from '../components/inspection/RoiOverlay.vue'
import PoseOverlay from '../components/inspection/PoseOverlay.vue'
import DetectionOverlay from '../components/inspection/DetectionOverlay.vue'
import { insertInspection, inspectionItems } from '../services/database'
import {
  capturePhoto,
  createCapturedImage,
  selectImage as createSelectedImage,
  startCameraPreview,
  stopCameraPreview,
  switchCamera as switchCameraPreview,
} from '../services/imageSourceService'
import { runInspection } from '../services/inspectionService'
import { isPersistableInspectionDecision } from '../services/ai/inspectionDecisionService'
import { cropRoiImage } from '../services/ai/roiCropService'
import { createInspectionRoiSetFromPose, createLegacyInspectionRoiSetFromPose, createMultiPointPoseCandidateRois, getManualRois, validateCompleteBody } from '../services/ai/roiService'
import { createPoseLandmarkDiagnostics, detectPose, getPoseInitializationMetrics, POSE_CONFIG } from '../services/ai/poseService'
import { detectPeople, PERSON_MODEL_VERSION } from '../services/ai/personDetectionService.js'
import { CAMERA_POSITIONING_CONFIG, evaluateCameraPosition, isSameTrackedPerson, isPoseFreshForPerson, smoothPersonDetection } from '../services/ai/cameraPositioningService.js'
import { createImageCoordinateTransform, mapImageBoundsToSource } from '../services/ai/imageCoordinateService.js'
import { associatePpeDetectionsToPose, comparePpePoseRoiMethods } from '../services/ai/ppePoseFusionService.js'
import { createWearEvidenceRuleExperiment } from '../services/ai/wearEvidenceRuleExperiment.js'
import { analyzeMaskCoverageGeometry } from '../services/ai/maskCoverageGeometryExperiment.js'
import { isYoloPoseExperimentEnabled } from '../config/yoloPoseExperiment.js'
import { ROI_CALIBRATION_EXPERIMENT_PARAMETERS, ROI_CALIBRATION_EXPERIMENT_VERSION } from '../config/roiCalibrationExperiment.js'
import { createCalibratedPoseCandidates } from '../services/ai/roiCalibrationService.js'
import { getRoiCalibrationTargets } from '../config/roiCalibrationTargets.js'
import { applyShoeRoiModeToCandidates, measureShoeRoiMode } from '../services/ai/shoeRoiModeService.js'
import { DEFAULT_INSPECTION_OVERLAY_MODE, getInspectionOverlayLayers, INSPECTION_OVERLAY_MODES } from '../config/inspectionOverlayModes.js'
import { COLLAR_ROI_STYLES, DEFAULT_COLLAR_ROI_STYLE } from '../config/collarRoiCalibration.js'
import { detectYoloPpeModel, YOLO_PPE_CLASSES, YOLO_PPE_MODEL_SHA256, YOLO_PPE_MODEL_URL, YOLO_PPE_MODEL_VERSION, YOLO_PPE_CONFIG } from '../services/ai/yoloPpeDetectionService.js'
import { FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_HYBRID_EXPERIMENT, FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, getFootDecisionMethod } from '../config/footDecisionMethod.js'
import { savePhotoToNativeGallery, sharePhotoToGallery } from '../services/photoGalleryService'
import { createDiagnosticReport, recordDiagnosticDecision, recordDiagnosticSpatialComparison, setLatestDiagnosticReport } from '../services/diagnostics/diagnosticReportService'
import '../assets/styles/InspectionView.css'

const itemKeys = ['hood', 'mask', 'suit', 'gloves', 'shoes']
const isDevelopmentBuild = import.meta.env.DEV || import.meta.env.VITE_ENABLE_HAND_VALIDATION === 'true'
const inspectionState = ref('idle')
const selectedImage = ref(null)
const calibrationTargetBoxes = shallowRef([])
const inspectionResult = ref(null)
const experimentalRuleResult = shallowRef(null)
const experimentalRuleRows = computed(() => Object.values(experimentalRuleResult.value?.rules || {}))
const maskNoseCoverageEvidence = computed(() => inspectionResult.value?.regions?.mask?.analysisEvidence?.noseCoverageClassifier || null)
const imageInput = ref(null)
const cameraVideo = ref(null)
const cameraStage = ref(null)
const cameraGuide = ref(null)
const cameraStream = ref(null)
const cameraStarting = ref(false)
const cameraSwitching = ref(false)
const currentFacingMode = ref('environment')
const isPhysicalPortrait = ref(window.innerHeight > window.innerWidth)
const cameraMessage = ref('')
const imageUnavailable = ref(false)
const isSaving = ref(false)
const saveError = ref('')
const saveSuccess = ref('')
const showRoiDebug = ref(isDevelopmentBuild && localStorage.getItem('cleanroom.debug.showRoi') === 'true')
const showPoseDebug = ref(isDevelopmentBuild && localStorage.getItem('cleanroom.debug.showPose') === 'true')
const roiSource = ref(isDevelopmentBuild && localStorage.getItem('cleanroom.debug.roiSource') === 'MANUAL' ? 'MANUAL' : 'AUTO')
const poseState = ref('idle')
const poseResult = ref(null)
const footwearPersonMask = shallowRef(null)
const dynamicRois = ref([])
const inspectionRoiSet = ref(null)
const poseInferenceMs = ref(null)
const poseWallMs = ref(null)
const poseInitializationMs = ref(null)
const poseInitializationState = ref('unknown')
const roiGenerationMs = ref(null)
const subRoiGenerationMs = ref(null)
const photoDecodeMs = ref(null)
const pipelineStartedAt = ref(null)
const capturedPhotoFile = ref(null)
const gallerySaveState = ref('')
const gallerySaveMessage = ref('')
const isNativeApp = Capacitor.isNativePlatform()
const yoloPoseExperimentEnabled = isDevelopmentBuild && isYoloPoseExperimentEnabled()
const positioningConfig = CAMERA_POSITIONING_CONFIG
const livePositioning = ref({ status: 'idle', message: '等待相機啟用', alignmentScore: null, stableFrameCount: 0, personBox: null })
const livePoseResult = shallowRef(null)
const livePpeDetection = shallowRef(null)
const spatialComparison = shallowRef(null)
const capturedPositioningDiagnostics = shallowRef(null)
const overlayViewMode = ref(DEFAULT_INSPECTION_OVERLAY_MODE)
const overlayViewModes = INSPECTION_OVERLAY_MODES
const showOtherRoiLines = ref(false)
const collarRoiStyle = ref(DEFAULT_COLLAR_ROI_STYLE)
const collarRoiStyles = COLLAR_ROI_STYLES
const spatialOverlayLayers = computed(() => getInspectionOverlayLayers(overlayViewMode.value, showOtherRoiLines.value))
const shoeRoiAdaptation = shallowRef({ mode: 'existing-range', reasonCode: 'not_analyzed', evidenceStrength: 0 })
const shoeRoiModeDescription = computed(() => {
  if (shoeRoiAdaptation.value.mode === 'compact-shoe') return '鞋框：下腿與軀幹差異明顯，採用圖三鞋部緊框'
  if (shoeRoiAdaptation.value.mode === 'wide-range') return '鞋框：下腿與軀幹外觀接近，保留圖一／二的大範圍'
  return '鞋框：模式證據不足，退回既有 Analysis ROI'
})
const shoeRoiModeDetails = computed(() => JSON.stringify(shoeRoiAdaptation.value))
const selectedRoiId = ref(null)
const selectedRoiPreview = ref('')
const canSaveResult = computed(() => isPersistableInspectionDecision(inspectionResult.value))
const manualRois = getManualRois()
const rois = computed(() => roiSource.value === 'MANUAL'
  ? manualRois
  : poseResult.value?.detected
    ? dynamicRois.value
    : [])
const overlayRois = computed(() => {
  const regions = inspectionResult.value?.regions
  const roiSet = inspectionRoiSet.value
  const mainRois = (roiSet?.mainRois || rois.value).map((roi) => {
    let status = regions?.[roi.id]?.status || 'UNKNOWN'
    if (roi.id === 'head') status = combineRoiStatuses(regions?.hood?.status, regions?.mask?.status)
    if (roi.id === 'chest') status = combineRoiStatuses(regions?.fullSuit?.status, regions?.zipper?.status)
    return { ...roi, status }
  })
  const subRois = ['hood', 'mask', 'collar', 'zipper', 'fullSuit']
    .map((id) => {
      const entry = roiSet?.subRois?.[id]
      const roi = id === 'collar' ? entry?.styleCandidates?.[collarRoiStyle.value] : entry?.roi
      return roi ? { ...roi, status: regions?.[id]?.status || 'UNKNOWN' } : null
    })
    .filter(Boolean)
  return [...mainRois, ...subRois]
})
const displayOverlayRois = computed(() => {
  const roiSet = inspectionRoiSet.value
  const regions = inspectionResult.value?.regions
  if (!roiSet?.displayRois) return overlayRois.value
  const main = roiSet.displayRois.map((roi) => {
    let status = regions?.[roi.id]?.status || 'UNKNOWN'
    if (roi.id === 'head') status = combineRoiStatuses(regions?.hood?.status, regions?.mask?.status)
    if (roi.id === 'chest') status = combineRoiStatuses(regions?.fullSuit?.status, regions?.zipper?.status)
    return { ...roi, status }
  })
  const sub = ['hood', 'mask', 'collar', 'zipper', 'fullSuit'].map((id) => {
    const entry = roiSet.displaySubRois?.[id]
    const roi = id === 'collar' ? entry?.styleCandidates?.[collarRoiStyle.value] : entry?.displayRoi
    return roi ? { ...roi, status: regions?.[id]?.status || 'UNKNOWN' } : null
  }).filter(Boolean)
  return [...main, ...sub]
})
const analysisOverlayRois = computed(() => overlayRois.value)
const calibrationAnalysisOverlayRois = computed(() => analysisOverlayRois.value.filter(({ id }) => ['head', 'mask', 'collar', 'fullSuit', 'zipper', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'].includes(id)))
const calibrationBaselineRois = computed(() => (spatialComparison.value?.poseCandidateRois || []).filter(({ id }) => ['head', 'mask', 'zipper', 'leftHand', 'rightHand', 'leftFootCandidate', 'rightFootCandidate', 'fullSuit', 'fullSuitCalibration'].includes(id)))
const calibrationOverlayRois = computed(() => {
  if (spatialComparison.value?.adaptiveShoeOverlayRois) return spatialComparison.value.adaptiveShoeOverlayRois
  let candidates
  if (spatialComparison.value?.calibratedPoseCandidateRois) candidates = spatialComparison.value.calibratedPoseCandidateRois
    .filter(({ id }) => ['head', 'mask', 'zipper', 'leftHand', 'rightHand', 'leftFootCandidate', 'rightFootCandidate', 'fullSuitCalibration'].includes(id))
  else {
    if (!poseResult.value?.landmarks || !selectedImage.value?.width || !selectedImage.value?.height) return []
    const poseCandidates = createMultiPointPoseCandidateRois(poseResult.value.landmarks, { width: selectedImage.value.width, height: selectedImage.value.height }, inspectionRoiSet.value)
    candidates = createCalibratedPoseCandidates(poseCandidates.candidateRois, inspectionRoiSet.value?.subRois?.fullSuit?.roi, ROI_CALIBRATION_EXPERIMENT_PARAMETERS)
      .filter(({ id }) => ['head', 'mask', 'zipper', 'leftHand', 'rightHand', 'leftFootCandidate', 'rightFootCandidate', 'fullSuitCalibration'].includes(id))
  }
  const existingRois = spatialComparison.value?.existingShoeAnalysisRois || Object.fromEntries(
    (inspectionRoiSet.value?.mainRois || []).filter(({ id }) => ['leftFoot', 'rightFoot'].includes(id)).map((roi) => [roi.id, roi]),
  )
  return applyShoeRoiModeToCandidates(candidates, shoeRoiAdaptation.value, existingRois)
})
const selectedRoi = computed(() => displayOverlayRois.value.find(({ id }) => id === selectedRoiId.value) || null)
const selectedRoiItems = computed(() => ({
  head: '無塵帽、口罩', chest: '無塵衣', hood: '無塵帽', mask: '口罩', collar: '無塵衣領口／扣合',
  zipper: '無塵衣', fullSuit: '無塵衣', leftHand: '手套', rightHand: '手套', leftFoot: '無塵鞋', rightFoot: '無塵鞋',
}[selectedRoi.value?.id] || '—'))
const selectedRoiPositionLabel = computed(() => poseState.value === 'success'
  ? '成功'
  : poseState.value === 'manual'
    ? '使用手動 ROI'
    : poseState.value === 'failed'
      ? '失敗'
      : '尚未完成')
let saveSuccessTimer
let cameraOperationId = 0
let orientationTrackingActive = false
let positioningTimer = null
let positioningLoopActive = false
let positioningInFlightGeneration = null
let positioningGeneration = 0
let positioningCyclePromise = null
let smoothedPersonDetection = null
let lastLivePoseAt = 0
let recentPersonCenters = []
let previewCycles = []
let positioningFrameId = 0
let lastTrackedPerson = null

if (isDevelopmentBuild) watch(roiSource, (source) => localStorage.setItem('cleanroom.debug.roiSource', source))
watch(collarRoiStyle, () => {
  if (selectedRoiId.value === 'collar' && selectedRoi.value) selectRoi(selectedRoi.value)
})

const displayedImage = computed(() => selectedImage.value?.previewUrl ?? inspectionResult.value?.imagePath ?? '')
const isPortraitPhoto = computed(() => (selectedImage.value?.height ?? 0) > (selectedImage.value?.width ?? 0))
const cameraStatus = computed(() => inspectionState.value === 'analyzing'
  ? '分析中…'
  : poseState.value === 'processing'
    ? '偵測人體中…'
    : poseState.value === 'success'
      ? '人體定位完成'
      : poseState.value === 'failed'
        ? '人體定位失敗'
  : cameraStream.value
    ? yoloPoseExperimentEnabled && positioningLoopActive
      ? livePositioning.value.message
      : `相機已啟用 · ${currentFacingMode.value === 'user' ? '前鏡頭' : '後鏡頭'}`
    : cameraStarting.value
      ? '正在啟動相機…'
      : selectedImage.value || inspectionResult.value
        ? '影像已載入'
        : '相機尚未啟用')
const poseMessage = computed(() => {
  if (poseState.value === 'processing') return '偵測人體中…'
  if (poseState.value === 'success') return '人體定位完成'
  if (poseState.value === 'manual') return '目前使用 MANUAL 固定 ROI'
  if (poseResult.value?.reason === 'model_error') return '人體定位模型載入失敗'
  if (poseResult.value?.reason === 'image_error') return '照片讀取失敗，無法執行人體定位'
  if (poseResult.value?.reason === 'no_person') return '未偵測到完整人體'
  return '未偵測到完整人體'
})
const resultBadgeClass = computed(() => {
  if (inspectionState.value === 'analyzing') return 'pending-badge--analyzing'
  if (inspectionState.value !== 'result') return ''
  const status = inspectionResult.value.overallStatus || inspectionResult.value.status
  return status === 'PASS' ? 'pending-badge--passed' : status === 'NG' ? 'pending-badge--failed' : 'pending-badge--unknown'
})
const resultIcon = computed(() => {
  if (inspectionState.value === 'analyzing') return '…'
  if (inspectionState.value !== 'result') return '…'
  const status = inspectionResult.value.overallStatus || inspectionResult.value.status
  return status === 'PASS' ? '✓' : status === 'NG' ? '×' : '?'
})
const resultTitle = computed(() => {
  if (inspectionState.value === 'analyzing') return '分析中'
  if (inspectionState.value !== 'result') return '待檢查'
  const status = inspectionResult.value.overallStatus || inspectionResult.value.status
  return status === 'PASS' ? '通過' : status === 'NG' ? '未通過' : '檢查未完成'
})
const resultDescription = computed(() => {
  if (inspectionState.value === 'analyzing') return '請稍候'
  if (inspectionState.value !== 'result') return '等待穿戴檢查結果'
  const status = inspectionResult.value.overallStatus || inspectionResult.value.status
  if (inspectionResult.value.source === 'manual_simulation') return '手動模擬 · 非 AI 判定'
  if (inspectionResult.value.decisionMode === 'teacher_yolo_pose_experiment' && status === 'UNKNOWN') return 'REVIEW · 證據不足或偵測衝突'
  if (status === 'PASS') return 'PASS'
  if (status === 'NG') return 'NG'
  return poseState.value === 'failed' ? '拍攝品質不足，請重新拍攝' : '部分項目目前無法分析'
})
const gallerySaveButtonLabel = computed(() => gallerySaveState.value === 'saving'
  ? '儲存中…'
  : gallerySaveState.value === 'shared' || gallerySaveState.value === 'downloaded'
    ? '再次儲存照片'
    : '儲存到相簿')

function selectImage() {
  imageInput.value?.click()
}

async function startCamera() {
  const operationId = ++cameraOperationId
  cameraMessage.value = ''
  cameraStarting.value = true
  try {
    await startOrientationTracking()
    if (operationId !== cameraOperationId) return
    const camera = await startCameraPreview('environment', cameraVideo.value)
    if (operationId !== cameraOperationId) {
      stopCameraPreview(camera.stream, cameraVideo.value)
      return
    }
    cameraStream.value = camera.stream
    currentFacingMode.value = camera.facingMode
    if (yoloPoseExperimentEnabled) startLivePositioningLoop()
  } catch (error) {
    if (operationId !== cameraOperationId) return
    console.error('啟用即時相機失敗：', error)
    stopCamera()
    cameraMessage.value = error.message?.includes('HTTPS')
      ? error.message
      : error.name === 'NotAllowedError'
      ? '相機權限未開啟，請在 Safari 允許此網站使用相機。'
      : error.name === 'NotFoundError'
        ? '找不到可用的相機。'
        : '相機啟動失敗，請確認權限後再試一次。'
  } finally {
    if (operationId === cameraOperationId) cameraStarting.value = false
  }
}

function stopCamera() {
  cameraOperationId += 1
  stopLivePositioningLoop()
  stopOrientationTracking()
  stopCameraPreview(cameraStream.value, cameraVideo.value)
  cameraStream.value = null
  cameraStarting.value = false
  cameraSwitching.value = false
  cameraMessage.value = ''
}

async function handleSwitchCamera() {
  if (!cameraStream.value || cameraSwitching.value) return

  const operationId = ++cameraOperationId
  stopLivePositioningLoop()
  cameraSwitching.value = true
  cameraMessage.value = ''
  try {
    const camera = await switchCameraPreview(cameraVideo.value, cameraStream.value, currentFacingMode.value)
    if (operationId !== cameraOperationId) {
      stopCameraPreview(camera.stream, cameraVideo.value)
      return
    }
    cameraStream.value = camera.stream
    currentFacingMode.value = camera.facingMode
    if (yoloPoseExperimentEnabled) startLivePositioningLoop()
    if (camera.error) cameraMessage.value = '無法切換鏡頭，請確認裝置是否支援其他相機。'
  } catch (error) {
    if (operationId !== cameraOperationId) return
    console.error('切換鏡頭失敗：', error)
    stopCamera()
    cameraMessage.value = '無法切換鏡頭，請確認裝置是否支援其他相機。'
  } finally {
    if (operationId === cameraOperationId) cameraSwitching.value = false
  }
}

function startLivePositioningLoop() {
  stopLivePositioningLoop()
  if (!yoloPoseExperimentEnabled || !cameraStream.value || !cameraVideo.value) return
  const generation = ++positioningGeneration
  positioningLoopActive = true
  livePositioning.value = { status: 'loading', message: '正在載入人物定位模型', alignmentScore: null, stableFrameCount: 0, personBox: null }
  recentPersonCenters = []
  smoothedPersonDetection = null
  previewCycles = []
  lastLivePoseAt = 0
  positioningFrameId = 0
  lastTrackedPerson = null
  launchPositioningCycle(generation)
}

function stopLivePositioningLoop() {
  positioningGeneration += 1
  positioningLoopActive = false
  if (positioningTimer !== null) window.clearTimeout(positioningTimer)
  positioningTimer = null
  smoothedPersonDetection = null
  lastTrackedPerson = null
  lastLivePoseAt = 0
  recentPersonCenters = []
  livePoseResult.value = null
  livePositioning.value = { status: 'idle', message: '等待相機啟用', alignmentScore: null, stableFrameCount: 0, personBox: null }
}

function launchPositioningCycle(generation) {
  const cycle = runLivePositioningCycle(generation)
  positioningCyclePromise = cycle
  void cycle.finally(() => {
    if (positioningCyclePromise === cycle) positioningCyclePromise = null
  })
}

async function runLivePositioningCycle(generation = positioningGeneration) {
  if (!positioningLoopActive || positioningInFlightGeneration !== null || !cameraVideo.value || cameraVideo.value.readyState < 2) {
    if (positioningLoopActive && generation === positioningGeneration) positioningTimer = window.setTimeout(() => launchPositioningCycle(generation), 100)
    return
  }
  positioningInFlightGeneration = generation
  const startedAt = performance.now()
  try {
    const frame = snapshotVideoFrame(cameraVideo.value, ++positioningFrameId)
    const personResult = await detectPeople(frame.image)
    if (!positioningLoopActive || generation !== positioningGeneration) return
    const now = performance.now()
    previewCycles.push(now)
    previewCycles = previewCycles.filter((at) => now - at <= 5000)
    if (!personResult.available) {
      recentPersonCenters = []
      livePoseResult.value = null
      smoothedPersonDetection = null
      lastTrackedPerson = null
      lastLivePoseAt = 0
      livePositioning.value = {
        status: 'detector_error', message: '無法確認站位，請重新調整', reasonCode: personResult.reasonCode || 'person_model_inference_error',
        error: personResult.error, personDetections: [], personCount: null, modelVersion: PERSON_MODEL_VERSION,
        personYoloInferenceMs: personResult.inferenceMs, previewFps: previewCycles.length / 5,
      }
    } else {
      const personDetections = (personResult.personDetections || []).map((detection) => ({
        ...detection,
        frameId: frame.frameId,
        timestamp: frame.timestamp,
        x: detection.x / frame.width,
        y: detection.y / frame.height,
        width: detection.width / frame.width,
        height: detection.height / frame.height,
      }))
      if (personDetections.length !== 1) {
        livePoseResult.value = null
        smoothedPersonDetection = null
        lastTrackedPerson = null
        lastLivePoseAt = 0
        recentPersonCenters = []
      }
      const switchedPerson = personDetections.length === 1 && lastTrackedPerson
        && !isSameTrackedPerson(personDetections[0], lastTrackedPerson)
      if (switchedPerson) {
        livePoseResult.value = null
        smoothedPersonDetection = null
        lastLivePoseAt = 0
        recentPersonCenters = []
      }
      smoothedPersonDetection = personDetections.length === 1
        ? smoothPersonDetection(personDetections[0], smoothedPersonDetection)
        : null
      lastTrackedPerson = smoothedPersonDetection
      if (personDetections.length === 1 && (!livePoseResult.value || now - lastLivePoseAt >= CAMERA_POSITIONING_CONFIG.poseIntervalMs)) {
        const pose = await detectPose(frame.image)
        livePoseResult.value = { ...pose, frameId: frame.frameId, timestamp: frame.timestamp, personFrameId: frame.frameId, personBox: smoothedPersonDetection }
        lastLivePoseAt = performance.now()
      }
      if (!positioningLoopActive || generation !== positioningGeneration) return
      const positionDetections = personDetections.length === 1 ? [smoothedPersonDetection] : personDetections
      const poseFresh = personDetections.length === 1
        && isPoseFreshForPerson(livePoseResult.value, smoothedPersonDetection, performance.now())
      if (!poseFresh) livePoseResult.value = null
      const position = !poseFresh && personDetections.length === 1
        ? { status: 'pose_stale', message: '定位資料已過期，請保持站立等待重新定位', alignmentScore: 0, missingBodyParts: [], personBox: smoothedPersonDetection, stableFrameCount: 0, poseFrameId: null }
        : evaluateCameraPosition({
        detections: positionDetections,
        pose: livePoseResult.value,
        guideBox: getCameraGuideBox(),
        recentCenters: recentPersonCenters,
      })
      if (position.center) recentPersonCenters.push(position.center)
      else recentPersonCenters = []
      recentPersonCenters = recentPersonCenters.slice(-CAMERA_POSITIONING_CONFIG.stableFramesRequired)
      const liveBodyValidation = livePoseResult.value?.detected ? validateCompleteBody(livePoseResult.value.landmarks) : { valid: false, reason: 'pose_unavailable', missing: [] }
      livePositioning.value = {
        ...position,
        personCount: personDetections.length,
        personDetections,
        personConfidence: personDetections[0]?.confidence ?? null,
        modelVersion: personResult.modelVersion,
        modelSha256: personResult.modelSha256,
        trackingState: personDetections.length === 1 ? 'single_person' : personDetections.length > 1 ? 'multiple_people' : 'no_person',
        alignmentStatus: position.status,
        poseQuality: liveBodyValidation.valid ? 'complete' : liveBodyValidation.reason,
        visibleLandmarkCount: Object.values(livePoseResult.value?.landmarks || {}).filter((point) => point?.visibility >= POSE_CONFIG.visibilityThreshold).length,
        missingBodyParts: position.missingBodyParts || liveBodyValidation.missing,
        rejectionReasons: position.status === 'ready' ? [] : [position.status],
        personYoloInferenceMs: personResult.inferenceMs,
        coordinateSystem: 'normalized-0-1-of-oriented-frame',
        sourceSize: { width: frame.width, height: frame.height },
        inferenceSize: personResult.sourceSize || { width: frame.width, height: frame.height },
        coordinateTransform: createImageCoordinateTransform(
          { width: frame.width, height: frame.height },
          personResult.sourceSize || { width: frame.width, height: frame.height },
          { sourceOrientation: 'camera-frame' },
        ),
        yoloLetterbox: personResult.letterbox || null,
        poseInferenceMs: livePoseResult.value?.inferenceMs ?? null,
        previewFps: Math.round((previewCycles.length / 5) * 10) / 10,
        cycleMs: Math.round((performance.now() - startedAt) * 10) / 10,
        guideBox: getCameraGuideBox(),
        frameId: frame.frameId,
        frameTimestamp: frame.timestamp,
        poseFrameId: livePoseResult.value?.frameId ?? null,
        poseTimestamp: livePoseResult.value?.timestamp ?? null,
        poseAgeMs: livePoseResult.value ? Math.max(0, performance.now() - livePoseResult.value.timestamp) : null,
        roiSet: position.roiSet || null,
        roiQuality: position.roiQuality || null,
        personSwitchDetected: Boolean(switchedPerson),
      }
    }
  } catch (error) {
    recentPersonCenters = []
    livePoseResult.value = null
    smoothedPersonDetection = null
    lastTrackedPerson = null
    lastLivePoseAt = 0
    livePositioning.value = {
      status: 'inference_error', message: '無法確認站位，請重新調整', reasonCode: 'positioning_pipeline_error',
      error: error?.message || '即時站位分析失敗。', modelVersion: PERSON_MODEL_VERSION,
    }
  } finally {
    if (positioningInFlightGeneration === generation) positioningInFlightGeneration = null
    if (positioningLoopActive && generation === positioningGeneration) {
      const elapsed = performance.now() - startedAt
      positioningTimer = window.setTimeout(() => launchPositioningCycle(generation), Math.max(20, CAMERA_POSITIONING_CONFIG.detectionIntervalMs - elapsed))
    }
  }
}

function snapshotVideoFrame(video, frameId) {
  const width = video.videoWidth
  const height = video.videoHeight
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('無法建立定位影格快照。')
  context.drawImage(video, 0, 0, width, height)
  return { image: canvas, width, height, frameId, timestamp: performance.now() }
}

function getCameraGuideBox() {
  const video = cameraVideo.value
  const stageRect = cameraStage.value?.getBoundingClientRect()
  const guideRect = cameraGuide.value?.getBoundingClientRect()
  if (!video?.videoWidth || !video?.videoHeight || !stageRect || !guideRect) return null
  const aspect = video.videoWidth / video.videoHeight
  const stageAspect = stageRect.width / stageRect.height
  const contentWidth = stageAspect > aspect ? stageRect.height * aspect : stageRect.width
  const contentHeight = stageAspect > aspect ? stageRect.height : stageRect.width / aspect
  const contentLeft = stageRect.left + (stageRect.width - contentWidth) / 2
  const contentTop = stageRect.top + (stageRect.height - contentHeight) / 2
  const left = Math.max(0, guideRect.left - contentLeft)
  const top = Math.max(0, guideRect.top - contentTop)
  const right = Math.min(contentWidth, guideRect.right - contentLeft)
  const bottom = Math.min(contentHeight, guideRect.bottom - contentTop)
  if (right <= left || bottom <= top) return null
  return { x: left / contentWidth, y: top / contentHeight, width: (right - left) / contentWidth, height: (bottom - top) / contentHeight }
}

async function captureCameraPhoto() {
  const captureStartedAt = performance.now()
  try {
    capturedPositioningDiagnostics.value = yoloPoseExperimentEnabled ? structuredClone(livePositioning.value) : null
    const photo = await capturePhoto(cameraVideo.value, {
      mirror: currentFacingMode.value === 'user',
      portrait: isPhysicalPortrait.value,
    })
    const activePositioningCycle = positioningCyclePromise
    stopCamera()
    if (activePositioningCycle) await activePositioningCycle
    const loaded = await loadImageFile(photo, true, captureStartedAt)
    if (!loaded) return

    if (isNativeApp) await saveCurrentPhotoToGallery()
  } catch (error) {
    console.error('拍攝照片失敗：', error)
    cameraMessage.value = error.message || '拍攝照片失敗，請再試一次。'
  }
}

async function saveCurrentPhotoToGallery() {
  const photo = capturedPhotoFile.value
  if (!photo || gallerySaveState.value === 'saving') return

  gallerySaveState.value = 'saving'
  gallerySaveMessage.value = isNativeApp ? '正在將照片存入相簿…' : '正在開啟照片分享…'

  try {
    if (isNativeApp) {
      await savePhotoToNativeGallery(photo)
      gallerySaveState.value = 'saved'
      gallerySaveMessage.value = Capacitor.getPlatform() === 'android'
        ? '照片已存入 Cleanroom Inspection 相簿。'
        : '照片已存入裝置照片圖庫。'
      return
    }

    const result = await sharePhotoToGallery(photo)
    if (result === 'shared') {
      gallerySaveState.value = 'shared'
      gallerySaveMessage.value = '請在分享面板選擇「儲存影像」存入相簿。'
    } else {
      gallerySaveState.value = 'downloaded'
      gallerySaveMessage.value = '瀏覽器不支援照片分享，照片已下載；可從「檔案」分享至相簿。'
    }
  } catch (error) {
    if (error?.name === 'AbortError') {
      gallerySaveState.value = 'available'
      gallerySaveMessage.value = '已取消分享，照片尚未存入相簿。'
      return
    }

    console.error('儲存拍攝照片至相簿失敗：', error)
    gallerySaveState.value = 'failed'
    gallerySaveMessage.value = isNativeApp
      ? '照片未能存入相簿，請確認相簿權限後再試一次。'
      : '無法分享照片，請重新操作。'
  }
}

async function startOrientationTracking() {
  if (orientationTrackingActive) return

  const permissionApis = [window.DeviceOrientationEvent, window.DeviceMotionEvent]
    .filter((api) => typeof api?.requestPermission === 'function')
  if (permissionApis.length) {
    const permissionRequests = permissionApis.map((api) => {
      try {
        return api.requestPermission()
      } catch (error) {
        return Promise.reject(error)
      }
    })
    const permissions = await Promise.allSettled(permissionRequests)
    if (!permissions.some((permission) => permission.status === 'fulfilled' && permission.value === 'granted')) return
  }

  window.addEventListener('deviceorientation', handleDeviceOrientation, { passive: true })
  window.addEventListener('devicemotion', handleDeviceMotion, { passive: true })
  window.addEventListener('orientationchange', handleWindowOrientationChange, { passive: true })
  orientationTrackingActive = true
}

function handleDeviceOrientation(event) {
  if (event.beta == null || event.gamma == null) return

  const beta = Math.abs(event.beta)
  const gamma = Math.abs(event.gamma)
  if (beta > gamma + 20) isPhysicalPortrait.value = true
  else if (gamma > beta + 20) isPhysicalPortrait.value = false
}

function handleDeviceMotion(event) {
  const gravity = event.accelerationIncludingGravity
  if (!gravity || gravity.x == null || gravity.y == null) return

  const horizontalGravity = Math.abs(gravity.x)
  const verticalGravity = Math.abs(gravity.y)
  if (verticalGravity > horizontalGravity + 2) isPhysicalPortrait.value = true
  else if (horizontalGravity > verticalGravity + 2) isPhysicalPortrait.value = false
}

function handleWindowOrientationChange() {
  // Use the viewport as a fallback on devices where motion events are unavailable.
  isPhysicalPortrait.value = window.innerHeight > window.innerWidth
}

function stopOrientationTracking() {
  if (!orientationTrackingActive) return
  window.removeEventListener('deviceorientation', handleDeviceOrientation)
  window.removeEventListener('devicemotion', handleDeviceMotion)
  window.removeEventListener('orientationchange', handleWindowOrientationChange)
  orientationTrackingActive = false
}

async function handleImageSelected(event) {
  const [file] = event.target.files ?? []
  event.target.value = ''
  if (!file) return

  stopCamera()
  await loadImageFile(file)
}

async function findCalibrationTargets(image) {
  if (!isDevelopmentBuild || !image?.sourceBlob || !globalThis.crypto?.subtle) return []
  try {
    const bytes = await globalThis.crypto.subtle.digest('SHA-256', await image.sourceBlob.arrayBuffer())
    const hash = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
    return getRoiCalibrationTargets(hash)
  } catch {
    return []
  }
}

async function loadImageFile(file, isCameraCapture = false, pipelineStart = performance.now()) {
  clearRoiSelection()
  calibrationTargetBoxes.value = []
  saveError.value = ''
  saveSuccess.value = ''
  capturedPhotoFile.value = isCameraCapture ? file : null
  if (!isCameraCapture) capturedPositioningDiagnostics.value = null
  gallerySaveState.value = isCameraCapture ? 'available' : ''
  gallerySaveMessage.value = isCameraCapture && !isNativeApp
    ? '點選「儲存到相簿」，再於 iPad 分享面板選擇「儲存影像」。'
    : ''
  imageUnavailable.value = false
  pipelineStartedAt.value = pipelineStart
  photoDecodeMs.value = null
  poseWallMs.value = null
  poseInitializationMs.value = null
  poseInitializationState.value = 'unknown'
  roiGenerationMs.value = null
  try {
    const decodeStart = performance.now()
    selectedImage.value = isCameraCapture
      ? await createCapturedImage(file)
      : await createSelectedImage(file)
    selectedImage.value = { ...selectedImage.value, capturedAt: isCameraCapture ? new Date().toISOString() : null }
    const loadedImage = selectedImage.value
    photoDecodeMs.value = performance.now() - decodeStart
    const matchedTargets = await findCalibrationTargets(loadedImage)
    if (selectedImage.value?.sourceBlob === loadedImage.sourceBlob) calibrationTargetBoxes.value = matchedTargets
    inspectionResult.value = null
    experimentalRuleResult.value = null
    inspectionState.value = 'preview'
    dynamicRois.value = []
    inspectionRoiSet.value = null
    subRoiGenerationMs.value = null
    poseResult.value = null
    livePpeDetection.value = null
    spatialComparison.value = null
    footwearPersonMask.value = null
    shoeRoiAdaptation.value = { mode: 'existing-range', reasonCode: 'analysis_pending', evidenceStrength: 0 }
    poseInferenceMs.value = null
    if (roiSource.value === 'AUTO') await runPoseDetection(selectedImage.value.drawable)
    else poseState.value = 'manual'
    if (roiSource.value === 'MANUAL') refreshLatestDiagnosticReport()
    return true
  } catch (error) {
    console.error('讀取檢查照片失敗：', error)
    saveError.value = error.message || '照片讀取失敗，請改選其他圖片。'
    poseResult.value = { detected: false, reason: 'image_error' }
    poseState.value = 'failed'
    setLatestDiagnosticReport(createDiagnosticReport({ image: selectedImage.value, pose: poseResult.value, timings: { poseWallMs: poseWallMs.value }, photoDecodeMs: photoDecodeMs.value }))
    return false
  }
}

async function runPoseDetection(image) {
  poseState.value = 'processing'
  poseResult.value = null
  footwearPersonMask.value = null
  dynamicRois.value = []
  inspectionRoiSet.value = null
  subRoiGenerationMs.value = null
  poseInferenceMs.value = null
  poseWallMs.value = null
  roiGenerationMs.value = null

  const initializationBefore = getPoseInitializationMetrics()
  const poseStart = performance.now()
  const footMethod = getFootDecisionMethod()
  const result = await detectPose(image, { includeSegmentationMasks: yoloPoseExperimentEnabled || [FOOT_DECISION_METHOD_HYBRID_EXPERIMENT, FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT].includes(footMethod) })
  const { personSegmentationMask, ...poseOutput } = result
  poseOutput.coordinateSystem = 'normalized-0-1-of-oriented-source'
  poseOutput.canonicalSourceSize = { width: selectedImage.value.width, height: selectedImage.value.height }
  poseOutput.analysisInputSize = { width: selectedImage.value.drawable.width, height: selectedImage.value.drawable.height }
  poseOutput.analysisToSourceTransform = selectedImage.value.coordinateTransform
  footwearPersonMask.value = personSegmentationMask || null
  poseWallMs.value = performance.now() - poseStart
  const initializationAfter = getPoseInitializationMetrics()
  poseInitializationMs.value = initializationAfter.initializationMs
  poseInitializationState.value = initializationBefore.initialized ? 'warm' : 'cold-start'
  poseResult.value = poseOutput
  shoeRoiAdaptation.value = measureShoeRoiMode(image, result.landmarks)
  poseInferenceMs.value = result.inferenceMs
  if (!result.detected) {
    poseState.value = 'failed'
    refreshLatestDiagnosticReport()
    await runUnknownDemoDecision(result.reason || '未偵測到完整人體。')
    return
  }

  const validation = validateCompleteBody(result.landmarks)
  if (!validation.valid) {
    poseResult.value = { ...poseOutput, detected: false, personDetected: true, reason: validation.reason, validation }
    poseState.value = 'failed'
    refreshLatestDiagnosticReport()
    await runUnknownDemoDecision(validation.reason || '照片未完整包含人體。')
    return
  }

  try {
    const roiStart = performance.now()
    inspectionRoiSet.value = createInspectionRoiSetFromPose(result.landmarks, result.sourceSize)
    dynamicRois.value = inspectionRoiSet.value.mainRois
    roiGenerationMs.value = inspectionRoiSet.value.timings?.mainRoiMs ?? performance.now() - roiStart
    subRoiGenerationMs.value = inspectionRoiSet.value.timings?.subRoiMs ?? 0
    poseState.value = 'success'
    refreshLatestDiagnosticReport()
    await runFormalInspection()
  } catch (error) {
    console.error('根據人體關鍵點建立 ROI 失敗：', error)
    poseResult.value = { ...poseOutput, detected: false, personDetected: true, reason: error.reason ?? 'incomplete_body' }
    dynamicRois.value = []
    inspectionRoiSet.value = null
    subRoiGenerationMs.value = null
    poseState.value = 'failed'
    refreshLatestDiagnosticReport()
    await runUnknownDemoDecision(error.reason || error.message || 'Dynamic ROI 無法可靠建立。')
  }
}

async function runUnknownDemoDecision(reason) {
  if (!selectedImage.value) return
  const unavailable = (id) => ({ status: 'unavailable', reason })
  const roiSet = {
    mainRois: [],
    subRois: { hood: unavailable('hood'), mask: unavailable('mask'), collar: unavailable('collar'), fullSuit: unavailable('fullSuit'), zipper: unavailable('zipper') },
    unavailableReason: reason,
  }
  try {
    let result = await runInspection(selectedImage.value.drawable || selectedImage.value.previewUrl, roiSet, {
      sourceBlob: selectedImage.value.sourceBlob,
      maskNoseCoverageExperiment: isDevelopmentBuild,
      upstreamTimings: {
        photoDecodeMs: photoDecodeMs.value,
        poseInferenceMs: poseInferenceMs.value,
        poseWallMs: poseWallMs.value,
        mainRoiGenerationMs: roiGenerationMs.value,
        pipelineStartedAt: pipelineStartedAt.value,
      },
    })
    if (yoloPoseExperimentEnabled) result = await runPpePoseExperiment(result, roiSet)
    result.imagePath = selectedImage.value.previewUrl
    if (experimentalRuleResult.value) experimentalRuleResult.value.timings.endToEndMs = result.timings.endToEndMs ?? null
    inspectionResult.value = result
    inspectionState.value = 'result'
    recordDiagnosticDecision(result, { totalProcessingMs: result.timings.endToEndMs }, experimentalRuleResult.value)
  } catch (error) {
    console.error('建立 UNKNOWN Demo 結果失敗：', error)
    inspectionResult.value = null
    inspectionState.value = 'preview'
  }
}

function refreshLatestDiagnosticReport() {
  setLatestDiagnosticReport(createDiagnosticReport({
    image: selectedImage.value,
    pose: poseResult.value,
    roiSet: inspectionRoiSet.value,
    timings: {
      poseWallMs: poseWallMs.value,
      poseSegmentationMaskCopyMs: poseResult.value?.segmentationMaskCopyMs,
      poseInitializationMs: poseInitializationMs.value,
      roiGenerationMs: roiGenerationMs.value,
      coldStartMs: poseInitializationState.value === 'cold-start' ? poseInitializationMs.value : null,
      warmInferenceMs: poseInitializationState.value === 'warm' ? poseInferenceMs.value : null,
    },
    cameraPositioning: capturedPositioningDiagnostics.value,
    ppeDetection: livePpeDetection.value,
    photoDecodeMs: photoDecodeMs.value,
  }))
}

function handleRoiSourceChange() {
  if (roiSource.value === 'MANUAL') {
    poseState.value = selectedImage.value ? 'manual' : 'idle'
    dynamicRois.value = []
    inspectionRoiSet.value = null
    subRoiGenerationMs.value = null
    return
  }
  if (selectedImage.value?.previewUrl && poseState.value !== 'success') {
    void runPoseDetection(selectedImage.value.drawable)
  }
}

async function retakePhoto() {
  resetInspection()
  await startCamera()
}

async function runFormalInspection() {
  if (inspectionState.value === 'analyzing' || poseState.value !== 'success' || !selectedImage.value || !inspectionRoiSet.value) return

  clearCurrentNotices()
  inspectionState.value = 'analyzing'
  const resultStart = performance.now()
  try {
    let result = await runInspection(selectedImage.value.drawable || selectedImage.value.previewUrl, inspectionRoiSet.value, {
      sourceBlob: selectedImage.value.sourceBlob,
      maskNoseCoverageExperiment: isDevelopmentBuild,
      footwearHybrid: {
        personMask: footwearPersonMask.value,
        personMaskError: poseResult.value?.segmentationMaskError,
        landmarks: poseResult.value?.landmarks,
      },
      upstreamTimings: {
        photoDecodeMs: photoDecodeMs.value,
        poseInferenceMs: poseInferenceMs.value,
        mainRoiGenerationMs: roiGenerationMs.value,
        subRoiGenerationMs: subRoiGenerationMs.value,
        pipelineStartedAt: pipelineStartedAt.value,
      },
    })
    if (yoloPoseExperimentEnabled) result = await runPpePoseExperiment(result, inspectionRoiSet.value)
    result.imagePath = selectedImage.value.previewUrl
    const uiUpdateStart = performance.now()
    inspectionResult.value = result
    inspectionState.value = 'result'
    await nextTick()
    result.timings.uiUpdateMs = Math.round((performance.now() - uiUpdateStart) * 10) / 10
    result.timings.endToEndMs = pipelineStartedAt.value === null
      ? Math.round((performance.now() - resultStart) * 10) / 10
      : Math.round((performance.now() - pipelineStartedAt.value) * 10) / 10
    if (experimentalRuleResult.value) experimentalRuleResult.value.timings.endToEndMs = result.timings.endToEndMs
    recordDiagnosticDecision(result, { uiUpdateMs: result.timings.uiUpdateMs, totalProcessingMs: result.timings.endToEndMs }, experimentalRuleResult.value)
  } catch (error) {
    console.error('執行穿戴判定服務失敗：', error)
    inspectionState.value = 'preview'
    saveError.value = error.message || '判定服務執行失敗。'
  }
}

async function runPpePoseExperiment(baseResult, roiSet) {
  const fusionStartedAt = performance.now()
  const image = selectedImage.value.drawable || selectedImage.value.previewUrl
  const [detection, personDetection] = await Promise.all([detectYoloPpeModel(image, {
    modelVersion: YOLO_PPE_MODEL_VERSION,
    modelUrl: YOLO_PPE_MODEL_URL,
    modelSha256: YOLO_PPE_MODEL_SHA256,
    classNames: YOLO_PPE_CLASSES,
    config: YOLO_PPE_CONFIG,
  }), detectPeople(image)])
  const inferenceSize = detection.sourceSize || { width: selectedImage.value.drawable.width, height: selectedImage.value.drawable.height }
  const sourceSize = { width: selectedImage.value.width, height: selectedImage.value.height }
  const coordinateTransform = createImageCoordinateTransform(sourceSize, inferenceSize)
  const sourceDetections = (detection.detections || []).map((box) => mapImageBoundsToSource(box, coordinateTransform))
  const sourceDetection = {
    ...detection,
    detections: sourceDetections,
    inferenceSize,
    sourceSize,
    coordinateTransform,
    inferencePixelDetections: detection.detections || [],
  }
  const personInferenceSize = personDetection.sourceSize || inferenceSize
  const personCoordinateTransform = createImageCoordinateTransform(sourceSize, personInferenceSize)
  const sourcePersonDetections = (personDetection.personDetections || personDetection.detections || []).map((box) => mapImageBoundsToSource(box, personCoordinateTransform))
  const sourcePersonDetection = {
    ...personDetection,
    detections: sourcePersonDetections,
    personDetections: sourcePersonDetections,
    inferenceSize: personInferenceSize,
    sourceSize,
    coordinateTransform: personCoordinateTransform,
  }
  const association = associatePpeDetectionsToPose(sourceDetections, roiSet, sourceSize.width, sourceSize.height)
  const landmarks = poseResult.value?.landmarks
  let comparison
  if (landmarks && roiSet?.mainRois?.length) {
    const roiStartedAt = performance.now()
    const legacyRois = createLegacyInspectionRoiSetFromPose(landmarks, sourceSize)
    const candidates = createMultiPointPoseCandidateRois(landmarks, sourceSize, roiSet)
    const calibratedPoseCandidateRois = createCalibratedPoseCandidates(candidates.candidateRois, roiSet.subRois?.fullSuit?.roi, ROI_CALIBRATION_EXPERIMENT_PARAMETERS)
    const roiGenerationMs = Math.round((performance.now() - roiStartedAt) * 10) / 10
    comparison = comparePpePoseRoiMethods({
      detections: sourceDetections,
      personDetections: sourcePersonDetections,
      legacyRoiSet: legacyRois,
      poseCandidateRoiSet: candidates,
      landmarks,
      personModelAvailable: personDetection.available,
      imageWidth: sourceSize.width,
      imageHeight: sourceSize.height,
      personMask: footwearPersonMask.value,
    })
    comparison.timings = { ...comparison.timings, roiGenerationMs }
    comparison.legacyRois = legacyRois.mainRois
    comparison.poseCandidateRois = candidates.candidateRois
    comparison.calibratedPoseCandidateRois = calibratedPoseCandidateRois
    comparison.roiCalibrationVersion = ROI_CALIBRATION_EXPERIMENT_VERSION
    comparison.roiCalibrationDiagnosticOnly = true
    comparison.shoeRoiAdaptation = shoeRoiAdaptation.value
    comparison.adaptiveShoeOverlayRois = applyShoeRoiModeToCandidates(
      calibratedPoseCandidateRois,
      shoeRoiAdaptation.value,
      candidates.existingShoeAnalysisRois,
    ).filter(({ id }) => ['leftFootCandidate', 'rightFootCandidate'].includes(id))
    comparison.poseLandmarkDiagnostics = createPoseLandmarkDiagnostics(landmarks, sourceSize)
    comparison.existingShoeAnalysisRois = candidates.existingShoeAnalysisRois
    comparison.shoeDetection = createShoeDetectionDiagnostic(baseResult, candidates.existingShoeAnalysisRois)
    comparison.personDetection = {
      modelVersion: personDetection.modelVersion,
      modelSha256: personDetection.modelSha256,
      reasonCode: personDetection.reasonCode,
      personCount: sourcePersonDetections.length,
      detections: sourcePersonDetections,
      sourceSize,
      inferenceSize: personInferenceSize,
      coordinateTransform: personCoordinateTransform,
      inferenceMs: personDetection.inferenceMs,
      totalMs: personDetection.totalMs,
    }
    comparison.pose = { inferenceMs: poseResult.value?.inferenceMs, segmentationMaskAvailable: Boolean(footwearPersonMask.value), segmentationMaskError: poseResult.value?.segmentationMaskError || null }
    comparison.ppeDetection = { modelVersion: detection.modelVersion, reasonCode: detection.reasonCode, inferenceMs: detection.inferenceMs, totalMs: detection.totalMs }
  } else {
    comparison = {
      version: 'pose-ppe-spatial-comparison-v1', diagnosticOnly: true, status: 'review', reasonCode: 'pose_or_roi_unavailable',
      coordinateSpace: 'oriented-source-pixels', imageWidth: sourceSize.width, imageHeight: sourceSize.height, A: null, B: null, C: null,
      personDetection: { modelVersion: personDetection.modelVersion, reasonCode: personDetection.reasonCode, personCount: sourcePersonDetections.length, detections: sourcePersonDetections },
      ppeDetection: { modelVersion: detection.modelVersion, reasonCode: detection.reasonCode },
    }
  }
  spatialComparison.value = comparison
  livePpeDetection.value = sourceDetection
  const maskGeometryStartedAt = performance.now()
  const maskCoverageGeometry = analyzeMaskCoverageGeometry({
    detections: sourceDetections,
    detectionAvailable: detection.available !== false,
    landmarks,
    faceRoi: roiSet?.subRois?.mask?.roi,
    imageWidth: sourceSize.width,
    imageHeight: sourceSize.height,
  })
  const maskGeometryMs = Math.round((performance.now() - maskGeometryStartedAt) * 10) / 10
  const ruleEvaluationStartedAt = performance.now()
  experimentalRuleResult.value = createWearEvidenceRuleExperiment({
    baseline: baseResult,
    ppeDetection: sourceDetection,
    associations: association.associations,
    shoeEvidence: createShoeDetectionDiagnostic(baseResult, comparison.existingShoeAnalysisRois || []),
    maskCoverageGeometry,
    applicability: { garment: 'APPLICABILITY_UNCONFIRMED', zipper: 'APPLICABILITY_UNCONFIRMED' },
  })
  experimentalRuleResult.value.timings = {
    personYoloMs: personDetection.totalMs ?? null,
    ppeYoloMs: detection.totalMs ?? null,
    poseMs: poseResult.value?.inferenceMs ?? null,
    roiGenerationMs: comparison.timings?.roiGenerationMs ?? null,
    roiComparisonMs: comparison.timings?.comparisonMs ?? null,
    maskGeometryMs,
    ruleEvaluationMs: Math.round((performance.now() - ruleEvaluationStartedAt) * 10) / 10,
    experimentTotalMs: Math.round((performance.now() - fusionStartedAt) * 10) / 10,
  }
  recordDiagnosticSpatialComparison(comparison, { personDetection, ppeDetection: sourceDetection })
  return baseResult
}

function createShoeDetectionDiagnostic(result, existingShoeAnalysisRois) {
  const left = result?.regions?.leftFoot?.analysisEvidence
  const right = result?.regions?.rightFoot?.analysisEvidence
  const detector = left?.detector || right?.detector || null
  return {
    modelVersion: left?.model?.version || right?.model?.version || null,
    available: detector?.available ?? null,
    reasonCode: detector?.reasonCode || null,
    detections: detector?.detections || [],
    existingShoeAnalysisRois,
    perFoot: {
      leftFoot: left ? { associatedDetection: left.detector?.associatedDetection || null, roi: left.detector?.poseFootRoi || null, reasonCode: left.reasonCode || null } : null,
      rightFoot: right ? { associatedDetection: right.detector?.associatedDetection || null, roi: right.detector?.poseFootRoi || null, reasonCode: right.reasonCode || null } : null,
    },
  }
}

function itemStatus(key) {
  if (inspectionState.value !== 'result') return 'UNKNOWN'
  const item = inspectionResult.value?.items?.[key]
  return item?.status || (item?.passed === true ? 'PASS' : item?.passed === false ? 'NG' : 'UNKNOWN')
}

function itemResult(key) {
  if (inspectionState.value === 'analyzing') return '分析中…'
  if (inspectionState.value !== 'result') return '等待檢查'
  return statusLabel(itemStatus(key))
}

function itemReason(key) {
  if (inspectionState.value !== 'result' || itemStatus(key) !== 'NG') return ''
  return inspectionResult.value?.items?.[key]?.reason || '已確認未通過。'
}

function itemIndicator(key) {
  if (inspectionState.value === 'analyzing') return '…'
  if (inspectionState.value !== 'result') return ''
  return itemStatus(key) === 'PASS' ? '✓' : itemStatus(key) === 'NG' ? '×' : '?'
}

function itemResultClass(key) {
  if (inspectionState.value !== 'result') return ''
  const statusClass = itemStatus(key) === 'PASS' ? 'passed' : itemStatus(key) === 'NG' ? 'failed' : 'unknown'
  return `inspection-item--${statusClass}`
}

function combineRoiStatuses(...statuses) {
  if (statuses.includes('NG')) return 'NG'
  if (statuses.length && statuses.every((status) => status === 'PASS')) return 'PASS'
  return 'UNKNOWN'
}

function statusLabel(status) {
  return status === 'PASS' ? '通過' : status === 'NG' ? '未通過' : '無法判定'
}

function maskCoverageLabel(evidence) {
  if (evidence.status === 'PASS_CANDIDATE') return '遮覆候選通過（非正式判定）'
  if (evidence.status === 'NG_CANDIDATE') return '遮覆候選未通過（需覆核）'
  return 'UNKNOWN（不改正式結果）'
}

function maskCoverageReason(reasonCode) {
  return ({
    mask_detector_inference_error: 'YOLO 推論失敗',
    face_roi_invalid: '臉部 ROI 不可用',
    mask_detection_missing: '未偵測到口罩，不能據此判 NG',
    mask_detection_not_associated_to_face: '口罩框未能配對臉部',
    required_face_landmarks_unreliable: '鼻／嘴關鍵點品質不足',
    mask_box_contains_nose_and_mouth_landmarks: '鼻與嘴關鍵點位於口罩框內',
    mask_box_covers_mouth_but_is_clearly_below_nose: '嘴部在框內、鼻點明確在框外',
    mask_box_coverage_ambiguous: '偵測框與口鼻遮覆證據含糊',
  })[reasonCode] || '缺少足夠遮覆證據'
}

function itemRegionSummary(key) {
  const labels = {
    suit: [['fullSuit', '連身衣'], ['zipper', '拉鍊']],
    gloves: [['leftHand', '左手套'], ['rightHand', '右手套']],
    shoes: [['leftFoot', '左無塵鞋'], ['rightFoot', '右無塵鞋']],
  }
  return (labels[key] || []).map(([regionId, label]) => `${label} ${statusLabel(inspectionResult.value?.regions?.[regionId]?.status || 'UNKNOWN')}`).join(' · ')
}

function selectRoi(roi) {
  selectedRoiId.value = roi.id
  selectedRoiPreview.value = ''
  const source = selectedImage.value?.drawable
  if (!source || !roi?.width || !roi?.height) return
  try {
    selectedRoiPreview.value = cropRoiImage(source, roi).image.toDataURL('image/jpeg', 0.82)
  } catch (error) {
    console.warn('無法建立 ROI 裁切預覽：', error)
  }
}

function clearRoiSelection() {
  selectedRoiId.value = null
  selectedRoiPreview.value = ''
}

function resetInspection() {
  stopCamera()
  inspectionState.value = 'idle'
  inspectionResult.value = null
  experimentalRuleResult.value = null
  selectedImage.value = null
  poseResult.value = null
  footwearPersonMask.value = null
  shoeRoiAdaptation.value = { mode: 'existing-range', reasonCode: 'reset', evidenceStrength: 0 }
  dynamicRois.value = []
  inspectionRoiSet.value = null
  subRoiGenerationMs.value = null
  poseState.value = 'idle'
  poseInferenceMs.value = null
  poseWallMs.value = null
  poseInitializationMs.value = null
  poseInitializationState.value = 'unknown'
  roiGenerationMs.value = null
  photoDecodeMs.value = null
  pipelineStartedAt.value = null
  capturedPhotoFile.value = null
  capturedPositioningDiagnostics.value = null
  livePpeDetection.value = null
  gallerySaveState.value = ''
  gallerySaveMessage.value = ''
  clearRoiSelection()
  imageUnavailable.value = false
  clearCurrentNotices()
}

function clearCurrentNotices() {
  saveError.value = ''
  saveSuccess.value = ''
  window.clearTimeout(saveSuccessTimer)
}

async function confirmInspection() {
  if (inspectionState.value !== 'result' || isSaving.value || !canSaveResult.value) return

  isSaving.value = true
  saveError.value = ''
  try {
    await insertInspection({
      ...inspectionResult.value,
      imageWidth: selectedImage.value?.width,
      imageHeight: selectedImage.value?.height,
      roiAnnotations: overlayRois.value,
    })
    resetInspection()
    saveSuccess.value = '檢查紀錄已儲存。'
    saveSuccessTimer = window.setTimeout(() => { saveSuccess.value = '' }, 3200)
  } catch (error) {
    console.error('儲存檢查紀錄失敗：', error)
    saveError.value = error.message || '儲存失敗，請確認本機資料庫後再試一次。'
  } finally {
    isSaving.value = false
  }
}

onBeforeUnmount(() => {
  stopCamera()
  window.clearTimeout(saveSuccessTimer)
})
</script>
