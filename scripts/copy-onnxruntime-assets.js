import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const runtimeModule = 'ort-wasm-simd-threaded.mjs'
const runtimeWasm = 'ort-wasm-simd-threaded.wasm'

const sourceDirectory = resolve(projectRoot, 'node_modules/onnxruntime-web/dist')
const moduleDestination = resolve(projectRoot, 'src/assets/onnxruntime', runtimeModule)
const wasmDestination = resolve(projectRoot, 'public/onnxruntime', runtimeWasm)
await mkdir(dirname(moduleDestination), { recursive: true })
await mkdir(dirname(wasmDestination), { recursive: true })
await copyFile(resolve(sourceDirectory, runtimeModule), moduleDestination)
await copyFile(resolve(sourceDirectory, runtimeWasm), wasmDestination)
console.info('Copied local ONNX Runtime Web SIMD WASM asset.')
