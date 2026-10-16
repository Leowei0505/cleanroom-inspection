import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const projectRoot = process.cwd()
const certificateDirectory = path.join(projectRoot, '.local-ssl')
const publicDirectory = path.join(projectRoot, 'public')
const interfaces = Object.values(os.networkInterfaces()).flat().filter((entry) => entry && !entry.internal && entry.family === 'IPv4')
const privateAddresses = interfaces.filter(({ address }) => (
  (address.startsWith('192.168.') && address !== '192.168.56.1')
  || address.startsWith('10.')
  || /^172\.(1[6-9]|2\d|3[01])\./.test(address)
))
const lanAddress = privateAddresses.find(({ address }) => address.startsWith('192.168.')) ?? privateAddresses[0]

if (!lanAddress) {
  console.error('找不到電腦的 Wi-Fi / 區域網路 IPv4 位址。')
  process.exit(1)
}

mkdirSync(certificateDirectory, { recursive: true })
mkdirSync(publicDirectory, { recursive: true })

const file = (name) => path.join(certificateDirectory, name)
const caConfig = file('root-ca.ext')
const serverConfig = file('server.ext')
const caKey = file('root-ca-key.pem')
const caCert = file('root-ca.pem')
const serverKey = file('server-key.pem')
const serverCsr = file('server.csr')
const serverCert = file('server-cert.pem')
const publicRootCertificate = path.join(publicDirectory, 'dev-root-ca.cer')

writeFileSync(caConfig, [
  'basicConstraints=critical,CA:TRUE',
  'keyUsage=critical,keyCertSign,cRLSign',
  'subjectKeyIdentifier=hash',
].join('\n'))
writeFileSync(serverConfig, [
  'basicConstraints=CA:FALSE',
  'keyUsage=digitalSignature,keyEncipherment',
  'extendedKeyUsage=serverAuth',
  `subjectAltName=IP:${lanAddress.address},IP:127.0.0.1,DNS:localhost`,
].join('\n'))

function openssl(args) {
  execFileSync('openssl', args, { cwd: projectRoot, stdio: 'inherit' })
}

try {
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '3650',
    '-keyout', caKey, '-out', caCert, '-subj', '/CN=Cleanroom Inspection Local Development CA',
    '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign'])
  openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', serverKey, '-out', serverCsr,
    '-subj', '/CN=Cleanroom Inspection Dev Server'])
  openssl(['x509', '-req', '-in', serverCsr, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial',
    '-out', serverCert, '-days', '825', '-sha256', '-extfile', serverConfig])
} catch (error) {
  console.error('建立本機 HTTPS 憑證失敗。請確認已安裝 OpenSSL，且 openssl 指令可在終端機使用。')
  process.exit(error.status ?? 1)
}

execFileSync('openssl', ['x509', '-in', caCert, '-outform', 'DER', '-out', publicRootCertificate], { stdio: 'inherit' })
console.log('iPad HTTPS 開發憑證已建立。')
console.log(`電腦區域網路位址：${lanAddress.address}`)
console.log(`根憑證下載方式：先執行 npm run dev，再用 iPad 開啟 http://${lanAddress.address}:5173/dev-root-ca.cer`)
console.log('在 iPad 安裝憑證後，到「設定 > 一般 > 關於本機 > 憑證信任設定」啟用完整信任。')
console.log('之後執行 npm run dev:ipad，並以 HTTPS 網址開啟前端。')
