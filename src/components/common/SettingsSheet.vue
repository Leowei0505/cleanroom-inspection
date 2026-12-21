<template>
  <dialog ref="dialog" class="settings-sheet" tabindex="0" :aria-label="$tr('系統設定')" @close="settingsPanelOpen = false" @click="onBackdropClick">
    <div class="settings-sheet__inner">
      <header class="settings-sheet__header">
        <h2>{{ $tr('系統設定') }}</h2>
        <button type="button" class="settings-sheet__close" :aria-label="$tr('關閉設定')" @click="settingsPanelOpen = false">×</button>
      </header>
      <SettingsView v-if="settingsPanelOpen" embedded />
    </div>
  </dialog>
</template>

<script setup>
import { nextTick, ref, watch } from 'vue'
import SettingsView from '../../views/SettingsView.vue'
import { settingsPanelOpen } from '../../services/settingsPanel.js'

const dialog = ref(null)
watch(settingsPanelOpen, async (open) => {
  await nextTick()
  if (open && !dialog.value?.open) dialog.value?.showModal()
  if (!open && dialog.value?.open) dialog.value.close()
}, { immediate: true })

function onBackdropClick(event) {
  if (event.target === dialog.value) settingsPanelOpen.value = false
}
</script>

<style>
.settings-sheet {
  width: min(620px, calc(100% - 32px));
  max-height: min(820px, calc(100dvh - 48px));
  margin: auto;
  padding: 0;
  border: 1px solid var(--border-ui);
  border-radius: 22px;
  background: var(--panel-bg);
  color: var(--text-ui);
  overflow: auto;
  scrollbar-width: none;
  overscroll-behavior: contain;
}
.settings-sheet::-webkit-scrollbar { display: none; }
.settings-sheet::backdrop { background: rgba(0, 0, 0, .58); }
.settings-sheet__inner { padding: 22px; }
.settings-sheet__header { position: sticky; top: -22px; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; padding: 8px 0; background: var(--panel-bg); }
.settings-sheet__header h2 { margin: 0; font-size: 24px; }
.settings-sheet__close { width: 44px; height: 44px; border: 1px solid var(--border-ui); border-radius: 14px; background: var(--raised-bg); color: var(--text-ui); font-size: 26px; }
.settings-sheet .settings-card { margin: 0 0 10px; padding: 16px; flex-wrap: wrap; border-radius: 15px; }
.settings-sheet .settings-card:last-child { margin-bottom: 0; }
.settings-sheet .settings-icon { display: none; }
.settings-sheet .settings-retention__content, .settings-sheet .settings-diagnostics__copy, .settings-sheet .settings-developer__heading { flex: 1 1 100%; }
.settings-sheet .settings-developer__summary { cursor: pointer; }
.settings-sheet .settings-card h2 { font-size: 18px; }
@media (max-width: 600px) {
  .settings-sheet { width: 100%; max-width: none; max-height: calc(100dvh - 24px); margin: auto 0 0; border-radius: 22px 22px 0 0; }
  .settings-sheet__inner { padding: 18px 16px calc(18px + env(safe-area-inset-bottom, 0px)); }
  .settings-sheet .settings-control { flex-wrap: wrap; }
}
</style>
