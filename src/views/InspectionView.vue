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

        <div class="camera-stage" :class="{
          'camera-stage--active': (displayedImage && !imageUnavailable) || cameraStream,
          'camera-stage--live': cameraStream,
          'camera-stage--photo': !cameraStream && selectedImage && !imageUnavailable,
          'camera-stage--portrait': !cameraStream && isPortraitPhoto,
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
            class="camera-guide camera-guide--live"
            aria-hidden="true"
          >
            <span class="camera-guide__corner camera-guide__corner--top-left"></span>
            <span class="camera-guide__corner camera-guide__corner--top-right"></span>
            <span class="camera-guide__corner camera-guide__corner--bottom-left"></span>
            <span class="camera-guide__corner camera-guide__corner--bottom-right"></span>
            <span class="camera-guide-caption">請將全身置於框線範圍內</span>
          </div>
          <div
            v-else-if="!cameraStream && displayedImage && !imageUnavailable && selectedImage?.width && selectedImage?.height"
            class="inspection-image-stage"
          >
            <img
              class="inspection-preview-image"
              :src="displayedImage"
              alt="穿戴檢查照片預覽"
              @error="imageUnavailable = true"
            >
            <RoiOverlay
              v-if="showRoiDebug && rois.length"
              :rois="rois"
              :image-width="selectedImage.width"
              :image-height="selectedImage.height"
              :show-labels="true"
            />
            <PoseOverlay
              v-if="showPoseDebug && poseResult?.landmarks"
              :landmarks="poseResult.landmarks"
              :visibility-threshold="POSE_CONFIG.visibilityThreshold"
            />
          </div>
          <img
            v-else-if="!cameraStream && displayedImage && !imageUnavailable"
            class="inspection-preview-image"
            :src="displayedImage"
            alt="穿戴檢查照片預覽"
            @error="imageUnavailable = true"
          >
          <div v-else-if="!cameraStream" class="camera-empty-state">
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
        <p v-if="roiTestPhotoMessage" class="roi-test-photo-message" role="status">{{ roiTestPhotoMessage }}</p>
        <div v-if="poseState !== 'idle'" class="pose-feedback" :class="`pose-feedback--${poseState}`" role="status" aria-live="polite">
          <strong>{{ poseMessage }}</strong>
          <span v-if="poseState === 'failed'">請確認頭部、雙手及雙腳皆完整位於拍攝框內</span>
          <small v-if="poseInferenceMs !== null">Pose：{{ poseInferenceMs }} ms</small>
        </div>
        <p v-if="gallerySaveMessage" class="gallery-save-message" :class="`gallery-save-message--${gallerySaveState}`" role="status">
          {{ gallerySaveMessage }}
        </p>
        <div v-if="selectedImage?.width && selectedImage?.height" class="pose-debug-controls" aria-label="人體定位開發工具">
          <label class="roi-debug-toggle">
            <input v-model="showPoseDebug" type="checkbox">
            顯示人體關鍵點
          </label>
          <label class="roi-debug-toggle">
            <input v-model="showRoiDebug" type="checkbox">
            顯示辨識區域
          </label>
          <label class="roi-source-select">
            ROI Source
            <select v-model="roiSource" @change="handleRoiSourceChange">
              <option value="AUTO">AUTO</option>
              <option value="MANUAL">MANUAL</option>
            </select>
          </label>
        </div>
        <ReferenceRoiComparison
          :image-src="selectedImage?.previewUrl || ''"
          :image-width="selectedImage?.width || 0"
          :image-height="selectedImage?.height || 0"
          :current-rois="roiSource === 'AUTO' && poseState === 'success' ? dynamicRois : []"
          :pose-landmarks="poseResult?.landmarks || null"
          :current-roi-ms="roiGenerationMs"
          :pose-wall-ms="poseWallMs"
          :pose-inference-ms="poseInferenceMs"
          :pose-initialization-ms="poseInitializationMs"
          :pose-initialization-state="poseInitializationState"
          :photo-decode-ms="photoDecodeMs"
          :pipeline-started-at="pipelineStartedAt"
          :auto-compare-token="autoCompareToken"
          :comparison-enabled="roiSource === 'AUTO' && poseState === 'success'"
        />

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

        <ol class="inspection-items">
          <li v-for="(item, index) in inspectionItems" :key="item" :class="itemResultClass(itemKeys[index])">
            <span class="inspection-item__index">0{{ index + 1 }}</span>
            <span class="inspection-item__name">
              {{ item }}
              <small v-if="itemReason(itemKeys[index])" class="inspection-item__reason">
                <b>✕ 未通過</b><span>{{ itemReason(itemKeys[index]) }}</span>
              </small>
              <small v-else class="inspection-item__state" :class="{ 'inspection-item__state--done': inspectionState === 'result' }">
                {{ itemResult(itemKeys[index]) }}
              </small>
            </span>
            <span class="inspection-item__status-indicator" :class="{ 'inspection-item__status-indicator--done': inspectionState === 'result' }" aria-hidden="true">{{ itemIndicator(itemKeys[index]) || '○' }}</span>
          </li>
        </ol>

        <p v-if="saveError" class="inspection-save-error" role="alert">{{ saveError }}</p>
        <p v-if="saveSuccess" class="inspection-inline-message inspection-inline-message--success" role="status">{{ saveSuccess }}</p>
      </aside>

      <div class="inspection-actions">
        <template v-if="inspectionState === 'result'">
          <button class="action-button action-button--primary" type="button" :disabled="isSaving" @click="confirmInspection">
            {{ isSaving ? '儲存中…' : '確認結果' }}
          </button>
        </template>
        <div v-else class="dev-tools" aria-label="開發測試模式">
          <span class="dev-tools__label">開發測試</span>
          <button class="action-button action-button--compact" type="button" :disabled="inspectionState === 'analyzing' || isSaving" @click="loadRoiTestPhoto">
            載入 ROI 測試照片
          </button>
          <button class="action-button action-button--compact" type="button" :disabled="inspectionState === 'analyzing' || isSaving" @click="runSimulation('pass')">
            {{ inspectionState === 'analyzing' ? '分析中…' : '模擬通過' }}
          </button>
          <button class="action-button action-button--compact action-button--danger" type="button" :disabled="inspectionState === 'analyzing' || isSaving" @click="runSimulation('ng')">
            {{ inspectionState === 'analyzing' ? '分析中…' : '模擬未通過' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { Capacitor } from '@capacitor/core'
import RoiOverlay from '../components/inspection/RoiOverlay.vue'
import PoseOverlay from '../components/inspection/PoseOverlay.vue'
import ReferenceRoiComparison from '../components/inspection/ReferenceRoiComparison.vue'
import { insertInspection, inspectionItems } from '../services/database'
import {
  capturePhoto,
  createCapturedImage,
  selectImage as createSelectedImage,
  startCameraPreview,
  stopCameraPreview,
  switchCamera as switchCameraPreview,
} from '../services/imageSourceService'
import { simulatePassInspection, simulateNgInspection } from '../services/inspectionService'
import { createRoisFromPose, getManualRois, validateCompleteBody } from '../services/ai/roiService'
import { detectPose, getPoseInitializationMetrics, POSE_CONFIG } from '../services/ai/poseService'
import { savePhotoToNativeGallery, sharePhotoToGallery } from '../services/photoGalleryService'
import '../assets/styles/InspectionView.css'

const itemKeys = ['hood', 'mask', 'suit', 'gloves', 'shoes']
const inspectionState = ref('idle')
const selectedImage = ref(null)
const inspectionResult = ref(null)
const imageInput = ref(null)
const cameraVideo = ref(null)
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
const showRoiDebug = ref(true)
const showPoseDebug = ref(true)
const roiSource = ref('AUTO')
const poseState = ref('idle')
const poseResult = ref(null)
const dynamicRois = ref([])
const poseInferenceMs = ref(null)
const poseWallMs = ref(null)
const poseInitializationMs = ref(null)
const poseInitializationState = ref('unknown')
const roiGenerationMs = ref(null)
const photoDecodeMs = ref(null)
const pipelineStartedAt = ref(null)
const autoCompareToken = ref(0)
const roiTestPhotoMessage = ref('')
const capturedPhotoFile = ref(null)
const gallerySaveState = ref('')
const gallerySaveMessage = ref('')
const isNativeApp = Capacitor.isNativePlatform()
const manualRois = getManualRois()
const rois = computed(() => roiSource.value === 'MANUAL'
  ? manualRois
  : poseResult.value?.detected
    ? dynamicRois.value
    : [])
let saveSuccessTimer
let cameraOperationId = 0
let orientationTrackingActive = false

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
    ? `相機已啟用 · ${currentFacingMode.value === 'user' ? '前鏡頭' : '後鏡頭'}`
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
  return inspectionResult.value.passed ? 'pending-badge--passed' : 'pending-badge--failed'
})
const resultIcon = computed(() => {
  if (inspectionState.value === 'analyzing') return '…'
  if (inspectionState.value !== 'result') return '…'
  return inspectionResult.value.passed ? '✓' : '×'
})
const resultTitle = computed(() => {
  if (inspectionState.value === 'analyzing') return '分析中'
  if (inspectionState.value !== 'result') return '待檢查'
  return inspectionResult.value.passed ? '通過' : '未通過'
})
const resultDescription = computed(() => {
  if (inspectionState.value === 'analyzing') return '請稍候'
  if (inspectionState.value !== 'result') return '等待穿戴檢查結果'
  return inspectionResult.value.passed ? 'PASS' : 'NG'
})
const gallerySaveButtonLabel = computed(() => gallerySaveState.value === 'saving'
  ? '儲存中…'
  : gallerySaveState.value === 'shared' || gallerySaveState.value === 'downloaded'
    ? '再次儲存照片'
    : '儲存到相簿')

