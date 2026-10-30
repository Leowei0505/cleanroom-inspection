import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const EQUIPMENT_FOLDERS = Object.freeze({ clothes: 'clothes', gloves: 'Gloves', hat: 'hat', mask: 'mask', shoes: 'shoes' })
const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif'])

function containsPhotos(directory) {
  return readdirSync(directory, { withFileTypes: true }).some((entry) => {
    if (entry.name.startsWith('.')) return false
    const target = path.join(directory, entry.name)
    return entry.isDirectory() ? containsPhotos(target) : entry.isFile() && imageExtensions.has(path.extname(entry.name).toLowerCase())
  })
}

export function getSamplesLocation() {
  if (process.env.CLEANROOM_SAMPLES_DIR) return { root: path.resolve(process.env.CLEANROOM_SAMPLES_DIR) }
  const desktop = path.join(os.homedir(), 'Desktop')
  const legacy = path.join(desktop, 'cleanroom-samples')
  if (existsSync(legacy) && containsPhotos(legacy)) return { root: legacy }
  if (Object.values(EQUIPMENT_FOLDERS).every((name) => existsSync(path.join(desktop, name)))) {
    return { root: desktop, includeDirectories: Object.values(EQUIPMENT_FOLDERS) }
  }
  return { root: legacy }
}

export function getEquipmentCategory(relativePath) {
  const folder = relativePath.split(/[\\/]/, 1)[0]
  return Object.entries(EQUIPMENT_FOLDERS).find(([, directory]) => directory.toLowerCase() === folder.toLowerCase())?.[0] || null
}
