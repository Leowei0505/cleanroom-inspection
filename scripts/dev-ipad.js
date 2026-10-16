import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

const certificatePath = resolve('.local-ssl/server-cert.pem')
const keyPath = resolve('.local-ssl/server-key.pem')

if (!existsSync(certificatePath) || !existsSync(keyPath)) {
  console.error('尚未建立 iPad HTTPS 憑證。請先執行：npm run setup:ipad')
  process.exit(1)
}

const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0'], {
  stdio: 'inherit',
  env: { ...process.env, VITE_IPAD_HTTPS: '1' },
})

vite.on('exit', (code) => process.exit(code ?? 0))
