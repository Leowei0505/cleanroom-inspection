import { chromium } from 'playwright-core'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const desktop = path.join(process.env.USERPROFILE || 'C:/Users/user', 'Desktop')
const sourceDirectory = process.env.ROI_SOURCE_DIRECTORY || path.join(desktop, '2026-12-15', '2026-12-15 服裝儀容原始檔案')
const modelPath = process.env.ROI7_MODEL_PATH || path.join(desktop, 'cleanroom-training', 'roi7-personcrop-v3', 'roi7-yolo11n-personcrop-v3.onnx')
const modelVersion = process.env.ROI_MODEL_VERSION || 'roi7-yolo11n-cap-reinforced-v2'
const outputRoot = process.env.ROI_EXPORT_DIRECTORY
  || path.join(desktop, '本次Pose+ROI補強後重跑結果')
const mode = (process.env.ROI_EXPORT_MODE || 'seven').toLowerCase()
const requestedPhotos = (process.env.ROI_EXPORT_PHOTOS || '').split(',').map((name) => name.trim()).filter(Boolean)
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const serverUrl = process.env.ROI_EXPORT_SERVER_URL || 'http://127.0.0.1:5173/'
const confidenceThreshold = 0.25
const classes = ['cap', 'mask', 'coverall', 'hand_right', 'hand_left', 'shoe_right', 'shoe_left']
const labels = ['頭套', '口罩', '無塵衣', '右手套', '左手套', '右鞋套', '左鞋套']
const colors = ['#c4418e', '#1494a6', '#cc9a24', '#2870b8', '#386fc4', '#23865b', '#2d9b6b']
const sevenPhotos = [
  '20261202-134116.jpg',
  '20261202-163038.jpg',
  '20261203-000048.jpg',
  '20261203-000141.jpg',
  '20261203-012720.jpg',
  '20261203-083654.jpg',
  '20261203-083705.jpg',
]

if (!['seven', 'all', 'focus'].includes(mode)) throw new Error(`ROI_EXPORT_MODE must be seven, all, or focus, got ${mode}`)
if (mode === 'focus' && !requestedPhotos.length) throw new Error('ROI_EXPORT_PHOTOS is required in focus mode.')
const photoNames = mode === 'all'
  ? (await readdir(sourceDirectory)).filter((name) => /\.jpe?g$/i.test(name)).sort((a, b) => a.localeCompare(b, 'en'))
  : requestedPhotos.length ? requestedPhotos : sevenPhotos
if (mode === 'all' && photoNames.length !== 136) {
  throw new Error(`Expected 136 source photos for the full replay, found ${photoNames.length} in ${sourceDirectory}`)
}
await mkdir(outputRoot, { recursive: true })
const runDirectoryName = mode === 'all' ? '02_全照片重跑' : mode === 'focus' ? '01_手腳Pose補框驗證' : '01_七張驗證'
const runDirectory = path.join(outputRoot, runDirectoryName)
try {
  await mkdir(runDirectory, { recursive: false })
} catch (error) {
  if (error.code !== 'EEXIST' || await directoryContainsFiles(runDirectory)) throw error
}
const completeDirectory = path.join(runDirectory, '01_七框齊全_含推算')
const missingDirectory = path.join(runDirectory, '02_仍有缺框或Pose失敗')
const originalDirectory = path.join(runDirectory, '03_原始照片')
await Promise.all([
  mkdir(completeDirectory, { recursive: true }),
  mkdir(missingDirectory, { recursive: true }),
  mkdir(originalDirectory, { recursive: true }),
])

const model = await readFile(modelPath)
const modelSha256 = createHash('sha256').update(model).digest('hex')
const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ['--disable-gpu'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 })
page.setDefaultTimeout(90000)
page.on('pageerror', (error) => console.error('BROWSER_PAGE_ERROR', error.message))
await page.goto(serverUrl, { waitUntil: 'domcontentloaded' })
await page.evaluate(() => {
  for (const [id, accept] of [['roi7-photo-input', 'image/*'], ['roi7-model-input', '.onnx,application/octet-stream']]) {
    const input = document.createElement('input')
    input.id = id
    input.type = 'file'
    input.accept = accept
    document.body.append(input)
  }
})
await page.locator('#roi7-model-input').setInputFiles({
  name: path.basename(modelPath), mimeType: 'application/octet-stream', buffer: model,
})

