import test from 'node:test'
import assert from 'node:assert/strict'
import { addDetectedFootRois, recoverPoseFeet, recoverShoePixels, needsFootRecovery, lowerLegSearch } from '../src/services/ai/footRoiFallbackService.js'

const p = (x,y,visibility=.9) => ({x,y,visibility})
const pose = {
  leftShoulder:p(.35,.3), rightShoulder:p(.65,.3),
  leftKnee:p(.35,.65), rightKnee:p(.65,.65),
  leftAnkle:p(.35,.88), rightAnkle:p(.65,.88),
  leftHeel:p(.35,.89), leftFootIndex:p(.34,.97),
}
const right = { id:'rightFoot', x:.56, y:.83, width:.17, height:.17 }
const missing = { mainRois:[right] }
const clipped = { id:'leftFoot', x:.28, y:.83, width:.15, height:.17,
  quality:{ valid:false, reasonCode:'roi_clipped', requested:{ width:.15, height:.19 } } }
const set = {mainRois:[clipped,right],displayRois:[clipped,right]}
test('recover clipped padding even for a full pose, without changing the source',()=>{
  const next = recoverPoseFeet(set,pose,1000,1000)
  assert.equal(next.leftFoot.quality.reasonCode,'shoe_padding_trimmed')
  assert.equal(needsFootRecovery(next),false)
  assert.equal(next.displayRois.find(r=>r.id==='leftFoot'),next.leftFoot)
  assert.equal(clipped.quality.valid,false)
})
test('out-of-frame toes and heavily clipped boxes need additional evidence',()=>{
  assert.equal(recoverPoseFeet(set,{...pose,leftFootIndex:p(.35,1.02)},1000,1000),set)
  const small = {mainRois:[right,{...clipped,height:.08}]}
  assert.equal(recoverPoseFeet(small,pose,1000,1000),small)
})
test('moderate foot point uses knee support and never guesses both missing feet',()=>{
  const weak={...pose,leftHeel:p(.35,.90,.42),leftFootIndex:null}
  assert.equal(recoverPoseFeet(missing,weak,1000,1000).leftFoot.quality.reasonCode,'shoe_pose_support')
  assert.equal(recoverPoseFeet(missing,{...weak,leftHeel:null},1000,1000),missing)
  assert.equal(lowerLegSearch({},1000,1000),null)
})
test('reject opposite-side detection and replace only the unusable ROI',()=>{
  const det={x:300,y:880,width:95,height:110,confidence:.93,context:true}
  assert.equal(addDetectedFootRois(set,pose,[{...det,x:600}],1000,1000),set)
  const next=addDetectedFootRois(set,pose,[det],1000,1000)
  assert.equal(next.leftFoot.quality.reasonCode,'shoe_context_fallback')
  assert.equal(next.mainRois.length,2)
})
test('lower-leg search requires localized blue evidence, never returns a verdict',()=>{
  const data=new Uint8ClampedArray(96*96*4)
  const canvas=()=>({getContext:()=>({drawImage(){},getImageData:()=>({data})})})
  assert.equal(recoverShoePixels(missing,pose,{},1000,1000,canvas),missing)
  for(let y=32;y<80;y++) for(let x=30;x<72;x++) data.set([15,96,149,255],4*(96*y+x))
  const next=recoverShoePixels(missing,pose,{},1000,1000,canvas)
  assert.equal(next.leftFoot.quality.reasonCode,'shoe_pixel_support')
  assert.equal(next.leftFoot.status,undefined)
  assert.equal(next.mainRois[0],right)
})
test('do not bypass failed posture or torso checks',()=>{
  const blocked={...missing,unavailableReason:'posture_invalid'}
  assert.equal(needsFootRecovery(blocked),false)
  assert.equal(recoverPoseFeet(blocked,pose,1000,1000),blocked)
})
