import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describeImage, IMAGE_EXTENSIONS, mergeSampleIndex } from './index.mjs'
import { EQUIPMENT_FOLDERS, getEquipmentCategory, getSamplesLocation } from './location.mjs'

const location = getSamplesLocation()
const root = location.root

async function walk(directory, scanRoot, includeDirectories) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory() && (!includeDirectories || directory !== scanRoot || includeDirectories.includes(entry.name))) files.push(...await walk(absolutePath, scanRoot, includeDirectories))
    else if (entry.isFile() && (!includeDirectories || directory !== scanRoot) && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) files.push(absolutePath)
  }
  return files
}

export async function scanSamples(samplesDirectory = root, includeDirectories = samplesDirectory === root ? location.includeDirectories : undefined) {
  await mkdir(samplesDirectory, { recursive: true })
  const files = await walk(samplesDirectory, samplesDirectory, includeDirectories)
  const described = []
  const failures = []
  for (const file of files) {
    try {
      described.push(await describeImage(file, samplesDirectory))
    } catch (error) {
      failures.push({ path: path.relative(samplesDirectory, file).split(path.sep).join('/'), reason: error.message })
    }
  }

  const targetIndex = path.join(samplesDirectory, 'samples-index.json')
  let previous = null
  try {
    previous = JSON.parse(await readFile(targetIndex, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`既有樣本索引無法解析，未覆寫：${error.message}`)
  }
  const index = mergeSampleIndex(previous, described)
  for (const sample of index.samples) sample.equipmentCategory = getEquipmentCategory(sample.relativePath)
  index.scanFailures = failures
  await writeFile(targetIndex, `${JSON.stringify(index, null, 2)}\n`, 'utf8')
  const duplicates = index.samples.reduce((total, sample) => total + (sample.duplicatePaths?.length || 0), 0)
  const categories = Object.fromEntries(Object.keys(EQUIPMENT_FOLDERS).map((category) => [category, described.filter((sample) => getEquipmentCategory(sample.relativePath) === category).length]))
  return { indexPath: targetIndex, samples: described.length, unique: index.sampleCount, duplicates, failures: failures.length, categories }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = await scanSamples()
    console.log(`樣本索引已更新：${result.indexPath}`)
    console.log(`掃描 ${result.samples} 張、唯一樣本 ${result.unique} 張、重複 ${result.duplicates} 個、讀取失敗 ${result.failures} 個。`)
    console.log('新樣本標籤預設為 UNVERIFIED；掃描不會自行產生 PASS／NG 標籤。')
    console.log('批次 AI 分析：npm run samples:analyze；人工審核頁：/scripts/samples/review.html')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
