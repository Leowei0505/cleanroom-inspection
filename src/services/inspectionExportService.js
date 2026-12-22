import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import {
  createInspectionExportBasename,
  createInspectionExportJson,
  createInspectionExportReadme,
  createInspectionTimingJson,
} from './inspectionExportFormat.js'

export async function exportInspectionArchive({ records = [], readPhoto = readInspectionPhoto, download = downloadBlob } = {}) {
  const inspectionRecords = Array.isArray(records) ? records : []
  if (!inspectionRecords.length) return { status: 'empty', recordCount: 0, photoCount: 0, missingPhotoCount: 0 }

  const createdAt = new Date()
  const archiveStem = `cleanroom-inspections_${formatTimestamp(createdAt)}`
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const folder = zip.folder(archiveStem)
  let photoCount = 0
  let missingPhotoCount = 0

  for (const record of inspectionRecords) {
    const basename = createInspectionExportBasename(record)
    let photoFile = null
    try {
      const photo = await readPhoto(record.image_path)
      if (photo?.blob?.size) {
        const extension = getImageExtension(photo.blob, record.image_path)
        photoFile = `${basename}.${extension}`
        folder.file(photoFile, photo.blob, { binary: true, compression: 'STORE' })
        photoCount += 1
      } else {
        missingPhotoCount += 1
      }
    } catch (error) {
      console.warn(`匯出檢查照片失敗 (${record.inspection_code || record.id})：`, error)
      missingPhotoCount += 1
    }

    const analysis = createInspectionExportJson(record, { photoFile })
    folder.file(`${basename}.json`, `${JSON.stringify(analysis, null, 2)}\n`)
    folder.file(`${basename}.timing.json`, `${JSON.stringify(createInspectionTimingJson(record), null, 2)}\n`)
  }

  folder.file('README.txt', createInspectionExportReadme({
    recordCount: inspectionRecords.length,
    photoCount,
    missingPhotoCount,
  }))

  const filename = `${archiveStem}.zip`
  if (Capacitor.isNativePlatform()) {
    const base64 = await zip.generateAsync({
      type: 'base64',
      compression: 'DEFLATE',
      compressionOptions: { level: 1 },
      streamFiles: true,
    })
    const saved = await Filesystem.writeFile({ path: filename, data: base64, directory: Directory.Cache })
    await Share.share({
      title: '匯出檢查資料',
      text: filename,
      url: saved.uri,
      dialogTitle: '匯出檢查資料',
    })
    return { status: 'shared', filename, recordCount: inspectionRecords.length, photoCount, missingPhotoCount }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 1 },
    streamFiles: true,
  })
  download(blob, filename)
  return { status: 'downloaded', filename, recordCount: inspectionRecords.length, photoCount, missingPhotoCount }
}

export async function readInspectionPhoto(path) {
  if (typeof path !== 'string' || !path.trim()) return null

  if (path.startsWith('data:')) {
    const response = await fetch(path)
    if (!response.ok) throw new Error('無法讀取資料網址中的照片。')
    return { blob: await response.blob() }
  }

  if (Capacitor.isNativePlatform() && path.startsWith('inspection-photos/')) {
    const result = await Filesystem.readFile({ path, directory: Directory.Data })
    if (!result.data) return null
    return { blob: base64ToBlob(result.data, mimeTypeFromPath(path)) }
  }

  const response = await fetch(path)
  if (!response.ok) throw new Error(`讀取照片失敗（${response.status}）。`)
  return { blob: await response.blob() }
}

function base64ToBlob(base64, mimeType) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: mimeType })
}

function mimeTypeFromPath(path) {
  const extension = String(path).split('.').pop()?.toLowerCase()
  return extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg'
}

function getImageExtension(blob, path = '') {
  const mimeType = blob.type?.toLowerCase()
  if (mimeType === 'image/png' || /\.png(?:$|\?)/i.test(path)) return 'png'
  if (mimeType === 'image/webp' || /\.webp(?:$|\?)/i.test(path)) return 'webp'
  return 'jpg'
}

function formatTimestamp(date) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function pad(value) { return String(value).padStart(2, '0') }

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.hidden = true
  document.body.appendChild(anchor)
  try {
    anchor.click()
  } finally {
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