const records = []
try {
  for (let index = 0; index < photoNames.length; index += 1) {
    const photoName = photoNames[index]
    const sourcePath = path.join(sourceDirectory, photoName)
    const sourceBuffer = await readFile(sourcePath)
    await writeFile(path.join(originalDirectory, photoName), sourceBuffer)
    await page.locator('#roi7-photo-input').setInputFiles({ name: photoName, mimeType: 'image/jpeg', buffer: sourceBuffer })

    const result = await page.evaluate(async ({ modelSha256, modelVersion, classes, labels, colors, confidenceThreshold }) => {
      window.__roi7ReplayApi ||= await Promise.all([
        import('/src/services/ai/personDetectionService.js'),
        import('/src/services/ai/poseService.js'),
        import('/src/services/ai/roiService.js'),
        import('/src/services/ai/roi7LocalizationService.js'),
      ]).then(([people, pose, roi, roi7]) => ({ people, pose, roi, roi7 }))
      const { people, pose, roi, roi7 } = window.__roi7ReplayApi
      const photoFile = document.querySelector('#roi7-photo-input')?.files?.[0]
      const modelFile = document.querySelector('#roi7-model-input')?.files?.[0]
      if (!photoFile || !modelFile) throw new Error('照片或 ROI7 模型尚未載入。')
      window.__roi7ReplayModelUrl ||= URL.createObjectURL(modelFile)
      const photoUrl = URL.createObjectURL(photoFile)
      const image = new Image()
      image.decoding = 'async'
      image.src = photoUrl
      await image.decode()

      const personResult = await people.detectPeople(image)
      const sourceSize = personResult.sourceSize || { width: image.naturalWidth, height: image.naturalHeight }
      const rawPeople = personResult.personDetections || []
      const primaryPerson = personResult.available
        ? people.selectPrimaryPersonDetection(rawPeople, sourceSize)
        : null
      let poseResult = primaryPerson
        ? await pose.detectPoseForPerson(image, primaryPerson)
        : { detected: false, reason: personResult.available ? 'person_not_found' : 'person_model_unavailable', landmarks: null, inferenceMs: 0 }
      if (!poseResult.detected && primaryPerson) poseResult.reason = 'primary_person_pose_not_found'

      const direct = await roi7.detectRoi7ForPerson(image, primaryPerson, {
        modelVersion,
        modelUrl: window.__roi7ReplayModelUrl,
        modelSha256,
      })
      const poseLandmarks = poseResult.detected ? poseResult.landmarks : null
      const withPoseHands = roi7.fillMissingHandRoiByPose(direct, poseLandmarks)
      const withHandSymmetry = roi7.fillMissingHandRoiBySymmetry(withPoseHands, poseLandmarks)
      const withPoseShoes = roi7.fillMissingShoeRoiByPose(withHandSymmetry, poseLandmarks)
      const localized = roi7.fillMissingShoeRoiBySymmetry(withPoseShoes, poseLandmarks)
      const directCount = direct.boxes.filter((box) => box && !box.estimated).length
      const estimatedCount = localized.boxes.filter((box) => box?.estimated).length
      const missingRois = classes.filter((_, classId) => !localized.boxes[classId])
      const personBox = primaryPerson ? {
        x: primaryPerson.x / sourceSize.width,
        y: primaryPerson.y / sourceSize.height,
        width: primaryPerson.width / sourceSize.width,
        height: primaryPerson.height / sourceSize.height,
        confidence: primaryPerson.confidence,
      } : null
      const poseValidation = poseResult.detected
        ? roi.validatePoseAnchor(poseResult.landmarks, { personBox })
        : { valid: false, reason: poseResult.reason || 'pose_not_found', missing: [] }
      const complete = Boolean(personResult.available && primaryPerson && poseResult.detected
        && poseValidation.valid && direct.available && missingRois.length === 0)
      const reasons = [
        ...(!personResult.available ? [`person_model:${personResult.reasonCode || 'unavailable'}`] : []),
        ...(personResult.available && !primaryPerson ? ['person_not_found'] : []),
        ...(!poseResult.detected ? [poseResult.reason || 'pose_not_found'] : []),
        ...(poseResult.detected && !poseValidation.valid ? [`pose_validation:${poseValidation.reason || 'failed'}`] : []),
        ...(!direct.available ? [`roi7_model:${direct.reasonCode || 'unavailable'}`] : []),
        ...(missingRois.length ? [`missing_roi7:${missingRois.join(',')}`] : []),
      ]

      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d', { alpha: false })
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const imageWidth = canvas.width
      const imageHeight = canvas.height
      const lineWidth = Math.max(3, imageWidth / 900)
      if (personBox) {
        context.save()
        context.strokeStyle = '#00a5b5'
        context.lineWidth = lineWidth * 1.2
        context.setLineDash([lineWidth * 3, lineWidth * 2])
        context.strokeRect(personBox.x * imageWidth, personBox.y * imageHeight, personBox.width * imageWidth, personBox.height * imageHeight)
        context.restore()
      }

      const edges = [
        ['leftShoulder', 'rightShoulder'], ['leftShoulder', 'leftElbow'], ['leftElbow', 'leftWrist'],
        ['rightShoulder', 'rightElbow'], ['rightElbow', 'rightWrist'], ['leftShoulder', 'leftHip'],
        ['rightShoulder', 'rightHip'], ['leftHip', 'rightHip'], ['leftHip', 'leftKnee'],
        ['rightHip', 'rightKnee'], ['leftKnee', 'leftAnkle'], ['rightKnee', 'rightAnkle'],
        ['leftAnkle', 'leftHeel'], ['rightAnkle', 'rightHeel'], ['leftHeel', 'leftFootIndex'], ['rightHeel', 'rightFootIndex'],
      ]
      if (poseLandmarks) {
        context.save()
        context.strokeStyle = '#f5c542'
        context.lineWidth = lineWidth * 1.35
        context.lineCap = 'round'
        for (const [from, to] of edges) {
          const first = poseLandmarks[from]
          const second = poseLandmarks[to]
          if (!first || !second || first.visibility < 0.35 || second.visibility < 0.35) continue
          context.beginPath()
          context.moveTo(first.x * imageWidth, first.y * imageHeight)
          context.lineTo(second.x * imageWidth, second.y * imageHeight)
          context.stroke()
        }
        for (const point of Object.values(poseLandmarks)) {
          if (!point || point.visibility < 0.35) continue
          context.beginPath()
          context.fillStyle = '#0f5e53'
          context.arc(point.x * imageWidth, point.y * imageHeight, lineWidth * 1.35, 0, Math.PI * 2)
          context.fill()
          context.lineWidth = lineWidth * 0.55
          context.strokeStyle = '#f8fffd'
          context.stroke()
        }
        context.restore()
      }

      const placedTags = []
      const fontSize = Math.max(20, Math.round(imageWidth / 110))
      context.font = `700 ${fontSize}px system-ui, 'Microsoft JhengHei', sans-serif`
      context.textBaseline = 'middle'
      const boxes = localized.boxes.map((box, classId) => box ? {
        ...box,
        classId,
        className: classes[classId],
        label: labels[classId],
        normalized: { x: box.x, y: box.y, width: box.width, height: box.height },
      } : null)
      for (let classId = 0; classId < boxes.length; classId += 1) {
        const box = boxes[classId]
        if (!box) continue
        const x = box.x * imageWidth
        const y = box.y * imageHeight
        const w = box.width * imageWidth
        const h = box.height * imageHeight
        const color = colors[classId]
        context.save()
        context.strokeStyle = color
        context.lineWidth = lineWidth * (box.estimated ? 2.0 : 1.6)
        context.setLineDash(box.estimated ? [lineWidth * 3, lineWidth * 2] : [])
        context.strokeRect(x, y, w, h)
        context.restore()

        const suffix = box.estimated ? ' 推估' : ` ${Number(box.confidence).toFixed(2)}`
        const tagText = `${String(classId + 1).padStart(2, '0')} ${labels[classId]}${suffix}`
        const tagWidth = context.measureText(tagText).width + 18
        const tagHeight = fontSize * 1.5
        const clampTag = (candidate) => ({
          x: Math.max(2, Math.min(imageWidth - tagWidth - 2, candidate.x)),
          y: Math.max(2, Math.min(imageHeight - tagHeight - 2, candidate.y)),
          width: tagWidth,
          height: tagHeight,
        })
        const candidates = [
          { x, y: y - tagHeight - 4 }, { x: x + w - tagWidth, y: y - tagHeight - 4 },
          { x, y: y + 4 }, { x: x + w - tagWidth, y: y + 4 },
          ...Array.from({ length: 7 }, (_, offset) => ({ x, y: y - tagHeight * (offset + 2) })),
        ].map(clampTag)
        const placed = candidates.find((candidate) => placedTags.every((other) => candidate.x + candidate.width + 2 <= other.x
          || other.x + other.width + 2 <= candidate.x
          || candidate.y + candidate.height + 2 <= other.y
          || other.y + other.height + 2 <= candidate.y)) || candidates[0]
        placedTags.push(placed)
        context.fillStyle = color
        context.fillRect(placed.x, placed.y, tagWidth, tagHeight)
        context.fillStyle = '#ffffff'
        context.fillText(tagText, placed.x + 9, placed.y + tagHeight / 2)
      }

      const bannerHeight = Math.max(48, Math.round(imageHeight / 24))
      context.fillStyle = complete ? 'rgba(7, 82, 65, .93)' : 'rgba(144, 42, 38, .94)'
      context.fillRect(0, 0, imageWidth, bannerHeight)
      context.fillStyle = '#ffffff'
      context.font = `700 ${Math.max(20, Math.round(imageWidth / 90))}px system-ui, 'Microsoft JhengHei', sans-serif`
      context.fillText(`Pose ${poseResult.detected ? '成功' : '失敗'} | ROI ${boxes.filter(Boolean).length}/7（直接 ${directCount}、推估 ${estimatedCount}） | ${missingRois.length ? `缺框 ${missingRois.map((id) => labels[classes.indexOf(id)]).join('、')}` : '七項齊全'}`,
        Math.max(12, imageWidth * 0.01), bannerHeight / 2)

      const dataUrl = canvas.toDataURL('image/jpeg', 0.92)
      URL.revokeObjectURL(photoUrl)
      return {
        status: complete ? 'complete' : 'needs_review',
        reason: reasons.join(';') || null,
        imageWidth,
        imageHeight,
        rawPersonCount: personResult.personCount ?? rawPeople.length,
        primaryPerson: personBox,
        personCrop: direct.personCrop || null,
        poseDetected: Boolean(poseResult.detected),
        poseValidation,
        poseLandmarks,
        roiModel: { version: modelVersion, sha256: modelSha256, confidenceThreshold, inferenceMs: direct.inferenceMs },
        roiBoxes: boxes.filter(Boolean),
        directRoiCount: directCount,
        estimatedRoiCount: estimatedCount,
        missingRois,
        dataUrl,
      }
    }, {
      modelSha256,
      modelVersion,
      classes,
      labels,
      colors,
      confidenceThreshold,
    })

    const { dataUrl, ...metadata } = result
    const outputBytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
    const outputDirectory = metadata.status === 'complete' ? completeDirectory : missingDirectory
    const stem = path.parse(photoName).name
    await writeFile(path.join(outputDirectory, `${stem}_Pose+ROI7.jpg`), outputBytes)
    await writeFile(path.join(outputDirectory, `${stem}_Pose+ROI7.json`), `${JSON.stringify({ photo: photoName, ...metadata }, null, 2)}\n`, 'utf8')
    records.push({
      photo: photoName,
      status: metadata.status,
      reason: metadata.reason,
      poseDetected: metadata.poseDetected,
      directRoiCount: metadata.directRoiCount,
      estimatedRoiCount: metadata.estimatedRoiCount,
      roiCount: metadata.roiBoxes.length,
      missingRois: metadata.missingRois,
    })
    console.log(`PROGRESS ${index + 1}/${photoNames.length} ${metadata.status} ${metadata.directRoiCount} direct + ${metadata.estimatedRoiCount} estimated ${photoName}${metadata.reason ? ` ${metadata.reason}` : ''}`)
  }
} finally {
  await browser.close()
}

