<template>
  <section class="inspection-view">
    <div class="inspection-workspace" :class="{
      'inspection-workspace--capture': inspectionState !== 'result' && !debugResultMode,
      'inspection-workspace--camera-ui': !debugResultMode && inspectionState === 'idle',
      'inspection-workspace--result': inspectionState === 'result' && !debugResultMode,
      'inspection-workspace--result-pass': inspectionState === 'result' && !debugResultMode && resultOverallStatus === 'PASS',
      'inspection-workspace--result-ng': inspectionState === 'result' && !debugResultMode && resultOverallStatus === 'NG',
      'inspection-workspace--result-unknown': inspectionState === 'result' && !debugResultMode && resultOverallStatus === 'UNKNOWN',
      'inspection-workspace--debug': debugResultMode,
      'inspection-workspace--roi7-preview': roi7PreviewActive,
    }">
      <Roi7PreviewView
        v-if="roi7PreviewActive"
        :image-url="displayedImage || ''"
        :image-width="selectedImage?.width || 1"
        :image-height="selectedImage?.height || 1"
        :boxes="roi7PreviewResult?.boxes || []"
        :items="ROI7_ITEMS" :verdict="roi7PreviewResult?.verdict"
        :loading="roi7PreviewLoading"
        :error="roi7PreviewError"
        @exit="exitRoi7Preview"
        @select-photo="selectImage"
        @retake="retakePhoto"
      />
      <DebugJudgmentView
        v-else-if="debugResultMode"
        :image-url="displayedImage || ''"
        :image-width="selectedImage?.width || 1"
        :image-height="selectedImage?.height || 1"
        :item-rows="debugPartItems"
        :part-rois="debugPartRois"
        :hand-roi-localization="inspectionResult?.handRoiLocalization"
        :hand-candidate-state="handCandidateState"
        :selected-item="debugSelectedItem"
        :selected-roi="debugSelectedPartRoi"
        :selected-roi-preview="selectedRoiPreview"
        :coordinate-label="selectedRoiCoordinateLabel"
        :position-status-label="selectedRoiPositionLabel"
        :overall-status="resultOverallStatus"
        :overall-label="resultTitle"
        :completed-count="debugCompletedCount"
        :active-mode="overlayViewMode"
        :pose="poseResult"
        :visibility-threshold="POSE_CONFIG.visibilityThreshold"
        :comparison="spatialComparison"
        :detections="inspectionResult?.yoloPoseFusion?.detections || []"
        :associations="inspectionResult?.yoloPoseFusion?.associations || []"
        :comparison-layers="spatialOverlayLayers"
        :baseline-rois="calibrationBaselineRois"
        :manual-targets="calibrationTargetBoxes"
        :calibration-rois="calibrationOverlayRois"
        :can-confirm="canSaveResult"
        :saving="isSaving"
        @mode-change="overlayViewMode = $event"
        @select-item="selectDebugItem"
        @select-roi="selectDebugRoi"
        @return-formal="debugViewEnabled = false"
        @retake="retakePhoto"
        @confirm="confirmInspection"
      />
      <section v-else class="camera-section" aria-labelledby="camera-section-title">
        <div class="panel-heading">
          <h2 id="camera-section-title">{{ $tr("拍攝區域") }}</h2>
          <div class="camera-heading-tools">
            <details class="inspection-camera-settings">
              <summary>{{ $tr("相機設定") }}</summary>
              <div>
                <label>{{ $tr("拍攝倒數") }}
                  <select v-model.number="captureDelay">
                    <option v-for="seconds in [0, 3, 5, 10]" :key="seconds" :value="seconds">{{ $tr((seconds === 0 ? '立即拍攝' : seconds + ' 秒')) }}</option>
                  </select>
                </label>
                <label><input v-model="autoSaveGallery" type="checkbox" @change="configureGalleryAutoSave(autoSaveGallery)"> {{ $tr("自動儲存照片") }}</label>
              </div>
            </details>
            <span class="camera-state" :class="{ 'camera-state--active': cameraStream }" role="status">
              <i aria-hidden="true"></i>{{ $tr((cameraStatus)) }}
            </span>
            <small v-if="debugResultMode && poseState === 'failed'" class="pose-debug-reason">{{ $tr("人體定位原因：") }}{{ $tr((poseResult?.reason || 'unknown')) }}</small>
            <div class="inspection-view-mode" role="group" :aria-label="$tr(&quot;檢查畫面模式&quot;)">
              <button type="button" :aria-pressed="!debugViewEnabled && !roi7PreviewEnabled" :class="{ 'inspection-view-mode__button--active': !debugViewEnabled && !roi7PreviewEnabled }" @click="roi7PreviewEnabled = false; debugViewEnabled = false">{{ $tr("正式") }}</button>
              <button type="button" :aria-pressed="debugViewEnabled" :class="{ 'inspection-view-mode__button--active': debugViewEnabled }" @click="roi7PreviewEnabled = false; debugViewEnabled = true">Debug</button>
              <button type="button" :aria-pressed="roi7PreviewEnabled" :class="{ 'inspection-view-mode__button--active': roi7PreviewEnabled }" @click="activateRoi7Preview">{{ $tr("新版 ROI") }}</button>
            </div>
          </div>
        </div>

        <div ref="cameraStage" class="camera-stage" :style="{ '--camera-zoom': cameraZoom }"
          @touchstart="handleCameraTouchStart" @touchmove="handleCameraTouchMove"
          @touchend="handleCameraTouchEnd" @touchcancel="handleCameraTouchEnd" :class="{
          'camera-stage--active': (displayedImage && !imageUnavailable) || cameraStream,
          'camera-stage--live': cameraStream && !cameraPhotoReview,
          'camera-stage--photo': cameraPhotoReview || (!cameraStream && displayedImage && !imageUnavailable),
          'camera-stage--roi-selected': debugResultMode && Boolean(selectedRoi),
        }">
          <div v-show="(cameraStream && !cameraPhotoReview) || cameraStarting" class="camera-live-frame">
          <div ref="cameraLiveContent" class="camera-live-content">
          <video
            ref="cameraVideo"
            class="inspection-camera-video"
            :class="{
              'inspection-camera-video--mirrored': currentFacingMode === 'user',
              'inspection-camera-video--rotated': rotatePortraitCamera,
            }"
            :style="cameraVideoDisplayStyle"
            @loadedmetadata="updateCameraFrame" @resize="updateCameraFrame"
            autoplay
            muted
            playsinline
            :aria-label="$tr(&quot;即時相機畫面&quot;)"
          ></video>
          </div>
          </div>
          <img
            v-if="cameraFreezeFrameUrl && cameraPhotoCapturing && !nativeCameraActive"
            class="camera-freeze-frame"
            :src="cameraFreezeFrameUrl"
            :alt="$tr(&quot;已拍攝，等待檢查的照片&quot;)"
          >
          <p v-if="cameraPhotoCapturing && !cameraPhotoReview" class="camera-photo-review-status camera-photo-review-status--capture" role="status" aria-live="assertive">
            {{ $tr("已拍攝，正在儲存照片…") }}
          </p>
          <div v-if="cameraStream && cameraCountdown !== null" class="camera-capture-countdown" role="status" aria-live="assertive">
            <strong>{{ $tr((cameraCountdown)) }}</strong>
            <span>{{ $tr("秒後拍攝") }}</span>
          </div>
          <div v-if="cameraStream && !cameraPhotoReview" class="camera-zoom-control" :aria-label="$tr(&quot;鏡頭縮放&quot;)">
            <button type="button" :aria-label="$tr(&quot;縮小&quot;)" :disabled="cameraZoom <= 1" @click="setCameraZoom(cameraZoom - .5)">−</button>
            <button type="button" :aria-label="$tr(&quot;重設為一倍&quot;)" @click="setCameraZoom(1)">{{ $tr((cameraZoom.toFixed(1).replace(/\.0$/, ''))) }}×</button>
            <button type="button" :aria-label="$tr(&quot;放大&quot;)" :disabled="cameraZoom >= 5" @click="setCameraZoom(cameraZoom + .5)">＋</button>
          </div>
          <div
          v-if="(cameraPhotoReview || !cameraStream) && displayedImage && !imageUnavailable && selectedImage?.width && selectedImage?.height"
            class="inspection-image-stage"
            :style="inspectionImageFrameStyle"
          >
            <img
              class="inspection-preview-image"
              :src="displayedImage"
              :alt="$tr(&quot;穿戴檢查照片預覽&quot;)"
              @error="imageUnavailable = true"
            >
            <DetectionOverlay
              v-if="showPassPersonOverlay"
              :source-width="selectedImage.width"
              :source-height="selectedImage.height"
              :position="passPersonOverlayPosition"
              :layers="productionPersonOverlayLayers"
              person-status="pass"
              :person-label="$tr(&quot;穿戴檢查通過&quot;)"
            />
            <RoiOverlay
              v-if="debugResultMode && overlayViewMode === 'parts' && analysisOverlayRois.length"
              :rois="analysisOverlayRois"
              :image-width="selectedImage.width"
              :image-height="selectedImage.height"
              :show-labels="true"
              :compact-labels="true"
              :selected-roi-id="selectedRoiId"
              :interactive="overlayViewMode === 'parts'"
              layer="analysis"
              @select="selectRoi"
              @clear="clearRoiSelection"
            />
            <PoseOverlay
              v-if="debugResultMode && overlayViewMode === 'skeleton' && poseResult?.landmarks"
              :landmarks="poseResult.landmarks"
              :raw-landmarks="poseResult.rawLandmarks"
              :visibility-threshold="POSE_CONFIG.visibilityThreshold"
            />
            <DetectionOverlay
              v-if="debugResultMode && !inspectionResult?.precisionV3 && !inspectionResult?.precisionV4 && ((yoloPoseExperimentEnabled && spatialComparison) || (overlayViewMode !== 'skeleton' && calibrationOverlayRois.length))"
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
            <RoiOverlay
              v-if="!debugResultMode && officialBodyPartOverlayRois.length"
              :rois="officialBodyPartOverlayRois"
              :avoid-rois="displayOverlayRois.filter(({ id }) => ['head', 'hood', 'mask', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'].includes(id))"
              :image-width="selectedImage.width"
              :image-height="selectedImage.height"
              :visible-bounds="formalOverlayVisibleBounds"
              :show-labels="true"
              layer="formal"
              :compact-labels="true"
              :interactive="inspectionState === 'result'"
              :selected-roi-id="focusedFormalOverlayId"
              @select="focusFormalOverlay"
              @clear="clearResultFocus"
            />
            <p
              v-if="cameraPhotoReview && inspectionState !== 'result'"
              class="camera-photo-review-status"
              role="status"
              aria-live="polite"
            >{{ $tr((cameraPhotoWaitMessage)) }}</p>
          </div>
          <img
            v-if="(cameraPhotoReview || !cameraStream) && displayedImage && !imageUnavailable && !(selectedImage?.width && selectedImage?.height)"
            class="inspection-preview-image"
            :src="displayedImage"
            :alt="$tr(&quot;穿戴檢查照片預覽&quot;)"
            @error="imageUnavailable = true"
          >
          <div v-if="!cameraStream && (!displayedImage || imageUnavailable)" class="camera-empty-state">
            <div class="camera-guide" aria-hidden="true">
              <span class="camera-guide__corner camera-guide__corner--top-left"></span>
              <span class="camera-guide__corner camera-guide__corner--top-right"></span>
              <span class="camera-guide__corner camera-guide__corner--bottom-left"></span>
              <span class="camera-guide__corner camera-guide__corner--bottom-right"></span>
            </div>
            <button class="camera-glyph" type="button" :aria-label="$tr(&quot;啟用相機&quot;)" :disabled="inspectionState === 'analyzing' || cameraStarting" @click="startCamera"><CameraIcon name="camera" /></button>
            <strong>{{ $tr((cameraMessage ? '無法啟用即時相機' : modelPreparation === 'error' ? '辨識模型準備失敗' : imageUnavailable ? '照片無法顯示' : '啟動相機開始檢查')) }}</strong>
            <small>{{ $tr((cameraMessage || '也可以從相簿選擇照片')) }}</small>
            <button v-if="modelPreparation !== 'ready'" class="action-button" type="button" @click="selectImage">{{ $tr("從相簿選照片") }}</button>
            <button v-if="cameraMessage" class="action-button" type="button" @click="openSystemCamera">{{ $tr("使用裝置相機") }}</button>
            <button v-if="modelPreparation === 'error'" class="action-button" type="button" @click="prepareInspectionModels">{{ $tr("重新載入模型") }}</button>
            <details v-if="modelPreparation === 'error'" class="model-error-details">
              <summary>{{ $tr("查看錯誤資訊") }}</summary>
              <small>{{ $tr((modelPreparationDetail)) }}</small>
            </details>
          </div>
          <template v-if="!debugResultMode && (inspectionState === 'idle' || (cameraStream && !cameraPhotoReview))">
            <div class="camera-grid" aria-hidden="true"></div>
            <div class="camera-quick-tools">
              <button type="button" class="camera-tool" :aria-label="$tr(&quot;設定拍攝倒數&quot;)" @click="cameraSettingsOpen = true">
                <span class="rotating-icon"><CameraIcon name="timer" /></span> <RotatingLabel :text="captureDelay ? captureDelay + ' 秒' : '立即'" />
              </button>
              <button type="button" class="camera-tool" :aria-pressed="autoSaveGallery" @click="toggleGalleryAutoSave">
                <RotatingLabel :text="autoSaveGallery ? '自動儲存' : '手動儲存'" />
              </button>
              <button
                type="button"
                class="camera-tool camera-tool--roi7-preview"
                :aria-pressed="roi7PreviewEnabled"
                @click="roi7PreviewEnabled ? exitRoi7Preview() : activateRoi7Preview()"
              >{{ roi7PreviewEnabled ? $tr("ROI 預覽中") : "七項判定" }}</button>
            </div>
            <div class="camera-side-controls">
              <button type="button" class="camera-tool camera-tool--menu" :aria-label="$tr(&quot;相機選項&quot;)" @click="cameraSettingsOpen = true"><CameraIcon name="menu" /></button>
              <button type="button" class="camera-shutter" :aria-label="$tr((cameraStream ? '拍攝並檢查' : '啟動相機'))"
                :disabled="cameraStarting || cameraSwitching || cameraPhotoCapturing || cameraCountdown !== null"
                @click="cameraStream ? captureCameraPhoto() : startCamera()"><span></span></button>
              <button type="button" class="camera-tool" :aria-label="$tr(&quot;切換前後鏡頭&quot;)" :disabled="!cameraStream || cameraSwitching || cameraCountdown !== null" @click="handleSwitchCamera"><CameraIcon name="flip" /></button>
              <button v-if="cameraStream" type="button" class="camera-tool camera-tool--close" :aria-label="$tr(&quot;關閉相機&quot;)" @click="stopCamera"><RotatingLabel text="關閉" /></button>
            </div>
          </template>
          <div v-if="cameraStream && debugResultMode" class="camera-live-controls">
            <button class="camera-control-button" type="button" :aria-label="$tr(&quot;切換前後鏡頭&quot;)" :disabled="cameraSwitching || cameraCountdown !== null" @click="handleSwitchCamera">↻</button>
            <button class="camera-control-button" type="button" :aria-label="$tr(&quot;關閉相機&quot;)" :disabled="cameraSwitching" @click="stopCamera">×</button>
          </div>
          <div v-if="!debugResultMode && inspectionState === 'result' && inspectionResult?.overallStatus === 'PASS'" class="camera-pass-mark" role="status">
            <span aria-hidden="true">✓</span> {{ $tr("合格") }}
          </div>
          <p v-if="cameraMessage && cameraStream" class="camera-notice" role="alert">{{ $tr((cameraMessage)) }}</p>
          <div v-if="!cameraStream && displayedImage && !imageUnavailable" class="camera-overlay" aria-hidden="true"></div>
        </div>
        <div v-if="debugResultMode && selectedImage && (cameraPhotoReview || !cameraStream)" class="inspection-overlay-controls" role="group" :aria-label="$tr(&quot;開發影像檢視模式&quot;)">
          <button
            v-for="mode in overlayViewModes"
            :key="mode.id"
            class="inspection-overlay-mode-button"
            :class="{ 'inspection-overlay-mode-button--active': overlayViewMode === mode.id }"
            type="button"
            :aria-pressed="overlayViewMode === mode.id"
            @click="overlayViewMode = mode.id"
          >{{ $tr((mode.label)) }}</button>
          <label v-if="overlayViewMode === 'parts'" class="inspection-overlay-toggle">
            <input v-model="showOtherRoiLines" type="checkbox">
            {{ $tr("顯示其他 ROI 線（共四種）") }}
          </label>
          <small v-if="shoeRoiModeDescription" class="inspection-shoe-roi-mode" :title="$tr((shoeRoiModeDetails))">
            {{ $tr((shoeRoiModeDescription)) }}
          </small>
          <div v-if="overlayViewMode === 'parts' && analysisOverlayRois.length" class="inspection-roi-legend" :aria-label="$tr(&quot;ROI 顏色圖例&quot;)">
            <span v-if="showOtherRoiLines"><i class="inspection-roi-legend__target"></i>{{ $tr("紅色：人工目標（限已標註原圖）") }}</span>
            <span v-if="showOtherRoiLines"><i class="inspection-roi-legend__baseline"></i>{{ $tr("黃色虛線：校正前候選") }}</span>
            <span v-if="showOtherRoiLines"><i class="inspection-roi-legend__calibrated"></i>{{ $tr("青色實線：校正後候選") }}</span>
            <span><i class="inspection-roi-legend__analysis"></i>{{ $tr("紫色虛線：判斷部位裁切範圍") }}</span>
          </div>
          <small v-if="overlayViewMode === 'skeleton'" class="inspection-pose-overlay-guide" role="status">
            <span v-if="poseResult?.landmarks">{{ $tr("Pose 骨架已載入 ·") }} {{ $tr((poseOverlayVisiblePointCount)) }} {{ $tr("個有效關節點 · 黃線為骨架連線，青點為關節，紅點代表低信心") }}</span>
            <span v-else>{{ $tr("Pose 骨架尚未產生") }}<template v-if="poseMessage"> · {{ $tr((poseMessage)) }}</template></span>
          </small>
          <small v-if="overlayViewMode === 'parts'" class="inspection-pose-overlay-guide" role="status">
            <span v-if="analysisOverlayRois.length && inspectionState === 'result'">{{ $tr("虛線框與標籤顯示本次判斷實際使用的影像範圍；點選框線可查看裁切內容。") }}</span>
            <span v-else-if="analysisOverlayRois.length">{{ $tr("虛線框顯示目前定位出的判斷範圍，判定完成後會更新為實際使用的裁切範圍。") }}</span>
            <span v-else-if="poseState === 'processing'">{{ $tr("照片已拍攝，正在定位判斷部位…") }}</span>
            <span v-else>{{ $tr("目前尚未建立判斷部位範圍。") }}</span>
          </small>
        </div>
        <section v-if="debugResultMode && selectedRoi" class="roi-info-panel" aria-live="polite" :aria-label="$tr(&quot;ROI 區域資訊&quot;)">
          <div class="roi-info-panel__heading">
            <div>
              <strong>{{ $tr((selectedRoi.label)) }}</strong>
              <span>{{ $tr("對應項目：") }}{{ $tr((selectedRoiItems)) }}</span>
            </div>
            <button class="roi-info-panel__close" type="button" :aria-label="$tr(&quot;關閉 ROI 資訊&quot;)" @click="clearRoiSelection">×</button>
          </div>
          <div class="roi-info-panel__details">
            <span>{{ $tr("人體定位：") }}{{ $tr((selectedRoiPositionLabel)) }}</span>
            <span>{{ $tr("穿戴判定：") }}{{ $tr((statusLabel(selectedRoi.status))) }}</span>
            <small v-if="selectedRoi.id === 'collar'">{{ $tr("此框只定位領口；尚無專用扣合判定模型。") }}</small>
            <div v-if="debugResultMode && selectedRoi.id === 'collar'" class="collar-style-control" role="group" :aria-label="$tr(&quot;領口 ROI 樣式&quot;)">
              <span>{{ $tr("領口框樣式") }}</span>
              <button v-for="(style, id) in collarRoiStyles" :key="id" type="button"
                :aria-pressed="collarRoiStyle === id" :class="{ 'collar-style-control__button--active': collarRoiStyle === id }"
                @click="collarRoiStyle = id">{{ $tr((style.label)) }}</button>
              <small>{{ $tr("依照片選擇樣式；此版本不會自動辨識領口款式。") }}</small>
            </div>
            <img v-if="selectedRoiPreview" :src="selectedRoiPreview" :alt="$tr(&quot;選取 ROI 裁切預覽&quot;)">
          </div>
        </section>
        <div v-if="poseState !== 'idle'" class="pose-feedback" :class="`pose-feedback--${poseState}`" role="status" aria-live="polite">
          <strong>{{ $tr((poseMessage)) }}</strong>
          <span v-if="poseState === 'failed'">{{ $tr((poseFailureHint)) }}</span>
          <small v-if="debugResultMode && inspectionRoiSet?.partial && poseResult?.landmarks">
            {{ $tr("部分定位點可見度不足 ·") }} {{ $tr((validateCompleteBody(poseResult.landmarks).missing.map(name => `${name} ${Number(poseResult.landmarks[name]?.visibility || 0).toFixed(2)}`).join('、'))) }}
          </small>
          <small v-if="debugResultMode && showPoseDebug && poseInferenceMs !== null">Pose：{{ $tr((poseInferenceMs)) }} ms</small>
        </div>
        <p v-if="gallerySaveMessage" class="gallery-save-message" :class="`gallery-save-message--${gallerySaveState}`" role="status">
          {{ $tr((gallerySaveMessage)) }}
        </p>
        <input
          ref="imageInput"
          class="camera-file-input"
          type="file"
          accept="image/*"
          :aria-label="$tr(&quot;選擇照片&quot;)"
          @change="handleImageSelected"
        >
        <input ref="nativeCameraInput" class="camera-file-input" type="file"
          accept="image/*" capture="environment" :aria-label="$tr(&quot;使用裝置相機拍照&quot;)"
          @change="handleImageSelected">
      </section>

        <div v-if="!debugResultMode" class="camera-actions" :aria-label="$tr(&quot;相機操作&quot;)">
          <div v-if="modelPreparation === 'loading' || modelPreparation === 'error'" role="status" aria-live="polite">
            {{ $tr((modelPreparation === 'error' ? '模型準備失敗，請重試' : '正在準備辨識模型，請稍候')) }}
            <button v-if="modelPreparation === 'error'" type="button" class="action-button" @click="retryModelPreparation">{{ $tr("重新載入") }}</button>
            <details v-if="modelPreparation === 'error'" class="model-error-details">
              <summary>{{ $tr("查看錯誤資訊") }}</summary>
              <small>{{ $tr((modelPreparationDetail)) }}</small>
            </details>
          </div>
          <template v-if="cameraStream && inspectionState === 'idle'">
            <button class="action-button action-button--primary" type="button" :disabled="cameraSwitching || cameraPhotoCapturing || cameraCountdown !== null" @click="captureCameraPhoto">
              {{ $tr((cameraCountdown === null ? '拍照' : `拍攝倒數 ${cameraCountdown} 秒`)) }}
            </button>
            <button class="action-button" type="button" :disabled="cameraSwitching" @click="stopCamera">{{ $tr("關閉相機") }}</button>
          </template>
          <template v-else-if="cameraStream">
            <button class="action-button action-button--primary" type="button"
              :disabled="inspectionState === 'analyzing' || poseState === 'processing' || isSaving"
              @click="retakePhoto">
              {{ $tr((inspectionState === 'result' ? '再檢查一張' : '返回相機')) }}
            </button>
            <button class="action-button" type="button" :disabled="cameraSwitching" @click="stopCamera">{{ $tr("關閉相機") }}</button>
            <button
              v-if="capturedPhotoFile && (!isNativeApp || gallerySaveState === 'available' || gallerySaveState === 'failed')"
              class="action-button action-button--compact"
              type="button"
              :disabled="gallerySaveState === 'saving'"
              @click="saveCurrentPhotoToGallery"
            >{{ $tr((gallerySaveButtonLabel)) }}</button>
          </template>
        <template v-else-if="poseState === 'failed'">
          <button class="action-button action-button--primary" type="button" @click="retakePhoto">{{ $tr("重新拍攝") }}</button>
          <button class="action-button" type="button" @click="selectImage">{{ $tr("重新選擇照片") }}</button>
        </template>
        <template v-else-if="inspectionState === 'result'">
            <button class="action-button" type="button" :disabled="isSaving || cameraStarting" @click="retakePhoto">{{ $tr("再檢查一張") }}</button>
          <button
            v-if="capturedPhotoFile && (!isNativeApp || gallerySaveState === 'available' || gallerySaveState === 'failed')"
            class="action-button action-button--compact"
            type="button"
            :disabled="gallerySaveState === 'saving'"
            @click="saveCurrentPhotoToGallery"
          >
            {{ $tr((gallerySaveButtonLabel)) }}
          </button>
          </template>
          <template v-else>
            <button class="action-button action-button--primary" type="button" :disabled="cameraStarting || poseState === 'processing' || inspectionState === 'analyzing'" @click="startCamera">
              {{ $tr((cameraStarting ? '正在啟動…' : '啟動相機')) }}
            </button>
            <button class="action-button" type="button" :disabled="poseState === 'processing' || inspectionState === 'analyzing'" @click="selectImage">{{ $tr("選擇照片") }}</button>
            <button
              v-if="selectedImage && poseState === 'success' && inspectionState === 'preview'"
              class="action-button action-button--primary"
              type="button"
              :disabled="isSaving"
              @click="runFormalInspection"
            >{{ $tr("執行穿戴判定") }}</button>
            <button
              v-if="capturedPhotoFile && (!isNativeApp || gallerySaveState === 'available' || gallerySaveState === 'failed')"
              class="action-button action-button--compact"
              type="button"
              :disabled="gallerySaveState === 'saving'"
              @click="saveCurrentPhotoToGallery"
            >
              {{ $tr((gallerySaveButtonLabel)) }}
            </button>
          </template>
        </div>

      <aside v-if="roi7PreviewEnabled && !selectedImage" class="inspection-panel roi7-preview-start-panel" aria-live="polite">
        <h2>{{ $tr("新版七大 ROI") }}</h2>
        <p>拍攝或選擇照片後，直接在裝置上判定七項穿戴。</p>
      </aside>

      <aside v-else-if="!debugResultMode && !roi7PreviewActive" class="inspection-panel" aria-labelledby="inspection-panel-title">
        <div class="panel-heading">
          <div>
            <h2 id="inspection-panel-title">{{ $tr("檢查項目") }} <span>05</span></h2>
          </div>
        </div>
        <div class="inspection-result-summary">
          <span class="pending-badge" :class="resultBadgeClass" role="status" aria-live="polite">
            <span class="pending-badge__icon" aria-hidden="true">{{ $tr((resultIcon)) }}</span>
            <span class="pending-badge__copy">
              <strong class="pending-badge__title">{{ $tr((resultTitle)) }}</strong>
              <small class="pending-badge__description">{{ $tr((resultDescription)) }}</small>
            </span>
          </span>
        </div>
        <p v-if="inspectionState === 'result' && !debugResultMode" class="inspection-result-count" role="status">
          {{ $tr((resultCountLabel)) }}
        </p>
        <p v-if="inspectionResult?.source === 'manual_simulation'" class="decision-source-note" role="note">
          {{ $tr("手動模擬結果，非 AI 判定；不會寫入正式檢查紀錄。") }}
        </p>
        <p v-else-if="inspectionResult?.source === 'ai' && inspectionResult.overallStatus === 'UNKNOWN'" class="decision-source-note" role="note">
          {{ $tr((poseState === 'failed' ? (poseResult?.reason === 'posture_invalid' ? '站姿不符合檢查需求，請調整姿勢後重新拍攝。' : '照片品質或人體定位不足，請重新拍攝。') : inspectionResult.overallReason || '有項目缺少可分析的 ROI、模型特徵或有效分數。')) }}
        </p>

        <ol class="inspection-items">
          <li v-for="(item, index) in inspectionItems" :key="item" :class="[
            itemResultClass(itemKeys[index]),
            { 'inspection-item--focused': focusedResultItem === itemKeys[index] },
          ]"
            :role="inspectionState === 'result' && !debugResultMode && itemStatus(itemKeys[index]) === 'NG' ? 'button' : undefined"
            :tabindex="inspectionState === 'result' && !debugResultMode && itemStatus(itemKeys[index]) === 'NG' ? 0 : undefined"
            :aria-pressed="inspectionState === 'result' && !debugResultMode && itemStatus(itemKeys[index]) === 'NG' ? focusedResultItem === itemKeys[index] : undefined"
            :aria-label="$tr((`${item}，${itemResult(itemKeys[index])}${itemStatus(itemKeys[index]) === 'NG' ? `，${itemReason(itemKeys[index])}，選取以放大照片位置` : ''}`))"
            @click="!debugResultMode && itemStatus(itemKeys[index]) === 'NG' && focusResultItem(itemKeys[index])"
            @keydown.enter.prevent="!debugResultMode && itemStatus(itemKeys[index]) === 'NG' && focusResultItem(itemKeys[index])"
            @keydown.space.prevent="!debugResultMode && itemStatus(itemKeys[index]) === 'NG' && focusResultItem(itemKeys[index])">
            <span class="inspection-item__index">0{{ $tr((index + 1)) }}</span>
            <span class="inspection-item__name">
              {{ $tr((item)) }}
              <small v-if="debugResultMode && itemKeys[index] === 'mask'" class="inspection-item__subresults">{{ $tr("口罩配戴與嘴部遮覆判定；鼻子露出可接受") }}</small>
              <small v-if="itemStatus(itemKeys[index]) === 'NG'" class="inspection-item__reason">
                <span>{{ $tr((itemReason(itemKeys[index]))) }}</span>
              </small>
              <small v-else class="inspection-item__state" :class="`inspection-item__state--${itemStatus(itemKeys[index]).toLowerCase()}`">
                {{ $tr((itemResult(itemKeys[index]))) }}
              </small>
              <small v-if="debugResultMode && ['suit', 'gloves', 'shoes'].includes(itemKeys[index])" class="inspection-item__subresults">
                {{ $tr((itemRegionSummary(itemKeys[index]))) }}
              </small>
            </span>
            <span class="inspection-item__status-indicator" :class="`inspection-item__status-indicator--${itemStatus(itemKeys[index]).toLowerCase()}`" aria-hidden="true">{{ $tr((itemIndicator(itemKeys[index]) || '○')) }}</span>
          </li>
        </ol>

        <section v-if="inspectionState === 'result' && inspectionResult?.garmentPartsPreview" class="classifier-result" :aria-label="$tr(&quot;無塵衣部位比對&quot;)">
          <h3>{{ $tr("無塵衣部位") }} <small>{{ $tr("新版比對") }}</small></h3>
          <small>{{ $tr("衣襟樣式、衣襟與領口顯示候選結果。結果供核對，不影響上方正式判定。") }}</small>
          <small v-for="(part, id) in inspectionResult.garmentPartsPreview" :key="id">
            {{ $tr((garmentPartNames[id])) }} · {{ $tr((part.styleCandidate ? part.styleCandidate === 'SHIRT' ? '襯衫式候選' : '黏貼式候選' : part.referenceOnly ? '合格參考' : statusLabel(part.status))) }}
            <template v-if="Number.isFinite(part.score)"> · {{ $tr((part.referenceOnly ? '相似度' : '分數')) }} {{ $tr((part.score.toFixed(3))) }} {{ $tr("/ 門檻") }} {{ $tr((part.threshold.toFixed(3))) }}</template>
            <template v-else-if="part.reason"> · {{ $tr((part.reason)) }}</template>
            <template v-if="id === 'style' && part.reason"> · {{ $tr((part.reason)) }}</template>
            <template v-if="id === 'shirtReview' && part.reason"> · {{ $tr((part.reason)) }}</template>
          </small>
        </section>

        <section v-if="debugResultMode && (inspectionResult?.precisionV3 || inspectionResult?.precisionV4)" class="classifier-result">
          <h3>{{ $tr((inspectionResult.classifierMethod)) }} {{ $tr("判定證據") }}</h3>
          <small v-if="inspectionResult.precisionV4 && inspectionResult.timings">
            {{ $tr("完整判定") }} {{ $tr((Math.round(inspectionResult.timings.endToEndMs))) }} ms ·
            Pose {{ $tr((Math.round(inspectionResult.timings.poseInferenceMs || 0))) }} {{ $tr("ms · 裁切") }} {{ $tr((Math.round(inspectionResult.timings.classifierStages?.cropMs || 0))) }} {{ $tr("ms · 色彩") }} {{ $tr((Math.round(inspectionResult.timings.classifierStages?.colorMs || 0))) }} ms ·
            MobileNet {{ $tr((Math.round(inspectionResult.timings.classifierStages?.mobileMs || 0))) }} ms
          </small>
          <p>{{ $tr("以下分數為模型判別值，非正確率百分比。") }}</p>
          <article v-for="(entry, name) in (inspectionResult.precisionV4 || inspectionResult.precisionV3).evidence" :key="name" class="debug-score-entry">
            <b>{{ $tr((name)) }} · {{ $tr((entry.status || (entry.margin >= 0 ? '合格' : 'NG'))) }}</b>
            <small>{{ $tr("模型") }} {{ $tr((entry.model)) }} {{ $tr("· 分數") }} {{ $tr((formatEvidenceScore(entry.score))) }} {{ $tr("· 門檻") }} {{ $tr((formatEvidenceScore(entry.threshold))) }}</small>
            <small>{{ $tr("分數差") }} {{ $tr((formatEvidenceScore(entry.margin))) }}</small>
            <small v-if="Number.isFinite(entry.similarity)">{{ $tr("合格參考相似度") }} {{ $tr((formatEvidenceScore(entry.similarity))) }} {{ $tr("· 最低") }} {{ $tr((formatEvidenceScore(entry.minimumSimilarity))) }}</small>
            <small v-if="Number.isFinite(entry.referenceDifference)">{{ $tr("合格相似度") }} {{ $tr((formatEvidenceScore(entry.positiveSimilarity))) }} {{ $tr("· NG 相似度") }} {{ $tr((formatEvidenceScore(entry.negativeSimilarity))) }} {{ $tr("· 差值") }} {{ $tr((formatEvidenceScore(entry.referenceDifference))) }} {{ $tr("· 門檻") }} {{ $tr((formatEvidenceScore(entry.referenceThreshold))) }}</small>
            <small v-if="entry.presenceScore !== undefined">{{ $tr("裝備分數") }} {{ $tr((entry.presenceScore.toFixed(3))) }}{{ $tr("，門檻") }} {{ $tr((entry.presenceThreshold.toFixed(3))) }}。{{ $tr((entry.presenceRejected ? '裝備特徵不足，判為 NG。' : '裝備分數達標，並依穿戴規則判定。')) }}</small>
            <small v-else>{{ $tr((entry.referenceDecision ? '依合格與 NG 參考相似度差值判定。' : entry.gateRejected && entry.status === '待確認' ? '合格分數達標，參考相似度不足，請人工確認。' : entry.gateRejected ? '與合格參考差距過大，判為 NG。' : entry.ruleAdjusted ? '結果經額外規則調整，請檢查可見度。' : entry.margin < 0 ? '分數低於合格門檻，判為 NG。' : '分數達到合格門檻，判為合格。')) }}</small>
            <small v-if="entry.regions">{{ $tr("分析區域") }} {{ $tr((entry.regions.map(regionEvidenceLabel).join('、'))) }}</small>
            <small v-if="entry.limitingRegion">{{ $tr("最低局部分數區域") }} {{ $tr((regionEvidenceLabel(entry.limitingRegion))) }} · {{ $tr((formatEvidenceScore(entry.localScore))) }}</small>
          </article>
        </section>

        <section v-if="debugResultMode && inspectionResult?.regions?.mask?.analysisEvidence?.maskReview" class="classifier-result">
          <h3>{{ $tr("口罩重訓比對") }} <small>{{ $tr("候選模型") }}</small></h3>
          <small>{{ $tr("分數") }} {{ $tr((inspectionResult.regions.mask.analysisEvidence.maskReview.score?.toFixed(4) ?? '—')) }} {{ $tr("· 門檻") }} {{ $tr((inspectionResult.regions.mask.analysisEvidence.maskReview.threshold?.toFixed(4) ?? '—')) }}</small>
          <small>{{ $tr((inspectionResult.regions.mask.analysisEvidence.maskReview.reason)) }}</small>
        </section>

        <section v-if="inspectionState === 'result' && inspectionResult?.teacherRegionEvaluation" class="classifier-result" :aria-label="$tr(&quot;新版區域模型結果&quot;)">
          <h3>{{ $tr("新版區域模型") }} <small>{{ $tr("比對結果") }}</small></h3>
          <small>{{ $tr("以下為原始 PPT 訓練模型的判讀。正式檢查結果顯示於上方。") }}</small>
          <small v-for="(region, id) in inspectionResult.teacherRegionEvaluation.regions" :key="id">
            {{ $tr((teacherRegionNames[id] || id)) }} · {{ $tr((statusLabel(region.status))) }}
            <template v-if="Number.isFinite(region.score)"> {{ $tr("· 分數") }} {{ $tr((region.score.toFixed(3))) }} {{ $tr("/ 門檻") }} {{ $tr((region.threshold.toFixed(3))) }}</template>
            <template v-else-if="region.reason"> · {{ $tr((region.reason)) }}</template>
          </small>
        </section>

        <section v-if="debugResultMode && inspectionState === 'result' && !hasHeadwearClassifierEvidence" class="classifier-result" :aria-label="$tr(&quot;頭套研究結果&quot;)">
          <h3>{{ $tr("頭套辨識") }} <small>{{ $tr("新辨識方式建置中") }}</small></h3>
          <p>{{ $tr("判定結果：") }}<b>{{ $tr("無法判定") }}</b></p>
          <small>{{ $tr("不再用外觀相似度判頭套；目前尚未能辨認無塵帽種類和頭髮是否露出。") }}</small>
        </section>

        <section v-for="evidence in debugResultMode ? classifierEvidenceRows : []" :key="evidence.id" class="classifier-result" :aria-label="$tr((`${evidence.title}辨識結果`))">
            <h3>{{ $tr((evidence.title)) }} <small>{{ $tr((evidence.result.calibrationStatus === 'small_person_group_cross_validation' ? '小樣本回測；不確定時需覆核' : evidence.result.calibrationStatus === 'small_dataset_not_group_validated' ? '研究模型；不確定時需覆核' : evidence.result.calibrationStatus === 'small_local_prototype_not_independently_validated' ? '小樣本原型；不確定時需覆核' : '已納入本次檢查')) }}</small></h3>
          <p>{{ $tr("判定結果：") }}<b>{{ $tr((statusLabel(evidence.result.status))) }}</b></p>
          <small>{{ $tr((evidence.result.modelVersion)) }} {{ $tr("· 分數") }} {{ $tr((evidence.result.score ?? '—')) }} · logit {{ $tr((evidence.result.logit ?? '—')) }} · ROI {{ $tr((evidence.result.roi?.widthPx ?? '—')) }} × {{ $tr((evidence.result.roi?.heightPx ?? '—')) }} {{ $tr("px · 分類頭") }} {{ $tr((evidence.result.inferenceMs)) }} ms</small>
          <small>{{ $tr((evidence.result.reason)) }}</small>
        </section>

        <section v-if="debugResultMode && inspectionState === 'result' && inspectionResult?.source === 'ai'" class="classifier-result" :aria-label="$tr(&quot;頭套與領口裁切比對&quot;)">
          <h3>{{ $tr("頭套與領口裁切比對") }}</h3>
          <div class="region-crop-review">
            <div v-for="entry in regionCropReviews" :key="entry.id">
              <strong>{{ $tr((entry.label)) }} · {{ $tr((statusLabel(entry.status))) }}</strong>
              <img v-if="entry.preview" :src="entry.preview" :alt="$tr((entry.label + '模型輸入裁切'))" />
              <small>{{ $tr("分數") }} {{ $tr((entry.score)) }} {{ $tr("· 門檻") }} {{ $tr((entry.threshold)) }}</small>
              <small v-if="entry.reason">{{ $tr((entry.reason)) }}</small>
            </div>
          </div>
        </section>

        <section v-if="debugResultMode && inspectionState === 'result' && inspectionResult?.source === 'ai'" class="classifier-result" :aria-label="$tr(&quot;無塵衣辨識結果&quot;)">
          <h3>{{ $tr("無塵衣辨識") }} <small>{{ $tr("衣身、上衣與領口") }}</small></h3>
          <p>{{ $tr("判定結果：") }}<b>{{ $tr((statusLabel(itemStatus('suit')))) }}</b></p>
          <small>{{ $tr("衣服型態：") }}{{ $tr((garmentTypeLabel(inspectionResult.regions?.fullSuit?.garmentType))) }}<template v-if="inspectionResult.regions?.fullSuit?.garmentTypeScore != null">{{ $tr("（信心") }} {{ $tr((inspectionResult.regions.fullSuit.garmentTypeScore.toFixed(2))) }}）</template></small>
          <template v-if="inspectionResult.regions?.fullSuit?.garmentType === 'TWO_PIECE'">
            <small>{{ $tr("無塵上衣：") }}{{ $tr((statusLabel(inspectionResult.regions?.upperGarment?.status || 'UNKNOWN'))) }}<template v-if="inspectionResult.regions?.upperGarment?.reason"> · {{ $tr((inspectionResult.regions.upperGarment.reason)) }}</template></small>
            <small>{{ $tr("褲子：不列入判定") }}</small>
          </template>
          <template v-else>
            <small>{{ $tr("整件衣身：") }}{{ $tr((statusLabel(inspectionResult.regions?.fullSuit?.status || 'UNKNOWN'))) }}<template v-if="inspectionResult.regions?.fullSuit?.reason"> · {{ $tr((inspectionResult.regions.fullSuit.reason)) }}</template></small>
            <template v-if="inspectionResult.regions?.fullSuit?.garmentType !== 'ONE_PIECE'">
              <small>{{ $tr("上衣（型態不確定時一併檢查）：") }}{{ $tr((statusLabel(inspectionResult.regions?.upperGarment?.status || 'UNKNOWN'))) }}</small>
            </template>
          </template>
          <small>{{ $tr("領口：") }}{{ $tr((statusLabel(inspectionResult.regions?.collar?.status || 'UNKNOWN'))) }}<template v-if="inspectionResult.regions?.collar?.reason"> · {{ $tr((inspectionResult.regions.collar.reason)) }}</template></small>
          <small>{{ $tr("左袖：") }}{{ $tr((statusLabel(inspectionResult.regions?.leftSleeve?.status || 'UNKNOWN'))) }}<template v-if="inspectionResult.regions?.leftSleeve?.reason"> · {{ $tr((inspectionResult.regions.leftSleeve.reason)) }}</template></small>
          <small>{{ $tr("右袖：") }}{{ $tr((statusLabel(inspectionResult.regions?.rightSleeve?.status || 'UNKNOWN'))) }}<template v-if="inspectionResult.regions?.rightSleeve?.reason"> · {{ $tr((inspectionResult.regions.rightSleeve.reason)) }}</template></small>
          <small>{{ $tr("衣身") }} {{ $tr((suitDebugText('fullSuit'))) }}{{ $tr("；上衣") }} {{ $tr((suitDebugText('upperGarment'))) }}{{ $tr("；領口") }} {{ $tr((suitDebugText('collar'))) }}{{ $tr("；左袖") }} {{ $tr((suitDebugText('leftSleeve'))) }}{{ $tr("；右袖") }} {{ $tr((suitDebugText('rightSleeve'))) }}</small>
          <small>{{ $tr("褲子與拉鍊／扣子不列入判定；非白色服裝依規則判 NG。") }}</small>
        </section>

        <section v-if="debugResultMode && inspectionState === 'result' && inspectionResult?.source === 'ai'" class="classifier-result" :aria-label="$tr(&quot;手套辨識結果&quot;)">
          <h3>{{ $tr("手套辨識") }} <small>{{ $tr("左右手分開判定") }}</small></h3>
          <p>{{ $tr("判定結果：") }}<b>{{ $tr((statusLabel(itemStatus('gloves')))) }}</b></p>
          <small>{{ $tr("左手套：") }}{{ $tr((statusLabel(inspectionResult.regions?.leftHand?.status || 'UNKNOWN'))) }}<template v-if="inspectionResult.regions?.leftHand?.reason"> · {{ $tr((inspectionResult.regions.leftHand.reason)) }}</template><template v-else-if="inspectionResult.regions?.leftHand?.status === 'UNKNOWN'"> {{ $tr("· 證據不足，請人工覆核。") }}</template></small>
          <small>{{ $tr("右手套：") }}{{ $tr((statusLabel(inspectionResult.regions?.rightHand?.status || 'UNKNOWN'))) }}<template v-if="inspectionResult.regions?.rightHand?.reason"> · {{ $tr((inspectionResult.regions.rightHand.reason)) }}</template><template v-else-if="inspectionResult.regions?.rightHand?.status === 'UNKNOWN'"> {{ $tr("· 證據不足，請人工覆核。") }}</template></small>
          <small>{{ $tr("辨識模型：") }}{{ $tr((inspectionResult.regions?.leftHand?.method || '—')) }}／{{ $tr((inspectionResult.regions?.rightHand?.method || '—')) }}</small>
          <small>{{ $tr("診斷：左") }} {{ $tr((gloveDebugText('leftHand'))) }}{{ $tr("；右") }} {{ $tr((gloveDebugText('rightHand'))) }}</small>
        </section>

        <section v-if="debugResultMode && inspectionState === 'result' && inspectionResult?.source === 'ai'" class="classifier-result" :aria-label="$tr(&quot;鞋子辨識結果&quot;)">
          <h3>{{ $tr("鞋子辨識") }} <small>{{ $tr("左右腳分開判定") }}</small></h3>
          <p>{{ $tr("判定結果：") }}<b>{{ $tr((statusLabel(itemStatus('shoes')))) }}</b></p>
          <small>{{ $tr("左鞋：") }}{{ $tr((statusLabel(inspectionResult.regions?.leftFoot?.status || 'UNKNOWN'))) }}<template v-if="inspectionResult.regions?.leftFoot?.reason"> · {{ $tr((inspectionResult.regions.leftFoot.reason)) }}</template></small>
          <small>{{ $tr("右鞋：") }}{{ $tr((statusLabel(inspectionResult.regions?.rightFoot?.status || 'UNKNOWN'))) }}<template v-if="inspectionResult.regions?.rightFoot?.reason"> · {{ $tr((inspectionResult.regions.rightFoot.reason)) }}</template></small>
          <small>{{ $tr("辨識模型：") }}{{ $tr((inspectionResult.regions?.leftFoot?.method || '—')) }}／{{ $tr((inspectionResult.regions?.rightFoot?.method || '—')) }}</small>
          <small>{{ $tr("診斷：左") }} {{ $tr((shoeDebugText('leftFoot'))) }}{{ $tr("；右") }} {{ $tr((shoeDebugText('rightFoot'))) }}</small>
        </section>

        <p v-if="saveError" class="inspection-save-error" role="alert">{{ $tr((saveError)) }}</p>
        <p v-if="saveSuccess" class="inspection-inline-message inspection-inline-message--success" role="status">{{ $tr((saveSuccess)) }}</p>
      </aside>

      <div v-if="!debugResultMode && !roi7PreviewEnabled" class="inspection-actions">
        <template v-if="inspectionState === 'result'">
          <button v-if="canSaveResult" class="action-button action-button--primary" type="button" :disabled="isSaving" @click="confirmInspection">
            {{ $tr((isSaving ? '儲存中…' : '確認結果')) }}
          </button>
          <template v-else>
            <p class="decision-persistence-note" role="note">
              {{ $tr((inspectionResult?.source === 'manual_simulation' ? '模擬結果不會保存至歷史紀錄' : poseState === 'failed' ? (poseResult?.reason === 'posture_invalid' ? '站姿不符合檢查需求，請調整姿勢後重新拍攝。' : '照片品質或人體定位不足，請重新拍攝。') : '辨識功能尚未完成，這張照片目前無法判定。')) }}
            </p>
            <button v-if="inspectionResult?.source !== 'manual_simulation' && inspectionResult?.overallStatus === 'UNKNOWN' && poseState === 'failed'" class="action-button action-button--primary" type="button" :disabled="cameraStarting || isSaving" @click="retakePhoto">
              {{ $tr("重新拍攝") }}
            </button>
          </template>
        </template>
      </div>
    </div>
    <div v-if="cameraSettingsOpen" class="camera-settings-backdrop" @click.self="cameraSettingsOpen = false" @keydown.esc="cameraSettingsOpen = false">
      <section ref="cameraSettingsSheet" class="camera-settings-sheet" role="dialog" aria-modal="true" :aria-label="$tr(&quot;相機設定&quot;)" tabindex="-1" @keydown="handleSettingsKeydown">
        <header><strong>{{ $tr("相機設定") }}</strong><button type="button" :aria-label="$tr(&quot;關閉設定&quot;)" @click="cameraSettingsOpen = false">×</button></header>
        <label>{{ $tr("拍攝倒數") }}
          <select v-model.number="captureDelay">
            <option v-for="seconds in [0, 3, 5, 10]" :key="seconds" :value="seconds">{{ $tr((seconds === 0 ? '立即拍攝' : seconds + ' 秒')) }}</option>
          </select>
        </label>
        <label>{{ $tr("自動儲存照片") }} <input v-model="autoSaveGallery" type="checkbox" @change="configureGalleryAutoSave(autoSaveGallery)"></label>
        <label><span>{{ $tr("Debug 檢視") }}</span><input v-model="debugViewEnabled" type="checkbox"></label>
        <button class="camera-settings-system-link" type="button" @click="cameraSettingsOpen = false; openSettingsPanel()">{{ $tr("系統設定") }}</button>
        <button class="camera-settings-done" type="button" @click="cameraSettingsOpen = false">{{ $tr("完成") }}</button>
      </section>
    </div>
    <footer class="inspection-camera-footer">
      <button class="camera-footer-tool" type="button" :aria-label="$tr(&quot;選擇照片&quot;)" :disabled="inspectionState === 'analyzing'" @click="selectImage"><span class="rotating-icon"><CameraIcon name="gallery" /></span><RotatingLabel text="相簿" /></button>
      <span aria-hidden="true"></span>
      <button class="camera-footer-tool" type="button" :aria-label="$tr(&quot;系統設定&quot;)" @click="openSettingsPanel"><span class="rotating-icon"><CameraIcon name="settings" /></span><RotatingLabel text="設定" /></button>
    </footer>
  </section>
