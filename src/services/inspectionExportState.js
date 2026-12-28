import { reactive } from 'vue'

// The settings sheet may be closed while a large export is running.
export const inspectionExportState = reactive({
  isExporting: false,
  exportState: '',
  exportSummary: null,
  exportProgress: { processed: 0, total: 0 },
})
