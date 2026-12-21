<template>
  <details class="reference-roi-panel">
    <summary class="reference-roi-panel__summary">
      <span>{{ $tr("開發／模型研究工具") }}</span>
      <small>{{ $tr("ROI、SSIM、MobileNet 與 Patch 驗證 · 不改變正式判定") }}</small>
    </summary>

    <div class="reference-roi-panel__content">
      <div class="reference-roi-panel__toolbar">
        <p class="reference-roi-panel__status" :class="{ 'reference-roi-panel__status--error': statusKind === 'error' }" role="status" aria-live="polite">
          {{ $tr((referenceStatus)) }}
        </p>
        <div class="reference-roi-panel__buttons">
          <button class="action-button action-button--compact" type="button" :disabled="busy || !frontAvailable" @click="buildReference">
            {{ $tr((manifest ? '重建正面標準 ROI' : '建立正面標準 ROI')) }}
          </button>
          <button class="action-button action-button--compact" type="button" :disabled="busy || !manifest" @click="runSelfComparison">
            {{ $tr("正面標準自比對") }}
          </button>
          <button v-if="manifest" class="action-button action-button--compact" type="button" :disabled="busy" @click="exportManifest">
            {{ $tr("下載 manifest") }}
          </button>
          <button class="action-button action-button--compact action-button--primary" type="button" :disabled="busy || !manifest || !canCompareCurrent" @click="compareCurrent">
            {{ $tr("比對目前正面照") }}
          </button>
        </div>
      </div>

      <div class="reference-roi-panel__photo-status" :aria-label="$tr(&quot;廠商參考照片狀態&quot;)">
        <span v-for="photo in referenceChecks" :key="photo.id" :class="{ 'reference-roi-panel__photo-status--missing': !photo.available }">
          {{ $tr((photo.fileName)) }}：{{ $tr((photo.available ? '已找到' : '缺少')) }}{{ $tr((photo.active ? ' · 正面標準' : ' · 僅保存')) }}
        </span>
      </div>

      <details class="reference-roi-panel__video-tools">
        <summary>{{ $tr("開發工具：確認影片正面影格並建立多參考特徵") }}</summary>
        <p class="reference-roi-panel__note">{{ $tr("只處理人工標記為 front 且 selected 的影格。請先使用 scripts/extract-vendor-reference-frames.py 產生 metadata 與影格資料夾；側面、背面及 unknown 不會加入正面集合。") }}</p>
        <div class="reference-roi-panel__video-inputs">
          <button v-if="isDevelopmentBuild" class="action-button action-button--compact" type="button" :disabled="busy" @click="loadLocalExtractedCandidates">{{ $tr("載入專案內候選影格（僅開發）") }}</button>
          <label>{{ $tr("影格索引 metadata.json") }} <input type="file" accept="application/json,.json" :disabled="busy" @change="loadVideoMetadata"></label>
          <label>{{ $tr("候選影格資料夾") }} <input type="file" webkitdirectory directory multiple accept="image/jpeg,image/png" :disabled="busy" @change="loadVideoFrameDirectory"></label>
          <span>{{ $tr((reviewMetadata ? `索引 ${reviewFrames.length} 幀` : '尚未載入索引')) }} · {{ $tr((videoFrameFiles.length)) }} {{ $tr("個影格檔案") }}</span>
          <button class="action-button action-button--compact" type="button" :disabled="busy || !reviewMetadata" @click="downloadReviewedMetadata">{{ $tr("下載已確認索引") }}</button>
          <button class="action-button action-button--compact action-button--primary" type="button" :disabled="busy || !manifest || !selectedFrontFrames.length || !reviewFilesReady" @click="buildVideoReferences">
            {{ $tr((videoBuildProgress ? `${videoBuildProgress.index}/${videoBuildProgress.total} ${videoBuildProgress.frameId}` : `建立 ${selectedFrontFrames.length} 幀正面參考`)) }}
          </button>
        </div>
        <div v-if="reviewFrames.length" class="reference-roi-panel__frame-review" :aria-label="$tr(&quot;候選影格角度與選取狀態&quot;)">
          <article v-for="frame in reviewFrames" :key="frame.frame_id" class="reference-roi-panel__frame-row">
            <img v-if="reviewPreviewUrls[frame.image_file]" :src="reviewPreviewUrls[frame.image_file]" :alt="$tr((`${frame.frame_id} ${frame.timestamp_seconds}s`))">
            <span v-else class="reference-roi-panel__frame-missing">{{ $tr("缺影格") }}</span>
            <span class="reference-roi-panel__frame-info">{{ $tr((frame.frame_id)) }} · {{ $tr((Number(frame.timestamp_seconds).toFixed(2))) }}s<br>{{ $tr("清晰度") }} {{ $tr((displayMs(frame.sharpness_score))) }}{{ $tr((frame.rejection_reason ? ` · ${frame.rejection_reason}` : '')) }}</span>
            <select v-model="frame.view" :disabled="busy" :aria-label="$tr((`${frame.frame_id} 角度`))" @change="handleFrameViewChange(frame)">
              <option value="unknown">unknown</option><option value="front">front</option><option value="left_side">left_side</option><option value="right_side">right_side</option><option value="back">back</option>
            </select>
            <label class="reference-roi-panel__frame-select"><input v-model="frame.selected" type="checkbox" :disabled="busy || frame.view !== 'front'">{{ $tr("選取") }}</label>
          </article>
        </div>
        <div v-if="multiReferenceManifest" class="reference-roi-panel__multiref-status">
          {{ $tr("已載入") }} {{ $tr((multiReferenceSource)) }} {{ $tr("· 正面影片幀") }} {{ $tr((multiReferenceManifest.counts.selected_front_frames)) }} {{ $tr("· Pose 失敗") }} {{ $tr((multiReferenceManifest.counts.pose_failed_frames)) }} {{ $tr("· 六區 embedding") }} {{ $tr((multiReferenceManifest.counts.video_embeddings)) }}
          <button v-if="multiReferenceSource === '本次開發工作階段'" class="action-button action-button--compact" type="button" :disabled="busy" @click="exportMultiReferenceManifest">{{ $tr("下載多參考 manifest") }}</button>
        </div>
      </details>

      <details class="reference-roi-panel__hand-tools" :open="isDevelopmentBuild">
        <summary>{{ $tr("Hand Patch Anomaly 實驗 · 不參與正式 PASS/NG") }}</summary>
        <p class="reference-roi-panel__note">{{ $tr("只比較左右手 ROI。分數是局部特徵距離，不是 NG 機率；左右 Patch Bank 分開保存，不做鏡像或左右混用。") }}</p>
        <div class="reference-roi-panel__hand-toolbar">
          <span v-if="handPatchBank">{{ $tr("Patch Bank 已載入：LEFT") }} {{ $tr((handPatchBank.counts.left_hand_patches)) }} patches / {{ $tr((handPatchBank.counts.left_hand_sources)) }} sources · RIGHT {{ $tr((handPatchBank.counts.right_hand_patches)) }} / {{ $tr((handPatchBank.counts.right_hand_sources)) }}</span>
          <span v-else>{{ $tr("Patch Bank 尚未載入；需使用開發工具，以廠商正面照及已選影片影格預先建立。") }}</span>
          <span>MobileNet {{ $tr((handFeatureLayer)) }} · Feature Map {{ $tr((handFeatureMapLabel)) }} · pooling {{ $tr((handPatchGridLabel)) }} {{ $tr("· 每手上限") }} {{ $tr((handPatchMaxPatches)) }}</span>
          <div v-if="isDevelopmentBuild" class="reference-roi-panel__buttons">
            <button class="action-button action-button--compact" type="button" :disabled="busy || !multiReferenceManifest" @click="loadLocalExtractedCandidates">{{ $tr("載入本機廠商影格") }}</button>
            <button class="action-button action-button--compact action-button--primary" type="button" :disabled="busy || !manifest || !multiReferenceManifest || !videoFrameFiles.length" @click="buildHandPatchBank">
              {{ $tr((handPatchBuildProgress ? `建立中 ${handPatchBuildProgress.index}/${handPatchBuildProgress.total} ${handPatchBuildProgress.frameId}` : '建立左右手 Patch Bank')) }}
            </button>
            <button v-if="handPatchBank && handPatchBankSource === '本次開發工作階段'" class="action-button action-button--compact" type="button" :disabled="busy" @click="exportHandPatchBank">{{ $tr("下載 Patch Bank manifest") }}</button>
            <button class="action-button action-button--compact" type="button" :disabled="busy || !manifest" @click="runBareHandSample">{{ $tr("測試既有未戴手套照片") }}</button>
            <button class="action-button action-button--compact" type="button" :disabled="busy || !manifest || !multiReferenceManifest || !handPatchBank" @click="measureHandPatchOverhead">{{ $tr("測量 Patch 額外耗時") }}</button>
            <button class="action-button action-button--compact action-button--primary" type="button" :disabled="busy || !manifest || !multiReferenceManifest" @click="runHandCrossValidation">
              {{ $tr((handValidationProgress || '執行 Leave-One-Out 驗證')) }}
            </button>
          </div>
          <span v-if="handPatchBank" class="reference-roi-panel__hand-bank-meta">{{ $tr("來源：") }}{{ $tr((handPatchBankSource)) }} {{ $tr("· 檔案估算") }} {{ $tr((formatBytes(handPatchBankBytes))) }} · cosine distance 1 − cosine · Top-K {{ $tr((handPatchTopKCount)) }} patches</span>
          <span v-if="handPatchBank?.timings" class="reference-roi-panel__hand-bank-meta">{{ $tr("標準建置 Pose") }} {{ $tr((displayMs(handPatchBank.timings.pose_ms))) }} ms · crop {{ $tr((displayMs(handPatchBank.timings.roi_crop_ms))) }} ms · MobileNet {{ $tr((displayMs(handPatchBank.timings.feature_inference_ms))) }} {{ $tr("ms · Patch 轉換") }} {{ $tr((displayMs(handPatchBank.timings.patch_conversion_ms))) }} ms · total {{ $tr((displayMs(handPatchBank.timings.total_ms))) }} ms（{{ $tr((initializationLabel(handPatchBank.timings.model_initialization_state))) }}）</span>
          <span v-if="handPatchBank?.rejected_sources?.length" class="reference-roi-panel__hand-bank-meta">{{ $tr("排除來源") }} {{ $tr((handPatchBank.rejected_sources.length)) }} {{ $tr("筆；請檢視 manifest rejected_sources。") }}</span>
        </div>
        <p v-if="handPatchMessage" class="reference-roi-panel__note" role="status" aria-live="polite">{{ $tr((handPatchMessage)) }}</p>
        <p v-if="handPatchError" class="reference-roi-panel__error" role="alert">{{ $tr((handPatchError)) }}</p>
        <details v-if="isDevelopmentBuild" class="reference-roi-panel__validation" :open="isDevelopmentBuild || Boolean(handValidationReport)">
          <summary>{{ $tr("Leave-One-Out / Group Holdout 驗證") }}</summary>
          <p class="reference-roi-panel__note">{{ $tr("每輪都從指定來源重新建置暫存 Patch Bank，再以同一個 Bank 評估留出 PASS 與兩張 NG。測試照片需通過目前正面 Pose 與完整人體 ROI 驗證；未通過時只記錄原因，不做手部 fallback、不當作手套 NG。執行期間暫時卸載 App 內建 Bank；每輪結束即釋放暫存 Bank。") }}</p>
          <div class="reference-roi-panel__buttons">
            <button v-if="handValidationReport" class="action-button action-button--compact" type="button" :disabled="busy" @click="exportHandValidation('json')">{{ $tr("下載 JSON 報告") }}</button>
            <button v-if="handValidationReport" class="action-button action-button--compact" type="button" :disabled="busy" @click="exportHandValidation('csv')">{{ $tr("下載 CSV 明細") }}</button>
          </div>
          <p v-if="handValidationProgress" class="reference-roi-panel__hand-bank-meta" role="status">{{ $tr((handValidationProgress)) }}</p>
          <div v-if="handValidationReport" class="reference-roi-panel__validation-results">
            <p class="reference-roi-panel__hand-bank-meta">{{ $tr("完成") }} {{ $tr((handValidationReport.evaluations.length)) }} {{ $tr("組：LOO 4 輪 · Leave-Video-Group-Out 1 組 · Leave-Photo-Out 1 組 · 全批") }} {{ $tr((displayMs(handValidationReport.total_ms))) }} {{ $tr("ms。結果僅作診斷，沒有正式門檻。") }}</p>
            <p class="reference-roi-panel__note">{{ $tr((handValidationReport.source_groups.dependency_warning)) }}</p>
            <p v-if="handValidationUnavailableReasons.length" class="reference-roi-panel__hand-bank-meta">{{ $tr("無法評估原因：") }}{{ $tr((handValidationUnavailableReasons.join('；'))) }}</p>
            <div class="reference-roi-panel__validation-table-wrap">
              <table class="reference-roi-panel__validation-table">
                <thead><tr><th>Round</th><th>{{ $tr("測試來源") }}</th><th>{{ $tr("左手 PASS Spatial Top-5") }}</th><th>{{ $tr("右手 PASS Spatial Top-5") }}</th><th>{{ $tr("左手 NG 範圍") }}</th><th>{{ $tr("右手 NG 範圍") }}</th><th>{{ $tr("結果") }}</th></tr></thead>
                <tbody>
                  <tr v-for="evaluation in looEvaluations" :key="evaluation.roundId">
                    <td>{{ $tr((evaluation.roundId)) }}</td>
                    <td>{{ $tr((evaluation.excludedSources.map((source) => `${source.id}: ${source.name}`).join('；'))) }}</td>
                    <td>{{ $tr((validationPassScore(evaluation, 'leftHand'))) }}</td>
                    <td>{{ $tr((validationPassScore(evaluation, 'rightHand'))) }}</td>
                    <td>{{ $tr((validationNgRange(evaluation, 'leftHand'))) }}</td>
                    <td>{{ $tr((validationNgRange(evaluation, 'rightHand'))) }}</td>
                    <td>{{ $tr((validationSeparation(evaluation, 'leftHand'))) }} / {{ $tr((validationSeparation(evaluation, 'rightHand'))) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="reference-roi-panel__validation-groups">
              <article v-for="evaluation in groupEvaluations" :key="evaluation.roundId">
                <strong>{{ $tr((evaluation.evaluationType)) }}</strong>
                <span>{{ $tr("測試 PASS：") }}{{ $tr((evaluation.sampleResults.filter((sample) => sample.label === 'PASS').map((sample) => sample.testImage).join('、') || '無')) }}</span>
                <span>Patch Bank：{{ $tr((evaluation.actualBankSources.join('、') || '無')) }} · {{ $tr((evaluation.bankPatchCount?.leftHand ?? '—')) }} / {{ $tr((evaluation.bankPatchCount?.rightHand ?? '—')) }} {{ $tr("patches · 建庫") }} {{ $tr((displayMs(evaluation.bankBuildMs))) }} ms</span>
                <span>Spatial Top-5：LEFT PASS {{ $tr((validationPassScore(evaluation, 'leftHand'))) }} · NG {{ $tr((validationNgRange(evaluation, 'leftHand'))) }}；RIGHT PASS {{ $tr((validationPassScore(evaluation, 'rightHand'))) }} · NG {{ $tr((validationNgRange(evaluation, 'rightHand'))) }}</span>
                <span>Spatial Top-5 separation：LEFT {{ $tr((validationSeparation(evaluation, 'leftHand'))) }} · RIGHT {{ $tr((validationSeparation(evaluation, 'rightHand'))) }}</span>
              </article>
            </div>
            <p class="reference-roi-panel__hand-bank-meta">{{ $tr("JSON 內含四種指標（Global Mean / Top-5、Spatial Mean / Top-5）、各手耗時、圖像 SHA-256、建庫來源、排除清單及每組分離間隔。") }}</p>
          </div>
        </details>
        <p v-if="handBenchmark" class="reference-roi-panel__hand-bank-meta">{{ $tr("標準正面照") }} {{ $tr((handBenchmark.repetitions)) }} {{ $tr("組配對實驗：MobileNet 區域比較（原／加 Patch）") }}{{ $tr((displayMs(handBenchmark.average.baselineMobileNetCompareMs))) }} / {{ $tr((displayMs(handBenchmark.average.withPatchMobileNetCompareMs))) }} {{ $tr("ms；含 ROI、SSIM、特徵與 Patch 的比較總時間（原／加 Patch）") }}{{ $tr((displayMs(handBenchmark.average.baselineTotalMs))) }} / {{ $tr((displayMs(handBenchmark.average.withPatchTotalMs))) }} {{ $tr("ms，配對差異") }} {{ $tr((displayMs(handBenchmark.average.comparisonStageDeltaMs))) }} ms。Patch distance {{ $tr((displayMs(handBenchmark.average.patchDistanceMs))) }} ms + aggregation {{ $tr((displayMs(handBenchmark.average.patchAggregationMs))) }} {{ $tr("ms。共用 Pose") }} {{ $tr((displayMs(handBenchmark.commonTimings.poseWallMs))) }} {{ $tr("ms、解碼") }} {{ $tr((displayMs(handBenchmark.commonTimings.photoDecodeMs))) }} {{ $tr("ms、ROI 建立") }} {{ $tr((displayMs(handBenchmark.commonTimings.roiBuildMs))) }} {{ $tr("ms；本配對量測不是端到端拍攝時間。") }}</p>
        <div v-if="handExperimentRegions.length" class="reference-roi-panel__hand-grid">
          <article v-for="region in handExperimentRegions" :key="region.id" class="reference-roi-panel__hand-card">
            <h3>{{ $tr((region.label)) }}</h3>
            <div class="reference-roi-panel__hand-images">
              <figure><img v-if="region.referencePreviewUrl" :src="region.referencePreviewUrl" :alt="$tr((`${region.label} 廠商標準 ROI`))"><span v-else>{{ $tr("無標準 ROI") }}</span><figcaption>{{ $tr("廠商標準") }}</figcaption></figure>
              <figure><img v-if="region.currentPreviewUrl" :src="region.currentPreviewUrl" :alt="$tr((`${region.label} 測試 ROI`))"><span v-else>{{ $tr("尚無現場 ROI") }}</span><figcaption>{{ $tr((handSampleRun?.available ? '未戴手套測試照' : '目前 ROI')) }}</figcaption></figure>
            </div>
            <template v-if="region.mobileNetAvailable">
              <p class="reference-roi-panel__hand-score">{{ $tr("整體特徵：Single") }} {{ $tr((region.singleCosine.toFixed(6))) }} · Max {{ $tr((region.maxCosine.toFixed(6))) }}</p>
              <p v-if="region.handPatchAnomaly?.available" class="reference-roi-panel__hand-score">{{ $tr("全域 Patch Bank：Mean") }} {{ $tr((region.handPatchAnomaly.global.meanPatchAnomaly.toFixed(6))) }} · Top-K {{ $tr((region.handPatchAnomaly.global.topKPatchAnomaly.toFixed(6))) }} · Max {{ $tr((region.handPatchAnomaly.global.maximumPatchAnomaly.toFixed(6))) }}</p>
              <p v-if="region.handPatchAnomaly?.available" class="reference-roi-panel__hand-score">{{ $tr("空間限制 Patch：Mean") }} {{ $tr((region.handPatchAnomaly.spatial.meanPatchAnomaly.toFixed(6))) }} · Top-K {{ $tr((region.handPatchAnomaly.spatial.topKPatchAnomaly.toFixed(6))) }} · Max {{ $tr((region.handPatchAnomaly.spatial.maximumPatchAnomaly.toFixed(6))) }}</p>
              <p class="reference-roi-panel__hand-time">Hand map {{ $tr((displayMs(region.handFeatureExtractionMs))) }} ms · MobileNet {{ $tr((displayMs(region.inferenceMs))) }} {{ $tr("ms · Patch 距離") }} {{ $tr((displayMs(region.handPatchAnomaly?.timings?.patchDistanceMs))) }} ms · aggregation {{ $tr((displayMs(region.handPatchAnomaly?.timings?.anomalyAggregationMs))) }} ms</p>
              <div v-if="region.handPatchAnomaly?.available" class="reference-roi-panel__heatmap" :aria-label="$tr((`${region.label} patch anomaly heatmap, research only`))">
                <span v-for="(score, index) in region.handPatchAnomaly.heatmap.spatial" :key="index" :title="$tr((`spatial anomaly ${score.toFixed(4)}`))" :style="heatmapStyle(score, region.handPatchAnomaly.spatial.maximumPatchAnomaly)"></span>
              </div>
            </template>
            <p v-else class="reference-roi-panel__hand-time">{{ $tr((region.mobileNetReason || region.handPatchReason || region.reason || '無法比較')) }}</p>
          </article>
        </div>
        <div v-if="handSampleRun" class="reference-roi-panel__hand-sample" role="status">
          <strong>{{ $tr("NG 測試照片（既有未戴手套自拍）") }}</strong>
          <span v-if="handSampleRun.available">Pose {{ $tr((displayMs(handSampleRun.timings.poseWallMs))) }} ms · ROI {{ $tr((displayMs(handSampleRun.timings.roiBuildMs))) }} {{ $tr("ms · 含比對") }} {{ $tr((displayMs(handSampleRun.timings.totalMs))) }} ms。{{ $tr((handSampleRun.pose.complete_body ? '' : '此 PoC 僅取可靠手部 ROI；未通過完整人體驗證，正式檢查不受影響。')) }}{{ $tr("此為單一探索樣本，不足以設定門檻。") }}</span>
          <span v-else>{{ $tr("無法比較：") }}{{ $tr((handSampleRun.reason)) }} · Pose {{ $tr((displayMs(handSampleRun.timings.poseWallMs))) }} ms</span>
        </div>
        <div v-if="lastRun" class="reference-roi-panel__hand-footnote">{{ $tr("目前照片 Patch 距離") }} {{ $tr((displayMs(lastRun.timings.handPatchDistanceMs))) }} ms · aggregation {{ $tr((displayMs(lastRun.timings.handPatchAggregationMs))) }} ms · Feature Map conversion {{ $tr((displayMs(lastRun.timings.handFeatureExtractionMs))) }} {{ $tr("ms。異常分數高代表特徵差異較大，不直接判定未戴手套。") }}</div>
      </details>

      <p v-if="errorMessage" class="reference-roi-panel__error" role="alert">{{ $tr((errorMessage)) }}</p>
      <p v-if="comparisonEnabled && !frontFacingCheck.valid" class="reference-roi-panel__error" role="status">
        {{ $tr("目前照片未通過正面姿態檢查，側面或背面照片不參與比較：") }}{{ $tr((frontFacingCheck.reason)) }}
      </p>
      <p v-if="lastRun?.selfComparison" class="reference-roi-panel__note">
        {{ $tr("正面廠商照片自身比對只確認解碼、裁切與 SSIM 資料流程；不代表準確率或現場辨識能力。") }}
      </p>
      <p v-if="lastRun && !lastRun.selfComparison" class="reference-roi-panel__note">
        {{ $tr("SSIM 對姿勢、位置、背景及光線敏感；HEAD 是整體頭部 ROI，CHEST 相似度不驗證拉鍊。之後需研究 headHat、headMask、zipper 子 ROI。此數值不轉成 PASS/NG。") }}
      </p>

      <div v-if="manifest" class="reference-roi-panel__metrics" :aria-label="$tr(&quot;參考資料及效能&quot;)">
        <span>{{ $tr("參考：") }}{{ $tr((manifest.referenceFile)) }} · {{ $tr((manifest.sourceWidth)) }}×{{ $tr((manifest.sourceHeight)) }} · {{ $tr((manifest.rois.filter((roi) => roi.available).length)) }}/6 ROI</span>
        <span>{{ $tr("標準 Pose：") }}{{ $tr((manifest.pose.wallMs)) }} {{ $tr("ms（推論") }} {{ $tr((manifest.pose.inferenceMs)) }} ms）</span>
        <span>{{ $tr("標準 Dynamic ROI：") }}{{ $tr((manifest.timings.roiGenerationMs)) }} {{ $tr("ms · 原圖裁切/前處理") }} {{ $tr((manifest.timings.roiPreparationMs)) }} ms</span>
        <span>{{ $tr("Pose 模型初始化紀錄") }} {{ $tr((displayMs(lastRun?.timings.modelInitializationMs ?? props.poseInitializationMs ?? manifest.pose.initializationMs))) }} ms · {{ $tr((modelInitializationLabel)) }}</span>
        <span v-if="lastRun">{{ $tr("照片解碼") }} {{ $tr((displayMs(lastRun.selfComparison ? lastRun.timings.photoDecodeMs : props.photoDecodeMs ?? lastRun.timings.photoDecodeMs))) }} {{ $tr("ms · ROI 裁切/前處理") }} {{ $tr((lastRun.timings.roiPreparationMs)) }} ms · SSIM {{ $tr((lastRun.timings.ssimMs)) }} ms</span>
        <span v-if="lastRun">{{ $tr("目前 Pose") }} {{ $tr((displayMs(lastRun.timings.poseWallMs ?? props.poseWallMs))) }} {{ $tr("ms（推論") }} {{ $tr((displayMs(lastRun.timings.poseInferenceMs ?? props.poseInferenceMs))) }} ms）· Dynamic ROI {{ $tr((displayMs(lastRun.timings.roiBuildMs ?? props.currentRoiMs))) }} ms</span>
        <span v-if="lastRun">{{ $tr("MobileNet 六個 ROI 前處理") }} {{ $tr((displayMs(lastRun.timings.mobileNetPreprocessMs))) }} {{ $tr("ms · 現場推論") }} {{ $tr((displayMs(lastRun.timings.mobileNetInferenceMs))) }} {{ $tr("ms · 標準向量計算") }} {{ $tr((displayMs(lastRun.timings.mobileNetReferencePreprocessMs))) }}/{{ $tr((displayMs(lastRun.timings.mobileNetReferenceInferenceMs))) }} ms · cosine {{ $tr((displayMs(lastRun.timings.mobileNetCosineMs))) }} ms</span>
        <span v-if="lastRun">{{ $tr("比較方法耗時 Single") }} {{ $tr((displayMs(lastRun.timings.singleCosineMs))) }} ms · Max {{ $tr((displayMs(lastRun.timings.maxCosineMs))) }} ms · Top-K Mean {{ $tr((displayMs(lastRun.timings.topKMeanMs))) }} {{ $tr("ms · 多參考") }} {{ $tr((multiReferenceManifest ? '啟用' : '未載入')) }}</span>
        <span v-if="multiReferenceManifest">{{ $tr("正面標準來源：原廠正面照 +") }} {{ $tr((multiReferenceManifest.counts.selected_front_frames)) }} {{ $tr("個影片候選幀（僅成功 ROI 會加入）；特徵接近程度不等於 PASS 機率，Max 可能增加錯誤接受風險。") }}</span>
        <span v-if="lastRun">{{ $tr("模型下載") }} {{ $tr((displayMs(lastRun.timings.mobileNetDownloadMs ?? modelMetrics?.modelDownloadMs))) }} {{ $tr("ms · 初始化") }} {{ $tr((displayMs(lastRun.timings.mobileNetInitializationMs ?? modelMetrics?.initializationMs))) }} ms（{{ $tr((lastRun.timings.mobileNetInitializationState === 'cold-start' ? '冷啟動' : '已暖機')) }}{{ $tr("）· 模型大小") }} {{ $tr((formatBytes(lastRun.timings.mobileNetModelBytes ?? modelMetrics?.modelBytes))) }} {{ $tr("· MobileNet 比較") }} {{ $tr((displayMs(lastRun.timings.mobileNetCompareMs))) }} ms</span>
        <span v-if="lastRun">{{ $tr((lastRun.totalLabel)) }} {{ $tr((lastRun.endToEndMs)) }} {{ $tr("ms · 比較函式") }} {{ $tr((lastRun.timings.totalMs)) }} {{ $tr("ms · 含 UI 顯示完成") }}</span>
        <span v-else>{{ $tr("MobileNet 模型下載") }} {{ $tr((displayMs(modelMetrics?.modelDownloadMs))) }} {{ $tr("ms · 初始化") }} {{ $tr((displayMs(modelMetrics?.initializationMs))) }} ms（{{ $tr((modelMetrics?.initializationState === 'cold-start' ? '冷啟動' : '已暖機')) }}{{ $tr("）· 六個標準向量") }} {{ $tr((modelMetrics?.referenceVectorCount ?? 0)) }}{{ $tr("/6 · 模型大小") }} {{ $tr((formatBytes(modelMetrics?.modelBytes))) }}</span>
        <span>MobileNetV3-Small：{{ $tr((MOBILE_NET_STATUS)) }}</span>
        <span>{{ $tr("模型狀態：") }}{{ $tr((modelError ? `載入失敗：${modelError}` : modelLoading ? '載入本機模型中…' : modelReady ? '已載入本機模型' : '模型未載入')) }}{{ $tr((modelStatusNote ? ` · ${modelStatusNote}` : '')) }}</span>
      </div>

      <div v-if="manifest" class="reference-roi-panel__grid" :aria-label="$tr(&quot;六個標準與目前影像 ROI&quot;)">
        <article v-for="region in visibleRegions" :key="region.id" class="reference-roi-card">
          <h3>{{ $tr((region.label)) }}</h3>
          <div class="reference-roi-card__images">
            <figure>
              <img v-if="region.referencePreviewUrl" :src="region.referencePreviewUrl" :alt="$tr((`${region.label} 廠商標準 ROI`))">
              <span v-else class="reference-roi-card__empty">{{ $tr("無法建立") }}</span>
              <figcaption>{{ $tr("廠商標準") }}</figcaption>
            </figure>
            <figure>
              <img v-if="region.currentPreviewUrl" :src="region.currentPreviewUrl" :alt="$tr((`${region.label} 目前 ROI`))">
              <span v-else class="reference-roi-card__empty">{{ $tr((region.currentUnavailable || '尚未比較')) }}</span>
              <figcaption>{{ $tr("目前照片") }}</figcaption>
            </figure>
          </div>
          <p v-if="Number.isFinite(region.ssim)" class="reference-roi-card__score">SSIM {{ $tr((region.ssim.toFixed(4))) }}</p>
          <p v-if="region.mobileNetAvailable" class="reference-roi-card__score">MobileNet cosine {{ $tr((region.cosine.toFixed(6))) }} {{ $tr("· 前處理") }} {{ $tr((displayMs(region.preprocessMs))) }} {{ $tr("ms · 推論") }} {{ $tr((displayMs(region.inferenceMs))) }} ms · cosine {{ $tr((displayMs(region.cosineMs))) }} ms</p>
          <div v-if="region.mobileNetAvailable" class="reference-roi-card__methods">
            <span>Single {{ $tr((region.singleCosine.toFixed(6))) }} {{ $tr("(1 組)") }}</span>
            <span>Max {{ $tr((region.maxCosine.toFixed(6))) }} ({{ $tr((region.multiReferenceCount)) }} {{ $tr("組) ·") }} {{ $tr((region.maximumReference?.frame_id)) }} {{ $tr((formatTimestamp(region.maximumReference?.timestamp_seconds))) }}</span>
            <span>Top-{{ $tr((region.topK)) }} Mean {{ $tr((region.topKMeanCosine.toFixed(6))) }} ({{ $tr((region.multiReferenceCount)) }} {{ $tr("組)") }}</span>
            <span>{{ $tr("比較耗時 S/M/K") }} {{ $tr((displayMs(region.singleCompareMs))) }}/{{ $tr((displayMs(region.maxCompareMs))) }}/{{ $tr((displayMs(region.topKMeanMs))) }} ms</span>
          </div>
          <p v-else-if="region.mobileNetReason" class="reference-roi-card__reason">MobileNet：{{ $tr((region.mobileNetReason)) }}</p>
          <p v-else-if="region.reason" class="reference-roi-card__reason">{{ $tr((region.reason)) }}</p>
          <p v-else class="reference-roi-card__score reference-roi-card__score--pending">SSIM —</p>
        </article>
      </div>

      <div v-if="missingReferences.length" class="reference-roi-panel__missing" role="status">
        {{ $tr("找不到參考照片：") }}{{ $tr((missingReferences.map((photo) => photo.fileName).join('、'))) }}{{ $tr("。請放回 `public/reference/` 後重新載入。") }}
      </div>
    </div>
  </details>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import {
  compareImageToManifest,
  compareReferenceToItself,
  compareReferenceSample,
  benchmarkHandPatchOverhead,
  runHandPatchCrossValidation,
  downloadHandPatchCrossValidationReport,
  createHandPatchBank as generateHandPatchBank,
  createVideoMultiReferenceManifest,
  createReferenceManifest,
  downloadMultiReferenceManifest,
  downloadHandPatchBank,
  downloadReferenceManifest,
  inspectReferencePhotos,
  loadCachedReferenceManifest,
  loadPackagedReferenceManifest,
  loadPackagedMultiReferenceManifest,
  loadPackagedHandPatchBank,
  saveReferenceManifestLocally,
  initializeMobileNetForReference,
  validateFrontFacingPose,
  MOBILE_NET_STATUS,
} from '../../services/ai/referenceSimilarityService.js'
import { MOBILENET_HAND_FEATURE_LAYER, MOBILENET_HAND_FEATURE_MAP } from '../../services/ai/mobilenetFeatureService.js'
import '../../assets/styles/ReferenceRoiComparison.css'

const props = defineProps({
  imageSrc: { type: String, default: '' },
  imageWidth: { type: Number, default: 0 },
  imageHeight: { type: Number, default: 0 },
  currentRois: { type: Array, default: () => [] },
  poseLandmarks: { type: Object, default: null },
  currentRoiMs: { type: Number, default: null },
  poseWallMs: { type: Number, default: null },
  poseInferenceMs: { type: Number, default: null },
  poseInitializationMs: { type: Number, default: null },
  poseInitializationState: { type: String, default: 'unknown' },
  photoDecodeMs: { type: Number, default: null },
  pipelineStartedAt: { type: Number, default: null },
  autoCompareToken: { type: Number, default: 0 },
  comparisonEnabled: { type: Boolean, default: false },
})
const emit = defineEmits(['comparison-report', 'validation-report'])

const referenceChecks = ref([])
const manifest = ref(loadCachedReferenceManifest())
const manifestSource = ref(manifest.value ? '本機快取' : '')
const busy = ref(false)
const errorMessage = ref('')
const referenceStatus = ref(manifest.value ? '已載入本機快取的正面標準 ROI manifest。' : '正在檢查廠商參考照片…')
const statusKind = ref('info')
const lastRun = ref(null)
const modelLoading = ref(false)
const modelReady = ref(false)
const modelError = ref('')
const modelMetrics = ref(null)
const modelStatusNote = ref('')
const compareToken = ref(0)
const isDevelopmentBuild = import.meta.env.DEV || import.meta.env.VITE_ENABLE_HAND_VALIDATION === 'true'
const reviewMetadata = ref(null)
const reviewFrames = ref([])
const videoFrameFiles = ref([])
const reviewPreviewUrls = ref({})
const multiReferenceManifest = ref(null)
const multiReferenceSource = ref('')
const videoBuildProgress = ref(null)
const handPatchBank = shallowRef(null)
const handPatchBankSource = ref('')
const handPatchBuildProgress = ref(null)
const handPatchError = ref('')
const handPatchMessage = ref('')
const handSampleRun = ref(null)
const handBenchmark = ref(null)
const handValidationReport = shallowRef(null)
const handValidationProgress = ref('')
const looEvaluations = computed(() => handValidationReport.value?.evaluations.filter((evaluation) => evaluation.evaluationType === 'Leave-One-Out') || [])
const groupEvaluations = computed(() => handValidationReport.value?.evaluations.filter((evaluation) => evaluation.evaluationType !== 'Leave-One-Out') || [])
const handValidationUnavailableReasons = computed(() => [...new Set((handValidationReport.value?.summaries || []).map((summary) => summary.unavailableReason).filter(Boolean))])

const frontAvailable = computed(() => referenceChecks.value.find((photo) => photo.id === 'front')?.available === true)
const missingReferences = computed(() => referenceChecks.value.filter((photo) => !photo.available))
const frontFacingCheck = computed(() => validateFrontFacingPose(props.poseLandmarks))
const canCompareCurrent = computed(() => props.comparisonEnabled && frontFacingCheck.value.valid && props.imageSrc && props.currentRois.length > 0)
const modelInitializationLabel = computed(() => {
  const runState = lastRun.value?.timings.modelInitializationState
  if (runState) return initializationLabel(runState)
  if (props.poseInitializationState !== 'unknown') return initializationLabel(props.poseInitializationState)
  return initializationLabel(`reference-${manifest.value?.pose?.initializationState || 'unknown'}`)
})
const selectedFrontFrames = computed(() => reviewFrames.value.filter((frame) => frame.view === 'front' && frame.selected))
const reviewFilesReady = computed(() => selectedFrontFrames.value.every((frame) => videoFrameFiles.value.some((file) => file.name.toLowerCase() === String(frame.image_file).toLowerCase())))
const handFeatureLayer = MOBILENET_HAND_FEATURE_LAYER
const handFeatureMapLabel = `${MOBILENET_HAND_FEATURE_MAP.height}×${MOBILENET_HAND_FEATURE_MAP.width}×${MOBILENET_HAND_FEATURE_MAP.channels}`
const handPatchGridLabel = `${MOBILENET_HAND_FEATURE_MAP.pooledHeight}×${MOBILENET_HAND_FEATURE_MAP.pooledWidth} (${MOBILENET_HAND_FEATURE_MAP.patchCount}/ROI)`
const handPatchTopKCount = Math.ceil(MOBILENET_HAND_FEATURE_MAP.patchCount * 0.1)
const handPatchMaxPatches = 256
const handPatchBankBytes = computed(() => handPatchBank.value ? new Blob([JSON.stringify(handPatchBank.value)]).size : 0)
const handExperimentRegions = computed(() => {
  const sampleComparison = handSampleRun.value?.available ? handSampleRun.value.comparison : null
  const activeRun = handSampleRun.value ? sampleComparison : lastRun.value
  return ['leftHand', 'rightHand'].map((id) => {
    const reference = manifest.value?.rois?.find((roi) => roi.id === id)
    const result = activeRun?.results?.find((roi) => roi.id === id)
    return {
      id,
      label: id === 'leftHand' ? 'LEFT HAND' : 'RIGHT HAND',
      referencePreviewUrl: result?.referencePreviewUrl || reference?.previewUrl || '',
      currentPreviewUrl: result?.currentPreviewUrl || '',
      ...result,
    }
  })
})
const visibleRegions = computed(() => (manifest.value?.rois ?? []).map((referenceRoi) => {
  const result = lastRun.value?.results.find(({ id }) => id === referenceRoi.id)
  return {
    ...referenceRoi,
    ...result,
    referencePreviewUrl: result?.referencePreviewUrl || referenceRoi.previewUrl || '',
    currentPreviewUrl: result?.currentPreviewUrl || '',
    ssim: result?.ssim,
    reason: result?.reason || (!referenceRoi.available ? referenceRoi.reason : ''),
    currentUnavailable: result?.reason || '',
  }
}))

onMounted(async () => {
  referenceChecks.value = await inspectReferencePhotos()
  const packagedManifest = await loadPackagedReferenceManifest()
  const packagedMultiReference = await loadPackagedMultiReferenceManifest()
  const packagedHandPatchBank = await loadPackagedHandPatchBank()
  if (packagedMultiReference) {
    multiReferenceManifest.value = packagedMultiReference
    multiReferenceSource.value = 'App 內建多參考 manifest'
  }
  if (packagedHandPatchBank) {
    handPatchBank.value = packagedHandPatchBank
    handPatchBankSource.value = 'App 內建 Patch Bank'
  }
  if (packagedManifest && (!manifest.value || Date.parse(packagedManifest.createdAt) >= Date.parse(manifest.value.createdAt))) {
    manifest.value = packagedManifest
    manifestSource.value = 'App 內建 manifest'
    saveReferenceManifestLocally(packagedManifest)
  }
  if (manifest.value) {
    referenceStatus.value = manifestSource.value === 'App 內建 manifest'
      ? '已載入 App 內建 manifest 的正面標準 ROI；側面與背面參考照不參與比較。'
      : '已載入本機快取的正面標準 ROI；側面與背面參考照不參與比較。'
    if (!frontAvailable.value) {
      referenceStatus.value = '快取存在，但找不到目前的廠商正面參考照片；請先恢復檔案再重建。'
      statusKind.value = 'error'
    }
  } else if (frontAvailable.value) {
    referenceStatus.value = '正面參考照可用，尚未建立 ROI manifest。'
  } else {
    referenceStatus.value = '找不到廠商正面參考照，無法建立標準 ROI。'
    statusKind.value = 'error'
  }
  await loadMobileNetModel(manifest.value, multiReferenceManifest.value)
})

watch(() => props.autoCompareToken, (token) => {
  if (token && manifest.value && canCompareCurrent.value) void compareCurrent()
})

async function buildReference() {
  busy.value = true
  errorMessage.value = ''
  lastRun.value = null
  referenceStatus.value = '正在解碼廠商正面照、執行一次 Pose 並建立六個 ROI…'
  statusKind.value = 'info'
  try {
    const nextManifest = await createReferenceManifest()
    manifest.value = nextManifest
    manifestSource.value = '本機快取'
    await loadMobileNetModel(nextManifest, multiReferenceManifest.value)
    const readyCount = nextManifest.rois.filter((roi) => roi.available).length
    referenceStatus.value = `正面標準已建立並快取：${readyCount}/6 個 ROI 可用。側面及背面只保存，不混合比較。`
    if (readyCount < 6) statusKind.value = 'error'
    if (props.comparisonEnabled && props.imageSrc && props.currentRois.length) {
      busy.value = false
      await compareCurrent()
    }
  } catch (error) {
    errorMessage.value = error.message || '建立標準 ROI 失敗。'
    referenceStatus.value = '無法建立正面標準 ROI。'
    statusKind.value = 'error'
  } finally {
    busy.value = false
  }
}

function exportManifest() {
  if (!manifest.value) return
  downloadReferenceManifest(manifest.value)
  referenceStatus.value = '已下載本機計算的 manifest；將它放入 public/reference/ 後即可隨 App 打包。'
}

async function runSelfComparison() {
  if (!manifest.value) return
  busy.value = true
  errorMessage.value = ''
  handSampleRun.value = null
  const start = performance.now()
  try {
    const comparison = await compareReferenceToItself(manifest.value, multiReferenceManifest.value, handPatchBank.value)
    await setLastRun(comparison, start, true)
    referenceStatus.value = '已完成廠商正面標準照片自身比對；這只檢查流程與分數計算。'
    statusKind.value = 'info'
  } catch (error) {
    errorMessage.value = error.message || '正面標準自身比對失敗。'
    statusKind.value = 'error'
  } finally {
    busy.value = false
  }
}

async function compareCurrent() {
  if (!manifest.value || !canCompareCurrent.value || busy.value) return
  busy.value = true
  errorMessage.value = ''
  handSampleRun.value = null
  const start = performance.now()
  try {
    const comparison = await compareImageToManifest(props.imageSrc, props.currentRois, manifest.value, props.poseLandmarks, multiReferenceManifest.value, handPatchBank.value)
    await setLastRun(comparison, start, false)
    referenceStatus.value = '已完成目前正面照片的 ROI 相似度實驗；結果不代表 PASS/NG。'
    statusKind.value = 'info'
  } catch (error) {
    errorMessage.value = error.message || '目前照片比對失敗。'
    statusKind.value = 'error'
  } finally {
    busy.value = false
  }
}

async function loadVideoMetadata(event) {
  const file = event.target.files?.[0]
  if (!file) return
  errorMessage.value = ''
  try {
    const parsed = JSON.parse(await file.text())
    if (!Array.isArray(parsed.frames)) throw new Error('metadata.json 缺少 frames 陣列。')
    reviewMetadata.value = parsed
    reviewFrames.value = parsed.frames.map((frame) => ({ ...frame }))
  } catch (error) {
    reviewMetadata.value = null
    reviewFrames.value = []
    errorMessage.value = error.message || '無法讀取影格索引。'
  }
}

async function loadLocalExtractedCandidates() {
  errorMessage.value = ''
  try {
    const root = `${import.meta.env.BASE_URL}dev-evaluation/vendor_pass_360_frames/`
    const metadataResponse = await fetch(`${root}metadata.json`, { cache: 'no-cache' })
    if (!metadataResponse.ok) throw new Error('找不到候選影格 metadata.json；請先執行影格擷取腳本。')
    const parsed = await metadataResponse.json()
    if (!Array.isArray(parsed.frames)) throw new Error('影格 metadata.json 格式不正確。')
    const files = await Promise.all(parsed.frames.map(async (frame) => {
      const response = await fetch(`${root}${encodeURIComponent(frame.image_file)}`, { cache: 'force-cache' })
      if (!response.ok) return null
      const blob = await response.blob()
      return new File([blob], frame.image_file, { type: blob.type || 'image/jpeg' })
    }))
    const usableFiles = files.filter(Boolean)
    for (const objectUrl of Object.values(reviewPreviewUrls.value)) URL.revokeObjectURL(objectUrl)
    reviewMetadata.value = parsed
    reviewFrames.value = parsed.frames.map((frame) => ({ ...frame }))
    videoFrameFiles.value = usableFiles
    const byName = new Map(usableFiles.map((file) => [file.name.toLowerCase(), file]))
    reviewPreviewUrls.value = Object.fromEntries(reviewFrames.value
      .filter((frame) => byName.has(String(frame.image_file).toLowerCase()))
      .map((frame) => [frame.image_file, URL.createObjectURL(byName.get(frame.image_file.toLowerCase()))]))
  } catch (error) {
    errorMessage.value = error.message || '載入專案候選影格失敗。'
  }
}

function loadVideoFrameDirectory(event) {
  for (const objectUrl of Object.values(reviewPreviewUrls.value)) URL.revokeObjectURL(objectUrl)
  const files = Array.from(event.target.files || [])
  videoFrameFiles.value = files
  const byName = new Map(files.map((file) => [file.name.toLowerCase(), file]))
  reviewPreviewUrls.value = Object.fromEntries(reviewFrames.value
    .filter((frame) => byName.has(String(frame.image_file).toLowerCase()))
    .map((frame) => [frame.image_file, URL.createObjectURL(byName.get(frame.image_file.toLowerCase()))]))
}

function downloadReviewedMetadata() {
  if (!reviewMetadata.value) return
  const frames = reviewFrames.value.map((frame) => ({ ...frame }))
  const counts = Object.fromEntries(['front', 'left_side', 'right_side', 'back', 'unknown'].map((view) => [view, frames.filter((frame) => frame.view === view).length]))
  const confirmed = {
    ...reviewMetadata.value,
    front_count: counts.front,
    left_side_count: counts.left_side,
    right_side_count: counts.right_side,
    back_count: counts.back,
    unknown_count: counts.unknown,
    frames,
  }
  const blob = new Blob([JSON.stringify(confirmed, null, 2)], { type: 'application/json' })
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = 'vendor_pass_360.frames.reviewed.json'
  link.click()
  URL.revokeObjectURL(objectUrl)
}

function handleFrameViewChange(frame) {
  if (frame.view !== 'front') frame.selected = false
}

async function buildVideoReferences() {
  if (!manifest.value || !reviewMetadata.value || !selectedFrontFrames.value.length || !reviewFilesReady.value) return
  busy.value = true
  errorMessage.value = ''
  videoBuildProgress.value = { index: 0, total: selectedFrontFrames.value.length, frameId: '準備中' }
  try {
    const metadata = { ...reviewMetadata.value, frames: reviewFrames.value.map((frame) => ({ ...frame })) }
    const generated = await createVideoMultiReferenceManifest(metadata, videoFrameFiles.value, manifest.value, (progress) => {
      videoBuildProgress.value = progress
    })
    multiReferenceManifest.value = generated
    multiReferenceSource.value = '本次開發工作階段'
    referenceStatus.value = `影片特徵已預先建立：${generated.counts.video_embeddings} 個 ROI embedding；比較只會推論現場 ROI 一次。`
    statusKind.value = 'info'
    await loadMobileNetModel(manifest.value)
  } catch (error) {
    errorMessage.value = error.message || '建立影片多參考特徵失敗。'
  } finally {
    busy.value = false
    videoBuildProgress.value = null
  }
}

function exportMultiReferenceManifest() {
  if (!multiReferenceManifest.value) return
  downloadMultiReferenceManifest(multiReferenceManifest.value)
}

async function buildHandPatchBank() {
  if (!manifest.value || !multiReferenceManifest.value || !videoFrameFiles.value.length) return
  busy.value = true
  handPatchError.value = ''
  handPatchMessage.value = '使用原廠正面照與已選影片正面影格建立真實 MobileNet 局部 Patch；此為開發時工作。'
  handPatchBuildProgress.value = { index: 0, total: multiReferenceManifest.value.frame_records?.length || 0, frameId: '準備中' }
  try {
    const generated = await generateHandPatchBank(manifest.value, multiReferenceManifest.value, videoFrameFiles.value, (progress) => {
      handPatchBuildProgress.value = progress
    })
    handPatchBank.value = generated
    handPatchBankSource.value = '本次開發工作階段'
    handPatchMessage.value = `已建立左右手 Patch Bank：LEFT ${generated.counts.left_hand_patches}、RIGHT ${generated.counts.right_hand_patches} patches。下載 manifest 後放入 public/reference/vendor_pass_hand.patchbank.json，再建置 App。`
  } catch (error) {
    handPatchError.value = error.message || '建立 Hand Patch Bank 失敗。'
  } finally {
    busy.value = false
    handPatchBuildProgress.value = null
  }
}

function exportHandPatchBank() {
  if (!handPatchBank.value) return
  downloadHandPatchBank(handPatchBank.value)
  handPatchMessage.value = 'Patch Bank manifest 已下載；將它複製至 public/reference/vendor_pass_hand.patchbank.json 後重新建置。'
}

async function runBareHandSample() {
  if (!manifest.value || !handPatchBank.value || busy.value) return
  busy.value = true
  handPatchError.value = ''
  handSampleRun.value = null
  handPatchMessage.value = '正在對既有未戴手套自拍執行一次 Pose、ROI 與特徵比較；不變更正式檢查結果。'
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}test-images/ng_001.jpg`, { cache: 'no-cache' })
    if (!response.ok) throw new Error('找不到 public/test-images/ng_001.jpg')
    handSampleRun.value = await compareReferenceSample(await response.blob(), manifest.value, multiReferenceManifest.value, handPatchBank.value)
    handPatchMessage.value = handSampleRun.value.available
      ? 'NG 測試照片的探索性比對已完成；單一樣本不可用於建立判定門檻。'
      : `NG 測試照片目前無法可靠比較：${handSampleRun.value.reason}`
  } catch (error) {
    handPatchError.value = error.message || '未戴手套測試照片比較失敗。'
  } finally {
    busy.value = false
  }
}

async function measureHandPatchOverhead() {
  if (!manifest.value || !multiReferenceManifest.value || !handPatchBank.value || busy.value) return
  busy.value = true
  handPatchError.value = ''
  handBenchmark.value = null
  handPatchMessage.value = '以廠商正面標準照片交替量測六區比較啟用/停用 Patch Bank；此開發測試不儲存檢查結果。'
  try {
    handBenchmark.value = await benchmarkHandPatchOverhead(manifest.value, multiReferenceManifest.value, handPatchBank.value, 3)
    handPatchMessage.value = 'Patch 額外開銷配對實驗已完成；Pose 與照片解碼的逐次變動已分開呈現。'
  } catch (error) {
    handPatchError.value = error.message || 'Patch 額外耗時測量失敗。'
  } finally {
    busy.value = false
  }
}

async function fetchDevelopmentSample(id, name, path, label, sourceGroup, sourceIds = []) {
  const response = await fetch(`${import.meta.env.BASE_URL}${path}`, { cache: 'no-cache' })
  if (!response.ok) throw new Error(`找不到實驗影像 ${path}（HTTP ${response.status}）`)
  return { id, name, blob: await response.blob(), label, sourceGroup, sourceIds }
}

async function runHandCrossValidation() {
  if (!manifest.value || !multiReferenceManifest.value || busy.value) return
  busy.value = true
  handPatchError.value = ''
  handValidationReport.value = null
  handValidationProgress.value = '載入四個 PASS 來源及兩張既有 NG 照片…'
  const hadPackagedBank = Boolean(handPatchBank.value)
  handPatchBank.value = null
  handPatchBankSource.value = 'LOO 暫存庫建置中'
  try {
    await loadLocalExtractedCandidates()
    const extractionMetadataById = new Map((reviewMetadata.value?.frames || []).map((frame) => [frame.frame_id, frame]))
    const validationManifest = {
      ...multiReferenceManifest.value,
      frame_records: (multiReferenceManifest.value.frame_records || []).map((frame) => {
        const extractionMetadata = extractionMetadataById.get(frame.frame_id)
        return {
          ...frame,
          extraction_rejection_reason: extractionMetadata?.rejection_reason ?? null,
          extraction_duplicate_distance: extractionMetadata?.duplicate_distance_from_previous_kept ?? null,
        }
      }),
    }
    const frameById = new Map((multiReferenceManifest.value.frame_records || []).map((frame) => [frame.frame_id, frame]))
    const filesByName = new Map(videoFrameFiles.value.map((file) => [file.name.toLowerCase(), file]))
    const samples = [
      await fetchDevelopmentSample('pass-photo', 'vendor_pass_front.jpg', 'reference/vendor_pass_front.jpg', 'PASS', 'vendor-still-photo', ['A']),
    ]
    for (const [id, frameId, sourceId] of [['pass-b', 'vendor360_024', 'B'], ['pass-c', 'vendor360_028', 'C'], ['pass-d', 'vendor360_032', 'D']]) {
      const frame = frameById.get(frameId)
      const file = frame && filesByName.get(String(frame.image_file).toLowerCase())
      if (!frame || !file) throw new Error(`缺少 PASS ${sourceId} 影片來源 ${frame?.image_file || frameId}`)
      samples.push({ id, name: frame.image_file, blob: file, label: 'PASS', sourceGroup: 'vendor-video-same-session', sourceIds: [sourceId] })
    }
    samples.push(
      await fetchDevelopmentSample('ng-no-ppe', 'ng_no_ppe.jpg', 'dev-evaluation/hand/ng_no_ppe.jpg', 'NG', 'bare-hand-selfie', []),
      await fetchDevelopmentSample('ng-green', 'ng_no_gloves_green.jpg', 'dev-evaluation/hand/ng_no_gloves_green.jpg', 'NG', 'green-garment-photo', []),
    )
    handValidationProgress.value = '開始 4 輪 Leave-One-Out 與 2 組 Group Holdout…'
    handValidationReport.value = await runHandPatchCrossValidation(
      manifest.value,
      validationManifest,
      videoFrameFiles.value,
      samples,
      (progress) => {
        if (progress.stage === 'bank') handValidationProgress.value = `${progress.evaluationType} · ${progress.roundId}：從允許來源重建暫存 Patch Bank (${progress.index}/${progress.total})`
        else if (progress.stage === 'bank-source') handValidationProgress.value = `${progress.roundId}：處理參考影格 ${progress.index}/${progress.total} · ${progress.frameId}`
        else handValidationProgress.value = `${progress.roundId}：評估 ${progress.sampleId} (${progress.index}/${progress.total})`
      },
    )
    emit('validation-report', handValidationReport.value)
    handValidationProgress.value = `交叉驗證完成；全批 ${displayMs(handValidationReport.value.total_ms)} ms。可下載 JSON/CSV 報告。`
    handPatchMessage.value = 'Leave-One-Out 與 Group Holdout 已用各輪新建的暫存 Patch Bank 完成；不修改正式 Bank 或正式判定。'
  } catch (error) {
    handPatchError.value = error.message || 'Hand Patch 交叉驗證失敗。'
    handValidationProgress.value = '驗證未完成；請依錯誤訊息修復資料後重新執行。'
  } finally {
    handPatchBank.value = hadPackagedBank ? await loadPackagedHandPatchBank() : null
    handPatchBankSource.value = handPatchBank.value ? 'App 內建 Patch Bank' : ''
    busy.value = false
  }
}

function exportHandValidation(format) {
  if (handValidationReport.value) downloadHandPatchCrossValidationReport(handValidationReport.value, format)
}

function validationSummary(evaluation, hand, metric = 'spatialTop5') {
  return handValidationReport.value?.summaries.find((summary) => summary.roundId === evaluation.roundId
    && summary.hand === hand && summary.metric === metric)
}

function validationPassScore(evaluation, hand) {
  const scores = validationSummary(evaluation, hand)?.passScores || []
  return scores.length ? scores.map(({ score }) => Number(score).toFixed(4)).join(' / ') : '無法評估'
}

function validationNgRange(evaluation, hand) {
  const summary = validationSummary(evaluation, hand)
  const scores = (summary?.ngScores || []).map(({ score }) => Number(score)).filter(Number.isFinite)
  if (!scores.length) return '無法評估'
  const range = `${Math.min(...scores).toFixed(4)}–${Math.max(...scores).toFixed(4)}`
  return scores.length < (summary?.expectedNgSampleCount || 0) ? `${range} (${scores.length}/${summary.expectedNgSampleCount} NG)` : range
}

function validationSeparation(evaluation, hand) {
  const summary = validationSummary(evaluation, hand)
  if (!summary || summary.separation === 'unavailable') return `無法評估 (${summary ? `PASS ${summary.passSampleCount}/${summary.expectedPassSampleCount} · NG ${summary.ngSampleCount}/${summary.expectedNgSampleCount}` : '缺少結果'})`
  return summary.separation === 'separated' ? `有分離 (${summary.separationGap.toFixed(4)})` : `有重疊 (${summary.separationGap.toFixed(4)})`
}

function heatmapStyle(score, maximum) {
  const opacity = maximum > 0 ? Math.min(0.85, Math.max(0.12, Number(score) / maximum)) : 0.12
  return { backgroundColor: `rgba(225, 86, 72, ${opacity})` }
}

async function setLastRun(comparison, actionStart, selfComparison) {
  const hasPhotoPipelineStart = !selfComparison && Number.isFinite(props.pipelineStartedAt)
  const startedAt = hasPhotoPipelineStart ? props.pipelineStartedAt : actionStart
  lastRun.value = {
    ...comparison,
    selfComparison,
    endToEndMs: null,
    totalLabel: hasPhotoPipelineStart ? '拍攝/選圖至結果' : '比對操作至結果',
  }
  await nextTick()
  await new Promise((resolve) => requestAnimationFrame(() => resolve()))
  lastRun.value.endToEndMs = displayMs(performance.now() - startedAt)
  if (!selfComparison) emit('comparison-report', {
    results: comparison.results,
    timings: comparison.timings,
    patchBank: comparison.handPatchBank || null,
    referenceCount: comparison.referenceCount ?? null,
  })
  compareToken.value += 1
}

async function loadMobileNetModel(referenceManifest, multiManifest = null) {
  modelLoading.value = true
  modelReady.value = false
  modelError.value = ''
  modelStatusNote.value = ''
  try {
    modelMetrics.value = await initializeMobileNetForReference(referenceManifest, multiManifest)
    modelReady.value = true
    if (referenceManifest && modelMetrics.value.referenceVectorCount < 6) {
      const failure = modelMetrics.value.referenceVectorFailures?.find((entry) => entry.reason)?.reason
      modelStatusNote.value = failure
        ? `標準向量失敗：${failure}`
        : '部分標準向量無法建立；請重新建立標準 ROI'
    } else if (!referenceManifest) {
      modelStatusNote.value = '等待含 RGB 像素的 v3 標準 ROI manifest'
    }
  } catch (error) {
    modelError.value = error.message || '未知錯誤'
  } finally {
    modelLoading.value = false
  }
}

function displayMs(value) {
  return Number.isFinite(Number(value)) ? (Math.round(Number(value) * 10) / 10).toFixed(1) : '尚無資料'
}

function formatBytes(value) {
  return Number.isFinite(value) && value > 0 ? `${(value / (1024 * 1024)).toFixed(1)} MB` : '無法取得'
}

function formatTimestamp(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value)) ? `${Number(value).toFixed(2)}s` : '原廠正面照'
}

function initializationLabel(state) {
  if (state === 'cold-start') return '冷啟動'
  if (state === 'warm') return '已暖機'
  if (state === 'unknown') return '尚未載入'
  if (state === 'reference-cold-start') return '參考標準建立時冷啟動'
  if (state === 'reference-warm') return '參考標準建立時已暖機'
  return '狀態未知'
}
</script>
