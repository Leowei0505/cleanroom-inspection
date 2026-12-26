import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { PERSON_CLASS_NAMES, PERSON_MODEL_CONFIG, PERSON_MODEL_SHA256, PERSON_MODEL_VERSION, selectPrimaryPersonDetection } from '../src/services/ai/personDetectionService.js'
import { parseYoloV8Output } from '../src/services/ai/yoloPpeDetectionService.js'
import { CAMERA_POSITIONING_CONFIG, evaluateCameraPosition, isPoseFreshForPerson, isSameTrackedPerson, smoothPersonDetection, validateInspectionPosture } from '../src/services/ai/cameraPositioningService.js'

test('person ONNX asset is integrity pinned and its detector contract is COCO person class 0', async () => {
  const bytes = await readFile(new URL('../public/models/person.onnx', import.meta.url))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), PERSON_MODEL_SHA256)
  assert.equal(PERSON_MODEL_VERSION, 'yolov8n-coco-person-v8.3.0')
  assert.equal(PERSON_MODEL_CONFIG.inputSize, 320)
  assert.equal(PERSON_CLASS_NAMES.length, 80)
  assert.equal(PERSON_CLASS_NAMES[0], 'person')
})

test('shared YOLO parser decodes the teacher person model [1,84,2100] channel-first output', () => {
  const data = new Float32Array(84 * 2100)
  data[0 * 2100] = 160; data[1 * 2100] = 160; data[2 * 2100] = 80; data[3 * 2100] = 200; data[4 * 2100] = 0.91
  const detections = parseYoloV8Output(
    { dims: [1, 84, 2100], data },
    { sourceSize: { width: 320, height: 320 }, scale: 1, padLeft: 0, padTop: 0 },
    { inputSize: 320, confidenceThreshold: 0.25, nmsIouThreshold: 0.45 },
    PERSON_CLASS_NAMES,
  )
  assert.equal(detections.length, 1)
  assert.equal(detections[0].classId, 0)
  assert.equal(detections[0].className, 'person')
  assert.deepEqual({ x: detections[0].x, y: detections[0].y, width: detections[0].width, height: detections[0].height }, { x: 120, y: 60, width: 80, height: 200 })
})

test('primary person selection keeps the largest person and uses center for near-equal boxes', () => {
  const farSmall = { id: 'background', classId: 0, confidence: 0.99, x: 30, y: 200, width: 120, height: 340 }
  const centerLarge = { id: 'main', classId: 0, confidence: 0.84, x: 350, y: 200, width: 300, height: 500 }
  const result = selectPrimaryPersonDetection([
    { classId: 1, confidence: 1, x: 0, y: 0, width: 1000, height: 1000 },
    farSmall,
    centerLarge,
  ], { width: 1000, height: 1000 })
  assert.equal(result.id, 'main')

  const nearCenter = { id: 'near-center', classId: 0, confidence: 0.6, x: 345, y: 200, width: 295, height: 500 }
  const moreConfidentOffCenter = { id: 'off-center', classId: 0, confidence: 0.99, x: 80, y: 200, width: 300, height: 500 }
  assert.equal(selectPrimaryPersonDetection([moreConfidentOffCenter, nearCenter], { width: 1000, height: 1000 }).id, 'near-center')
  assert.equal(selectPrimaryPersonDetection([], { width: 1000, height: 1000 }), null)
})

const guideBox = { x: 0.35, y: 0.09, width: 0.3, height: 0.82 }
const person = { classId: 0, confidence: 0.91, x: 0.375, y: 0.1, width: 0.25, height: 0.78 }
const landmarks = Object.fromEntries([
  'nose', 'leftEye', 'rightEye', 'leftEar', 'rightEar', 'leftShoulder', 'rightShoulder',
  'leftWrist', 'rightWrist', 'leftHip', 'rightHip', 'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle',
  'leftHeel', 'rightHeel', 'leftFootIndex', 'rightFootIndex',
].map((name) => [name, {
  x: name.startsWith('left') ? 0.43 : name.startsWith('right') ? 0.57 : 0.5,
  y: name === 'nose' ? 0.2
    : name.includes('Eye') ? 0.16
      : name.includes('Ear') ? 0.19
        : name.includes('Shoulder') ? 0.27
          : name.includes('Elbow') ? 0.43
            : name.includes('Wrist') ? 0.55
              : name.includes('Hip') ? 0.57
                : name.includes('Knee') ? 0.74
                  : name.includes('Ankle') ? 0.88
                    : name.includes('Heel') ? 0.9
                      : name.includes('Foot') ? 0.92 : 0.5,
  visibility: 0.9,
}]))
const readyPose = { detected: true, landmarks, sourceSize: { width: 800, height: 1400 } }

