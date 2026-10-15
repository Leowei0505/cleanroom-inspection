import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(projectRoot, 'node_modules/sql.js/dist/sql-wasm.wasm')
const targetDirectory = resolve(projectRoot, 'public/assets')
const target = resolve(targetDirectory, 'sql-wasm.wasm')

mkdirSync(targetDirectory, { recursive: true })
copyFileSync(source, target)
console.log('Copied sql-wasm.wasm to public/assets')
