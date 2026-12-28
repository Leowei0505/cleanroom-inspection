import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import {
  createInspectionExportBasename,
  createInspectionExportJson,
  createInspectionExportReadme,
  createInspectionTimingJson,
} from './inspectionExportFormat.js'

const androidArchive = registerPlugin('InspectionArchive')

export async function exportInspectionArchive({
  records = [], recordPages = null, recordCount = records.length,
  readPhoto = readInspectionPhoto, download = downloadBlob, onProgress = () => {},
  nativeArchive = undefined, shareArchive = shareInspectionArchive, maxPartBytes = 32 * 1024 * 1024,
} = {}) {
  if (!recordCount) return { status: 'empty', recordCount: 0, photoCount: 0, missingPhotoCount: 0 }
  const pages = recordPages || arrayPages(records)
  const createdAt = new Date()
  const filename = `cleanroom-inspections_${formatTimestamp(createdAt)}.zip`
  const native = nativeArchive === undefined
    ? (Capacitor.getPlatform() === 'android' ? androidArchive : null)
    : nativeArchive
  if (native) {
    if (native === androidArchive && !Capacitor.isPluginAvailable('InspectionArchive'))
      throw new Error('Android 匯出模組尚未載入。')
    return exportAndroidArchive({ pages, recordCount, filename, native, readPhoto, shareArchive, onProgress })
  }
  return exportBufferedArchive({ pages, recordCount, filename, readPhoto, download, onProgress, maxPartBytes })
}

async function exportAndroidArchive({ pages, recordCount, filename, native, readPhoto, shareArchive, onProgress }) {
  let session
  let processed = 0
  let photoCount = 0
  let missingPhotoCount = 0
  const names = new Set()
  try {
    ;({ session } = await native.begin({ filename }))
    onProgress({ processed, total: recordCount })
    for await (const page of pages) {
      for (const record of page) {
        const basename = uniqueBasename(record, names)
        const path = record.image_path
        const localPath = typeof path === 'string' && path.startsWith('inspection-photos/') ? path : null
        let photoName = localPath ? `${basename}.${getImageExtension({}, localPath)}` : null
        let photoData
        if (!localPath) {
          try {
            const photo = await readPhoto(path)
            if (photo?.blob?.size) {
              photoName = `${basename}.${getImageExtension(photo.blob, path)}`
              photoData = await blobToBase64(photo.blob)
            }
          } catch (error) {
            console.warn('無法讀取匯出照片：', record.id, error)
            photoName = null
          }
        }
        const result = await native.append({
          session, basename, photoName, photoPath: localPath, photoData,
          analysis: JSON.stringify(createInspectionExportJson(record, { photoFile: photoName })),
          timing: `${JSON.stringify(createInspectionTimingJson(record), null, 2)}\n`,
        })
        if (result.photoIncluded) photoCount += 1
        else missingPhotoCount += 1
        processed += 1
        onProgress({ processed, total: recordCount })
      }
    }
    if (processed !== recordCount) throw new Error('匯出期間紀錄已變動，請重新匯出。')
    const saved = await native.finish({
      session,
      readme: createInspectionExportReadme({ recordCount: processed, photoCount, missingPhotoCount }),
    })
    session = null
    await shareArchive(saved.uri, filename)
    return { status: 'shared', filename, recordCount: processed, photoCount, missingPhotoCount, partCount: 1 }
  } catch (error) {
    if (session) await native.abort({ session }).catch(() => {})
    throw error
  }
}

async function exportBufferedArchive({ pages, recordCount, filename, readPhoto, download, onProgress, maxPartBytes }) {
  const archiveStem = filename.slice(0, -4)
  const { default: JSZip } = await import('jszip')
  let zip = new JSZip()
  let folder = zip.folder(archiveStem)
  let photoCount = 0
  let missingPhotoCount = 0
  let processed = 0
  let partCount = 0
  let partBytes = 0
  let partRecords = 0
  const names = new Set()
  onProgress({ processed, total: recordCount })
  async function flush(final = false) {
    if (!partRecords) return
    folder.file('README.txt', createInspectionExportReadme({
      recordCount: partRecords, photoCount: partPhotoCount, missingPhotoCount: partRecords - partPhotoCount,
    }))
    const blob = await zip.generateAsync({
      type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE',
      compressionOptions: { level: 1 }, streamFiles: true,
    })
    partCount += 1
    const partFilename = final && partCount === 1 ? filename : `${archiveStem}_part${String(partCount).padStart(3, '0')}.zip`
    if (Capacitor.isNativePlatform()) {
      const saved = await Filesystem.writeFile({ path: partFilename, data: await blobToBase64(blob), directory: Directory.Cache })
      await shareArchive(saved.uri, partFilename)
    } else await download(blob, partFilename)
    zip = new JSZip()
    folder = zip.folder(archiveStem)
    partBytes = 0
    partRecords = 0
    partPhotoCount = 0
  }
  let partPhotoCount = 0
  for await (const page of pages) for (const record of page) {
    const basename = uniqueBasename(record, names)
    let photoFile = null
    let photoBlob = null
    try {
      const photo = await readPhoto(record.image_path)
      if (photo?.blob?.size) {
        photoBlob = photo.blob
        photoFile = `${basename}.${getImageExtension(photo.blob, record.image_path)}`
      }
    } catch (error) {
      console.warn(`匯出檢查照片失敗 (${record.inspection_code || record.id})：`, error)
    }
    const analysis = createInspectionExportJson(record, { photoFile })
    const analysisText = `${JSON.stringify(analysis, null, 2)}\n`
    const timingText = `${JSON.stringify(createInspectionTimingJson(record), null, 2)}\n`
    const size = (photoBlob?.size || 0) + new Blob([analysisText, timingText]).size
    if (partRecords && (partBytes + size > maxPartBytes || partRecords >= 100)) await flush()
    if (photoBlob) {
      folder.file(photoFile, photoBlob, { binary: true, compression: 'STORE' })
      photoCount += 1
      partPhotoCount += 1
    } else missingPhotoCount += 1
    folder.file(`${basename}.json`, analysisText)
    folder.file(`${basename}.timing.json`, timingText)
    partBytes += size
    partRecords += 1
    processed += 1
    onProgress({ processed, total: recordCount })
  }
  if (processed !== recordCount) throw new Error('匯出期間紀錄已變動，請重新匯出。')
  await flush(true)
  return { status: Capacitor.isNativePlatform() ? 'shared' : 'downloaded', filename, recordCount: processed, photoCount, missingPhotoCount, partCount }
}

async function* arrayPages(records) {
  for (let offset = 0; offset < records.length; offset += 24) yield records.slice(offset, offset + 24)
}

function uniqueBasename(record, names) {
  const base = createInspectionExportBasename(record).slice(0, 225)
  let name = base
  for (let suffix = 2; names.has(name); suffix += 1) {
    name = `${base}_${suffix}`
  }
  names.add(name)
  return name
}

async function shareInspectionArchive(uri, filename) {
  await Share.share({
    title: '匯出檢查資料', text: filename, url: uri, dialogTitle: '匯出檢查資料',
  })
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 16384)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384))
  return btoa(binary)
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
