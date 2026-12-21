<template>
  <nav class="bottom-navigation" :class="{ 'bottom-navigation--inspection': route.name === 'inspection' }" :aria-label="$tr(&quot;底部導覽&quot;)" :style="{ '--active-index': activeIndex }">
    <span v-if="activeIndex >= 0" class="bottom-navigation__indicator" aria-hidden="true"></span>
    <RouterLink v-for="link in links" :key="link.to" :to="link.to"
      class="bottom-navigation__link" :class="{ 'bottom-navigation__link--active': isActive(link.to) }">
      <span class="rotating-icon"><CameraIcon :name="link.icon" /></span>
      <RotatingLabel :text="link.label" />
    </RouterLink>
  </nav>
</template>

<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import CameraIcon from '../inspection/CameraIcon.vue'
import RotatingLabel from './RotatingLabel.vue'

const route = useRoute()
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
  border: 1px solid #393939;
  border-radius: 32px;
  background: #222;
  isolation: isolate;
  touch-action: manipulation;
}
.bottom-navigation__indicator {
  position: absolute;
  z-index: -1;
  top: 4px;
  bottom: 4px;
  left: 4px;
  width: calc((100% - 10px) / 3);
  border-radius: 26px;
  background: #39352a;
  transform: translateX(calc(var(--active-index) * 100%));
  transition: transform 240ms cubic-bezier(.22, 1, .36, 1);
  pointer-events: none;
}
.bottom-navigation__link {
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
@media (max-width: 600px), (max-height: 520px) and (pointer: coarse) {
  .bottom-navigation__link { flex-direction: column; gap: 2px; font-size: 11px; }
  .bottom-navigation__link svg { width: 19px; height: 19px; }
}
@media (orientation: landscape) and (pointer: coarse) {
  .bottom-navigation:not(.bottom-navigation--inspection) {
    left: calc(100vw - 38px - env(safe-area-inset-right, 0px));
    top: 50%;
    bottom: auto;
    width: min(340px, calc(100dvh - 40px));
    transform: translate(-50%, -50%) rotate(-90deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .bottom-navigation__indicator, .bottom-navigation__link, .bottom-navigation__link svg {
    transition: none;
  }
}
</style>
