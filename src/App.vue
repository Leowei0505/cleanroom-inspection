<template>
<div class="app-shell" :class="{
  'app-shell--with-bottom-navigation': route.name !== 'inspection' && route.name !== 'settings',
  'app-shell--inspection': route.name === 'inspection',
  'app-shell--inspection-portrait-fallback': inspectionPortraitFallback,
}">
    <main class="app-main">
      <RouterView />
    </main>
  </div>
  <BottomNavigation />
  <SettingsSheet />
</template>

<script setup>
import BottomNavigation from './components/common/BottomNavigation.vue'
import SettingsSheet from './components/common/SettingsSheet.vue'
import { openSettingsPanel } from './services/settingsPanel.js'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Capacitor, registerPlugin } from '@capacitor/core'

const route = useRoute()
const router = useRouter()
const inspectionOrientation = registerPlugin('InspectionOrientation')
const inspectionPortraitFallback = ref(false)
const phoneLandscapeQuery = window.matchMedia('(orientation: landscape) and (pointer: coarse) and (max-height: 600px)')

function removeInspectionPortraitFallbackStyles() {
  for (const property of [
    '--inspection-page-rotation',
    '--inspection-page-counter-rotation',
    '--inspection-page-left',
    '--inspection-page-top',
  ]) {
    document.documentElement.style.removeProperty(property)
  }
}

function syncInspectionPortraitFallback() {
  const shouldUseFallback = route.name === 'inspection'
    && Capacitor.getPlatform() !== 'android'
    && phoneLandscapeQuery.matches

  inspectionPortraitFallback.value = shouldUseFallback
  if (!shouldUseFallback) {
    removeInspectionPortraitFallbackStyles()
    return
  }

  const rawAngle = Number(window.screen.orientation?.angle ?? window.orientation ?? 90)
  const angle = ((rawAngle % 360) + 360) % 360
  const rotateClockwise = angle === 270
  const pageRotation = rotateClockwise ? '90deg' : '-90deg'
  document.documentElement.style.setProperty('--inspection-page-rotation', pageRotation)
  document.documentElement.style.setProperty('--inspection-page-counter-rotation', rotateClockwise ? '-90deg' : '90deg')
  document.documentElement.style.setProperty('--inspection-page-left', rotateClockwise ? '100dvw' : '0px')
  document.documentElement.style.setProperty('--inspection-page-top', rotateClockwise ? '0px' : '100dvh')
}

watch(() => route.query.settings, (value) => {
  if (value !== '1') return
  openSettingsPanel()
  const query = { ...route.query }
  delete query.settings
  void router.replace({ path: route.path, query, hash: route.hash })
}, { immediate: true })

watch(() => route.name, (name) => {
  syncInspectionPortraitFallback()
  if (Capacitor.getPlatform() === 'android') {
    void inspectionOrientation.setInspectionMode({ enabled: name === 'inspection' }).catch(error => {
      console.warn('無法更新穿戴檢查畫面方向：', error)
    })
  }
}, { immediate: true })

onMounted(() => {
  window.addEventListener('resize', syncInspectionPortraitFallback)
  window.addEventListener('orientationchange', syncInspectionPortraitFallback)
  window.screen.orientation?.addEventListener('change', syncInspectionPortraitFallback)
  syncInspectionPortraitFallback()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', syncInspectionPortraitFallback)
  window.removeEventListener('orientationchange', syncInspectionPortraitFallback)
  window.screen.orientation?.removeEventListener('change', syncInspectionPortraitFallback)
  removeInspectionPortraitFallbackStyles()
  if (Capacitor.getPlatform() === 'android') {
    void inspectionOrientation.setInspectionMode({ enabled: false }).catch(() => {})
  }
})
</script>

<style>
.app-shell {
  min-height:100vh;
  min-height:100dvh;
  display:flex;
  flex-direction:column;
}

.app-shell--with-bottom-navigation .app-main {
  padding-bottom: calc(100px + env(safe-area-inset-bottom, 0px));
}
.app-shell--inspection {
  --inspection-control-rotation: var(--inspection-physical-glyph-rotation, var(--inspection-glyph-rotation, 0deg));
}
@media (pointer: coarse) and (max-width: 600px), (orientation: landscape) and (pointer: coarse) and (max-height: 600px) {
  .app-shell--inspection {
    position: fixed;
    inset: 0;
    isolation: isolate;
    overflow: hidden;
  }
}
@media (orientation: portrait) and (pointer: coarse) and (max-width: 600px) {
  .app-shell--inspection { inset: 0; width: 100%; height: 100dvh; min-height: 0; }
}

