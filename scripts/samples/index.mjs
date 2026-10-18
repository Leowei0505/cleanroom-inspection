import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

export const LABEL_EVIDENCE = Object.freeze(['CONFIRMED_PASS', 'CONFIRMED_NG', 'PROXY_PASS', 'UNVERIFIED'])
export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif'])

export async function describeImage(filePath, rootPath) {
  const [buffer, info] = await Promise.all([readFile(filePath), stat(filePath)])
  const { width, height } = readDimensions(buffer)
  const sha256 = createHash('sha256').update(buffer).digest('hex')
  return {
    sampleId: sha256,
    fileName: path.basename(filePath),
    relativePath: path.relative(rootPath, filePath).split(path.sep).join('/'),
    originalPath: filePath,
    sizeBytes: info.size,
    width,
    height,
    sha256,
  }
}

export function mergeSampleIndex(previous, scanned, now = new Date().toISOString()) {
  const oldByHash = new Map((previous?.samples || []).map((sample) => [sample.sha256, sample]))
  const uniqueByHash = new Map()
  for (const item of scanned) {
    const sample = uniqueByHash.get(item.sha256)
    if (sample) sample.duplicatePaths.push(item.relativePath)
    else uniqueByHash.set(item.sha256, { ...item, duplicatePaths: [] })
  }
  const samples = [...uniqueByHash.values()].map((fresh) => {
    const old = oldByHash.get(fresh.sha256)
    return {
      ...fresh,
      equipmentCategory: fresh.equipmentCategory || null,
      labelEvidence: old?.labelEvidence || 'UNVERIFIED',
      itemLabels: old?.itemLabels || {},
      source: old?.source || { sourceName: '', sourceGroup: '', personGroup: '', captureSession: '', itemType: '' },
      trainingUseRights: old?.trainingUseRights || 'UNKNOWN',
      dataSplit: old?.dataSplit || 'UNASSIGNED',
      reviewNotes: old?.reviewNotes || '',
      ...(old?.humanReview ? { humanReview: old.humanReview } : {}),
      analysis: old?.analysis || { status: 'PENDING', reason: '尚未執行本機 Pose／ROI 分析。' },
    }
  })
  const currentHashes = new Set(uniqueByHash.keys())
  for (const old of previous?.samples || []) {
    if (!currentHashes.has(old.sha256)) samples.push({ ...old, fileStatus: 'MISSING' })
  }
  return { schemaVersion: 1, updatedAt: now, sampleCount: uniqueByHash.size, samples }
}

export function needsSampleAnalysis(sample, runtimeFingerprint) {
  return sample.fileStatus !== 'MISSING'
    && (sample.analysis?.status !== 'ANALYZED' || sample.analysis.runtimeFingerprint !== runtimeFingerprint)
}

export function readDimensions(bytes) {
  const b = Buffer.from(bytes)
  if (b.length >= 24 && b.toString('hex', 0, 8) === '89504e470d0a1a0a') {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  }
  if (b.length >= 10 && (b.toString('ascii', 0, 6) === 'GIF87a' || b.toString('ascii', 0, 6) === 'GIF89a')) {
    return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) }
  }
  if (b.length >= 26 && b.toString('ascii', 0, 2) === 'BM') {
    return { width: Math.abs(b.readInt32LE(18)), height: Math.abs(b.readInt32LE(22)) }
  }
  if (b.length >= 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = b.toString('ascii', 12, 16)
    if (chunk === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) }
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      return { width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) }
    }
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let offset = 2
    while (offset + 4 < b.length) {
      if (b[offset] !== 0xff) { offset += 1; continue }
      const marker = b[offset + 1]
      offset += 2
      if ([0xd8, 0xd9, 0x01, ...Array.from({ length: 8 }, (_, i) => 0xd0 + i)].includes(marker)) continue
      if (offset + 2 > b.length) break
      const length = b.readUInt16BE(offset)
      if (length < 2 || offset + length > b.length) break
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        return { height: b.readUInt16BE(offset + 3), width: b.readUInt16BE(offset + 5) }
      }
      offset += length
    }
  }
  return { width: null, height: null }
}
