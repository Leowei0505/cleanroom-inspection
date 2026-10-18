import { existsSync, rmSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
for (const relativeTarget of ['public/dev-evaluation', 'dist/dev-evaluation']) {
  const target = resolve(projectRoot, relativeTarget)
  if (!target.startsWith(`${projectRoot}${sep}`)) throw new Error(`Refusing unsafe target: ${target}`)
  if (existsSync(target)) {
    rmSync(target, { recursive: true, force: true })
    console.log(`Removed validation assets from ${relativeTarget}.`)
  }
}
