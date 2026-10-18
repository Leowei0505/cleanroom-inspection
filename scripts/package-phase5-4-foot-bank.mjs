import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const archiveRoot = resolve(process.env.CLEANROOM_ARCHIVE_DIR || `${process.env.USERPROFILE}/Desktop/cleanroom-archive/phase5-evidence`)
const report = JSON.parse(await readFile(resolve(archiveRoot, 'evaluation-data/hand/phase5-4-foot-analysis.json'), 'utf8'))
const result = report.footPatchBank
if (!result?.referenceSet?.original) throw new Error('Foot Patch Bank analysis is incomplete.')
const referenceSet = result.referenceSet.original
for (const id of ['leftFoot', 'rightFoot']) {
  const bank = referenceSet[id]
  if (bank?.roi_type !== id || bank.patch_count !== bank.sources.length * 49 || bank.sources.length < 3) {
    throw new Error(`${id} PASS patch bank is incomplete.`)
  }
}
const manifest = {
  schema_version: 1,
  reference_set: 'front',
  created_at: report.generatedAt,
  status: 'uncalibrated_demo_diagnostic_only',
  model_version: 'torchvision-mobilenet_v3_small-imagenet1k_v1-features-onnx-v1',
  feature_layer: 'features.6',
  preprocessing_version: 'rgb-letterbox-224-imagenet-normalize-v1',
  patch_version: 'mobilenetv3-small-features6-pool2x2-l2-v1',
  feature_map: { height: 14, width: 14, channels: 40 },
  pooling: { method: 'average', kernel: [2, 2], stride: 2, output_grid: [7, 7], l2_normalized: true },
  feature_dimension: 40,
  patches_per_roi_source: 49,
  max_patches_per_foot: 256,
  preprocessing_note: 'References are generated from the existing full Dynamic Foot ROI using the same cropRoiImage and MobileNet letterbox/RGB/ImageNet preprocessing as live inspection.',
  label_note: 'All sources are vendor-confirmed PASS front photo/video. Video frames are correlated and are not independent validation samples.',
  referenceSet: { front: referenceSet },
  source_manifest: 'vendor_pass_front.multiref.json',
  evaluation_report: 'cleanroom-archive/phase5-evidence/evaluation-data/hand/phase5-4-foot-analysis.json',
}
const output = new URL('../public/reference/vendor_pass_foot.patchbank.json', import.meta.url)
await writeFile(output, `${JSON.stringify(manifest)}\n`, 'utf8')
console.log(`Wrote ${output.pathname}`)
