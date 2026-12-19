import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ipadHttpsEnabled = process.env.VITE_IPAD_HTTPS === '1'
const httpsOptions = ipadHttpsEnabled
  ? {
      key: readFileSync(resolve('.local-ssl/server-key.pem')),
      cert: readFileSync(resolve('.local-ssl/server-cert.pem')),
    }
  : undefined

export default defineConfig({
  base: process.env.PAGES_BASE || '/',
  plugins: [vue()],
  resolve: {
    conditions: ['onnxruntime-web-use-extern-wasm'],
  },
  server: {
    host: '0.0.0.0',
    https: httpsOptions,
  },
  optimizeDeps: {
    exclude: ['jeep-sqlite'],
  },
  build: {
    emptyOutDir: false,
  },
})
