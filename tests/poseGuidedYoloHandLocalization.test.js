import test from 'node:test'
import assert from 'node:assert/strict'
import { handSearchWindows, selectLocalHandDetection, localHandCandidates, applyPoseGuidedHandBoxes, splitPoseHandFallback } from '../src/services/ai/poseGuidedYoloHandLocalizationService.js'

const point = (x, y, visibility = 1) => ({ x, y, visibility })
function landmarks() {
  const p = Array(33).fill(null)
  p[11] = point(.4, .3); p[12] = point(.6, .3)
  p[13] = point(.35, .42); p[14] = point(.65, .42)
  p[15] = point(.33, .55); p[16] = point(.67, .55)
  return p
}
test('search windows use source pixels and stay inside portrait and landscape images', () => {
  for (const [w,h] of [[900,1600],[1600,900]]) {
    const windows = handSearchWindows(landmarks(), w, h)
    assert.deepEqual(windows.map(v => v.id), ['leftHand','rightHand'])
    for (const v of windows) {
      assert.ok(v.x >= 0 && v.y >= 0 && v.x+v.width <= w && v.y+v.height <= h)
    }
  }
})
test('missing or low confidence Pose wrists do not generate a search window', () => {
  const p = landmarks()
  p[15] = point(.3,.5,.1)
  assert.deepEqual(handSearchWindows(p, 1000, 1500).map(v => v.id), ['rightHand'])
  p[11] = null
  assert.deepEqual(handSearchWindows(p, 1000, 1500), [])
})
test('local detections are mapped to source pixels and distant boxes are rejected', () => {
  const win = { x: 100, y: 200, width: 200, height: 200, span: 150, center: { x: 200, y: 300 } }
  const box = selectLocalHandDetection([
    { x: 70, y: 75, width: 50, height: 50, confidence: .7 },
    { x: 0, y: 0, width: 20, height: 20, confidence: .99 },
  ], win)
  assert.deepEqual(box, { x: 170, y: 275, width: 50, height: 50, confidence: .7 })
  assert.equal(selectLocalHandDetection([{x: -1,y: 0,width: 50,height: 50,confidence: .9}], win), null)
})
test('only detected side changes and other side retains the Pose crop', () => {
  const rois = [{ id: 'leftHand', x: .1 }, { id: 'rightHand', x: .6 }]
  const result = applyPoseGuidedHandBoxes({ mainRois: rois }, {
    sourceSize: { width: 1000, height: 800 },
    boxes: { leftHand: { x: 200, y: 300, width: 50, height: 60, confidence: .8 } },
  })
  assert.deepEqual(result.directRoiIds, ['leftHand'])
  assert.deepEqual(result.poseFallbackRoiIds, ['rightHand'])
  assert.equal(result.roiSet.mainRois[0].x, .2)
  assert.equal(result.roiSet.mainRois[1], rois[1])
})
test('smaller default search and low confidence diagnostics stay separate from formal selection', () => {
  const small = handSearchWindows(landmarks(), 1000, 1000)
  const large = handSearchWindows(landmarks(), 1000, 1000, .65)
  assert.ok(small[0].width < large[0].width)
  const win = { x: 100, y: 200, width: 200, height: 200, span: 150, center: { x: 200, y: 300 } }
  const detections = [{ x: 70, y: 75, width: 50, height: 50, confidence: .07 }]
  assert.equal(selectLocalHandDetection(detections, win), null)
  assert.equal(localHandCandidates(detections, win, .03, .1)[0].confidence, .07)
})
test('missing or off-frame Pose wrists require review instead of a fallback pass', () => {
  const raw = landmarks()
  raw[16] = point(1.2, .5, .9)
  assert.deepEqual(splitPoseHandFallback(['leftHand', 'rightHand'], raw), {
    poseFallbackRoiIds: ['leftHand'], reviewRoiIds: ['rightHand'],
  })
})