</template>

<script setup>
import { classifyPrecisionV451, warmPrecisionV451, classifyPrecisionV46Ppt136, warmPrecisionV46Ppt136, classifyPrecisionV47, warmPrecisionV47, classifyPrecisionV471, warmPrecisionV471, classifyPrecisionV472, warmPrecisionV472, classifyPrecisionV48, classifyPrecisionV481, warmPrecisionV481, classifyPrecisionV482, warmPrecisionV482 } from '../services/ai/precisionV3Service'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { detectPoseGuidedYoloHands } from '../services/ai/poseGuidedYoloHandLocalizationService.js'
import { registerPlugin } from '@capacitor/core'
import CameraIcon from '../components/inspection/CameraIcon.vue'
import RotatingLabel from '../components/common/RotatingLabel.vue'
import DebugJudgmentView from '../components/inspection/DebugJudgmentView.vue'
import { judgeRoi7, prepareRoi7 } from '../services/ai/roi7Local.js'
import Roi7PreviewView from '../components/inspection/Roi7PreviewView.vue'
import { openSettingsPanel, pendingInspectionPhoto } from '../services/settingsPanel.js'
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
import { createInspectionTrial } from '../services/ai/inspectionTrialService.js'
import { isPersistableInspectionDecision, applyPostureNgToInspectionDecision } from '../services/ai/inspectionDecisionService'
import { cropRoiImage } from '../services/ai/roiCropService'
import { createInspectionRoiSetFromPose, createLegacyInspectionRoiSetFromPose, createMultiPointPoseCandidateRois, getManualRois, validatePoseAnchor, validateCompleteBody } from '../services/ai/roiService'
import { createPoseLandmarkDiagnostics, detectPose, detectPoseForPerson, getPoseInitializationMetrics, initializePoseLandmarker, POSE_CONFIG } from '../services/ai/poseService'
import { detectPeople, PERSON_MODEL_VERSION, selectPrimaryPersonDetection } from '../services/ai/personDetectionService.js'
import { CAMERA_POSITIONING_CONFIG, evaluateCameraPosition, isSameTrackedPerson, isPoseFreshForPerson, smoothPersonDetection, validateInspectionPosture } from '../services/ai/cameraPositioningService.js'
import { createImageCoordinateTransform, mapImageBoundsToSource } from '../services/ai/imageCoordinateService.js'
import { associatePpeDetectionsToPose, comparePpePoseRoiMethods } from '../services/ai/ppePoseFusionService.js'
import { isYoloPoseExperimentEnabled } from '../config/yoloPoseExperiment.js'
import { ROI_CALIBRATION_EXPERIMENT_PARAMETERS, ROI_CALIBRATION_EXPERIMENT_VERSION } from '../config/roiCalibrationExperiment.js'
import { createCalibratedPoseCandidates } from '../services/ai/roiCalibrationService.js'
import { getRoiCalibrationTargets } from '../config/roiCalibrationTargets.js'
import { applyShoeRoiModeToCandidates, measureShoeRoiMode } from '../services/ai/shoeRoiModeService.js'
import { DEFAULT_INSPECTION_OVERLAY_MODE, getInspectionOverlayLayers, INSPECTION_OVERLAY_MODES } from '../config/inspectionOverlayModes.js'
import { DEBUG_JUDGMENT_ITEM_DEFINITIONS, buildDebugJudgmentItems, buildDebugJudgmentRois } from '../config/debugJudgmentRegions.js'
import { COLLAR_ROI_STYLES, DEFAULT_COLLAR_ROI_STYLE } from '../config/collarRoiCalibration.js'
import { detectYoloPpeModel, YOLO_PPE_CLASSES, YOLO_PPE_MODEL_SHA256, YOLO_PPE_MODEL_URL, YOLO_PPE_MODEL_VERSION, YOLO_PPE_CONFIG } from '../services/ai/yoloPpeDetectionService.js'
import { detectRoi7ForPerson, fillMissingHandRoiByPose, fillMissingHandRoiBySymmetry, fillMissingShoeRoiByPose, fillMissingShoeRoiBySymmetry, ROI7_ITEMS } from '../services/ai/roi7LocalizationService.js'
import { FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_HYBRID_EXPERIMENT, FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, getFootDecisionMethod } from '../config/footDecisionMethod.js'
import { savePhotoToNativeGallery, sharePhotoToGallery } from '../services/photoGalleryService'
import { deleteInspectionPhoto, saveInspectionPhoto } from '../services/inspectionPhotoStorage'
import { shouldAutoSaveCapturedPhoto, configureGalleryAutoSave } from '../services/historyRetentionService'
import { createDiagnosticReport, recordDiagnosticDecision, recordDiagnosticSpatialComparison, setLatestDiagnosticReport } from '../services/diagnostics/diagnosticReportService'
import { buildFormalInspectionOverlays } from '../utils/formalInspectionOverlays.js'
import '../assets/styles/InspectionView.css'
import '../assets/styles/InspectionCameraTheme.css'

