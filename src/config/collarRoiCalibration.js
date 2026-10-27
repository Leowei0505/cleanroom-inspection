// Geometry fitted to the user's two purple collar targets; style selection is experimental only.
export const COLLAR_ROI_CALIBRATION_VERSION = 'user-collar-targets-v1'
export const COLLAR_ROI_STYLES = Object.freeze({
  separate: Object.freeze({ label: '非一體式（圖一）', centerOffsetScale: 0.009, widthScale: 0.632, noseToShoulderRatio: 0.55, heightScale: 0.29 }),
  integrated: Object.freeze({ label: '一體式（圖二）', centerOffsetScale: -0.034, widthScale: 0.552, noseToShoulderRatio: 0.459, heightScale: 0.26 }),
})
export const DEFAULT_COLLAR_ROI_STYLE = 'separate'
