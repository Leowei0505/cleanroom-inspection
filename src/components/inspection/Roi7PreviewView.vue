<template>
  <main class="roi7-preview-view" aria-labelledby="roi7-preview-title">
    <header v-if="guidance" class="roi7-guidance-header" role="status">
      <span class="roi7-guidance-badge">! {{ guidance.badge }}</span>
      <strong>{{ guidance.title }}</strong>
      <small>{{ guidance.detail }}</small>
    </header>
    <header v-else class="roi7-preview-header">
      <div>
        <p>{{ verdict ? '裝置判定耗時 ' + verdict.elapsedMs + ' ms' : '新版定位檢視' }}</p>
        <h1 id="roi7-preview-title">七大 ROI {{ verdict ? '判定 · ' + verdict.decision : '區域' }}</h1>
      </div>
      <div class="roi7-preview-header__actions">
        <span v-if="loading" role="status">正在定位 ROI…</span>
        <span v-else-if="error" class="roi7-preview-error" role="alert">{{ error }}</span>
        <button type="button" class="roi7-preview-button" @click="emit('exit')">返回相機</button>
      </div>
    </header>

    <section class="roi7-preview-photo-card" aria-label="七大 ROI 預覽">
      <div class="roi7-preview-stage">
        <div v-if="imageUrl" class="roi7-preview-image-wrap">
          <img :src="imageUrl" :width="imageWidth" :height="imageHeight" alt="檢查照片與新版七大 ROI 框">
          <svg v-if="!guidance" class="roi7-preview-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="新版七大 ROI 框">
            <g v-for="box in visibleBoxes" :key="box.id" class="roi7-preview-box" :class="{ 'roi7-preview-box--estimated': box.estimated }" :style="{ '--roi-color': box.color }">
              <rect :x="box.x * 100" :y="box.y * 100" :width="box.width * 100" :height="box.height * 100" vector-effect="non-scaling-stroke" />
              <rect class="roi7-preview-tag" :x="tagX(box)" :y="tagY(box)" width="5.5" height="3.7" rx="0.65" vector-effect="non-scaling-stroke" />
              <text :x="tagX(box) + 0.45" :y="tagY(box) + 2.55">{{ String(box.index).padStart(2, '0') }}{{ box.estimated ? '*' : '' }}</text>
            </g>
          </svg>
          <div v-if="!visibleBoxes.length && !loading" class="roi7-preview-empty">目前沒有可顯示的七大 ROI 框</div>
          <div v-if="loading" class="roi7-preview-loading">正在執行七大 ROI 定位…</div>
        </div>
        <div v-else class="roi7-preview-empty roi7-preview-empty--stage">請先拍攝或選擇照片</div>
      </div>

      <div v-if="!guidance" class="roi7-preview-legend" aria-label="七大 ROI 項目">
        <span v-for="(item, index) in items" :key="item.id" :class="{ 'roi7-preview-legend__missing': !boxIds.has(item.id) }">
          <i :style="{ backgroundColor: item.color }" aria-hidden="true"></i>{{ item.label }} <strong v-if="verdict" :class="{ 'roi7-preview-error': verdict.labels[index] !== 'PASS' }">{{ verdict.labels[index] }}</strong>
        </span>
      </div>
      <p v-if="!guidance && hasEstimatedBox" class="roi7-preview-estimate-note">* 虛線框為 Pose 骨架點位估算或對側鏡射推算，非 YOLO 直接偵測，也不代表穿戴通過。</p>
    </section>

    <footer v-if="!guidance" class="roi7-preview-footer">
      <button type="button" class="roi7-preview-button" @click="emit('select-photo')">重新選擇照片</button>
      <button type="button" class="roi7-preview-button roi7-preview-button--primary" @click="emit('retake')">重新拍攝</button>
    </footer>
  </main>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  imageUrl: { type: String, default: '' },
  imageWidth: { type: Number, default: 1 },
  imageHeight: { type: Number, default: 1 },
  boxes: { type: Array, default: () => [] },
  verdict: { type: Object, default: null },
  items: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  guidance: { type: Object, default: null },
})
const emit = defineEmits(['exit', 'select-photo', 'retake'])
const visibleBoxes = computed(() => props.boxes.filter(Boolean).map((box, index) => ({ ...box, index: props.items.findIndex(({ id }) => id === box.id) + 1 || index + 1 })))
const boxIds = computed(() => new Set(visibleBoxes.value.map(({ id }) => id)))
const hasEstimatedBox = computed(() => visibleBoxes.value.some(({ estimated }) => estimated))

function tagX(box) {
  const x = box.x * 100
  const width = box.width * 100
  const rightAligned = ['mask', 'shoe_left'].includes(box.id)
  const leftOutside = ['cap', 'shoe_right'].includes(box.id)
  const preferred = rightAligned ? x + width - 5.5 : leftOutside ? x - 5.5 : x
  return Math.max(0, Math.min(94.5, preferred))
}

function tagY(box) {
  return Math.max(0.5, box.y * 100 - 3.9)
}
</script>