const itemKeys = DEBUG_JUDGMENT_ITEM_DEFINITIONS.map(({ key }) => key)
const cameraAccess = registerPlugin('CameraAccess')
const nativeInspectionCamera = registerPlugin('NativeInspectionCamera')
const nativeCameraActive = ref(false)
const nativeCameraStream = { native: true, getTracks: () => [] }
const captureDelay = ref(5)
const autoSaveGallery = ref(shouldAutoSaveCapturedPhoto())
const cameraSettingsOpen = ref(false)
const cameraSettingsSheet = ref(null)
let previousSettingsFocus = null
watch(cameraSettingsOpen, async (open) => {
  if (open) {
    previousSettingsFocus = document.activeElement
    await nextTick()
    cameraSettingsSheet.value?.focus()
  } else {
    await nextTick()
    previousSettingsFocus?.focus?.()
  }
})

function handleSettingsKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    cameraSettingsOpen.value = false
    return
  }
  if (event.key !== 'Tab') return
  const controls = [...(cameraSettingsSheet.value?.querySelectorAll('button:not([disabled]), select:not([disabled]), input:not([disabled])') || [])]
  if (!controls.length) return
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (event.shiftKey && (document.activeElement === first || document.activeElement === cameraSettingsSheet.value)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function toggleGalleryAutoSave() {
  autoSaveGallery.value = !autoSaveGallery.value
  configureGalleryAutoSave(autoSaveGallery.value)
}
const garmentPartNames = { front: '衣襟', collar: '領口', body: '衣身', waist: '腰胯', style: '衣襟樣式', shirtReview: '襯衫式重訓' }
const teacherRegionNames = {
    garmentFront: '衣襟候選',
  head: '頭部', hood: '頭套', mask: '口罩', chest: '胸部', fullSuit: '無塵衣',
  upperGarment: '上身', lowerGarment: '下身', collar: '領口', zipper: '前襟',
  leftSleeve: '左袖', rightSleeve: '右袖', leftHand: '左手套', rightHand: '右手套',
  leftFoot: '左鞋套', rightFoot: '右鞋套',
}
const isDevelopmentBuild = import.meta.env.DEV || import.meta.env.VITE_ENABLE_HAND_VALIDATION === 'true'
const debugViewEnabled = ref(localStorage.getItem('cleanroom.inspection.viewMode') === 'debug')
const productionPersonOverlayLayers = Object.freeze({ person: true, baseline: false, legacy: false, shoeAnalysis: false, candidates: false, manualTargets: false, shoeDetection: false, fused: false, ppe: false, pose: false, landmarkDetails: false })
const inspectionState = ref('idle')
const debugResultMode = computed(() => debugViewEnabled.value && inspectionState.value === 'result')
const roi7PreviewEnabled = ref(false)
const roi7PreviewActive = computed(() => roi7PreviewEnabled.value && Boolean(selectedImage.value))
const roi7PreviewResult = shallowRef(null)
const roi7PreviewLoading = ref(false)
const roi7PreviewError = ref('')
let roi7PreviewGeneration = 0
const selectedImage = ref(null)
const calibrationTargetBoxes = shallowRef([])
const inspectionResult = ref(null)
const handCandidateState = shallowRef(null)
const inspectionTrial = computed(() => createInspectionTrial(inspectionResult.value))
const regionCropReviews = computed(() => {
  if (!debugResultMode.value) return []
  const source = selectedImage.value?.drawable
  return [['hood', '無塵帽'], ['collar', '領口']].map(([id, label]) => {
    const region = inspectionResult.value?.regions?.[id]
    const bounds = region?.analysisEvidence?.currentPptClassifier?.cropPixelBounds
      || region?.analysisEvidence?.garmentRegion?.cropPixelBounds
    let preview = null
    if (source && bounds?.width > 0 && bounds?.height > 0) {
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 240 / Math.max(bounds.width, bounds.height))
      canvas.width = Math.max(1, Math.round(bounds.width * scale))
      canvas.height = Math.max(1, Math.round(bounds.height * scale))
      const context = canvas.getContext('2d')
      if (context) {
        context.drawImage(source, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, canvas.width, canvas.height)
        preview = canvas.toDataURL('image/jpeg', .85)
      }
    }
    return { id, label, status: region?.status || 'UNKNOWN', preview, reason: region?.reason || '',
      score: Number.isFinite(region?.score) ? region.score.toFixed(6) : '—',
      threshold: Number.isFinite(region?.threshold) ? region.threshold.toFixed(6) : '—' }
  })
})
const classifierEvidenceRows = computed(() => {
  const labels = { hood: '頭套', mask: '口罩', suit: '無塵衣', fullSuit: '無塵衣', zipper: '拉鍊／衣襟', gloves: '手套', shoes: '鞋子', leftHand: '左手套', rightHand: '右手套', leftFoot: '左鞋', rightFoot: '右鞋' }
  return Object.entries(inspectionResult.value?.regions || {}).flatMap(([regionId, region]) =>
    ['leftHand', 'rightHand'].includes(regionId) ? [] : Object.entries(region?.analysisEvidence || {}).flatMap(([evidenceId, result]) => result?.implementationStatus === 'IMPLEMENTED'
      && ['PASS', 'NG', 'UNKNOWN'].includes(result.status)
      ? [{ id: `${regionId}-${evidenceId}`, title: evidenceId === 'noseCoverageClassifier' ? '口罩配戴與嘴部遮覆' : `${labels[regionId] || regionId}辨識`, result }]
      : []))
})
const hasHeadwearClassifierEvidence = computed(() => classifierEvidenceRows.value.some(({ title }) => title === '頭套辨識'))
const imageInput = ref(null)
const nativeCameraInput = ref(null)
const cameraVideo = ref(null)
const cameraVideoSize = ref({ width: 0, height: 0 })
const rotatePortraitCamera = computed(() => cameraPortrait && cameraVideoSize.value.width > cameraVideoSize.value.height)
const cameraLiveContent = ref(null)
let cameraStageObserver = null
function usesPortraitCameraLayout() {
  return window.matchMedia('(orientation: portrait), (orientation: landscape) and (pointer: coarse) and (max-height: 600px)').matches
}
let cameraPortrait = usesPortraitCameraLayout()
const cameraZoom = ref(1)
let cameraPinch = null
const cameraStage = ref(null)
const cameraGuide = ref(null)
const cameraStream = ref(null)
const cameraStarting = ref(false)
const cameraSwitching = ref(false)
const cameraPhotoCapturing = ref(false)
const cameraFreezeFrameUrl = ref('')
const nativeFreezeActive = ref(false)
const cameraCountdown = ref(null)
const currentFacingMode = ref('environment')
const cameraMessage = ref('')
let cameraCountdownTimer = null
const livePersonCount = ref(null)
const livePersonDetections = ref([])
const livePersonDetectionState = ref('idle')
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
const cameraPersonOverlay = computed(() => yoloPoseExperimentEnabled
  ? livePositioning.value
  : { personDetections: livePersonDetections.value })
