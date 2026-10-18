import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(projectRoot, 'evaluation-data/hand/android-validation')
const target = resolve(projectRoot, 'public/dev-evaluation')
if (!target.startsWith(`${projectRoot}${sep}`)) throw new Error(`Refusing unsafe target: ${target}`)
if (!existsSync(source)) throw new Error(`Validation source assets are missing: ${source}`)
rmSync(target, { recursive: true, force: true })
mkdirSync(resolve(projectRoot, 'public'), { recursive: true })
cpSync(source, target, { recursive: true })
console.log('Prepared hand validation assets in public/dev-evaluation.')
