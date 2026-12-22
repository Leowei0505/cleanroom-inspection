import { Capacitor } from '@capacitor/core'

// ORT's proxy worker is supported in browser builds, but the local Capacitor
// WebView can report worker-global errors while loading the packaged WASM.
export function shouldProxyWasmInference() {
  return !Capacitor.isNativePlatform()
}