const livePersonDetectionMessage = computed(() => {
  if (livePersonDetectionState.value === 'loading' || livePersonDetectionState.value === 'idle') return 'YOLO 正在偵測人物…'
  if (livePersonDetectionState.value === 'error') return 'YOLO 偵測器無法回應，請稍候或重新開啟相機。'
  if (livePersonCount.value > 0) return `YOLO 已框到 ${livePersonCount.value} 人，請確認藍框包住你。`
  return 'YOLO 尚未框到人物，請調整站位或光線。'
})
const livePoseResult = shallowRef(null)
const livePpeDetection = shallowRef(null)
const spatialComparison = shallowRef(null)
const capturedPositioningDiagnostics = shallowRef(null)
const overlayViewMode = ref(DEFAULT_INSPECTION_OVERLAY_MODE)
const overlayViewModes = INSPECTION_OVERLAY_MODES
let handCandidateGeneration = 0
watch(
  [debugResultMode, overlayViewMode, selectedImage, poseResult, () => inspectionResult.value?.handRoiLocalization?.mode,
    () => inspectionResult.value?.handRoiLocalization?.radiusFactor],
  async ([debug, mode, image, pose, localizationMode, radiusFactor]) => {
    const generation = ++handCandidateGeneration
    handCandidateState.value = null
    if (!debug || mode !== 'ppe' || !image?.drawable || !pose?.rawLandmarks?.length ||
      localizationMode !== 'pose_guided_local_yolo') return
    handCandidateState.value = { status: 'loading', candidates: [] }
    try {
      const result = await detectPoseGuidedYoloHands(image.drawable, pose.rawLandmarks, {
        radiusFactor: radiusFactor || 0.65, includeDebugCandidates: true,
      })
      if (generation !== handCandidateGeneration) return
      handCandidateState.value = {
        status: result.available ? 'ready' : 'error',
        candidates: result.debugCandidates || [],
        sourceSize: result.sourceSize,
      }
    } catch {
      if (generation === handCandidateGeneration) handCandidateState.value = { status: 'error', candidates: [] }
    }
  },
)
onBeforeUnmount(() => { handCandidateGeneration++ })
const poseOverlayVisiblePointCount = computed(() => {
  const landmarks = poseResult.value?.landmarks
  const points = poseResult.value?.rawLandmarks?.length === 33 ? poseResult.value.rawLandmarks : Object.values(landmarks || {})
  return points.filter((point) => Number.isFinite(point?.x)
    && Number.isFinite(point?.y)
    && point.x >= 0 && point.x <= 1
    && point.y >= 0 && point.y <= 1
    && Number(point.visibility || 0) > POSE_CONFIG.visibilityThreshold).length
})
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
const focusedResultItem = ref(null)
const canSaveResult = computed(() => poseResult.value?.reason !== 'posture_invalid'
  && isPersistableInspectionDecision(inspectionResult.value))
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
    if (roi.id === 'chest') status = inspectionResult.value?.items?.suit?.status || regions?.fullSuit?.status || 'UNKNOWN'
    return { ...roi, status }
  })
  const subRois = ['hood', 'mask', 'collar', 'zipper', 'fullSuit', 'upperGarment', 'leftSleeve', 'rightSleeve']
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
    if (roi.id === 'chest') status = inspectionResult.value?.items?.suit?.status || regions?.fullSuit?.status || 'UNKNOWN'
    return { ...roi, status }
  })
  const sub = ['hood', 'mask', 'collar', 'zipper', 'fullSuit', 'upperGarment', 'leftSleeve', 'rightSleeve'].map((id) => {
    const entry = roiSet.displaySubRois?.[id]
    const roi = id === 'collar' ? entry?.styleCandidates?.[collarRoiStyle.value] : entry?.displayRoi
    return roi ? { ...roi, status: regions?.[id]?.status || 'UNKNOWN' } : null
  }).filter(Boolean)
  return [...main, ...sub]
})
const officialBodyPartOverlayRois = computed(() => buildFormalInspectionOverlays(
  inspectionResult.value,
  displayOverlayRois.value,
  inspectionState.value === 'result',
))
const passPersonOverlayPosition = computed(() => {
  const personBox = poseResult.value?.personBox
  if (poseState.value !== 'success'
    || ![personBox?.x, personBox?.y, personBox?.width, personBox?.height].every(Number.isFinite)
    || personBox.x < 0 || personBox.y < 0 || personBox.width <= 0 || personBox.height <= 0
    || personBox.x + personBox.width > 1 || personBox.y + personBox.height > 1) return null
  return { personBox }
})
const showPassPersonOverlay = computed(() => !debugResultMode.value
  && inspectionState.value === 'result'
  && (inspectionResult.value?.overallStatus || inspectionResult.value?.status) === 'PASS'
  && Boolean(passPersonOverlayPosition.value))
