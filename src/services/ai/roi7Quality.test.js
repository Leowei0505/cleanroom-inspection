import test from 'node:test'
import assert from 'node:assert/strict'
import {localizeRoi49} from './roi7Quality.js'
import {ROI7_ITEMS} from './roi7LocalizationService.js'

function scene(){
  const p={nose:{x:.5,y:.17},leftEye:{x:.54,y:.14},rightEye:{x:.46,y:.14},
    mouthLeft:{x:.52,y:.2},mouthRight:{x:.48,y:.2}}
  for (const [side,x] of [['right',.4],['left',.6]]) {
    for (const [name,y] of Object.entries({Shoulder:.29,Hip:.55,Elbow:.42,Wrist:.6,Index:.65,Ankle:.88,FootIndex:.94})) {
      p[side+name]={x,y,visibility:1}
    }
  }
  const raw={available:true,sourceSize:{width:1000,height:1000},personBox:{x:.3,y:.03,width:.4,height:.93},
    boxes:Array(7).fill(null),detections:[],excludedCandidates:[]}
  return {raw,p}
}
test('upper-body fallback requires visible anchors and preserves missing input',()=>{
  const {raw,p}=scene()
  const out=localizeRoi49(raw,p)
  assert.ok(out.boxes.every(b=>b?.estimated))
  assert.ok(raw.boxes.every(b=>!b))
  delete p.nose
  assert.equal(localizeRoi49(raw,p).boxes[1],null)
  assert.ok(localizeRoi49(raw,null).issues.length)
})
test('hand on shoe is replaced by another candidate from the same class',()=>{
  const {raw,p}=scene()
  raw.boxes[4]={...ROI7_ITEMS[4],x:.58,y:.88,width:.05,height:.06,confidence:.91}
  raw.detections.push({classId:4,x:580,y:600,width:50,height:70,confidence:.45})
  const out=localizeRoi49(raw,p)
  assert.equal(out.boxes[4].confidence,.45)
  assert.equal(out.rejected.length,1)
})
test('crossed arms and off-camera feet require retake',()=>{
  const {raw,p}=scene()
  p.leftWrist={x:.4,y:.4}
  p.rightWrist={x:.6,y:.43}
  assert.ok(localizeRoi49(raw,p).issues.some(s=>s.includes('雙手')))
  p.leftAnkle.y=1.4
  assert.equal(localizeRoi49(raw,p).boxes[6],null)
  assert.ok(localizeRoi49(raw,p).issues.some(s=>s.includes('往後')))
})

test('an aligned glove below a shortened Pose hand survives, but a shoe or lateral candidate does not',()=>{
  const {raw,p}=scene()
  p.leftHip.y=p.rightHip.y=.62
  p.leftKnee={x:.6,y:.8}
  const glove={...ROI7_ITEMS[4],x:.56,y:.72,width:.08,height:.10,confidence:.75}
  raw.boxes[4]=glove
  assert.equal(localizeRoi49(raw,p).boxes[4],glove)
  for(const change of [{x:.66},{y:.76},{confidence:.55}]){
    const bad={...glove,...change}
    raw.boxes[4]=bad
    assert.ok(localizeRoi49(raw,p).rejected.includes(bad))
  }
  raw.boxes[4]=glove
  p.leftElbow.x=.42
  assert.ok(localizeRoi49(raw,p).rejected.includes(glove))
})
