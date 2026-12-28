import { prepareRoi7, judgeRoi7 } from './roi7Local.js'
import { initializePoseLandmarker, detectPoseForPerson } from './poseService.js'
import { detectPeople } from './personDetectionService.js'
import { detectRoi7ForPerson, ROI7_ITEMS } from './roi7LocalizationService.js'

// Both the Android home screen and inspection route share the same warmup.
let pending
export function warmInspection() {
  pending ??= prepare().catch(error => {
    pending = null
    throw error
  })
  return pending
}

async function prepare() {
  performance.mark('inspection-start')
  await Promise.all([initializePoseLandmarker(), prepareRoi7()])
  performance.mark('inspection-models')
  const frame = document.createElement('canvas')
  frame.width = 640
  frame.height = 640
  const context = frame.getContext('2d')
  context.fillStyle = '#aaa'
  context.fillRect(0, 0, 640, 640)
  await warmInference(frame)
  performance.mark('inspection-ready')
}

async function warmInference(source) {
  const person = { x: 160, y: 0, width: 320, height: 640 }
  await detectPeople(source)
  await Promise.all([detectPoseForPerson(source, person), detectRoi7ForPerson(source, person)])
  const sample = ROI7_ITEMS.map(item => ({ ...item, x: .25, y: .25, width: .25, height: .25 }))
  await judgeRoi7(source, ROI7_ITEMS, sample, true)
}