// Display the entire source photo; overlays stay in original image coordinates.
const formalOverlayVisibleBounds = { left: 0, top: 0, right: 100, bottom: 100 }
const precisionRoiLabels = Object.freeze({
  cap: '無塵帽 · 帽體', fringe: '無塵帽 · 帽緣', earL: '無塵帽 · 左耳', earR: '無塵帽 · 右耳',
  nose: '口罩 · 鼻部', mask: '口罩 · 覆蓋區',
  style: '無塵衣 · 衣型', collar: '無塵衣 · 領口', placket: '無塵衣 · 前襟', body: '無塵衣 · 衣身',
  armL: '無塵衣 · 左袖', armR: '無塵衣 · 右袖',
  wristL: '手套 · 左手腕', wristR: '手套 · 右手腕', handL: '手套 · 左手', handR: '手套 · 右手',
  shoeL: '無塵鞋 · 左腳', shoeR: '無塵鞋 · 右腳',
})
const precisionRoiItems = Object.freeze({
  cap: 'hood', fringe: 'hood', earL: 'hood', earR: 'hood', nose: 'mask', mask: 'mask',
  style: 'suit', collar: 'suit', placket: 'suit', body: 'suit', armL: 'suit', armR: 'suit',
  wristL: 'gloves', wristR: 'gloves', handL: 'gloves', handR: 'gloves', shoeL: 'shoes', shoeR: 'shoes',
})
const fallbackRoiLabels = Object.freeze({
  head: '頭部定位', chest: '衣身定位', hood: '無塵帽定位', mask: '口罩定位', collar: '領口定位',
  zipper: '前襟定位', fullSuit: '無塵衣定位', upperGarment: '上衣定位', lowerGarment: '褲裝定位',
  leftSleeve: '左袖定位', rightSleeve: '右袖定位', leftHand: '左手套定位', rightHand: '右手套定位',
  leftFoot: '左鞋定位', rightFoot: '右鞋定位',
})
const analysisOverlayRois = computed(() => {
  const boxes = inspectionResult.value?.precisionV3?.rois || inspectionResult.value?.precisionV4?.rois
  if (boxes) return Object.entries(boxes).map(([id, box]) => ({
    ...box,
    id,
    label: precisionRoiLabels[id] || id,
    status: inspectionResult.value?.items?.[precisionRoiItems[id]]?.status || 'UNKNOWN',
  }))
  return overlayRois.value
    .filter(({ id }) => fallbackRoiLabels[id])
    .map((roi) => ({ ...roi, label: fallbackRoiLabels[roi.id] }))
})
const debugItemStatuses = computed(() => Object.fromEntries(itemKeys.map((key) => [key, itemStatus(key)])))
const debugPartRois = computed(() => buildDebugJudgmentRois(
  analysisOverlayRois.value,
  debugItemStatuses.value,
  inspectionResult.value?.regions || {},
))
const debugPartItems = computed(() => buildDebugJudgmentItems(debugItemStatuses.value, debugPartRois.value))
const debugCompletedCount = computed(() => debugPartItems.value.filter((item) => item.completed).length)
const debugSelectedItemKey = ref('suit')
const debugSelectedItem = computed(() => debugPartItems.value.find(({ key }) => key === debugSelectedItemKey.value) || null)
const debugSelectedPartRoi = computed(() => debugPartRois.value.find(({ id }) => id === selectedRoiId.value)
  || debugPartRois.value.find(({ itemKey }) => itemKey === debugSelectedItemKey.value) || null)
const selectedRoiCoordinateLabel = computed(() => {
  const roi = debugSelectedPartRoi.value
  const image = selectedImage.value
  if (!roi || !image?.width || !image?.height) return '—'
  const x = Math.round(roi.x * image.width)
  const y = Math.round(roi.y * image.height)
  const width = Math.round(roi.width * image.width)
  const height = Math.round(roi.height * image.height)
  return `x ${x} · y ${y} · ${width} × ${height} px`
})
const calibrationBaselineRois = computed(() => (spatialComparison.value?.poseCandidateRois || []).filter(({ id }) => ['head', 'mask', 'zipper', 'leftHand', 'rightHand', 'leftFootCandidate', 'rightFootCandidate', 'fullSuit', 'fullSuitCalibration'].includes(id)))
const calibrationOverlayRois = computed(() => {
  if (spatialComparison.value?.adaptiveShoeOverlayRois) return spatialComparison.value.adaptiveShoeOverlayRois
  let candidates
  if (spatialComparison.value?.calibratedPoseCandidateRois) candidates = spatialComparison.value.calibratedPoseCandidateRois
    .filter(({ id }) => ['head', 'mask', 'zipper', 'leftHand', 'rightHand', 'leftFootCandidate', 'rightFootCandidate', 'fullSuitCalibration'].includes(id))
  else {
    if (poseState.value !== 'success' || !inspectionRoiSet.value || !poseResult.value?.landmarks || !selectedImage.value?.width || !selectedImage.value?.height) return []
    const poseCandidates = createMultiPointPoseCandidateRois(poseResult.value.landmarks, { width: selectedImage.value.width, height: selectedImage.value.height }, inspectionRoiSet.value)
    candidates = createCalibratedPoseCandidates(poseCandidates.candidateRois, inspectionRoiSet.value?.subRois?.fullSuit?.roi, ROI_CALIBRATION_EXPERIMENT_PARAMETERS)
      .filter(({ id }) => ['head', 'mask', 'zipper', 'leftHand', 'rightHand', 'leftFootCandidate', 'rightFootCandidate', 'fullSuitCalibration'].includes(id))
  }
  const existingRois = spatialComparison.value?.existingShoeAnalysisRois || Object.fromEntries(
    (inspectionRoiSet.value?.mainRois || []).filter(({ id }) => ['leftFoot', 'rightFoot'].includes(id)).map((roi) => [roi.id, roi]),
  )
  return applyShoeRoiModeToCandidates(candidates, shoeRoiAdaptation.value, existingRois)
})
const selectedRoi = computed(() => (overlayViewMode.value === 'parts' ? debugPartRois.value : displayOverlayRois.value)
  .find(({ id }) => id === selectedRoiId.value) || null)
