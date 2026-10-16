import { Capacitor } from '@capacitor/core'

const CLEANROOM_ALBUM_NAME = 'Cleanroom Inspection'

export async function savePhotoToNativeGallery(file) {
  if (!file) throw new Error('找不到要儲存的拍攝照片。')
  if (!Capacitor.isNativePlatform()) throw new Error('目前不是原生 App，請使用分享面板存入相簿。')

  const { Media } = await import('@capacitor-community/media')
  const path = await fileToDataUrl(file)
  const options = { path }

  if (Capacitor.getPlatform() === 'android') {
    options.albumIdentifier = await getOrCreateAndroidAlbumIdentifier(Media)
    options.fileName = file.name.replace(/\.[^.]+$/, '') || `inspection-${Date.now()}`
  }

  await Media.savePhoto(options)
}

export async function sharePhotoToGallery(file) {
  if (!file) throw new Error('找不到要分享的拍攝照片。')

  if (typeof navigator.share === 'function'
      && (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] }))) {
    await navigator.share({
      files: [file],
      title: '無塵衣穿戴檢查照片',
    })
    return 'shared'
  }

  const objectUrl = URL.createObjectURL(file)
  const downloadLink = document.createElement('a')
  downloadLink.href = objectUrl
  downloadLink.download = file.name || `inspection-${Date.now()}.jpg`
  downloadLink.style.display = 'none'
  document.body.append(downloadLink)
  downloadLink.click()
  downloadLink.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000)
  return 'downloaded'
}

async function getOrCreateAndroidAlbumIdentifier(Media) {
  let { albums } = await Media.getAlbums()
  let album = albums.find(({ name }) => name === CLEANROOM_ALBUM_NAME)

  if (!album) {
    await Media.createAlbum({ name: CLEANROOM_ALBUM_NAME })
    ;({ albums } = await Media.getAlbums())
    album = albums.find(({ name }) => name === CLEANROOM_ALBUM_NAME)
  }

  if (!album?.identifier) throw new Error('無法建立照片相簿，請確認相簿權限後再試一次。')
  return album.identifier
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('無法讀取拍攝照片。'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('無法讀取拍攝照片。'))
    reader.readAsDataURL(file)
  })
}
