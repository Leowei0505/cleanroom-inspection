import { ref, shallowRef } from 'vue'

export const settingsPanelOpen = ref(false)
export const pendingInspectionPhoto = shallowRef(null)

export function openSettingsPanel() {
  settingsPanelOpen.value = true
}