const selectedRoiItems = computed(() => ({
  head: '無塵帽、口罩', chest: '無塵衣', hood: '無塵帽', mask: '口罩', collar: '無塵衣領口／扣合',
  zipper: '無塵衣', fullSuit: '無塵衣', leftHand: '手套', rightHand: '手套', leftFoot: '無塵鞋', rightFoot: '無塵鞋',
  ...Object.fromEntries(Object.entries(precisionRoiItems).map(([id, item]) => [id, ({ hood: '無塵帽', mask: '口罩', suit: '無塵衣', gloves: '手套', shoes: '無塵鞋' })[item]])),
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
let personCountTimer = null
let personCountGeneration = 0

if (isDevelopmentBuild) watch(roiSource, (source) => localStorage.setItem('cleanroom.debug.roiSource', source))
watch(debugViewEnabled, (enabled) => localStorage.setItem('cleanroom.inspection.viewMode', enabled ? 'debug' : 'official'))
watch([debugResultMode, debugPartRois], ([active, rois]) => {
  if (!active) {
    debugSelectedItemKey.value = 'suit'
    clearRoiSelection()
    return
  }
  if (!rois.length) return
  const current = rois.find(({ id }) => id === selectedRoiId.value)
  if (current) {
    debugSelectedItemKey.value = current.itemKey
    return
  }
  const preferredItem = debugPartItems.value.find(({ status, roiId }) => status === 'NG' && roiId)
    || debugPartItems.value.find(({ key, roiId }) => key === 'suit' && roiId)
    || debugPartItems.value.find(({ roiId }) => roiId)
  if (preferredItem) selectDebugItem(preferredItem.key)
}, { immediate: true })
watch(collarRoiStyle, () => {
  if (selectedRoiId.value === 'collar' && selectedRoi.value) selectRoi(selectedRoi.value)
})

const displayedImage = computed(() => selectedImage.value?.previewUrl ?? inspectionResult.value?.imagePath ?? '')
const cameraPhotoReview = computed(() => selectedImage.value?.source === 'camera-capture' && inspectionState.value !== 'idle')
const cameraPhotoWaitMessage = computed(() => inspectionState.value === 'analyzing'
  ? '照片已拍攝，正在檢查五項穿戴…'
  : poseState.value === 'processing'
    ? '照片已拍攝，正在定位人體與判斷部位…'
    : poseState.value === 'failed'
      ? '照片已拍攝，正在整理檢查結果…'
      : '照片已拍攝，等待判定…')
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
  if (poseResult.value?.reason === 'person_model_unavailable') return debugResultMode.value ? 'YOLO 人物定位模型無法執行' : '人物定位暫時無法使用，請稍後重試'
  if (poseResult.value?.reason === 'person_not_found') return debugResultMode.value ? 'YOLO 尚未框到人物' : '請調整拍攝距離，讓全身完整入鏡後重新拍攝'
  if (poseResult.value?.reason === 'multiple_people') return debugResultMode.value ? 'YOLO 框到多個人物，請一次拍攝一人' : '請一次拍攝一人，並讓全身完整入鏡'
  if (poseResult.value?.reason === 'posture_ng') return debugResultMode.value ? '雙手交叉，手套判定 NG' : '檢查姿勢未符合要求，請調整後重新拍攝'
  if (poseResult.value?.reason === 'posture_invalid') return '站姿不符合檢查需求，請調整後重拍'
  if (poseResult.value?.reason === 'torso_visibility') return '肩膀或髖部定位不足，請調整站位'
  if (['pose_person_mismatch', 'low_visibility', 'landmark_out_of_frame', 'pose_insufficient', 'body_incomplete', 'roi_unavailable'].includes(poseResult.value?.reason)) {
    if (debugResultMode.value) return ({
      pose_person_mismatch: '已找到人物，但骨架位置和人物框不符',
      low_visibility: '已找到人物，但部分必要骨架點不清楚',
      landmark_out_of_frame: '已找到人物，但必要骨架點超出照片範圍',
    })[poseResult.value.reason] || '定位範圍不足，請調整站位'
    return '人物太靠近或未完整入鏡，請往後退一步'
  }
  return debugResultMode.value ? 'YOLO 或 Pose 尚未確認人物' : '請調整站位，讓全身完整入鏡後重新拍攝'
})
const poseFailureHint = computed(() => {
  const reason = poseResult.value?.reason
  if (reason === 'posture_ng') return debugResultMode.value ? '雙手交叉，依規定判定手套 NG。' : '請面向鏡頭，以自然站姿重新拍攝。'
  if (reason === 'posture_invalid') return '請面向鏡頭站好，雙手自然下垂並分開、雙腳自然站立，再拍攝。'
  if (['person_not_found', 'pose_person_mismatch', 'low_visibility', 'landmark_out_of_frame', 'pose_insufficient', 'body_incomplete', 'roi_unavailable'].includes(reason)) {
    return debugResultMode.value
      ? '請確認人物與必要 Pose 關鍵點位於畫面內且清楚可辨。'
      : '請往後退一步，確認頭頂、雙手和鞋子都在畫面內，再重新拍攝。'
  }
  if (reason === 'multiple_people') return debugResultMode.value ? '請確認 YOLO 只框住一個人。' : '請讓其他人離開畫面後重新拍攝。'
  return debugResultMode.value ? '請確認 YOLO 框住一個人，且 Pose 關鍵點清楚並落在人物框內。' : '請調整距離與站位後重新拍攝。'
})
const resultBadgeClass = computed(() => {
  if (inspectionState.value === 'analyzing') return 'pending-badge--analyzing'
  if (inspectionState.value !== 'result') return ''
  const status = inspectionResult.value.overallStatus || inspectionResult.value.status
  return status === 'PASS' ? 'pending-badge--passed' : status === 'NG' ? 'pending-badge--failed' : 'pending-badge--unknown'
})
const resultOverallStatus = computed(() => inspectionResult.value?.overallStatus || inspectionResult.value?.status || 'UNKNOWN')
const resultCounts = computed(() => itemKeys.reduce((counts, key) => {
  const status = itemStatus(key)
  if (status === 'PASS') counts.pass += 1
  else if (status === 'NG') counts.ng += 1
  else counts.unknown += 1
  return counts
}, { pass: 0, ng: 0, unknown: 0 }))
const resultCountLabel = computed(() => {
  if (resultOverallStatus.value === 'PASS') return '五項全部通過'
  if (resultOverallStatus.value === 'NG') {
    return resultCounts.value.ng
      ? `${resultCounts.value.ng} 項未通過 · ${resultCounts.value.pass} 項通過`
      : '檢查結果未通過'
  }
  const parts = []
  if (resultCounts.value.ng) parts.push(`${resultCounts.value.ng} 項未通過`)
  if (resultCounts.value.unknown) parts.push(`${resultCounts.value.unknown} 項待複核`)
  return parts.join(' · ') || '檢查結果需要確認'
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
  return status === 'PASS' ? '合格' : status === 'NG' ? '未通過' : '待複核'
})
const resultDescription = computed(() => {
  if (inspectionState.value === 'analyzing') return '請稍候'
  if (inspectionState.value !== 'result') return '等待穿戴檢查結果'
  const status = resultOverallStatus.value
  if (inspectionResult.value.source === 'manual_simulation') return '手動模擬 · 非 AI 判定'
  if (inspectionResult.value.decisionMode === 'teacher_yolo_pose_experiment' && status === 'UNKNOWN') return 'REVIEW · 證據不足或偵測衝突'
  if (status === 'PASS') return 'PASS · 5 項通過'
  if (status === 'NG') return 'NG · 請查看未通過項目'
  return poseState.value === 'failed' ? '拍攝品質不足，請重新拍攝' : '部分項目需要人工複核'
})
const gallerySaveButtonLabel = computed(() => gallerySaveState.value === 'saving'
  ? '儲存中…'
  : gallerySaveState.value === 'shared' || gallerySaveState.value === 'downloaded'
    ? '再次儲存照片'
    : '儲存到相簿')

function selectImage() {
  imageInput.value?.click()
}

function openSystemCamera() {
  nativeCameraInput.value?.click()
}

const cameraStageSize = ref({ width: 0, height: 0 })
const inspectionImageFrameStyle = computed(() => {
  const sourceWidth = selectedImage.value?.width
  const sourceHeight = selectedImage.value?.height
  const frameWidth = cameraStageSize.value.width
  const frameHeight = cameraStageSize.value.height
  if (!sourceWidth || !sourceHeight || !frameWidth || !frameHeight) return undefined
  const scale = Math.min(frameWidth / sourceWidth, frameHeight / sourceHeight)
  const style = {
    width: `${sourceWidth * scale}px`,
    height: `${sourceHeight * scale}px`,
    transform: 'none',
    transformOrigin: 'center center',
  }
  const focusRoi = resultFocusRoi.value
  if (!focusRoi || inspectionState.value !== 'result') return style
  const zoom = 1.55
  const centerX = focusRoi.x + focusRoi.width / 2
  const centerY = focusRoi.y + focusRoi.height / 2
  const fittedFrameWidth = sourceWidth * scale
  const fittedFrameHeight = sourceHeight * scale
  const offsetX = (0.5 - centerX) * (zoom - 1) * fittedFrameWidth
  const offsetY = (0.5 - centerY) * (zoom - 1) * fittedFrameHeight
  return {
    ...style,
    transform: `translate3d(${offsetX}px, ${offsetY}px, 0) scale(${zoom})`,
    transition: 'transform 220ms ease-out',
  }
})

const focusedFormalOverlayId = computed(() => {
  if (!focusedResultItem.value) return null
  return resultFocusRoi.value?.id || null
})
const resultFocusRoi = computed(() => {
  if (!focusedResultItem.value) return null
  const idsByItem = {
    hood: ['formal-hood'],
    mask: ['formal-mask'],
    suit: ['formal-suit'],
    gloves: ['formal-gloves', 'formal-leftHand', 'formal-rightHand'],
    shoes: ['formal-shoes', 'formal-leftFoot', 'formal-rightFoot'],
  }
  const ids = idsByItem[focusedResultItem.value] || []
  return ids.map((id) => officialBodyPartOverlayRois.value.find((roi) => roi.id === id)).find(Boolean) || null
})

function focusResultItem(key) {
  if (itemStatus(key) !== 'NG') return
  focusedResultItem.value = focusedResultItem.value === key ? null : key
}

function focusFormalOverlay(roi) {
  const id = roi?.id || ''
  if (id.includes('hood')) focusedResultItem.value = 'hood'
  else if (id.includes('mask')) focusedResultItem.value = 'mask'
  else if (id.includes('suit')) focusedResultItem.value = 'suit'
  else if (id.includes('Hand') || id.includes('gloves')) focusedResultItem.value = 'gloves'
  else if (id.includes('Foot') || id.includes('shoes')) focusedResultItem.value = 'shoes'
}

function clearResultFocus() {
  focusedResultItem.value = null
}

function setCameraZoom(value) {
  if (Number.isFinite(value)) {
    cameraZoom.value = Math.min(5, Math.max(1, Math.round(value * 100) / 100))
    if (nativeCameraActive.value) void nativeInspectionCamera.setZoom({ zoom: cameraZoom.value })
  }
}

function cameraTouchDistance(touches) {
  return Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
}

const phonePreview = ref(false)
const cameraVideoDisplayStyle = computed(() => {
  if (!rotatePortraitCamera.value) return undefined
  const sourceWidth = cameraVideoSize.value.width
  const sourceHeight = cameraVideoSize.value.height
  const stageWidth = cameraStageSize.value.width
  const stageHeight = cameraStageSize.value.height
  if (!sourceWidth || !sourceHeight || !stageWidth || !stageHeight) return undefined

  const sourceAspect = sourceWidth / sourceHeight
  const fittedWidth = Math.min(stageHeight, stageWidth * sourceAspect)
  const fittedHeight = fittedWidth / sourceAspect
  const horizontalScale = currentFacingMode.value === 'user' ? -cameraZoom.value : cameraZoom.value
  return {
    inset: 'auto',
    left: '50%',
    top: '50%',
    width: `${fittedWidth}px`,
    height: `${fittedHeight}px`,
    transform: `translate(-50%, -50%) rotate(90deg) scale(${horizontalScale}, ${cameraZoom.value})`,
    transformOrigin: 'center center',
  }
})

function updateCameraFrame() {
  phonePreview.value = phoneScreen.matches
  const stage = cameraStage.value
  const video = cameraVideo.value
  if (!stage?.clientWidth || !stage.clientHeight) return
  cameraStageSize.value = { width: stage.clientWidth, height: stage.clientHeight }
  if (nativeCameraActive.value) void syncNativeCameraFrame()

  if (!video?.videoWidth || !video.videoHeight) return
  cameraVideoSize.value = { width: video.videoWidth, height: video.videoHeight }
}

function nativeCameraFrame() {
  const bounds = cameraStage.value?.getBoundingClientRect()
  return bounds ? { x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height } : null
}

async function syncNativeCameraFrame() {
  const frame = nativeCameraFrame()
  if (nativeCameraActive.value && frame) await nativeInspectionCamera.setFrame(frame)
}

watch([nativeCameraActive, cameraPhotoReview], async ([active, reviewing]) => {
  await nextTick()
  document.documentElement.classList.toggle('native-inspection-camera-preview', active && !reviewing)
  if (active && !reviewing) void syncNativeCameraFrame()
})

function handleCameraViewportResize() {
  updateCameraFrame()
  const portrait = usesPortraitCameraLayout()
  if (portrait === cameraPortrait) return
  cameraPortrait = portrait
  updateCameraFrame()
}

function handleCameraTouchStart(event) {
  if (!cameraStream.value || event.touches.length !== 2) return
  cameraPinch = { distance: cameraTouchDistance(event.touches), zoom: cameraZoom.value }
}

function handleCameraTouchMove(event) {
  if (!cameraStream.value || event.touches.length !== 2) return
  event.preventDefault()
  if (!cameraPinch?.distance) {
    handleCameraTouchStart(event)
    return
  }
  setCameraZoom(cameraPinch.zoom * cameraTouchDistance(event.touches) / cameraPinch.distance)
}

function handleCameraTouchEnd(event) {
  if (event.touches.length < 2) cameraPinch = null
}

let orientationLocked = false
let inspectionClosed = false
let motionRequested = false
function trackPhysicalTurn({ beta, gamma }) {
  if (window.matchMedia('(orientation: landscape)').matches) {
    document.documentElement.style.removeProperty('--inspection-physical-glyph-rotation')
    document.documentElement.style.removeProperty('--inspection-physical-order')
    return
  }
  if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return
  const radians = Math.PI / 180
  const x = Math.sin(gamma * radians) * Math.cos(beta * radians)
  const y = Math.sin(beta * radians)
  if (Math.max(Math.abs(x), Math.abs(y)) < 0.55 || Math.abs(Math.abs(x) - Math.abs(y)) < 0.18) return
  const turn = Math.abs(x) > Math.abs(y) ? (x < 0 ? 90 : -90) : 0
  document.documentElement.style.setProperty('--inspection-physical-order', turn > 0 ? 'row-reverse' : 'row')
  document.documentElement.style.setProperty('--inspection-physical-glyph-rotation', `${turn}deg`)
}
async function enablePhysicalTurn() {
  if (motionRequested || !window.DeviceOrientationEvent) return
  motionRequested = true
  try {
    const sensor = window.DeviceOrientationEvent
    if (sensor.requestPermission && await sensor.requestPermission() !== 'granted') return
    if (!inspectionClosed) window.addEventListener('deviceorientation', trackPhysicalTurn)
  } catch { motionRequested = false }
}
async function lockInspectionPortrait() {
  if (Capacitor.getPlatform() === 'android') return
  if (orientationLocked || !screen.orientation?.lock) return
  try {
    await screen.orientation.lock('portrait-primary')
    if (inspectionClosed) screen.orientation.unlock()
    else orientationLocked = true
  } catch { /* Browser may require fullscreen or system portrait lock. */ }
}
const phoneScreen = window.matchMedia('(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (max-height: 600px)')
onMounted(() => {
  if (phoneScreen.matches) void lockInspectionPortrait()
  const photo = pendingInspectionPhoto.value
  if (photo) {
    pendingInspectionPhoto.value = null
    stopCamera()
    void loadImageFile(photo)
  }
})
onBeforeUnmount(() => {
  inspectionClosed = true
  window.removeEventListener('deviceorientation', trackPhysicalTurn)
  document.documentElement.style.removeProperty('--inspection-physical-glyph-rotation')
  document.documentElement.style.removeProperty('--inspection-physical-order')
  if (orientationLocked) screen.orientation.unlock()
})
async function startCamera() {
  if (phoneScreen.matches) {
    void enablePhysicalTurn()
    void lockInspectionPortrait()
  }
  if (Capacitor.getPlatform() !== 'android' && (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)) {
    openSystemCamera()
    return
  }
  const operationId = ++cameraOperationId
  cameraMessage.value = ''
  cameraStarting.value = true
  try {
    if (Capacitor.getPlatform() === 'android') {
      const permission = await cameraAccess.requestPermission()
      if (!permission?.granted) {
        cameraMessage.value = '相機權限未開啟，請在 Android 設定中允許相機權限後再試。'
        return
      }
      cameraStream.value = nativeCameraStream
      document.documentElement.classList.add('native-inspection-camera-preview')
      await nextTick()
      const frame = nativeCameraFrame()
      if (!frame) throw new Error('找不到相機預覽區域。')
      const camera = await nativeInspectionCamera.startPreview({ ...frame, facingMode: 'environment' })
      if (operationId !== cameraOperationId) {
        await nativeInspectionCamera.stopPreview()
        return
      }
      currentFacingMode.value = camera.facingMode
      nativeCameraActive.value = true
      setCameraZoom(1)
      return
    }
    const camera = await startCameraPreview('environment', cameraVideo.value)
    if (operationId !== cameraOperationId) {
      stopCameraPreview(camera.stream, cameraVideo.value)
      return
    }
    cameraStream.value = camera.stream
    setCameraZoom(1)
    void nextTick(updateCameraFrame)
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
  cancelCameraCountdown()
  stopLivePersonCountLoop()
  stopLivePositioningLoop()
  if (nativeCameraActive.value) void nativeInspectionCamera.stopPreview()
  nativeCameraActive.value = false
  document.documentElement.classList.remove('native-inspection-camera-preview')
  stopCameraPreview(cameraStream.value, cameraVideo.value)
  cameraStream.value = null
  cameraVideoSize.value = { width: 0, height: 0 }
  cameraPinch = null
  setCameraZoom(1)
  cameraStarting.value = false
  cameraSwitching.value = false
  cameraMessage.value = ''
}

async function handleSwitchCamera() {
  if (!cameraStream.value || cameraSwitching.value) return

  if (nativeCameraActive.value) {
    cameraSwitching.value = true
    try {
      const camera = await nativeInspectionCamera.switchCamera()
      currentFacingMode.value = camera.facingMode
      setCameraZoom(1)
    } catch (error) {
      cameraMessage.value = '無法切換鏡頭，請確認裝置是否支援其他相機。'
    } finally {
      cameraSwitching.value = false
    }
    return
  }

  const operationId = ++cameraOperationId
  stopLivePersonCountLoop()
  stopLivePositioningLoop()
  cameraSwitching.value = true
  cameraVideoSize.value = { width: 0, height: 0 }
  livePersonDetections.value = []
  livePersonCount.value = null
  livePersonDetectionState.value = 'idle'
  livePoseResult.value = null
  livePositioning.value = { status: 'idle', message: '正在切換鏡頭', alignmentScore: null, stableFrameCount: 0, personBox: null }
  cameraMessage.value = ''
  try {
    const camera = await switchCameraPreview(cameraVideo.value, cameraStream.value, currentFacingMode.value)
    if (operationId !== cameraOperationId) {
      stopCameraPreview(camera.stream, cameraVideo.value)
      return
    }
    cameraStream.value = camera.stream
    setCameraZoom(1)
    currentFacingMode.value = camera.facingMode
    await nextTick()
    updateCameraFrame()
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

function startLivePersonCountLoop() {
  stopLivePersonCountLoop()
  const generation = ++personCountGeneration
  livePersonCount.value = null
  livePersonDetectionState.value = 'loading'
  void runLivePersonCountCycle(generation)
}

function stopLivePersonCountLoop() {
  personCountGeneration += 1
  if (personCountTimer !== null) window.clearTimeout(personCountTimer)
  personCountTimer = null
  livePersonCount.value = null
  livePersonDetections.value = []
  livePersonDetectionState.value = 'idle'
}

async function runLivePersonCountCycle(generation) {
  if (generation !== personCountGeneration || !cameraStream.value) return
  if (!cameraVideo.value || cameraVideo.value.readyState < 2) {
    personCountTimer = window.setTimeout(() => runLivePersonCountCycle(generation), 150)
    return
  }
  try {
    const frame = snapshotVideoFrame(cameraVideo.value, ++positioningFrameId)
    const result = await detectPeople(frame.image)
    if (generation === personCountGeneration) {
      livePersonCount.value = result.available ? result.personCount : null
      livePersonDetections.value = result.available
        ? result.personDetections.map((detection) => ({
          ...detection,
          x: detection.x / frame.width,
          y: detection.y / frame.height,
          width: detection.width / frame.width,
          height: detection.height / frame.height,
        }))
        : []
      livePersonDetectionState.value = result.available
        ? (result.personCount ? 'detected' : 'not-detected')
        : 'error'
    }
  } catch {
    if (generation === personCountGeneration) {
      livePersonCount.value = null
      livePersonDetections.value = []
      livePersonDetectionState.value = 'error'
    }
  } finally {
    if (generation === personCountGeneration && cameraStream.value && livePersonDetectionState.value !== 'error') {
      const nextCheckDelay = Capacitor.isNativePlatform() ? 2000 : 1500
      personCountTimer = window.setTimeout(() => runLivePersonCountCycle(generation), nextCheckDelay)
    }
  }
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
      livePersonCount.value = null
      livePersonDetectionState.value = 'error'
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
      livePersonCount.value = personDetections.length
      livePersonDetectionState.value = personDetections.length ? 'detected' : 'not-detected'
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
      const liveBodyValidation = livePoseResult.value?.detected ? validatePoseAnchor(livePoseResult.value.landmarks, { personBox: smoothedPersonDetection }) : { valid: false, reason: 'pose_unavailable', missing: [] }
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
  const sourceWidth = video.videoWidth
  const sourceHeight = video.videoHeight
  const scale = Math.min(1, 640 / Math.max(sourceWidth, sourceHeight))
  const width = Math.max(1, Math.round(sourceWidth * scale))
  const height = Math.max(1, Math.round(sourceHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('無法建立定位影格快照。')
  context.drawImage(video, 0, 0, width, height)
  return { image: canvas, width, height, frameId, timestamp: performance.now() }
}

function getCameraGuideBox() {
  if (rotatePortraitCamera.value) return null
  const video = cameraVideo.value
  const frameRect = cameraLiveContent.value?.getBoundingClientRect()
  const guideRect = cameraGuide.value?.getBoundingClientRect()
  if (!video?.videoWidth || !video?.videoHeight || !frameRect?.width || !guideRect) return null
  // Map the guide back into the contained, centered and zoomed camera image.
  const containScale = (phonePreview.value ? Math.max : Math.min)(frameRect.width / video.videoWidth, frameRect.height / video.videoHeight)
  const contentWidth = video.videoWidth * containScale * cameraZoom.value
  const contentHeight = video.videoHeight * containScale * cameraZoom.value
  const contentLeft = frameRect.left + (frameRect.width - contentWidth) / 2
  const contentTop = frameRect.top + (frameRect.height - contentHeight) / 2
  const left = Math.max(0, guideRect.left - contentLeft)
  const top = Math.max(0, guideRect.top - contentTop)
  const right = Math.min(contentWidth, guideRect.right - contentLeft)
  const bottom = Math.min(contentHeight, guideRect.bottom - contentTop)
  if (right <= left || bottom <= top) return null
  const width = (right - left) / contentWidth
  const x = left / contentWidth
  return { x: currentFacingMode.value === 'user' ? 1 - x - width : x, y: top / contentHeight, width, height: (bottom - top) / contentHeight }
}

function cancelCameraCountdown() {
  window.clearInterval(cameraCountdownTimer)
  cameraCountdownTimer = null
  cameraCountdown.value = null
}

function captureCameraPhoto() {
  if (!cameraStream.value || inspectionState.value !== 'idle' || cameraPhotoCapturing.value || cameraCountdown.value !== null) return
  if (captureDelay.value === 0) {
    void takeCameraPhoto()
    return
  }
  cameraCountdown.value = captureDelay.value
  cameraCountdownTimer = window.setInterval(() => {
    if (!cameraStream.value) {
      cancelCameraCountdown()
      return
    }
    if (cameraCountdown.value > 1) {
      cameraCountdown.value -= 1
      return
    }
    cancelCameraCountdown()
    void takeCameraPhoto()
  }, 1000)
}

async function takeCameraPhoto() {
  const captureStartedAt = performance.now()
  if (!cameraStream.value || cameraPhotoCapturing.value) return
  cameraPhotoCapturing.value = true
  cameraFreezeFrameUrl.value = ''
  try {
    capturedPositioningDiagnostics.value = null
    let photo
    if (nativeCameraActive.value) {
      try {
        await nativeInspectionCamera.freezePreview()
        nativeFreezeActive.value = true
      } catch (freezeError) {
        console.warn('凍結 CameraX 預覽失敗，繼續使用原生拍照：', freezeError)
      }
      const saved = await nativeInspectionCamera.takePicture()
      try {
        const response = await fetch(Capacitor.convertFileSrc(saved.uri))
        if (!response.ok) throw new Error('無法讀取 CameraX 拍攝的照片。')
        const jpeg = await response.blob()
        photo = new File([jpeg], `inspection-${Date.now()}.jpg`, { type: 'image/jpeg' })
      } finally {
        void nativeInspectionCamera.releasePicture({ uri: saved.uri })
      }
    } else {
      photo = await capturePhoto(cameraVideo.value, {
        mirror: currentFacingMode.value === 'user',
        zoom: cameraZoom.value,
        rotate: rotatePortraitCamera.value,
        onSnapshot: (dataUrl) => { cameraFreezeFrameUrl.value = dataUrl },
      })
    }
    const loaded = await loadImageFile(photo, true, captureStartedAt)
    if (!loaded) return

  } catch (error) {
    console.error('拍攝照片失敗：', error)
    cameraMessage.value = error.message || '拍攝照片失敗，請再試一次。'
  } finally {
    if (nativeFreezeActive.value) {
      try {
        await nativeInspectionCamera.unfreezePreview()
      } catch (error) {
        console.warn('清除 CameraX 凍結畫面失敗：', error)
      } finally {
        nativeFreezeActive.value = false
      }
    }
    cameraPhotoCapturing.value = false
    cameraFreezeFrameUrl.value = ''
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
    inspectionResult.value = null
    inspectionState.value = 'preview'
    roi7PreviewResult.value = null
    roi7PreviewError.value = ''
    await nextTick()
    if (nativeFreezeActive.value) {
      try {
        await nativeInspectionCamera.unfreezePreview()
      } catch (error) {
        console.warn('移除 CameraX 凍結畫面失敗：', error)
      } finally {
        nativeFreezeActive.value = false
      }
    }
    if (roi7PreviewEnabled.value) {
      await runRoi7Preview(loadedImage.analysisSource || loadedImage.drawable)
      return true
    }
    const matchedTargets = await findCalibrationTargets(loadedImage)
    if (selectedImage.value?.sourceBlob === loadedImage.sourceBlob) calibrationTargetBoxes.value = matchedTargets
    dynamicRois.value = []
    inspectionRoiSet.value = null
    subRoiGenerationMs.value = null
    poseResult.value = null
    livePpeDetection.value = null
    spatialComparison.value = null
    footwearPersonMask.value = null
    shoeRoiAdaptation.value = { mode: 'existing-range', reasonCode: 'analysis_pending', evidenceStrength: 0 }
    poseInferenceMs.value = null
    if (roiSource.value === 'AUTO') {
      poseState.value = 'processing'
      await prepareInspectionModels()
      if (modelPreparation.value !== 'ready') {
        poseResult.value = { detected: false, reason: 'model_error' }
        poseState.value = 'failed'
        saveError.value = modelPreparationDetail.value || '辨識模型準備失敗，請重新載入模型。'
        refreshLatestDiagnosticReport()
        return true
      }
      await runPoseDetection(selectedImage.value.drawable)
    }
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

function activateRoi7Preview() {
  roi7PreviewEnabled.value = true
  // Warm only on selection. Actual detection retries failed initializations.
  void Promise.allSettled([prepareRoi7(), initializePoseLandmarker()])
  debugViewEnabled.value = false
  if (selectedImage.value?.analysisSource || selectedImage.value?.drawable) {
    void runRoi7Preview(selectedImage.value.analysisSource || selectedImage.value.drawable)
  }
}

function exitRoi7Preview() {
  roi7PreviewGeneration += 1
  roi7PreviewLoading.value = false
  roi7PreviewEnabled.value = false
  roi7PreviewResult.value = null
  roi7PreviewError.value = ''
  resetInspection({ keepCamera: Boolean(cameraStream.value) })
}

async function runRoi7Preview(image) {
  if (!image) return
  const startedAt = performance.now()
  const generation = ++roi7PreviewGeneration
  roi7PreviewLoading.value = true
  roi7PreviewError.value = ''
  roi7PreviewResult.value = null
  inspectionResult.value = null
  inspectionState.value = 'preview'
  poseState.value = 'processing'

  try {
    const personResult = await detectPeople(image)
    const imageSize = personResult.sourceSize || {
      width: image.naturalWidth || image.videoWidth || image.width,
      height: image.naturalHeight || image.videoHeight || image.height,
    }
    const primaryPerson = personResult.available
      ? selectPrimaryPersonDetection(personResult.personDetections || [], imageSize)
      : null

    const [pose, roi7] = await Promise.all([
      primaryPerson
        ? detectPoseForPerson(image, primaryPerson)
        : Promise.resolve({ detected: false, reason: personResult.available ? 'person_not_found' : 'person_model_unavailable' }),
      detectRoi7ForPerson(image, primaryPerson),
    ])
    if (generation !== roi7PreviewGeneration) return
    const poseLandmarks = pose.detected ? pose.landmarks : null
    const roi7WithPoseHandFallback = fillMissingHandRoiByPose(roi7, poseLandmarks)
    const roi7WithHandFallback = fillMissingHandRoiBySymmetry(roi7WithPoseHandFallback, poseLandmarks)
    const roi7WithPoseShoeFallback = fillMissingShoeRoiByPose(roi7WithHandFallback, poseLandmarks)
    const roi7WithBilateralFallback = fillMissingShoeRoiBySymmetry(roi7WithPoseShoeFallback, poseLandmarks)

    poseState.value = pose.detected ? 'success' : 'failed'
    poseResult.value = {
      ...pose,
      personBox: primaryPerson ? {
        x: primaryPerson.x / imageSize.width,
        y: primaryPerson.y / imageSize.height,
        width: primaryPerson.width / imageSize.width,
        height: primaryPerson.height / imageSize.height,
      } : null,
      rawPersonCount: personResult.personCount ?? personResult.personDetections?.length ?? 0,
      primarySelectionRule: 'largest_person_box_then_center_proximity',
    }
    roi7PreviewResult.value = {
      ...roi7WithBilateralFallback,
      poseDetected: Boolean(pose.detected),
      personDetected: Boolean(primaryPerson),
      rawPersonCount: personResult.personCount ?? personResult.personDetections?.length ?? 0,
    }
    if (roi7.available && primaryPerson) {
      try {
        const verdict = await judgeRoi7(image, ROI7_ITEMS, roi7WithBilateralFallback.boxes, !!pose.detected)
        if (generation !== roi7PreviewGeneration) return
        roi7PreviewResult.value = { ...roi7PreviewResult.value, verdict: { ...verdict, elapsedMs: Math.round(performance.now() - startedAt) } }
      } catch {
        if (generation === roi7PreviewGeneration) roi7PreviewError.value = '本機七項判定失敗，僅顯示定位框'
      }
    } else if (!primaryPerson) roi7PreviewError.value = '未定位人物，請重新拍攝'
    if (!roi7.available) roi7PreviewError.value = roi7.error || '新版 ROI 模型載入失敗。'
  } catch (error) {
    if (generation !== roi7PreviewGeneration) return
    console.error('新版七大 ROI 定位失敗：', error)
    poseState.value = 'failed'
    roi7PreviewError.value = error?.message || '新版 ROI 定位失敗。'
    roi7PreviewResult.value = { boxes: [], poseDetected: false, personDetected: false }
  } finally {
    if (generation === roi7PreviewGeneration) roi7PreviewLoading.value = false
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
  const poseOptions = { includeSegmentationMasks: yoloPoseExperimentEnabled || [FOOT_DECISION_METHOD_HYBRID_EXPERIMENT, FOOT_DECISION_METHOD_TEACHER_YOLO_EXPERIMENT, FOOT_DECISION_METHOD_CLEANROOM_YOLO_EXPERIMENT].includes(footMethod) }
  const personDetection = await detectPeople(image)
  const personSourceSize = personDetection.sourceSize || {
    width: image?.naturalWidth || image?.videoWidth || image?.width,
    height: image?.naturalHeight || image?.videoHeight || image?.height,
  }
  const rawPersonDetections = personDetection.personDetections || []
  const primaryPersonDetection = personDetection.available
    ? selectPrimaryPersonDetection(rawPersonDetections, personSourceSize)
    : null
  let result
  let poseOnlyFallback = false
  if (personDetection.available && primaryPersonDetection) {
    result = await detectPoseForPerson(image, primaryPersonDetection, poseOptions)
    if (!result.detected) result = { ...result, reason: 'primary_person_pose_not_found' }
  } else if (personDetection.available) {
    result = {
      detected: false,
      reason: 'person_not_found',
      landmarks: null,
      rawLandmarks: [],
      sourceSize: personSourceSize,
      inferenceMs: 0,
    }
  } else {
    result = await detectPose(image, poseOptions)
  }
  if (result.detected && !personDetection.available) {
    // Verify the number of people using Pose when the auxiliary detector fails.
    const fallback = await detectPose(image, { ...poseOptions, maxPoses: 2 })
    if (fallback.detected && fallback.poseCount === 1 && validatePoseAnchor(fallback.landmarks).valid) {
      result = fallback
      poseOnlyFallback = true
    }
  }
  const { personSegmentationMask, ...poseOutput } = result
  const poseBodyValidation = result.detected ? validatePoseAnchor(result.landmarks) : null
  const personBox = personDetection.available && primaryPersonDetection
    ? {
        ...primaryPersonDetection,
        x: primaryPersonDetection.x / personSourceSize.width,
        y: primaryPersonDetection.y / personSourceSize.height,
        width: primaryPersonDetection.width / personSourceSize.width,
        height: primaryPersonDetection.height / personSourceSize.height,
      }
    : null
  const selectedPersonDetections = primaryPersonDetection ? [primaryPersonDetection] : []
  poseOutput.coordinateSystem = 'normalized-0-1-of-oriented-source'
  poseOutput.canonicalSourceSize = { width: selectedImage.value.width, height: selectedImage.value.height }
  poseOutput.analysisInputSize = { width: selectedImage.value.drawable.width, height: selectedImage.value.drawable.height }
  poseOutput.analysisToSourceTransform = selectedImage.value.coordinateTransform
  poseOutput.personBox = personBox
  poseOutput.rawPersonDetectionCount = rawPersonDetections.length
  poseOutput.personDetectionResult = {
    ...personDetection,
    detections: selectedPersonDetections,
    targetDetections: selectedPersonDetections,
    personDetections: selectedPersonDetections,
    personCount: selectedPersonDetections.length,
    rawPersonCount: rawPersonDetections.length,
    primarySelectionRule: 'largest_person_box_then_center_proximity',
    primaryPersonDetection,
  }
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

  if (!poseBodyValidation.valid) {
    poseResult.value = { ...poseOutput, detected: false, personDetected: true, reason: poseBodyValidation.reason, validation: poseBodyValidation }
    poseState.value = 'failed'
    refreshLatestDiagnosticReport()
    await runUnknownDemoDecision(poseBodyValidation.reason)
    return
  }

  if (!poseOnlyFallback && (!personDetection.available || !primaryPersonDetection)) {
    const reason = !personDetection.available
      ? 'person_model_unavailable'
      : 'person_not_found'
    poseResult.value = { ...poseOutput, detected: false, personDetected: personDetections.length > 0, reason, validation: { valid: false, reason, missing: [] } }
    poseState.value = 'failed'
    refreshLatestDiagnosticReport()
    await runUnknownDemoDecision(reason)
    return
  }

  const validation = validatePoseAnchor(result.landmarks, { personBox })
  if (!validation.valid) {
    poseResult.value = { ...poseOutput, detected: false, personDetected: true, reason: validation.reason, validation }
    poseState.value = 'failed'
    refreshLatestDiagnosticReport()
    await runUnknownDemoDecision(validation.reason || '照片未完整包含人體。')
    return
  }

  const posture = validateInspectionPosture(result.landmarks)
  if (!posture.valid) {
    const reason = posture.reason === 'arms_crossed' ? '雙手交叉，請自然下垂並分開。' : '雙腳張開過寬，請自然站立。'
    const crossedArms = posture.reason === 'arms_crossed'
    poseResult.value = { ...poseOutput, detected: false, personDetected: true, reason: crossedArms ? 'posture_ng' : 'posture_invalid', postureReason: posture.reason }
    poseState.value = 'failed'
    refreshLatestDiagnosticReport()
    await runUnknownDemoDecision(reason)
    if (crossedArms && inspectionResult.value) {
      inspectionResult.value = applyPostureNgToInspectionDecision(inspectionResult.value, reason)
      recordDiagnosticDecision(inspectionResult.value, { totalProcessingMs: inspectionResult.value.timings.endToEndMs })
    }
    return
  }

  try {
    const roiStart = performance.now()
    inspectionRoiSet.value = createInspectionRoiSetFromPose(result.landmarks, result.sourceSize, { personBox })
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
    subRois: { hood: unavailable('hood'), mask: unavailable('mask'), collar: unavailable('collar'), fullSuit: unavailable('fullSuit'), upperGarment: unavailable('upperGarment'), lowerGarment: unavailable('lowerGarment'), leftSleeve: unavailable('leftSleeve'), rightSleeve: unavailable('rightSleeve'), zipper: unavailable('zipper') },
    unavailableReason: reason,
  }
  try {
    let result = await runInspection(selectedImage.value.drawable || selectedImage.value.previewUrl, roiSet, {
      sourceBlob: selectedImage.value.sourceBlob,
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
    inspectionResult.value = result
    inspectionState.value = 'result'
    recordDiagnosticDecision(result, { totalProcessingMs: result.timings.endToEndMs })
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
  const keepCameraOpen = Boolean(cameraStream.value)
  resetInspection({ keepCamera: keepCameraOpen })
  if (!keepCameraOpen) await startCamera()
}

async function runFormalInspection() {
  if (inspectionState.value === 'analyzing' || poseState.value !== 'success' || !selectedImage.value || !inspectionRoiSet.value) return

  clearCurrentNotices()
  inspectionState.value = 'analyzing'
  const resultStart = performance.now()
  try {
    const classifierStart = performance.now()
    const isV4 = true
    const modelUsed = selectedModel.value
    const classify = modelUsed === 'v482' ? classifyPrecisionV482 : modelUsed === 'v481' ? classifyPrecisionV481 : modelUsed === 'v48' ? classifyPrecisionV48 : modelUsed === 'v472' ? classifyPrecisionV472 : modelUsed === 'v471' ? classifyPrecisionV471 : modelUsed === 'v47' ? classifyPrecisionV47 : modelUsed === 'v46ppt136' ? classifyPrecisionV46Ppt136 : classifyPrecisionV451
    const prediction = await classify(selectedImage.value.drawable, poseResult.value?.rawLandmarks,
      ['v472', 'v48', 'v481', 'v482'].includes(modelUsed) ? selectedImage.value.analysisSource : null)
    const names = { hood: '頭套', mask: '口罩', suit: '無塵衣', gloves: '手套', shoes: '鞋套' }
    const items = Object.fromEntries(Object.entries(names).map(([key, name]) => {
      const value = prediction.items[name]
      const status = value === '合格' ? 'PASS' : value === 'NG' ? 'NG' : 'UNKNOWN'
      return [key, { status, passed: status === 'PASS' ? true : status === 'NG' ? false : undefined,
        method: isV4 ? 'precision_v4' : 'precision_v3', reason: status === 'NG' ? name + '未符合規範' : status === 'UNKNOWN' ? name + '需要人工確認' : '',
        regions: {}, roiIds: [] }]
    }))
    const overallStatus = Object.values(items).some(i => i.status === 'NG') ? 'NG'
      : Object.values(items).every(i => i.status === 'PASS') ? 'PASS' : 'UNKNOWN'
    const result = { source: 'ai', items, regions: {},
      ...(isV4 ? { precisionV4: { rois: prediction.rois, evidence: prediction.evidence, timings: prediction.timings } }
        : { precisionV3: { rois: prediction.rois, evidence: prediction.evidence } }),
      ...(prediction.handRoiLocalization ? { handRoiLocalization: prediction.handRoiLocalization } : {}),
      status: overallStatus, overallStatus,
      passed: overallStatus === 'PASS' ? true : overallStatus === 'NG' ? false : undefined,
      ngReason: Object.values(items).filter(i => i.status === 'NG').map(i => i.reason).join('；') || null,
      overallReason: overallStatus === 'UNKNOWN' ? '尚有項目需要人工確認' : '',
      method: isV4 ? 'precision_v4' : 'precision_v3',
      decisionMode: isV4 ? 'precision_v4' : 'precision_v3',
      modelVersion: modelUsed === 'v482' ? 'V4.8.2' : modelUsed === 'v481' ? 'V4.8.1' : modelUsed === 'v48' ? 'V4.8' : modelUsed === 'v472' ? 'V4.7.2' : modelUsed === 'v471' ? 'V4.7.1' : modelUsed === 'v47' ? 'V4.7' : modelUsed === 'v46ppt136' ? 'V4.6 PPT136' : 'V4.5.1',
      classifierMethod: modelUsed === 'v482' ? 'V4.8.2 帽子與手套修正' : modelUsed === 'v481' ? 'V4.8.1 手套修正' : modelUsed === 'v48' ? 'V4.8 解析度強化' : modelUsed === 'v472' ? 'V4.7.2 黑帽優化' : modelUsed === 'v471' ? 'V4.7.1 測試' : modelUsed === 'v47' ? 'V4.7 測試' : modelUsed === 'v46ppt136' ? 'V4.6 PPT136 測試' : 'V4.5.1', inferenceTime: prediction.ms,
      timings: { photoDecodeMs: photoDecodeMs.value, poseInferenceMs: poseInferenceMs.value,
        [isV4 ? 'precisionV4Ms' : 'precisionV3Ms']: performance.now() - classifierStart,
        classifierStages: prediction.timings || null } }
    result.imagePath = selectedImage.value.previewUrl
    const uiUpdateStart = performance.now()
    inspectionResult.value = result
    inspectionState.value = 'result'
    await nextTick()
    inspectionResult.value.timings.uiUpdateMs = Math.round((performance.now() - uiUpdateStart) * 10) / 10
    inspectionResult.value.timings.endToEndMs = pipelineStartedAt.value === null
      ? Math.round((performance.now() - resultStart) * 10) / 10
      : Math.round((performance.now() - pipelineStartedAt.value) * 10) / 10
    recordDiagnosticDecision(result, { uiUpdateMs: result.timings.uiUpdateMs, totalProcessingMs: result.timings.endToEndMs })
  } catch (error) {
    console.error('執行穿戴判定服務失敗：', error)
    inspectionState.value = 'preview'
    saveError.value = error.message || '判定服務執行失敗。'
  }
}

async function runPpePoseExperiment(baseResult, roiSet) {
  const image = selectedImage.value.drawable || selectedImage.value.previewUrl
  const [detection, personDetection] = await Promise.all([detectYoloPpeModel(image, {
    modelVersion: YOLO_PPE_MODEL_VERSION,
    modelUrl: YOLO_PPE_MODEL_URL,
    modelSha256: YOLO_PPE_MODEL_SHA256,
    classNames: YOLO_PPE_CLASSES,
    config: YOLO_PPE_CONFIG,
  }), poseResult.value?.personDetectionResult || detectPeople(image)])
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
  if (debugResultMode.value) return inspectionResult.value?.items?.[key]?.reason || '已確認未通過。'
  return ({ hood: '頭套未符合規範', mask: '口罩未符合規範', suit: '無塵衣未符合規範', gloves: '手套未符合規範', shoes: '無塵鞋未符合規範' })[key] || '未符合穿戴規範'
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
  return status === 'PASS' ? '通過' : status === 'NG' ? '未通過' : '待複核'
}

function formatEvidenceScore(value) {
  return Number.isFinite(value) ? value.toFixed(4) : '—'
}

function regionEvidenceLabel(key) {
  return ({ cap: '頭頂', fringe: '瀏海', earL: '左耳側', earR: '右耳側',
    mask: '口罩', nose: '鼻部', style: '衣型', collar: '領口', placket: '衣襟',
    body: '衣身', wristL: '左手腕', wristR: '右手腕', handL: '左手掌',
    handR: '右手掌', shoeL: '左鞋', shoeR: '右鞋' })[key] || key
}

function gloveDebugText(regionId) {
  const evidence = inspectionResult.value?.regions?.[regionId]?.analysisEvidence?.gloveClassifier
  const model = evidence?.mobileNet
  const score = Number.isFinite(model?.similarity) ? model.similarity.toFixed(3) : '—'
  const vote = Number.isFinite(model?.vote) ? model.vote.toFixed(2) : '—'
  const skin = Number.isFinite(evidence?.palmFingerSkinRatio) ? evidence.palmFingerSkinRatio.toFixed(3) : '—'
  return `${model?.label || '無模型'} ${score}/${vote} · 露膚 ${skin} · 手指 ${evidence?.visibleFingerCount ?? '—'}`
}

function shoeDebugText(regionId) {
  const result = inspectionResult.value?.regions?.[regionId]
  const evidence = result?.analysisEvidence
  const detection = evidence?.detector?.associatedDetection
  const confidence = Number.isFinite(detection?.confidence) ? detection.confidence.toFixed(3) : '—'
  const roi = evidence?.detector?.poseFootRoi
  const roiSize = roi ? `${Math.round(roi.width)} × ${Math.round(roi.height)} px` : '—'
  const fallback = evidence?.detector?.roiFallback
  const search = detection?.association?.method?.includes('roi_fallback')
    ? `腳部近景找到${Number.isFinite(fallback?.inferenceMs) ? `（${Math.round(fallback.inferenceMs)} ms）` : ''}`
    : fallback?.attempted ? `已做腳部放大補找${Number.isFinite(fallback.inferenceMs) ? `（${Math.round(fallback.inferenceMs)} ms）` : ''}` : '全身照辨識'
  return `${search} · ${evidence?.model?.version || result?.modelVersion || '無模型'} · 鞋型信心 ${confidence} · ROI ${roiSize} · ${evidence?.reasonCode || '無診斷碼'}`
}

function suitDebugText(regionId) {
  const result = inspectionResult.value?.regions?.[regionId]
  const roi = result?.cropMetrics
  const roiSize = roi ? `${Math.round(roi.widthPx)} × ${Math.round(roi.heightPx)} px` : 'ROI —'
  const score = Number.isFinite(result?.score) ? result.score.toFixed(3) : '—'
  return `${result?.method || '無模型'} · 分數 ${score} · ${roiSize} · 分類頭 ${result?.inferenceMs ?? 0} ms`
}

function garmentTypeLabel(type) {
  return type === 'ONE_PIECE' ? '連身式' : type === 'TWO_PIECE' ? '無塵上衣＋無塵褲（兩件式）' : '無法確認'
}

function itemRegionSummary(key) {
  if (inspectionResult.value?.precisionV4 || inspectionResult.value?.precisionV3) return ''
  const labels = {
    gloves: [['leftHand', '左手套'], ['rightHand', '右手套']],
    shoes: [['leftFoot', '左無塵鞋'], ['rightFoot', '右無塵鞋']],
  }
  if (key === 'suit') {
    const type = inspectionResult.value?.regions?.fullSuit?.garmentType
    const bodyLabels = type === 'ONE_PIECE' ? [['fullSuit', '整件衣身']]
      : type === 'TWO_PIECE' ? [['upperGarment', '上衣']]
        : [['fullSuit', '整件衣身'], ['upperGarment', '上衣']]
    return [...bodyLabels, ['collar', '領口'], ['leftSleeve', '左袖'], ['rightSleeve', '右袖']]
      .map(([regionId, label]) => `${label} ${statusLabel(inspectionResult.value?.regions?.[regionId]?.status || 'UNKNOWN')}`).join(' · ')
  }
  return (labels[key] || []).map(([regionId, label]) => `${label} ${statusLabel(inspectionResult.value?.regions?.[regionId]?.status || 'UNKNOWN')}`).join(' · ')
}

function selectRoi(roi) {
  selectedRoiId.value = roi.id
  if (roi.itemKey) debugSelectedItemKey.value = roi.itemKey
  selectedRoiPreview.value = ''
  const source = selectedImage.value?.drawable
  if (!source || !roi?.width || !roi?.height) return
  try {
    selectedRoiPreview.value = cropRoiImage(source, roi).image.toDataURL('image/jpeg', 0.82)
  } catch (error) {
    console.warn('無法建立 ROI 裁切預覽：', error)
  }
}

function selectDebugItem(itemKey) {
  debugSelectedItemKey.value = itemKey
  const row = debugPartItems.value.find(({ key }) => key === itemKey)
  const roi = debugPartRois.value.find(({ id }) => id === row?.roiId)
  if (roi) selectRoi(roi)
  else clearRoiSelection()
}

function selectDebugRoi(roi) {
  if (roi?.itemKey) debugSelectedItemKey.value = roi.itemKey
  selectRoi(roi)
}

function clearRoiSelection() {
  selectedRoiId.value = null
  selectedRoiPreview.value = ''
}

function resetInspection({ keepCamera = false } = {}) {
  if (!keepCamera) stopCamera()
  inspectionState.value = 'idle'
  inspectionResult.value = null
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
  let storedPhotoPath = null
  try {
    const image = selectedImage.value
    storedPhotoPath = isNativeApp ? await saveInspectionPhoto(image?.sourceBlob) : null
    await insertInspection({
      ...inspectionResult.value,
      analysisData: inspectionResult.value,
      imagePath: storedPhotoPath || image?.previewUrl || inspectionResult.value.imagePath,
      imageWidth: selectedImage.value?.width,
      imageHeight: selectedImage.value?.height,
      roiAnnotations: officialBodyPartOverlayRois.value.length
        ? officialBodyPartOverlayRois.value
        : overlayRois.value,
    })
    let gallerySaveFailed = false
    if (isNativeApp && image?.source === 'camera-capture' && shouldAutoSaveCapturedPhoto() && capturedPhotoFile.value && gallerySaveState.value !== 'saved') {
      try {
        await savePhotoToNativeGallery(capturedPhotoFile.value)
      } catch (error) {
        console.error('拍攝照片存入相簿失敗；檢查照片仍已儲存在 App：', error)
        gallerySaveFailed = true
      }
    }
    resetInspection({ keepCamera: Boolean(cameraStream.value) })
    saveSuccess.value = gallerySaveFailed
      ? '檢查紀錄與照片已儲存；相簿存檔失敗。'
      : '檢查紀錄與照片已儲存。'
    saveSuccessTimer = window.setTimeout(() => { saveSuccess.value = '' }, 3200)
  } catch (error) {
    await deleteInspectionPhoto(storedPhotoPath)
    console.error('儲存檢查紀錄失敗：', error)
    saveError.value = error.message || '儲存失敗，請確認本機資料庫後再試一次。'
  } finally {
    isSaving.value = false
  }
}

const selectedModel = ref('v481')
const modelPreparation = ref('idle')
const modelPreparationDetail = ref('')
let preparationPromise = null
function prepareInspectionModels() {
  if (preparationPromise) return preparationPromise
  modelPreparation.value = 'loading'
  modelPreparationDetail.value = ''
  preparationPromise = (async () => {
      let stage = '人體骨架'
      try {
      await initializePoseLandmarker()
      stage = '穿戴判讀'
      await warmPrecisionV481()
      modelPreparation.value = 'ready'
      } catch (error) {
      console.warn('模型準備失敗', error)
      modelPreparationDetail.value = `${stage}：${error?.message || String(error)}`
      modelPreparation.value = 'error'
      preparationPromise = null
      }
  })()
  return preparationPromise
}
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && cameraStage.value) {
    cameraStageObserver = new ResizeObserver(updateCameraFrame)
    cameraStageObserver.observe(cameraStage.value)
  }
  window.addEventListener('resize', handleCameraViewportResize)
})

async function retryModelPreparation() {
  await prepareInspectionModels()
  if (modelPreparation.value !== 'ready' || !selectedImage.value?.drawable) return
  saveError.value = ''
  if (roiSource.value === 'AUTO') await runPoseDetection(selectedImage.value.drawable)
  else await runFormalInspection()
}

onBeforeUnmount(() => {
  cameraStageObserver?.disconnect()
  window.removeEventListener('resize', handleCameraViewportResize)
  stopCamera()
  window.clearTimeout(saveSuccessTimer)
})
</script>

<style scoped>
.region-crop-review {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.region-crop-review img {
  display: block;
  max-width: 100%;
  max-height: 200px;
  object-fit: contain;
  margin: 8px 0;
}
.region-crop-review small {
  display: block;
  overflow-wrap: anywhere;
}
</style>
