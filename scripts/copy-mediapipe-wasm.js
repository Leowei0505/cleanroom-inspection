import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceDirectory = resolve(projectRoot, 'node_modules/@mediapipe/tasks-vision/wasm')
const targetDirectory = resolve(projectRoot, 'public/mediapipe/wasm')
const runtimeFiles = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_nosimd_internal.js',
  'vision_wasm_nosimd_internal.wasm',
]

mkdirSync(targetDirectory, { recursive: true })
for (const file of runtimeFiles) {
  copyFileSync(resolve(sourceDirectory, file), resolve(targetDirectory, file))
}
console.log('Copied MediaPipe Vision WASM runtime to public/mediapipe/wasm')
