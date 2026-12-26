import { chromium } from 'playwright-core'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const desktop = path.join(process.env.USERPROFILE || 'C:/Users/user', 'Desktop')
const sourceDirectory = process.env.ROI_SOURCE_DIRECTORY
  || path.join(desktop, '2026-12-15', '2026-12-15 服裝儀容原始檔案')
const outputRoot = process.env.ROI_EXPORT_DIRECTORY
  || path.join(desktop, '本次正式Pose+手套YOLO全照片重跑')
const serverUrl = process.env.ROI_EXPORT_SERVER_URL || 'http://127.0.0.1:5173/'
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const expectedCount = 136
const roiDefinitions = [
  { id: 'hood', number: '01', label: '頭套', source: 'Pose' },
  { id: 'mask', number: '02', label: '口罩', source: 'Pose' },
  { id: 'fullSuit', number: '03', label: '無塵衣', source: 'Pose' },
  { id: 'rightHand', number: '04', label: '右手套', source: 'YOLO11n／Pose備援', color: '#2870b8' },
  { id: 'leftHand', number: '05', label: '左手套', source: 'YOLO11n／Pose備援', color: '#386fc4' },
  { id: 'rightFoot', number: '06', label: '右鞋套', source: 'Pose', color: '#23865b' },
  { id: 'leftFoot', number: '07', label: '左鞋套', source: 'Pose', color: '#2d9b6b' },
]
const baseColors = ['#c4418e', '#1494a6', '#cc9a24']

const photoNames = (await readdir(sourceDirectory))
  .filter((name) => /\.jpe?g$/i.test(name))
  .sort((a, b) => a.localeCompare(b, 'en'))
if (photoNames.length !== expectedCount) {
  throw new Error(`預期 ${expectedCount} 張來源照片，實際找到 ${photoNames.length} 張：${sourceDirectory}`)
}

const runDirectory = path.join(outputRoot, '01_正式Pose加手套YOLO重跑')
const completeDirectory = path.join(runDirectory, '01_七框完整')
const missingDirectory = path.join(runDirectory, '02_缺框或定位失敗')
const originalDirectory = path.join(runDirectory, '03_原始照片')
for (const directory of [runDirectory, completeDirectory, missingDirectory, originalDirectory]) {
  await mkdir(directory, { recursive: true })
}

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 })
page.setDefaultTimeout(120000)
page.on('pageerror', (error) => console.error('BROWSER_PAGE_ERROR', error.message))
await page.goto(serverUrl, { waitUntil: 'domcontentloaded' })
await page.evaluate(() => {
  const input = document.createElement('input')
  input.id = 'pose-hand-replay-photo'
  input.type = 'file'
  input.accept = 'image/*'
  document.body.append(input)
})

