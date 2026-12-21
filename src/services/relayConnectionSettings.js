const STORAGE_KEY = 'cleanroom.relay.connection.v1'

const DEFAULT_SETTINGS = Object.freeze({
  mode: 'lan',
  ipAddress: '',
  port: '',
})

function storage() {
  try {
    return globalThis.localStorage
  } catch {
    return null
  }
}

export function getRelayConnectionSettings() {
  try {
    const raw = storage()?.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const saved = JSON.parse(raw)
    return {
      mode: saved?.mode === 'bluetooth' ? 'bluetooth' : 'lan',
      ipAddress: typeof saved?.ipAddress === 'string' ? saved.ipAddress : '',
      port: typeof saved?.port === 'string' || typeof saved?.port === 'number' ? String(saved.port) : '',
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function validateRelayConnectionSettings(settings) {
  if (settings?.mode !== 'lan') return ''

  const ipAddress = String(settings.ipAddress || '').trim()
  const port = String(settings.port || '').trim()
  if (!ipAddress && !port) return ''
  if (!ipAddress || !port) return '請同時填寫 IP 位址與 PORT。'

  const octets = ipAddress.split('.')
  const validIp = octets.length === 4 && octets.every((part) => /^\d{1,3}$/u.test(part) && Number(part) <= 255)
  if (!validIp) return 'IP 位址格式不正確，請輸入 IPv4 位址。'

  if (!/^\d{1,5}$/u.test(port) || Number(port) < 1 || Number(port) > 65535) {
    return 'PORT 必須是 1 至 65535 的整數。'
  }
  return ''
}

export function saveRelayConnectionSettings(settings) {
  const error = validateRelayConnectionSettings(settings)
  if (error) return { ok: false, error }

  const nextSettings = {
    mode: settings?.mode === 'bluetooth' ? 'bluetooth' : 'lan',
    ipAddress: String(settings?.ipAddress || '').trim(),
    port: String(settings?.port || '').trim(),
  }

  try {
    const target = storage()
    if (!target) throw new Error('storage-unavailable')
    target.setItem(STORAGE_KEY, JSON.stringify(nextSettings))
    return { ok: true, settings: nextSettings }
  } catch {
    return { ok: false, error: '無法儲存連線設定，請檢查裝置儲存空間後再試。' }
  }
}
