import { Capacitor, registerPlugin } from '@capacitor/core'

const RETENTION_KEY = 'cleanroom.history.retentionDays'
const GALLERY_KEY = 'cleanroom.gallery.autoSaveCapturedPhoto'
const HistoryRetention = registerPlugin('HistoryRetention')
const ALLOWED_RETENTION_DAYS = [0, 30, 90, 180]

export function getHistoryRetentionDays() {
  const value = Number(globalThis.localStorage?.getItem(RETENTION_KEY) || 0)
  return ALLOWED_RETENTION_DAYS.includes(value) ? value : 0
}

export function shouldAutoSaveCapturedPhoto() {
  return globalThis.localStorage?.getItem(GALLERY_KEY) === 'true'
}

export async function configureHistoryRetention(days) {
  const retentionDays = Number(days)
  if (!ALLOWED_RETENTION_DAYS.includes(retentionDays)) throw new Error('請選擇有效的照片保留期限。')
  globalThis.localStorage?.setItem(RETENTION_KEY, String(retentionDays))
  if (Capacitor.getPlatform() === 'android') await HistoryRetention.configure({ retentionDays })
}

export function configureGalleryAutoSave(enabled) {
  globalThis.localStorage?.setItem(GALLERY_KEY, enabled ? 'true' : 'false')
}
