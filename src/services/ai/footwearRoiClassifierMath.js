export const FOOTWEAR_ROI_PASS_THRESHOLD = 0.99
export const FOOTWEAR_ROI_NG_THRESHOLD = 0.99

export function decideFootwearRoi(passProbability, pixelBounds) {
  if (!Number.isFinite(passProbability) || passProbability < 0 || passProbability > 1
    || pixelBounds?.width < 24 || pixelBounds?.height < 40) return 'NG'
  if (passProbability >= FOOTWEAR_ROI_PASS_THRESHOLD) return 'PASS'
  return 'NG'
}
