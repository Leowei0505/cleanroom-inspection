import { cp, mkdir, rm } from 'node:fs/promises'
import { resolve, relative, sep } from 'node:path'

const root = process.cwd()
const source = resolve(root, 'dist')
const target = resolve(root, '.pages-preview')
const excluded = new Set(['reference', 'test-images', 'dev-evaluation'])

// Only the built app is published. Keep sample photos out of the public site.
await rm(target, { recursive: true, force: true })
await mkdir(target, { recursive: true })
await cp(source, target, {
  recursive: true,
  filter: path => !excluded.has(relative(source, path).split(sep)[0]),
})
