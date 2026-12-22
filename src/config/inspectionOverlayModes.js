export const INSPECTION_OVERLAY_MODES = Object.freeze([
  { id: 'parts', label: '判定框' },
  { id: 'skeleton', label: '骨架' },
  { id: 'ppe', label: '比較' },
])

export const DEFAULT_INSPECTION_OVERLAY_MODE = 'parts'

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
