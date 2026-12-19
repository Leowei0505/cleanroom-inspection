<template>
<div class="app-shell" :class="{ 'app-shell--with-bottom-navigation': route.name !== 'inspection' && route.name !== 'settings' }">
    <AppHeader />
    <main class="app-main">
      <RouterView />
    </main>
    <BottomNavigation v-if="route.name !== 'settings'" />
    <div v-if="route.name === 'inspection'" class="portrait-orientation-notice" role="status">
      <span aria-hidden="true">↻</span>
      <strong>請將手機轉直</strong>
      <small>穿戴檢查固定使用直向畫面</small>
    </div>
  </div>
</template>

<script setup>
import AppHeader from './components/common/AppHeader.vue'
import BottomNavigation from './components/common/BottomNavigation.vue'
import { useRoute } from 'vue-router'

const route = useRoute()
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
.portrait-orientation-notice { display: none; }
@media (orientation: landscape) and (pointer: coarse) and (max-height: 600px) {
  .portrait-orientation-notice {
    position: fixed;
    z-index: 100;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    background: #080808;
    color: #fff;
    text-align: center;
  }
  .portrait-orientation-notice span { font-size: 52px; }
  .portrait-orientation-notice strong { font-size: 25px; }
  .portrait-orientation-notice small { color: #bbb; }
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