const records = []
try {
  for (let index = 0; index < photoNames.length; index += 1) {
    const photoName = photoNames[index]
    const sourceBuffer = await readFile(path.join(sourceDirectory, photoName))
    await writeFile(path.join(originalDirectory, photoName), sourceBuffer)
    await page.locator('#pose-hand-replay-photo').setInputFiles({
      name: photoName,
      mimeType: 'image/jpeg',
      buffer: sourceBuffer,
    })

    const result = await page.evaluate(async ({ roiDefinitions, baseColors }) => {
      window.__poseHandReplayApi ||= await Promise.all([
        import('/src/services/ai/personDetectionService.js'),
        import('/src/services/ai/poseService.js'),
        import('/src/services/ai/roiService.js'),
        import('/src/services/ai/poseGuidedYoloHandLocalizationService.js'),
        import('/src/services/ai/cameraPositioningService.js'),
      ]).then(([people, pose, roi, hand, posture]) => ({ people, pose, roi, hand, posture }))
      const { people, pose, roi, hand, posture } = window.__poseHandReplayApi
      const photoFile = document.querySelector('#pose-hand-replay-photo')?.files?.[0]
      if (!photoFile) throw new Error('照片未載入。')
      const photoUrl = URL.createObjectURL(photoFile)
      const image = new Image()
      image.decoding = 'async'
      image.src = photoUrl
      await image.decode()

      const imageSize = { width: image.naturalWidth, height: image.naturalHeight }
      const personResult = await people.detectPeople(image)
      const personSourceSize = personResult.sourceSize || imageSize
      const rawPeople = personResult.personDetections || []
      const primaryPerson = personResult.available
        ? people.selectPrimaryPersonDetection(rawPeople, personSourceSize)
        : null
      const normalizedPerson = primaryPerson ? {
        x: primaryPerson.x / personSourceSize.width,
        y: primaryPerson.y / personSourceSize.height,
        width: primaryPerson.width / personSourceSize.width,
        height: primaryPerson.height / personSourceSize.height,
      } : null

      let poseResult
      let poseOnlyFallback = false
      if (personResult.available && primaryPerson) {
        poseResult = await pose.detectPoseForPerson(image, primaryPerson)
        if (!poseResult.detected) poseResult = { ...poseResult, reason: 'primary_person_pose_not_found' }
      } else if (personResult.available) {
        poseResult = { detected: false, reason: 'person_not_found', landmarks: null, rawLandmarks: [], sourceSize: imageSize }
      } else {
        poseResult = await pose.detectPose(image)
        if (poseResult.detected) {
          const fallback = await pose.detectPose(image, { maxPoses: 2 })
          if (fallback.detected && fallback.poseCount === 1 && roi.validatePoseAnchor(fallback.landmarks).valid) {
            poseResult = fallback
            poseOnlyFallback = true
          } else {
            poseResult = { ...poseResult, detected: false, reason: 'person_model_unavailable_and_pose_count_unverified' }
          }
        }
      }

      let roiSet = null
      let handLocalization = null
      let poseValidation = { valid: false, reason: poseResult.reason || 'pose_not_found', missing: [] }
      let postureValidation = null
      let poseAccepted = false
      let failureReason = poseResult.detected ? null : (poseResult.reason || 'pose_not_found')
      if (poseResult.detected) {
        poseValidation = roi.validatePoseAnchor(poseResult.landmarks, { personBox: normalizedPerson })
        if (!poseValidation.valid) failureReason = `pose_validation:${poseValidation.reason || 'failed'}`
        else {
          postureValidation = posture.validateInspectionPosture(poseResult.landmarks)
          if (!postureValidation.valid) failureReason = `posture:${postureValidation.reason || 'invalid'}`
          else {
            try {
              roiSet = roi.createInspectionRoiSetFromPose(poseResult.landmarks, poseResult.sourceSize, { personBox: normalizedPerson })
              poseAccepted = true
              const detection = await hand.detectPoseGuidedYoloHands(image, poseResult.rawLandmarks)
              const localized = hand.applyPoseGuidedHandBoxes(roiSet, detection)
              roiSet = localized.roiSet
              handLocalization = {
                modelVersion: detection.modelVersion,
                confidenceThreshold: 0.1,
                searchMode: detection.mode,
                modelAvailable: Boolean(detection.available),
                yoloRoiIds: localized.directRoiIds,
                poseFallbackRoiIds: localized.poseFallbackRoiIds,
                error: detection.error || null,
              }
            } catch (error) {
              failureReason = `roi_generation:${error?.message || String(error)}`
            }
          }
        }
      }

      const getBox = (definition) => {
        if (!roiSet) return null
        if (definition.id === 'hood') return roiSet.subRois?.hood?.displayRoi || null
        if (definition.id === 'mask') return roiSet.subRois?.mask?.displayRoi || null
        if (definition.id === 'fullSuit') return roiSet.subRois?.fullSuit?.displayRoi || null
        return roiSet[definition.id] || roiSet.mainRois?.find((box) => box.id === definition.id) || null
      }
      const roiBoxes = roiDefinitions.map((definition, definitionIndex) => {
        const box = getBox(definition)
        if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) {
          return { ...definition, roi: null, resolvedSource: null }
        }
        const isHand = ['leftHand', 'rightHand'].includes(definition.id)
        const fromYolo = isHand && handLocalization?.yoloRoiIds?.includes(definition.id)
        return {
          ...definition,
          color: definition.color || baseColors[definitionIndex],
          roi: { x: box.x, y: box.y, width: box.width, height: box.height },
          resolvedSource: fromYolo ? 'YOLO11n' : isHand ? 'Pose備援' : 'Pose',
          confidence: fromYolo ? roiSet[definition.id]?.quality?.modelConfidence ?? null : null,
          fallback: Boolean(isHand && !fromYolo),
        }
      })
      const missingRois = roiBoxes.filter((box) => !box.roi).map((box) => box.id)
      const complete = Boolean(poseAccepted && missingRois.length === 0)
      const canvas = document.createElement('canvas')
      canvas.width = imageSize.width
      canvas.height = imageSize.height
      const context = canvas.getContext('2d', { alpha: false })
      if (!context) throw new Error('無法建立標註畫布。')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const lineWidth = Math.max(3, imageSize.width / 900)

      if (normalizedPerson) {
        context.save()
        context.strokeStyle = '#00a5b5'
        context.lineWidth = lineWidth * 1.2
        context.setLineDash([lineWidth * 3, lineWidth * 2])
        context.strokeRect(normalizedPerson.x * imageSize.width, normalizedPerson.y * imageSize.height,
          normalizedPerson.width * imageSize.width, normalizedPerson.height * imageSize.height)
        context.restore()
      }

      const landmarkIndices = { nose: 0, leftEye: 2, rightEye: 5, leftEar: 7, rightEar: 8, leftShoulder: 11, rightShoulder: 12,
        leftElbow: 13, rightElbow: 14, leftWrist: 15, rightWrist: 16, leftPinky: 17, rightPinky: 18, leftIndex: 19, rightIndex: 20,
        leftThumb: 21, rightThumb: 22, leftHip: 23, rightHip: 24, leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28,
        leftHeel: 29, rightHeel: 30, leftFootIndex: 31, rightFootIndex: 32 }
      const edges = [
        ['leftEye', 'rightEye'], ['leftEye', 'leftEar'], ['rightEye', 'rightEar'], ['leftShoulder', 'rightShoulder'],
        ['leftShoulder', 'leftElbow'], ['leftElbow', 'leftWrist'], ['rightShoulder', 'rightElbow'], ['rightElbow', 'rightWrist'],
        ['leftShoulder', 'leftHip'], ['rightShoulder', 'rightHip'], ['leftHip', 'rightHip'], ['leftHip', 'leftKnee'],
        ['leftKnee', 'leftAnkle'], ['leftAnkle', 'leftHeel'], ['leftHeel', 'leftFootIndex'], ['rightHip', 'rightKnee'],
        ['rightKnee', 'rightAnkle'], ['rightAnkle', 'rightHeel'], ['rightHeel', 'rightFootIndex'],
      ]
      const rawLandmarks = poseResult.rawLandmarks || []
      const pointFor = (name) => rawLandmarks[landmarkIndices[name]]
      if (poseResult.detected) {
        context.save()
        context.strokeStyle = '#f5c542'
        context.lineWidth = lineWidth * 1.35
        context.lineCap = 'round'
        for (const [from, to] of edges) {
          const a = pointFor(from), b = pointFor(to)
          if (!a || !b || a.visibility < 0.35 || b.visibility < 0.35) continue
          context.beginPath()
          context.moveTo(a.x * imageSize.width, a.y * imageSize.height)
          context.lineTo(b.x * imageSize.width, b.y * imageSize.height)
          context.stroke()
        }
        for (const point of rawLandmarks) {
          if (!point || point.visibility < 0.35) continue
          context.beginPath()
          context.fillStyle = '#0f5e53'
          context.arc(point.x * imageSize.width, point.y * imageSize.height, lineWidth * 1.15, 0, Math.PI * 2)
          context.fill()
          context.lineWidth = lineWidth * 0.5
          context.strokeStyle = '#f8fffd'
          context.stroke()
        }
        context.restore()
      }

      const labelsPlaced = []
      const fontSize = Math.max(20, Math.round(imageSize.width / 110))
      context.font = `700 ${fontSize}px system-ui, 'Microsoft JhengHei', sans-serif`
      context.textBaseline = 'middle'
      for (const box of roiBoxes) {
        if (!box.roi) continue
        const x = box.roi.x * imageSize.width, y = box.roi.y * imageSize.height
        const w = box.roi.width * imageSize.width, h = box.roi.height * imageSize.height
        const color = box.color
        context.save()
        context.strokeStyle = color
        context.lineWidth = box.fallback ? lineWidth * 1.8 : lineWidth * 1.6
        context.setLineDash(box.fallback ? [lineWidth * 3, lineWidth * 2] : [])
        context.strokeRect(x, y, w, h)
        context.restore()
        const suffix = box.resolvedSource === 'YOLO11n'
          ? ` YOLO ${Number(box.confidence || 0).toFixed(2)}`
          : box.fallback ? ' Pose備援' : ''
        const text = `${box.number} ${box.label}${suffix}`
        const tagWidth = context.measureText(text).width + 18, tagHeight = fontSize * 1.5
        const candidates = [
          { x, y: y - tagHeight - 4 }, { x: x + w - tagWidth, y: y - tagHeight - 4 },
          { x, y: y + 4 }, { x: x + w - tagWidth, y: y + 4 },
          ...Array.from({ length: 8 }, (_, offset) => ({ x, y: y - tagHeight * (offset + 2) })),
        ].map((candidate) => ({
          x: Math.max(2, Math.min(imageSize.width - tagWidth - 2, candidate.x)),
          y: Math.max(2, Math.min(imageSize.height - tagHeight - 2, candidate.y)),
          width: tagWidth,
          height: tagHeight,
        }))
        const tag = candidates.find((candidate) => labelsPlaced.every((other) => candidate.x + candidate.width + 2 <= other.x
          || other.x + other.width + 2 <= candidate.x || candidate.y + candidate.height + 2 <= other.y
          || other.y + other.height + 2 <= candidate.y)) || candidates[0]
        labelsPlaced.push(tag)
        context.fillStyle = color
        context.fillRect(tag.x, tag.y, tagWidth, tagHeight)
        context.fillStyle = '#ffffff'
        context.fillText(text, tag.x + 9, tag.y + tagHeight / 2)
      }

      const handDirectCount = handLocalization?.yoloRoiIds?.length || 0
      const handFallbackCount = handLocalization?.poseFallbackRoiIds?.length || 0
      const bannerHeight = Math.max(48, Math.round(imageSize.height / 24))
      context.fillStyle = complete ? 'rgba(7, 82, 65, .93)' : 'rgba(144, 42, 38, .94)'
      context.fillRect(0, 0, imageSize.width, bannerHeight)
      context.fillStyle = '#ffffff'
      context.font = `700 ${Math.max(20, Math.round(imageSize.width / 90))}px system-ui, 'Microsoft JhengHei', sans-serif`
      context.fillText(`Pose ${poseAccepted ? '成功' : '未通過'} | ROI ${roiBoxes.filter((box) => box.roi).length}/7 | 手套 YOLO ${handDirectCount}、Pose備援 ${handFallbackCount}${missingRois.length ? ` | 缺框 ${missingRois.join('、')}` : ''}`,
        Math.max(12, imageSize.width * 0.01), bannerHeight / 2)

      const dataUrl = canvas.toDataURL('image/jpeg', 0.92)
      URL.revokeObjectURL(photoUrl)
      const personBox = normalizedPerson
      return {
        status: complete ? 'complete' : 'needs_review',
        reason: complete ? null : failureReason || (missingRois.length ? `missing_roi:${missingRois.join(',')}` : 'pose_or_roi_failed'),
        imageWidth: imageSize.width,
        imageHeight: imageSize.height,
        primaryPerson: personBox,
        rawPersonCount: rawPeople.length,
        personDetectionAvailable: Boolean(personResult.available),
        poseDetected: Boolean(poseResult.detected),
        poseAccepted,
        poseOnlyFallback,
        poseValidation,
        postureValidation,
        handLocalization,
        roiSources: {
          '01_頭套': 'Pose subRois.hood',
          '02_口罩': 'Pose subRois.mask',
          '03_無塵衣': 'Pose subRois.fullSuit',
          '04_右手套': handLocalization?.yoloRoiIds?.includes('rightHand') ? 'Pose-guided YOLO11n' : 'Pose fallback',
          '05_左手套': handLocalization?.yoloRoiIds?.includes('leftHand') ? 'Pose-guided YOLO11n' : 'Pose fallback',
          '06_右鞋套': 'Pose main ROI rightFoot',
          '07_左鞋套': 'Pose main ROI leftFoot',
        },
        roiBoxes,
        missingRois,
        dataUrl,
      }
    }, { roiDefinitions, baseColors })

    const { dataUrl, ...metadata } = result
    const imageBytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
    const stem = path.parse(photoName).name
    const targetDirectory = metadata.status === 'complete' ? completeDirectory : missingDirectory
    await writeFile(path.join(targetDirectory, `${stem}_Pose+ROI7.jpg`), imageBytes)
    await writeFile(path.join(targetDirectory, `${stem}_Pose+ROI7.json`), `${JSON.stringify({ photo: photoName, ...metadata }, null, 2)}\n`, 'utf8')
    records.push({
      photo: photoName,
      status: metadata.status,
      reason: metadata.reason,
      poseDetected: metadata.poseDetected,
      poseAccepted: metadata.poseAccepted,
      roiCount: metadata.roiBoxes.filter((box) => box.roi).length,
      yoloHandCount: metadata.handLocalization?.yoloRoiIds?.length || 0,
      poseHandFallbackCount: metadata.handLocalization?.poseFallbackRoiIds?.length || 0,
      missingRois: metadata.missingRois,
    })
    console.log(`PROGRESS ${index + 1}/${photoNames.length} ${metadata.status} ROI ${metadata.roiBoxes.filter((box) => box.roi).length}/7, gloves YOLO ${metadata.handLocalization?.yoloRoiIds?.length || 0} + Pose ${metadata.handLocalization?.poseFallbackRoiIds?.length || 0} ${photoName}${metadata.reason ? ` ${metadata.reason}` : ''}`)
  }
} finally {
  await browser.close()
}

