import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'

const PHOTO_DIRECTORY = 'inspection-photos'

export async function saveInspectionPhoto(file) {
  if (!file) return null
  if (!Capacitor.isNativePlatform()) return null

  const extension = file.type === 'image/png' ? 'png' : 'jpg'
  const path = `${PHOTO_DIRECTORY}/${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}.${extension}`
  const dataUrl = await readAsDataUrl(file)
  await Filesystem.mkdir({ path: PHOTO_DIRECTORY, directory: Directory.Data, recursive: true }).catch(() => {})
  await Filesystem.writeFile({ path, data: dataUrl.split(',')[1], directory: Directory.Data })
  return path
}

export async function deleteInspectionPhoto(path) {
  if (!path?.startsWith(`${PHOTO_DIRECTORY}/`) || path.includes('..')) return
  await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => {})
}

export async function getInspectionPhotoSource(path) {
  if (!path?.startsWith(`${PHOTO_DIRECTORY}/`)) return path
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Data })
  return Capacitor.convertFileSrc(uri)
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('無法儲存檢查照片。'))
    reader.onerror = () => reject(reader.error ?? new Error('無法儲存檢查照片。'))
    reader.readAsDataURL(file)
  })
}
