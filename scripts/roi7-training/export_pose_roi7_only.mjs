import { chromium } from 'playwright-core'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const desktop = path.join(process.env.USERPROFILE || 'C:/Users/user', 'Desktop')
const reviewPath = process.env.ROI_REVIEW_PATH || path.join(desktop, '無塵室_ROI第三步審查', 'review.json')
const sourceDirectory = process.env.ROI_SOURCE_DIRECTORY || path.join(desktop, '2026-12-15', '2026-12-15 服裝儀容原始檔案')
const roiModelPath = process.env.ROI7_MODEL_PATH || path.join(desktop, 'cleanroom-training', 'roi7-manual-v1', 'runs', 'roi7-yolo11n-v1', 'weights', 'best.onnx')
const outputBase = process.env.ROI_EXPORT_DIRECTORY || path.join(desktop, 'Pose+系統ROI_7大項_全照片')
const limit = Number(process.env.ROI_EXPORT_LIMIT || Infinity)
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const serverUrl = process.env.ROI_EXPORT_SERVER_URL || 'http://127.0.0.1:5173/'
const roiClassNames = ['cap', 'mask', 'coverall', 'hand_right', 'hand_left', 'shoe_right', 'shoe_left']
const roiLabels = ['頭套', '口罩', '無塵衣', '右手套', '左手套', '右鞋套', '左鞋套']
const roiColors = ['#c4418e', '#1494a6', '#cc9a24', '#2870b8', '#386fc4', '#23865b', '#2d9b6b']

const review = JSON.parse(await readFile(reviewPath, 'utf8'))
const allPhotoNames = Object.keys(review)
const photoNames = Number.isFinite(limit) ? allPhotoNames.slice(0, Math.max(0, limit)) : allPhotoNames
const roiModel = await readFile(roiModelPath)
const roiModelSha256 = createHash('sha256').update(roiModel).digest('hex')
const outputDirectory = await createUniqueDirectory(outputBase)
const successDirectory = path.join(outputDirectory, '01_完整Pose與七大ROI')
const failureDirectory = path.join(outputDirectory, '02_Pose或ROI定位失敗')
await Promise.all([mkdir(successDirectory, { recursive: true }), mkdir(failureDirectory, { recursive: true })])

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
  name: 'roi7-manual-v1.onnx', mimeType: 'application/octet-stream', buffer: roiModel,
})