function selectImage() {
  imageInput.value?.click()
}

async function loadRoiTestPhoto() {
  roiTestPhotoMessage.value = ''
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}test-images/vendor_person_01.jpg`)
    if (!response.ok) throw new Error('ROI test photo is not available')

    const blob = await response.blob()
    const file = new File([blob], 'vendor_person_01.jpg', { type: blob.type || 'image/jpeg' })
    stopCamera()
    await loadImageFile(file)
  } catch (error) {
    console.info('ROI 測試照片尚未放入 public/test-images。', error)
    roiTestPhotoMessage.value = '尚未放入 ROI 測試照片'
  }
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

async function captureCameraPhoto() {
  const captureStartedAt = performance.now()
  try {
    const photo = await capturePhoto(cameraVideo.value, {
      mirror: currentFacingMode.value === 'user',
      portrait: isPhysicalPortrait.value,
    })
    stopCamera()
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

async function loadImageFile(file, isCameraCapture = false, pipelineStart = performance.now()) {
  saveError.value = ''
  saveSuccess.value = ''
  roiTestPhotoMessage.value = ''
  capturedPhotoFile.value = isCameraCapture ? file : null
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
    photoDecodeMs.value = performance.now() - decodeStart
    inspectionResult.value = null
    inspectionState.value = 'preview'
    dynamicRois.value = []
    poseResult.value = null
    poseInferenceMs.value = null
    if (roiSource.value === 'AUTO') await runPoseDetection(selectedImage.value.previewUrl)
    else poseState.value = 'manual'
    autoCompareToken.value += 1
    return true
  } catch (error) {
    console.error('讀取檢查照片失敗：', error)
    saveError.value = error.message || '照片讀取失敗，請改選其他圖片。'
    poseResult.value = { detected: false, reason: 'image_error' }
    poseState.value = 'failed'
    return false
  }
}

async function runPoseDetection(image) {
  poseState.value = 'processing'
  poseResult.value = null
  dynamicRois.value = []
  poseInferenceMs.value = null
  poseWallMs.value = null
  roiGenerationMs.value = null

  const initializationBefore = getPoseInitializationMetrics()
  const poseStart = performance.now()
  const result = await detectPose(image)
  poseWallMs.value = performance.now() - poseStart
  const initializationAfter = getPoseInitializationMetrics()
  poseInitializationMs.value = initializationAfter.initializationMs
  poseInitializationState.value = initializationBefore.initialized ? 'warm' : 'cold-start'
  poseResult.value = result
  poseInferenceMs.value = result.inferenceMs
  if (!result.detected) {
    poseState.value = 'failed'
    return
  }

  const validation = validateCompleteBody(result.landmarks)
  if (!validation.valid) {
    poseResult.value = { ...result, detected: false, personDetected: true, reason: validation.reason, validation }
    poseState.value = 'failed'
    return
  }

  try {
    const roiStart = performance.now()
    dynamicRois.value = createRoisFromPose(result.landmarks)
    roiGenerationMs.value = performance.now() - roiStart
    poseState.value = 'success'
  } catch (error) {
    console.error('根據人體關鍵點建立 ROI 失敗：', error)
    poseResult.value = { ...result, detected: false, personDetected: true, reason: error.reason ?? 'incomplete_body' }
    dynamicRois.value = []
    poseState.value = 'failed'
  }
}

function handleRoiSourceChange() {
  if (roiSource.value === 'MANUAL') {
    poseState.value = selectedImage.value ? 'manual' : 'idle'
    dynamicRois.value = []
    return
  }
  if (selectedImage.value?.previewUrl && poseState.value !== 'success') {
    void runPoseDetection(selectedImage.value.previewUrl)
  }
}

async function retakePhoto() {
  resetInspection()
  await startCamera()
}

async function runSimulation(type) {
  clearCurrentNotices()
  imageUnavailable.value = false
  inspectionResult.value = null
  inspectionState.value = 'analyzing'

  await new Promise((resolve) => window.setTimeout(resolve, 550))
  const result = type === 'pass' ? simulatePassInspection() : simulateNgInspection()
  if (selectedImage.value?.previewUrl) result.imagePath = selectedImage.value.previewUrl
  inspectionResult.value = result
  inspectionState.value = 'result'
}

function itemResult(key) {
  if (inspectionState.value === 'analyzing') return '分析中…'
  if (inspectionState.value !== 'result') return '等待檢查'
  return inspectionResult.value.items[key].passed ? '通過' : '未通過'
}

function itemReason(key) {
  if (inspectionState.value !== 'result') return ''
  return inspectionResult.value.items[key].reason ?? ''
}

function itemIndicator(key) {
  if (inspectionState.value === 'analyzing') return '…'
  if (inspectionState.value !== 'result') return ''
  return inspectionResult.value.items[key].passed ? '✓' : '×'
}

function itemResultClass(key) {
  if (inspectionState.value !== 'result') return ''
  return inspectionResult.value.items[key].passed ? 'inspection-item--passed' : 'inspection-item--failed'
}

function resetInspection() {
  stopCamera()
  inspectionState.value = 'idle'
  inspectionResult.value = null
  selectedImage.value = null
  poseResult.value = null
  dynamicRois.value = []
  poseState.value = 'idle'
  poseInferenceMs.value = null
  poseWallMs.value = null
  poseInitializationMs.value = null
  poseInitializationState.value = 'unknown'
  roiGenerationMs.value = null
  photoDecodeMs.value = null
  pipelineStartedAt.value = null
  capturedPhotoFile.value = null
  gallerySaveState.value = ''
  gallerySaveMessage.value = ''
  imageUnavailable.value = false
  clearCurrentNotices()
}

function clearCurrentNotices() {
  saveError.value = ''
  saveSuccess.value = ''
  window.clearTimeout(saveSuccessTimer)
}

async function confirmInspection() {
  if (inspectionState.value !== 'result' || isSaving.value) return

  isSaving.value = true
  saveError.value = ''
  try {
    await insertInspection(inspectionResult.value)
    resetInspection()
    saveSuccess.value = '檢查紀錄已儲存。'
    saveSuccessTimer = window.setTimeout(() => { saveSuccess.value = '' }, 3200)
  } catch (error) {
    console.error('儲存檢查紀錄失敗：', error)
    saveError.value = '儲存失敗，請確認本機資料庫後再試一次。'
  } finally {
    isSaving.value = false
  }
}

onBeforeUnmount(() => {
  stopCamera()
  window.clearTimeout(saveSuccessTimer)
})
</script>
