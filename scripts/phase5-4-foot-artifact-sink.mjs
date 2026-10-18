import { createServer } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

const root = process.cwd()
const archiveRoot = resolve(process.env.CLEANROOM_ARCHIVE_DIR || `${process.env.USERPROFILE}/Desktop/cleanroom-archive/phase5-evidence`)
const output = resolve(archiveRoot, 'evaluation-data/hand/phase5-4-foot-analysis.json')
if (!output.startsWith(`${archiveRoot}${sep}`)) throw new Error('Unsafe output path')
const server = createServer(async (request, response) => {
  response.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:5173')
  response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (request.method === 'OPTIONS') { response.writeHead(204).end(); return }
  if (request.method !== 'POST' || request.url !== '/phase5-4-result') { response.writeHead(404).end(); return }
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const report = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  await mkdir(resolve(archiveRoot, 'evaluation-data/hand'), { recursive: true })
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  response.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ saved: output }), () => server.close())
})
server.listen(4174, '127.0.0.1')
console.log(`Foot research artifact sink listening on http://127.0.0.1:4174; output ${output}`)