const records = []
try {
  for (let index = 0; index < photoNames.length; index += 1) {
    const photoName = photoNames[index]
    const sourcePath = path.join(sourceDirectory, photoName)
    const sourceBuffer = await readFile(sourcePath)
    await page.locator('#roi7-photo-input').setInputFiles({ name: photoName, mimeType: 'image/jpeg', buffer: sourceBuffer })
    const result = await page.evaluate(async ({ modelSha256, modelClasses, modelLabels, colors }) => {
      window.__roi7ExportApi ||= await Promise.all([
        import('/src/services/ai/personDetectionService.js'),
        import('/src/services/ai/poseService.js'),
        import('/src/services/ai/roiService.js'),
        import('/src/services/ai/yoloPpeDetectionService.js'),
      ]).then(([people, pose, roi, yolo]) => ({ people, pose, roi, yolo }))
      const { people, pose, roi, yolo } = window.__roi7ExportApi
      const imageFile = document.querySelector('#roi7-photo-input')?.files?.[0]
      const modelFile = document.querySelector('#roi7-model-input')?.files?.[0]
      if (!imageFile || !modelFile) throw new Error('照片或 ROI7 模型尚未載入。')
      window.__roi7ModelUrl ||= URL.createObjectURL(modelFile)
      const objectUrl = URL.createObjectURL(imageFile)
      const image = new Image()
      image.decoding = 'async'
      image.src = objectUrl
      await image.decode()

      const personResult = await people.detectPeople(image)
      const sourceSize = personResult.sourceSize || { width: image.naturalWidth, height: image.naturalHeight }
      const rawPeople = personResult.personDetections || []
      const primaryPerson = personResult.available
        ? people.selectPrimaryPersonDetection(rawPeople, sourceSize)
        : null
      const personBox = primaryPerson ? {
        x: primaryPerson.x / sourceSize.width,
        y: primaryPerson.y / sourceSize.height,
        width: primaryPerson.width / sourceSize.width,
        height: primaryPerson.height / sourceSize.height,
        confidence: primaryPerson.confidence,
      } : null

      let poseResult
      if (personResult.available && primaryPerson) {
        poseResult = await pose.detectPoseForPerson(image, primaryPerson)
        if (!poseResult.detected) poseResult.reason = 'primary_person_pose_not_found'
      } else {
        poseResult = {
          detected: false,
          reason: personResult.available ? 'person_not_found' : 'person_model_unavailable',
          landmarks: null,
          rawLandmarks: [],
          sourceSize,
          inferenceMs: 0,
        }
      }

      const roiConfig = {
        modelVersion: 'roi7-yolo11n-manual-v1',
        modelUrl: window.__roi7ModelUrl,
        modelSha256,
        classNames: modelClasses,
        targetClassId: 0,
        config: { inputSize: 640, confidenceThreshold: 0.25, nmsIouThreshold: 0.45 },
      }
      const roiResult = await yolo.detectYoloPpeModel(image, roiConfig)
      const personMarginX = personBox ? personBox.width * 0.08 : 0
      const personMarginY = personBox ? personBox.height * 0.08 : 0
      const belongsToPrimary = (detection) => {
        if (!personBox) return false
        const centerX = (detection.x + detection.width / 2) / sourceSize.width
        const centerY = (detection.y + detection.height / 2) / sourceSize.height
        return centerX >= personBox.x - personMarginX
          && centerX <= personBox.x + personBox.width + personMarginX
          && centerY >= personBox.y - personMarginY
          && centerY <= personBox.y + personBox.height + personMarginY
      }
      const scopedDetections = (roiResult.detections || []).filter(belongsToPrimary)
      const roiBoxes = modelClasses.map((className, classId) => {
        const candidates = scopedDetections.filter((detection) => detection.classId === classId)
          .sort((a, b) => b.confidence - a.confidence)
        const detection = candidates[0]
        return detection ? {
          classId,
          className,
          label: modelLabels[classId],
          confidence: detection.confidence,
          x: detection.x,
          y: detection.y,
          width: detection.width,
          height: detection.height,
          normalized: {
            x: detection.x / sourceSize.width,
            y: detection.y / sourceSize.height,
            width: detection.width / sourceSize.width,
            height: detection.height / sourceSize.height,
          },
          additionalCandidateCount: Math.max(0, candidates.length - 1),
        } : null
      })
      const missingRois = modelClasses.filter((_, classId) => !roiBoxes[classId])
      const poseValidation = poseResult.detected
        ? roi.validatePoseAnchor(poseResult.landmarks, { personBox })
        : { valid: false, reason: poseResult.reason || 'pose_not_found', missing: [] }
      const complete = Boolean(personResult.available && primaryPerson && poseResult.detected
        && poseValidation.valid && roiResult.available && missingRois.length === 0)
      const reasons = [
        ...(!personResult.available ? [`person_model:${personResult.reasonCode || 'unavailable'}`] : []),
        ...(personResult.available && !primaryPerson ? ['person_not_found'] : []),
        ...(!poseResult.detected ? [poseResult.reason || 'pose_not_found'] : []),
        ...(!poseValidation.valid ? [`pose_validation:${poseValidation.reason || 'failed'}`] : []),
        ...(!roiResult.available ? [`roi7_model:${roiResult.reasonCode || 'unavailable'}`] : []),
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
      if (poseResult.landmarks) {
        context.save()
        context.strokeStyle = '#f5c542'
        context.lineWidth = lineWidth * 1.35
        context.lineCap = 'round'
        for (const [from, to] of edges) {
          const a = poseResult.landmarks[from]
          const b = poseResult.landmarks[to]
          if (!a || !b || a.visibility < 0.35 || b.visibility < 0.35) continue
          context.beginPath()
          context.moveTo(a.x * imageWidth, a.y * imageHeight)
          context.lineTo(b.x * imageWidth, b.y * imageHeight)
          context.stroke()
        }
        for (const point of Object.values(poseResult.landmarks)) {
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
      for (let classId = 0; classId < roiBoxes.length; classId += 1) {
        const box = roiBoxes[classId]
        if (!box) continue
        const x = box.normalized.x * imageWidth
        const y = box.normalized.y * imageHeight
        const w = box.normalized.width * imageWidth
        const h = box.normalized.height * imageHeight
        const color = colors[classId]
        context.save()
        context.strokeStyle = color
        context.lineWidth = lineWidth * 1.6
        context.strokeRect(x, y, w, h)
        context.restore()

        const tag = String(classId + 1).padStart(2, '0')
        const tagWidth = context.measureText(tag).width + 18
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
        context.fillText(tag, placed.x + 9, placed.y + tagHeight / 2)
      }
      const bannerHeight = Math.max(48, Math.round(imageHeight / 24))
      context.fillStyle = complete ? 'rgba(7, 82, 65, .93)' : 'rgba(144, 42, 38, .94)'
      context.fillRect(0, imageHeight - bannerHeight, imageWidth, bannerHeight)
      context.fillStyle = '#ffffff'
      context.font = `700 ${Math.max(20, Math.round(imageWidth / 90))}px system-ui, 'Microsoft JhengHei', sans-serif`
      const found = roiBoxes.filter(Boolean).length
      const headline = complete
        ? `主體已鎖定 1 / ${rawPeople.length} 人 · Pose + 七大 ROI ${found}/7`
        : `定位需檢查 · Pose ${poseResult.detected ? '完成' : '失敗'} · ROI ${found}/7`
      context.fillText(headline, Math.max(12, imageWidth * 0.01), imageHeight - bannerHeight / 2)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9)
      URL.revokeObjectURL(objectUrl)

      return {
        status: complete ? 'success' : 'failure',
        reason: reasons.join(';') || null,
        imageWidth,
        imageHeight,
        rawPersonCount: rawPeople.length,
        primaryPerson: personBox,
        personCrop: poseResult.personCrop || null,
        poseDetected: Boolean(poseResult.detected),
        poseValidation,
        poseInferenceMs: poseResult.inferenceMs || null,
        poseLandmarks: poseResult.landmarks || null,
        roiModel: { version: roiConfig.modelVersion, sha256: modelSha256, confidenceThreshold: roiConfig.config.confidenceThreshold },
        roiBoxes: roiBoxes.filter(Boolean),
        missingRois,
        roiInferenceMs: roiResult.inferenceMs || null,
        dataUrl,
      }
    }, { modelSha256: roiModelSha256, modelClasses: roiClassNames, modelLabels: roiLabels, colors: roiColors })

    const { dataUrl, ...metadata } = result
    const imageBytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
    const stem = path.parse(photoName).name
    const targetDirectory = metadata.status === 'success' ? successDirectory : failureDirectory
    await writeFile(path.join(targetDirectory, `${stem}_Pose+7ROI.jpg`), imageBytes)
    await writeFile(path.join(targetDirectory, `${stem}_Pose+7ROI.json`), `${JSON.stringify({ photo: photoName, ...metadata }, null, 2)}\n`, 'utf8')
    records.push({
      photo: photoName,
      status: metadata.status,
      reason: metadata.reason,
      rawPersonCount: metadata.rawPersonCount,
      poseDetected: metadata.poseDetected,
      detectedRoiCount: metadata.roiBoxes.length,
      missingRois: metadata.missingRois,
    })
    console.log(`PROGRESS ${index + 1}/${photoNames.length} ${metadata.status} ${metadata.detectedRoiCount || metadata.roiBoxes.length}/7 ${photoName}${metadata.reason ? ` ${metadata.reason}` : ''}`)
  }
} finally {
  await browser.close()
}

const summary = {
  total: records.length,
  success: records.filter(({ status }) => status === 'success').length,
  failure: records.filter(({ status }) => status === 'failure').length,
  personSelectionRule: 'largest_person_box_then_center_proximity',
  roiModelVersion: 'roi7-yolo11n-manual-v1',
  roiModelSha256,
  roiClasses: roiClassNames.map((name, index) => ({ classId: index, name, label: roiLabels[index] })),
  oldV481InternalRoisUsed: false,
  photoClassifierTrainingPerformed: false,
  outputDirectory,
  records,
}
await writeFile(path.join(outputDirectory, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
const failures = records.filter(({ status }) => status === 'failure')
const csv = ['photo,status,reason,rawPersonCount,poseDetected,detectedRoiCount,missingRois', ...failures.map((row) => [row.photo, row.status, row.reason || '', row.rawPersonCount, row.poseDetected, row.detectedRoiCount, row.missingRois.join('|')].map(csvEscape).join(','))].join('\r\n')
await writeFile(path.join(outputDirectory, '失敗清單.csv'), `${csv}\r\n`, 'utf8')
await writeFile(path.join(outputDirectory, 'ROI圖例.txt'), roiLabels.map((label, index) => `${String(index + 1).padStart(2, '0')}  ${label}  (${roiClassNames[index]})`).join('\r\n') + '\r\n', 'utf8')
await writeFile(path.join(outputDirectory, 'README.txt'), [
  '無塵室穿戴檢查 Pose + 七大 ROI 匯出',
  '',
  '01_完整Pose與七大ROI 內含單一人物 Pose、人工標註資料訓練出的 ROI7 YOLO11n 框，以及逐張 JSON 座標資料。',
  '02_Pose或ROI定位失敗 內含 Pose 失敗或七個 ROI 有缺框的照片疊圖與逐張 JSON。',
  '主體由全身人物 YOLO 選擇，面積最大者優先，面積相近時選靠近畫面中央者。Pose 在選定人物裁切內執行，ROI 框只保留中心位於該人物範圍內的候選。',
  '此匯出只驗證七大 ROI 定位。未使用 V4.8.1 內部前襟／袖子裁切，也未執行 PASS／NG 照片分類器訓練。',
  '',
  `總照片 ${summary.total}`,
  `Pose 與七個 ROI 完整 ${summary.success}`,
  `Pose 或 ROI 定位失敗 ${summary.failure}`,
].join('\r\n'), 'utf8')
console.log(`SUMMARY ${JSON.stringify({ total: summary.total, success: summary.success, failure: summary.failure, outputDirectory })}`)

async function createUniqueDirectory(base) {
  try {
    await mkdir(base)
    return base
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)
    const candidate = `${base}_${stamp}`
    await mkdir(candidate)
    return candidate
  }
}

function csvEscape(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`
}
