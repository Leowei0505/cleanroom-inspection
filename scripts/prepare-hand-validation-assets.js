import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const archiveRoot = resolve(process.env.CLEANROOM_ARCHIVE_DIR || `${process.env.USERPROFILE}/Desktop/cleanroom-archive/phase5-evidence`)
const archiveIndexPath = resolve(archiveRoot, 'file-index.json')
const target = resolve(projectRoot, 'public/dev-evaluation')
if (!target.startsWith(`${projectRoot}${sep}`)) throw new Error(`Refusing unsafe target: ${target}`)
if (!existsSync(archiveIndexPath)) {
  console.warn(`Optional archived validation index not found; skipping: ${archiveIndexPath}`)
  process.exit(0)
}
const entries = new Map(JSON.parse(readFileSync(archiveIndexPath, 'utf8').replace(/^\uFEFF/, '')).entries.map((entry) => [entry.originalPath.replaceAll('\\', '/'), entry]))
function archivedFile(relativePath) {
  const entry = entries.get(relativePath)
  if (!entry) throw new Error(`Missing archived file index entry: ${relativePath}`)
  if (entry.archivePath) return resolve(archiveRoot, entry.archivePath)
  if (entry.duplicateOf?.startsWith('archive:')) return resolve(archiveRoot, entry.duplicateOf.slice('archive:'.length))
  if (entry.duplicateOf?.startsWith('retained-project:')) return resolve(projectRoot, entry.duplicateOf.slice('retained-project:'.length))
  throw new Error(`Unresolved archived file entry: ${relativePath}`)
}
rmSync(target, { recursive: true, force: true })
const frameNames = ['metadata.json', 'vendor360_024_05.602s.jpg', 'vendor360_028_06.536s.jpg', 'vendor360_032_07.469s.jpg']
for (const name of frameNames) {
  const source = archivedFile(`evaluation-data/hand/android-validation/vendor_pass_360_frames/${name}`)
  const destination = resolve(target, 'vendor_pass_360_frames', name)
  mkdirSync(dirname(destination), { recursive: true })
  copyFileSync(source, destination)
}
copyFileSync(archivedFile('evaluation-data/hand/ng_no_ppe.jpg'), resolve(target, 'ng_no_ppe.jpg'))
console.log('Prepared hand validation assets in public/dev-evaluation.')