const summary = {
  mode,
  total: records.length,
  complete: records.filter(({ status }) => status === 'complete').length,
  needsReview: records.filter(({ status }) => status !== 'complete').length,
  modelVersion,
  modelSha256,
  confidenceThreshold,
  primaryPersonCrop: 'X 23%, Y 12% margin around the YOLO-selected largest person',
  handFallback: 'For missing glove ROIs, first estimate from each side Pose wrist and hand landmarks, then mirror one direct glove ROI only when Pose is insufficient. Pose estimates are not YOLO detections and do not confirm glove presence.',
  shoeFallback: 'For missing shoe ROIs, first estimate from each side Pose ankle, heel, and foot-index points, then mirror one direct shoe ROI only when Pose is insufficient. Pose estimates are not YOLO detections and do not confirm shoe-cover presence.',
  ppeJudgmentPerformed: false,
  outputDirectory: runDirectory,
  records,
}
await writeFile(path.join(runDirectory, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
const columns = ['photo', 'status', 'reason', 'poseDetected', 'directRoiCount', 'estimatedRoiCount', 'roiCount', 'missingRois']
const csv = [columns.join(','), ...records.map((row) => columns.map((key) => csvEscape(Array.isArray(row[key]) ? row[key].join('|') : row[key])).join(','))].join('\r\n')
await writeFile(path.join(runDirectory, '逐張結果.csv'), `${csv}\r\n`, 'utf8')
console.log(`SUMMARY ${JSON.stringify({ ...summary, records: undefined })}`)

function csvEscape(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`
}

async function directoryContainsFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name)
    if (entry.isFile() || (entry.isDirectory() && await directoryContainsFiles(entryPath))) return true
  }
  return false
}