const summary = {
  total: records.length,
  complete: records.filter(({ status }) => status === 'complete').length,
  needsReview: records.filter(({ status }) => status !== 'complete').length,
  architecture: '全身 YOLO 只選主要人物；Pose 推算頭套、口罩、無塵衣、鞋套與手套備援；Pose 引導 YOLO11n 只替換成功定位到的左右手套 ROI。',
  gloveModel: 'gestify-yolo11n-hagrid-hand-locator-int8-v1，Pose 引導局部搜尋，正式信心門檻 0.10。',
  ppeJudgmentPerformed: false,
  outputDirectory: runDirectory,
  records,
}
await writeFile(path.join(runDirectory, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
const columns = ['photo', 'status', 'reason', 'poseDetected', 'poseAccepted', 'roiCount', 'yoloHandCount', 'poseHandFallbackCount', 'missingRois']
const csv = [columns.join(','), ...records.map((record) => columns.map((key) => csvEscape(Array.isArray(record[key]) ? record[key].join('|') : record[key])).join(','))].join('\r\n')
await writeFile(path.join(runDirectory, '逐張結果.csv'), `${csv}\r\n`, 'utf8')
await writeFile(path.join(runDirectory, '說明.txt'), [
  '本資料夾使用主流程的定位分工重新輸出 Pose 與七大 ROI，沒有執行衣物 PASS／NG 分類判定。',
  '',
  '定位分工',
  '主要人物由全身人物 YOLO 選取。Pose 在主要人物範圍內推算頭套、口罩、無塵衣、鞋套，以及手套備援框。只有左右手套 ROI 會嘗試 Pose 引導的 YOLO11n 手部定位，成功時取代該側 Pose 框，失敗時保留 Pose 框。',
  '',
  '01_七框完整 內是 Pose 驗證通過且七個 ROI 都存在的照片。02_缺框或定位失敗 內是 Pose 驗證未通過或至少一個 ROI 缺少的照片。03_原始照片 保存本次來源照片。每張輸出 JPG 對應一份 JSON。',
  '手套 YOLO11n 的 0.10 是定位信心門檻。鞋套框仍由 Pose 建立。此輸出只供定位檢視，沒有進行穿戴 PASS／NG 分類。',
].join('\r\n') + '\r\n', 'utf8')
console.log(`SUMMARY ${JSON.stringify({ ...summary, records: undefined })}`)

function csvEscape(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`
}
