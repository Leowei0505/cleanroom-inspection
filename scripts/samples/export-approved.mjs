import { readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const root = path.resolve(process.env.CLEANROOM_SAMPLES_DIR || path.join(os.homedir(), 'Desktop', 'cleanroom-samples'))

export function createApprovedManifest(index) {
  const samples = []
  for (const sample of index.samples || []) {
    if (sample.fileStatus === 'MISSING' || sample.trainingUseRights !== 'ALLOWED' || sample.analysis?.status !== 'ANALYZED') continue
    if (!['sourceName', 'sourceGroup', 'personGroup', 'captureSession', 'itemType'].every((key) => typeof sample.source?.[key] === 'string' && sample.source[key].trim())
      || !['TRAIN', 'VALIDATION', 'TEST'].includes(sample.dataSplit)) continue
    const itemLabels = Object.fromEntries(Object.entries(sample.itemLabels || {}).filter(([, label]) => ['CONFIRMED_PASS', 'CONFIRMED_NG'].includes(label)))
    if (!Object.keys(itemLabels).length) continue
    samples.push({
      sampleId: sample.sampleId,
      sha256: sample.sha256,
      relativePath: sample.relativePath,
      width: sample.width,
      height: sample.height,
      labelEvidence: sample.labelEvidence,
      itemLabels,
      source: sample.source,
      dataSplit: sample.dataSplit,
      reviewNotes: sample.reviewNotes,
      analysis: {
        analyzedAt: sample.analysis.analyzedAt,
        runtimeFingerprint: sample.analysis.runtimeFingerprint,
        model: sample.analysis.model,
        result: sample.analysis.result ? {
          overallStatus: sample.analysis.result.overallStatus,
          items: sample.analysis.result.items,
          regions: sample.analysis.result.regions,
        } : null,
      },
    })
  }
  return { schemaVersion: 1, exportedAt: new Date().toISOString(), sourceIndex: 'samples-index.json', photosCopied: false, samples }
}

async function main() {
  const index = JSON.parse(await readFile(path.join(root, 'samples-index.json'), 'utf8'))
  const manifest = createApprovedManifest(index)
  const output = path.join(root, 'approved-dataset-manifest.json')
  await writeFile(output, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(`已匯出 ${manifest.samples.length} 筆標籤、使用權、來源分組與切分均完整的樣本索引：${output}`)
  console.log('只產生外部路徑清單，不複製照片、不訓練模型、不更新 App 模型。')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message || String(error)); process.exitCode = 1 })
}