:root {
  font-family:'Noto Sans TC','Microsoft JhengHei',sans-serif;
  color:#18282a;
  background:#f4f7f6;
  font-synthesis:none;
  text-rendering:optimizeLegibility;
  font-smooth:always;
  font-weight:400;
  --ink:#18282a;
  --muted:#7a8988;
  --green:#176e60;
  --green-dark:#10594e;
  --mint:#e5f2ed;
  --line:#e7edeb;
  --surface:#fff;
  --shadow:0 18px 60px rgba(22,51,46,.07);
}

* {
  box-sizing:border-box;
}

html,
body,
button,
a,
input,
select,
textarea {
  -webkit-tap-highlight-color: transparent;
}

:where(button, a, input, select, textarea):focus:not(:focus-visible) {
  outline: none;
}

body {
  margin:0;
  min-width:320px;
  min-height:100vh;
  min-height:100dvh;
}

button {
  font:inherit;
}

a {
  font:inherit;
}

a {
  color:inherit;
  text-decoration:none;
}

button {
  cursor:pointer;
}

.app-main {
  width:100%;
  max-width:1440px;
  padding:clamp(28px,4vw,58px) clamp(22px,5.2vw,88px) 56px;
  margin:0 auto;
  flex:1;
}

.eyebrow {
  margin:0;
  color:#8a9a96;
  font-size:11px;
  font-weight:700;
  letter-spacing:.19em;
}

.section-kicker {
  margin:0;
  color:#8a9a96;
  font-size:11px;
  font-weight:700;
  letter-spacing:.19em;
}

.button {
  border:0;
  border-radius:11px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:24px;
  padding:14px 20px;
  font-weight:700;
  font-size:14px;
  transition:transform .2s,background .2s;
}

.button:hover {
  transform:translateY(-2px);
}

.button-primary {
  background:var(--green);
  color:white;
}

.button-primary:hover {
  background:var(--green-dark);
}

.result-badge {
  display:inline-flex;
  align-items:center;
  border-radius:30px;
  padding:6px 10px;
  font-size:12px;
  font-weight:600;
  white-space:nowrap;
}

.result-badge--passed,
.result-badge--pass {
  background:#e9f5ed;
  color:#398063;
}

.result-badge--failed,
.result-badge--ng {
  background:#fbefec;
  color:#b34b45;
}

.result-badge--unknown {
  background:#f0f2f1;
  color:#64716d;
}

.page-view {
  max-width:1260px;
  margin:0 auto;
}

.page-heading {
  display:flex;
  align-items:flex-end;
  justify-content:space-between;
  gap:20px;
  margin-bottom:28px;
}

.page-heading .eyebrow {
  margin-bottom:9px;
}

.page-heading h1 {
  margin:0;
  color:var(--ink);
  font-size:clamp(30px,3.4vw,42px);
  letter-spacing:-.04em;
}

.page-heading p:not(.eyebrow) {
  margin:8px 0 0;
  color:#81908d;
  font-size:15px;
}

.panel {
  background:var(--surface);
  border:1px solid var(--line);
  border-radius:17px;
  box-shadow:0 5px 22px rgba(32,60,54,.025);
}

.panel-heading {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:12px;
}

.panel-heading h2 span {
  color:#a4b0ad;
  font-size:13px;
  font-weight:500;
  margin-left:5px;
}

.panel-heading h2 {
  margin:7px 0 0;
  font-size:20px;
  letter-spacing:-.02em;
}

@media(max-width:900px) {
  .app-main {
    padding-inline:24px;
  }
}

@media(max-width:640px) {
  .app-main {
    padding:24px 17px 38px;
  }

  .eyebrow {
    font-size:10px;
  }

  .page-heading {
    align-items:flex-start;
    margin-bottom:20px;
  }

  .page-heading h1 {
    font-size:34px;
  }

  .page-heading p:not(.eyebrow) {
    font-size:13px;
  }
}
</style>