<style scoped>
.roi7-preview-view { grid-column:1/-1; grid-row:1/-1; min-width:0; min-height:0; height:100%; box-sizing:border-box; padding:clamp(14px,2vw,24px); display:grid; grid-template-rows:auto minmax(0,1fr) auto; gap:12px; color:var(--text-ui,var(--ink,#20343e)); background:var(--panel-bg,var(--surface,#fff)); }
.roi7-preview-header { display:flex; align-items:center; justify-content:space-between; gap:16px; }
.roi7-preview-header p { margin:0 0 3px; color:var(--muted-ui,#526a75); font-size:11px; font-weight:700; letter-spacing:.08em; }
.roi7-preview-header h1 { margin:0; font-size:clamp(18px,2vw,25px); }
.roi7-preview-header__actions { display:flex; align-items:center; justify-content:flex-end; gap:12px; color:var(--muted-ui,#526a75); font-size:12px; }
.roi7-guidance-header { display:grid; justify-items:center; gap:5px; padding:8px 6px; text-align:center; }
.roi7-guidance-badge { padding:4px 12px; border-radius:999px; background:rgba(168,101,15,.28); color:#e6a83c; font-size:13px; font-weight:700; }
.roi7-guidance-header strong { color:var(--text-ui,#f5f8f7); font-size:clamp(22px,4vw,34px); line-height:1.25; }
.roi7-guidance-header small { color:var(--muted-ui,#adbbb8); font-size:clamp(13px,2vw,17px); }
.roi7-preview-state { color:#14735c; font-weight:700; }
.roi7-preview-error { color:#a43b35; font-weight:650; }
.roi7-preview-photo-card { min-height:0; display:grid; grid-template-rows:minmax(0,1fr) auto; gap:10px; padding:10px; border:1px solid var(--border-ui,var(--line,#d4dfe3)); border-radius:13px; background:var(--raised-bg,#f1f5f6); }
.roi7-preview-stage { min-height:180px; display:grid; place-items:center; overflow:hidden; border-radius:8px; background:#111714; }
.roi7-preview-image-wrap { position:relative; min-width:0; min-height:0; max-width:100%; max-height:calc(100dvh - 320px); }
.roi7-preview-image-wrap img { display:block; width:auto; height:auto; max-width:100%; max-height:calc(100dvh - 320px); object-fit:contain; }
.roi7-preview-overlay { position:absolute; inset:0; width:100%; height:100%; overflow:visible; pointer-events:none; }
.roi7-preview-box rect:first-child { fill:color-mix(in srgb,var(--roi-color) 8%,transparent); stroke:var(--roi-color); stroke-width:2.8; }
.roi7-preview-box--estimated rect:first-child { fill:color-mix(in srgb,var(--roi-color) 5%,transparent); stroke-dasharray:1.5 1; }
.roi7-preview-tag { fill:var(--roi-color); stroke:rgba(255,255,255,.8); stroke-width:.25; }
.roi7-preview-box text { fill:#fff; font:700 2.1px system-ui,sans-serif; }
.roi7-preview-legend { display:flex; justify-content:center; flex-wrap:wrap; gap:7px 14px; padding:2px 4px; color:var(--text-ui,var(--ink,#20343e)); font-size:12px; }
.roi7-preview-legend span { display:inline-flex; align-items:center; gap:5px; }
.roi7-preview-legend i { width:9px; height:9px; flex:none; border-radius:2px; }
.roi7-preview-legend__missing { opacity:.42; text-decoration:line-through; }
.roi7-preview-estimate-note { margin:-5px 4px 0; color:var(--muted-ui,#526a75); font-size:11px; text-align:center; }
.roi7-preview-empty { position:absolute; inset:0; display:grid; place-items:center; color:#eef3f1; font-size:14px; text-align:center; }
.roi7-preview-empty--stage { position:static; min-height:180px; }
.roi7-preview-loading { position:absolute; left:50%; bottom:12px; transform:translateX(-50%); padding:7px 12px; border:1px solid rgba(255,255,255,.2); border-radius:999px; color:#fff; background:rgba(15,22,19,.85); font-size:12px; white-space:nowrap; }
.roi7-preview-footer { display:flex; justify-content:flex-end; gap:8px; }
.roi7-preview-button { min-height:38px; padding:7px 13px; border:1px solid var(--border-ui,var(--line,#d4dfe3)); border-radius:8px; color:var(--text-ui,var(--ink,#20343e)); background:var(--panel-bg,var(--surface,#fff)); font:inherit; font-size:12px; font-weight:650; cursor:pointer; }
.roi7-preview-button--primary { border-color:#176f60; color:#fff; background:#176f60; }
@media (max-width:680px) { .roi7-preview-view { padding:10px; gap:8px; } .roi7-preview-header { align-items:flex-start; } .roi7-preview-header__actions { flex-direction:column-reverse; align-items:flex-end; gap:6px; } .roi7-preview-stage { min-height:120px; } .roi7-preview-legend { gap:6px 10px; font-size:10px; } }
</style>
