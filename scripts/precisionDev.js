import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'

// Accept same-origin requests from localhost and private network addresses.
function allowedHost(host) {
  const match = /^(localhost|\d+\.\d+\.\d+\.\d+|\[::1\])(?::\d+)?$/i.exec(host || '')
  if (!match) return false
  const ip = match[1].toLowerCase()
  if (['localhost', '[::1]'].includes(ip)) return true
  if (isIP(ip) !== 4) return false
  // VPN adapters can assign addresses outside RFC 1918 ranges.
  if (Object.values(networkInterfaces()).flat().some(adapter => adapter?.address === ip)) return true
  const [a, b] = ip.split('.').map(Number)
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
}

export function precisionDev() {
  function configure(server) {
      let worker, ready, busy = false
      function start() {
        if (worker) return ready
        const child = spawn('python', ['-u', resolve('scripts/teacher-20261215/precision_worker.py')], {
          windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, PYTHONUTF8: '1' },
        })
        worker = child
        const lines = createInterface({ input: child.stdout })
        child.stdin.on('error', () => child.kill())
        child.on('error', (e) => server.config.logger.error(e.message))
        child.on('close', () => { if (worker === child) worker = null })
        function receive(timeout) {
          return new Promise((resolve, reject) => {
            function fail() { clean(); child.kill(); reject(new Error('V3 unavailable')) }
            function read(line) {
              try { const data = JSON.parse(line); clean(); resolve(data) } catch { fail() }
            }
            function clean() {
              clearTimeout(timer)
              lines.off('line', read)
              child.off('close', fail)
            }
            const timer = setTimeout(fail, timeout)
            lines.once('line', read)
            child.once('close', fail)
          })
        }
        ready = receive(60000).then(data => {
          if (!data.ready) throw new Error('V3 init failed')
          return bytes => {
            const header = Buffer.alloc(4)
            header.writeUInt32BE(bytes.length)
            const answer = receive(12000)
            child.stdin.write(Buffer.concat([header, bytes]))
            return answer
          }
        })
        return ready
      }
      server.httpServer?.once('close', () => worker?.kill())
      server.watcher?.on('change', path => {
        if (/precision_\w+\.py$/.test(path)) {
          worker?.kill()
          worker = null
        }
      })
      server.middlewares.use('/__precision', async (req, res) => {
        const send = (status, data) => {
          res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          res.end(JSON.stringify(data))
        }
        if (!allowedHost(req.headers.host)
          || req.headers['x-local-inspection'] !== 'v3'
          || (req.headers.origin && req.headers.origin !== (req.socket.encrypted ? 'https://' : 'http://') + req.headers.host))
          return send(403, { error: '請透過同一區域網路的檢測頁面使用 V3' })
        if (req.method === 'GET') {
          try { await start(); return send(200, { ready: true }) }
          catch { return send(503, { error: 'V3 載入失敗' }) }
        }
        if (req.method !== 'POST' || !/^image\/(jpeg|png|webp)$/i.test(req.headers['content-type'] || ''))
          return send(415, { error: '請使用 JPEG、PNG 或 WebP' })
        if (busy) return send(429, { error: 'V3 使用中，請稍後重試' })
        busy = true
        try {
          let size = 0
          const chunks = []
          for await (const chunk of req) {
            size += chunk.length
            if (size > 20 * 1024 * 1024) return send(413, { error: '照片超過 20 MB' })
            chunks.push(chunk)
          }
          if (!size) return send(400, { error: '空白照片' })
          const predict = await start()
          const result = await predict(Buffer.concat(chunks))
          send(result.error ? 422 : 200, result)
        } catch { send(503, { error: 'V3 服務暫時無法使用' }) }
        finally { busy = false }
      })
  }
  return { name: 'precision-local', configureServer: configure, configurePreviewServer: configure }
}
