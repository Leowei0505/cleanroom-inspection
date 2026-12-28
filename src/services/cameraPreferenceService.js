const CAPTURE_DELAY_KEY = 'cleanroom.camera.captureDelay'
const CAPTURE_DELAY_OPTIONS = Object.freeze([0, 3, 5, 10])
const QUICK_CAPTURE_DELAYS = Object.freeze([3, 5, 10])

export function normalizeCaptureDelay(value) {
  const seconds = Number(value)
  return CAPTURE_DELAY_OPTIONS.includes(seconds) ? seconds : 0
}

export function readCaptureDelayPreference(storage = resolveStorage()) {
  try {
    return storage ? normalizeCaptureDelay(storage.getItem(CAPTURE_DELAY_KEY)) : 0
  } catch {
    return 0
  }
}

export function writeCaptureDelayPreference(value, storage = resolveStorage()) {
  if (!storage) return false
  try {
    storage.setItem(CAPTURE_DELAY_KEY, String(normalizeCaptureDelay(value)))
    return true
  } catch {
    return false
  }
}

export function nextCaptureDelay(value) {
  const current = normalizeCaptureDelay(value)
  const index = QUICK_CAPTURE_DELAYS.indexOf(current)
  return QUICK_CAPTURE_DELAYS[(index + 1) % QUICK_CAPTURE_DELAYS.length]
}

export { CAPTURE_DELAY_OPTIONS }

function resolveStorage() {
  try {
    return globalThis.localStorage || null
  } catch {
    return null
  }
}
