<template>
  <section class="precision" :aria-label="$tr(&quot;V3 本機比對&quot;)">
    <header><strong>{{ $tr("V3 本機比對") }}</strong>
      <button type="button" @click="enabled = !enabled">{{ $tr((enabled ? '關閉比對' : '啟用比對')) }}</button>
    </header>
    <template v-if="enabled">
      <small role="status">{{ $tr((message)) }}</small>
      <button v-if="failed" type="button" @click="retry++">{{ $tr("重試") }}</button>
      <table v-if="report">
        <thead><tr><th>{{ $tr("檢查項目") }}</th><th>V3</th><th>{{ $tr("正式") }}</th></tr></thead>
        <tbody>
          <tr v-for="[name,key] in entries" :key="key">
            <td>{{ $tr((name)) }}</td>
            <td :class="{bad:report.items[name]==='NG'}">{{ $tr((report.items[name])) }}</td>
            <td>{{ $tr((official(key))) }}</td>
          </tr>
        </tbody>
      </table>
      <small v-if="report?.items?.鞋套 === '待確認'">{{ $tr("腳部定位或藍色鞋套可見範圍不足，請讓雙鞋完整入鏡。") }}</small>
      <small>{{ $tr("僅供試用。下方正式結果用於儲存，V3 不寫入紀錄。") }}</small>
    </template>
  </section>
</template>

<script setup>
import { ref, watch } from 'vue'
import { initializePoseLandmarker } from '../../services/ai/poseService.js'
import { initializeMobileNetFeatureExtractor } from '../../services/ai/mobilenetFeatureService.js'
import { preloadFootwear } from '../../services/ai/footwearRoiClassifierService.js'
import { preloadGarment } from '../../services/ai/cleanroomGarmentClassifierService.js'
import { initializeYoloPpeSession } from '../../services/ai/yoloPpeDetectionService.js'
import { PERSON_DETECTOR_CONFIG } from '../../services/ai/personDetectionService.js'
const props = defineProps({ photo: Blob, formal: Object })
const entries = [['頭套','hood'],['口罩','mask'],['無塵衣','suit'],['手套','gloves'],['鞋套','shoes'],['整體','overall']]
const enabled = ref(localStorage.getItem('inspection.v3') !== 'off')
const retry = ref(0)
const message = ref('')
const report = ref(null)
const failed = ref(false)
function official(key) {
  const status = key === 'overall' ? props.formal?.overallStatus : props.formal?.items?.[key]?.status
  return ({ PASS: '合格', NG: 'NG', UNKNOWN: '待確認' })[status] || '—'
}
const headers = { 'x-local-inspection': 'v3' }
let ready
let previous = Promise.resolve()
watch([enabled, () => props.photo, retry], async ([on, photo], _, cleanup) => {
  localStorage.setItem('inspection.v3', on ? 'on' : 'off')
  let active = true
  cleanup(() => { active = false })
  report.value = null
  failed.value = false
  if (!on) return
  message.value = '正在載入本機模型…'
  try {
    ready ||= Promise.all([
      fetch('/__precision', { headers }).then(r => r.json()).then(data => {
        if (!data.ready) throw new Error('本機模型未就緒')
      }),
      Promise.allSettled([initializePoseLandmarker(), initializeMobileNetFeatureExtractor(),
        preloadFootwear(), preloadGarment(), initializeYoloPpeSession(), initializeYoloPpeSession(PERSON_DETECTOR_CONFIG)]),
    ])
    await ready
    if (!active) return
    if (!photo) { message.value = '已就緒，選取照片後自動比對。'; return }
    message.value = '正在進行五項辨識…'
    const start = performance.now()
    const request = previous.then(async () => {
      if (!active) return
      const r = await fetch('/__precision', { method: 'POST', headers, body: photo })
      const data = await r.json()
      if (!r.ok || !data.items) throw new Error(data.error || '無法取得結果')
      return data
    })
    previous = request.catch(() => {})
    const data = await request
    if (!active) return
    report.value = data
    message.value = '本機推論 ' + data.ms + ' ms，含傳輸 ' + Math.round(performance.now()-start) + ' ms'
  } catch (e) {
    ready = null
    if (active) { failed.value = true; message.value = e.message || 'V3 暫時無法使用' }
  }
}, { immediate: true })
</script>

<style scoped>
.precision{background:#f5faf9;border:1px solid #d5e6e1;border-radius:12px;padding:10px 14px;margin-bottom:12px}
header{display:flex;align-items:center;justify-content:space-between}
button{color:#11695e;background:white;border:1px solid #bdd8d3;border-radius:7px;padding:5px 9px;cursor:pointer}
small{display:block;color:#536978;margin-top:5px}
table{width:100%;text-align:left;font-size:14px;margin-block:6px;border-collapse:collapse}
td,th{padding:3px 0;border-bottom:1px solid #dcebe7}
td:nth-child(2){color:#126c60;font-weight:700}
td.bad{color:#b82d24}
</style>
