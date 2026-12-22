export const INSPECTION_OVERLAY_MODES = Object.freeze([
  { id: 'skeleton', label: 'Pose 人體骨架' },
  { id: 'parts', label: '部位定位' },
  { id: 'ppe', label: 'PPE 融合' },
])

export const DEFAULT_INSPECTION_OVERLAY_MODE = 'skeleton'

export function getInspectionOverlayLayers(mode, showOtherPartsLines = false) {
  return {
    person: mode === 'skeleton',
    legacy: false,
    baseline: mode === 'parts' && showOtherPartsLines,
    manualTargets: mode === 'parts' && showOtherPartsLines,
    candidates: mode === 'ppe' || (mode === 'parts' && showOtherPartsLines),
    ppe: mode === 'ppe',
    fused: mode === 'ppe',
    pose: false,
    landmarkDetails: false,
    shoeAnalysis: false,
    shoeDetection: mode === 'ppe',
  }
}