test('position readiness distinguishes no person, multiple people, distance, alignment, crop, and stability', () => {
  assert.equal(evaluateCameraPosition({ detections: [], guideBox }).status, 'no_person')
  assert.equal(evaluateCameraPosition({ detections: [person, { ...person, x: 0.4 }], guideBox }).status, 'multiple_people')
  assert.equal(evaluateCameraPosition({ detections: [{ ...person, height: 0.4 }], guideBox, pose: readyPose }).status, 'too_far')
  assert.equal(evaluateCameraPosition({ detections: [{ ...person, height: 0.9 }], guideBox, pose: readyPose }).status, 'too_close')
  assert.equal(evaluateCameraPosition({ detections: [{ ...person, x: 0.1 }], guideBox, pose: readyPose }).status, 'misaligned')
  const croppedPose = { ...landmarks, leftHeel: { x: 0.5, y: 0.99, visibility: 0.9 } }
  assert.equal(evaluateCameraPosition({ detections: [person], guideBox, pose: { ...readyPose, landmarks: croppedPose } }).status, 'body_incomplete')
  const centers = Array.from({ length: CAMERA_POSITIONING_CONFIG.stableFramesRequired - 1 }, (_, index) => ({ x: 0.5 + index * 0.001, y: 0.5 }))
  assert.equal(evaluateCameraPosition({ detections: [person], guideBox, pose: readyPose, recentCenters: centers }).status, 'ready')
  assert.equal(evaluateCameraPosition({ detections: [person], guideBox, pose: readyPose, recentCenters: [{ x: 0.4, y: 0.5 }, { x: 0.6, y: 0.5 }] }).status, 'moving')
})

test('person overlay boxes smooth successive detections without changing the latest detection after reset', () => {
  const previous = { classId: 0, x: 0.2, y: 0.1, width: 0.3, height: 0.7, confidence: 0.8 }
  const current = { classId: 0, x: 0.4, y: 0.2, width: 0.4, height: 0.8, confidence: 1 }
  const smoothed = smoothPersonDetection(current, previous, 0.5)
  assert.ok(Math.abs(smoothed.x - 0.3) < 1e-12)
  assert.ok(Math.abs(smoothed.y - 0.15) < 1e-12)
  assert.equal(smoothPersonDetection(current, null).x, 0.4)
})

test('inspection posture rejects crossed arms and unusually wide stance but accepts a neutral pose', () => {
  assert.deepEqual(validateInspectionPosture(landmarks), { valid: true })
  const handsAcrossChest = {
    ...landmarks,
    leftWrist: { ...landmarks.leftWrist, x: 0.48, y: 0.4 },
    rightWrist: { ...landmarks.rightWrist, x: 0.52, y: 0.4 },
  }
  assert.deepEqual(validateInspectionPosture(handsAcrossChest), { valid: true })
  const crossedArms = {
    ...landmarks,
    leftWrist: { ...landmarks.leftWrist, x: 0.52, y: 0.4 },
    rightWrist: { ...landmarks.rightWrist, x: 0.48, y: 0.4 },
  }
  assert.equal(validateInspectionPosture(crossedArms).reason, 'arms_crossed')
  const wideStance = {
    ...landmarks,
    leftAnkle: { ...landmarks.leftAnkle, x: 0.3 },
    rightAnkle: { ...landmarks.rightAnkle, x: 0.7 },
  }
  assert.equal(validateInspectionPosture(wideStance).reason, 'stance_too_wide')
})

test('cached Pose is accepted only while fresh and associated with a continuous person box', () => {
  const pose = { detected: true, frameId: 12, timestamp: 1000, personBox: person }
  assert.equal(isPoseFreshForPerson(pose, { ...person, x: person.x + 0.01 }, 1200), true)
  assert.equal(isPoseFreshForPerson(pose, person, 1800), false)
  assert.equal(isPoseFreshForPerson(pose, { ...person, x: 0.8 }, 1200), false)
  assert.equal(isSameTrackedPerson({ ...person, x: 0.8 }, person), false)
})

test('position readiness rejects stale Pose evidence even when all landmarks are present', () => {
  const stalePose = { detected: true, landmarks, frameId: 2, timestamp: performance.now() - CAMERA_POSITIONING_CONFIG.poseMaxAgeMs - 10, personBox: person }
  assert.equal(evaluateCameraPosition({ detections: [person], guideBox, pose: stalePose }).status, 'pose_stale')
})

test('station readiness is blocked when an actual post-photo ROI cannot be generated', () => {
  const incompleteRoiPose = { ...landmarks, rightKnee: { ...landmarks.rightKnee, visibility: 0 } }
  const result = evaluateCameraPosition({ detections: [person], guideBox, pose: { detected: true, landmarks: incompleteRoiPose } })
  assert.equal(result.status, 'roi_unavailable')
  assert.ok(result.roiQuality.unavailable.includes('fullSuit'))
})
