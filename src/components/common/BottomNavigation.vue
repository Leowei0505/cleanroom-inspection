<template>
  <div :class="route.name === 'inspection' ? 'navigation-host--inspection' : 'navigation-host'"
    :style="route.name === 'inspection' ? inspectionNavigationRotation : undefined">
  <nav class="bottom-navigation" :class="{ 'bottom-navigation--inspection': route.name === 'inspection' }" :aria-label="$tr(&quot;底部導覽&quot;)" :style="{ '--active-index': activeIndex }">
    <span v-if="activeIndex >= 0" class="bottom-navigation__indicator" aria-hidden="true"></span>
    <RouterLink v-for="link in links" :key="link.to" :to="link.to"
      class="bottom-navigation__link" :class="{ 'bottom-navigation__link--active': isActive(link.to) }">
      <span class="rotating-icon"><CameraIcon :name="link.icon" /></span>
      <RotatingLabel :text="link.label" />
    </RouterLink>
  </nav>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import CameraIcon from '../inspection/CameraIcon.vue'
import RotatingLabel from './RotatingLabel.vue'

const route = useRoute()
const inspectionNavigationRotation = ref({})
function updateInspectionNavigationRotation() {
  const angle = Number(window.screen.orientation?.angle ?? window.orientation ?? 90)
  const clockwise = ((angle % 360) + 360) % 360 === 270
  inspectionNavigationRotation.value = {
    '--navigation-rotation': clockwise ? '90deg' : '-90deg',
    '--navigation-top': clockwise ? '0px' : '100dvh',
    '--navigation-left': clockwise ? '100dvw' : '0px',
  }
}
onMounted(() => {
  updateInspectionNavigationRotation()
  window.addEventListener('resize', updateInspectionNavigationRotation)
  window.addEventListener('orientationchange', updateInspectionNavigationRotation)
  window.screen.orientation?.addEventListener('change', updateInspectionNavigationRotation)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', updateInspectionNavigationRotation)
  window.removeEventListener('orientationchange', updateInspectionNavigationRotation)
  window.screen.orientation?.removeEventListener('change', updateInspectionNavigationRotation)
})
const links = [
  { to: '/statistics', label: '統計總覽', icon: 'stats' },
  { to: '/inspection', label: '穿戴檢查', icon: 'inspect' },
  { to: '/history', label: '歷史紀錄', icon: 'history' },
]
function isActive(path) {
  return route.path === path || (path === '/history' && route.path.startsWith('/history/'))
}
const activeIndex = computed(() => links.findIndex(link => isActive(link.to)))
</script>

<style scoped>
.navigation-host {
  position: fixed; z-index: 25; left: 0; right: 0; bottom: 0;
  display: grid; grid-template-columns: 1fr auto 1fr; align-items: center;
  min-height: calc(80px + env(safe-area-inset-bottom, 0px));
  padding: 8px max(20px, env(safe-area-inset-right, 0px)) calc(8px + env(safe-area-inset-bottom, 0px)) max(20px, env(safe-area-inset-left, 0px));
  pointer-events: none;
}
.navigation-host .bottom-navigation,
.navigation-host--inspection .bottom-navigation--inspection { width: min(340px, calc(100vw - 136px)); }
html:is([lang="en"], [lang="vi"]) .navigation-host .bottom-navigation,
html:is([lang="en"], [lang="vi"]) .navigation-host--inspection .bottom-navigation--inspection { width: min(580px, calc(100vw - 136px)); }
@media (max-width: 400px) {
  .navigation-host .bottom-navigation,
  .navigation-host--inspection .bottom-navigation--inspection,
  html:is([lang="en"], [lang="vi"]) .navigation-host .bottom-navigation,
  html:is([lang="en"], [lang="vi"]) .navigation-host--inspection .bottom-navigation--inspection { width: calc(100vw - 136px); }
}
.bottom-navigation {
  position: fixed;
  z-index: 25;
  left: 50%;
  bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  width: min(340px, calc(100vw - 112px));
  padding: 4px;
  border: 1px solid rgba(255, 255, 255, .16);
  border-radius: 32px;
  background: rgba(32, 33, 35, .78);
  box-shadow: 0 12px 32px rgba(0, 0, 0, .28), inset 0 1px 0 rgba(255, 255, 255, .12);
  -webkit-backdrop-filter: blur(20px) saturate(150%);
  backdrop-filter: blur(20px) saturate(150%);
  isolation: isolate;
  touch-action: manipulation;
  pointer-events: auto;
}
.bottom-navigation::before {
  position: absolute;
  z-index: 0;
  inset: 1px;
  border-radius: inherit;
  background: rgba(255, 255, 255, .025);
  content: '';
  pointer-events: none;
}
.bottom-navigation__indicator {
  position: absolute;
  z-index: 1;
  top: 4px;
  bottom: 4px;
  left: 4px;
  width: calc((100% - 10px) / 3);
  border-radius: 26px;
  border: 1px solid rgba(243, 213, 104, .24);
  background: rgba(243, 213, 104, .14);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .12), 0 2px 10px rgba(0, 0, 0, .12);
  transform: translateX(calc(var(--active-index) * 100%));
  transition: transform 240ms cubic-bezier(.22, 1, .36, 1);
  pointer-events: none;
}
.bottom-navigation__link {
  position: relative;
  z-index: 2;
  min-height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 26px;
  color: #bcbcbc;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  transition: color 180ms ease;
}
.bottom-navigation__link svg {
  width: 21px;
  height: 21px;
  flex: none;
  transition: transform 220ms cubic-bezier(.22, 1, .36, 1);
}
.bottom-navigation__link--active { color: #f3d568; }
.bottom-navigation__link--active svg { transform: translateY(-2px) scale(1.08); }
.bottom-navigation__link:focus-visible { outline: 2px solid #f3d568; outline-offset: -2px; }
/* Keep inspection navigation at the bottom of the portrait coordinate system. */
@media (orientation: landscape) and (pointer: coarse) {
  .navigation-host--inspection {
    position: fixed;
    z-index: 25;
    top: var(--navigation-top, 100dvh);
    left: var(--navigation-left, 0px);
    width: 100dvh;
    height: 100dvw;
    transform: rotate(var(--navigation-rotation, -90deg));
    transform-origin: top left;
    pointer-events: none;
  }
  .navigation-host--inspection .bottom-navigation--inspection {
    position: absolute;
    bottom: calc(12px + max(env(safe-area-inset-bottom, 0px), env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px)));
    left: 50%;
    width: min(340px, calc(100% - 136px));
    transform: translateX(-50%);
    pointer-events: auto;
  }
  html:is([lang="en"], [lang="vi"]) .navigation-host--inspection .bottom-navigation--inspection {
    width: min(580px, calc(100% - 136px));
  }
}
@media (max-width: 600px), (max-height: 520px) and (pointer: coarse) {
  .bottom-navigation__link { flex-direction: column; gap: 2px; font-size: 11px; }
  .bottom-navigation__link svg { width: 19px; height: 19px; }
}
@media (prefers-reduced-motion: reduce) {
  .bottom-navigation__indicator, .bottom-navigation__link, .bottom-navigation__link svg {
    transition: none;
  }
}
</style>
