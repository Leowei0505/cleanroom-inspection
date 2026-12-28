import { createCapturedImage } from '../imageSourceService.js'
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
  const models = Promise.all([initializePoseLandmarker(), prepareRoi7()])
  const [, source] = await Promise.all([models, prepareFrame()])
  performance.mark('inspection-models')
  await warmInference(source)
  performance.mark('inspection-ready')
}

async function prepareFrame() {
  // Exercise the WASM kernels before the first photo without reading the camera.
  const frame = document.createElement('canvas')
  frame.width = 960
  frame.height = 720
  // Warm up JPEG decoding, preview encoding and canvas-to-image transfers off the shutter path.
  const context = frame.getContext('2d')
  const gradient = context.createLinearGradient(0, 0, 960, 720)
  gradient.addColorStop(0, '#ddd')
  gradient.addColorStop(1, '#345')
  context.fillStyle = gradient
  context.fillRect(0, 0, frame.width, frame.height)
  const jpeg = await new Promise(resolve => frame.toBlob(resolve, 'image/jpeg'))
  const warmImage = jpeg ? await createCapturedImage(new File([jpeg], 'warm.jpg', { type: 'image/jpeg' }), 720) : null
  return warmImage?.analysisSource || frame
}

async function warmInference(source) {
  const person = { x: 160, y: 0, width: 320, height: 640 }
  await detectPeople(source)
  await Promise.all([detectPoseForPerson(source, person), detectRoi7ForPerson(source, person)])
  const sample = ROI7_ITEMS.map(item => ({ ...item, x: .25, y: .25, width: .25, height: .25 }))
  await judgeRoi7(source, ROI7_ITEMS, sample, true)
}
