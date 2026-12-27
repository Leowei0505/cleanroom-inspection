import { ROI7_ITEMS, fillMissingHandRoiByPose, fillMissingHandRoiBySymmetry,
  fillMissingShoeRoiByPose, fillMissingShoeRoiBySymmetry } from './roi7LocalizationService.js'

const reliable = p => Number.isFinite(p?.x) && Number.isFinite(p.y) && (p.visibility ?? 1) >= .45
const inside = p => reliable(p) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
const mid = (a,b) => ({ x:(a.x+b.x)/2, y:(a.y+b.y)/2 })

// All distances are measured in shoulder widths in the original image.
export function localizeRoi49(raw, p) {
  const issues = [], rejected = []
  const result = { ...raw, issues, rejected }
  if (!raw.available || !raw.personBox || !p || ![p.leftShoulder,p.rightShoulder,p.leftHip,p.rightHip].every(inside)) {
    issues.push('請完整入鏡並正面站立')
    return result
  }
  const {width:w,height:h} = raw.sourceSize
  const shoulder = mid(p.leftShoulder,p.rightShoulder)
  const hip = mid(p.leftHip,p.rightHip)
  const sx = Math.abs(p.leftShoulder.x-p.rightShoulder.x)
  const sy = sx*w/h
  const torso = hip.y-shoulder.y
  if (torso < .07 || sy < torso*.43) {
    issues.push('請正面朝向鏡頭站立')
    return result
  }
  const sides = ['right','left']
  const feet = sides.map(side => p[side+'Ankle'])
  const hands = sides.map(side => p[side+'Wrist'])
  if (raw.personBox.height < .5) issues.push('請靠近相機，保持全身入鏡')
  if (Math.abs(shoulder.x-.5) > .24) issues.push('請站在畫面中央')
  if (!inside(p.nose) || p.nose.y < .27*sy || feet.some(a => a?.y > 1) ||
      sides.some((side,i) => !raw.boxes[i+5] && !inside(feet[i]) && !inside(p[side+'FootIndex']))) {
    issues.push('請往後站，讓頭頂和雙腳完整入鏡')
  }
  if (feet.every(inside) && Math.abs(feet[0].x-feet[1].x)>1.7*sx) issues.push('請雙腳自然站立')
  if (hands.every(inside) && Math.max(...hands.map(a=>a.y)) < hip.y &&
      (hands[1].x-hands[0].x)*Math.sign(p.leftShoulder.x-p.rightShoulder.x)<.25*sx) {
    issues.push('請放下雙手，避免交叉遮擋')
  }

  const eyes = [p.leftEye,p.rightEye].every(inside) ? mid(p.leftEye,p.rightEye) : null
  const mouth = [p.mouthLeft,p.mouthRight].every(inside) ? mid(p.mouthLeft,p.mouthRight) : null
  const face = eyes && inside(p.nose) && eyes.y < shoulder.y
  const anchors = [
    face ? {x:eyes.x,y:eyes.y-.26*sy} : null,
    face && mouth ? mid(p.nose,mouth) : null,
    mid(shoulder,hip),
    ...sides.map(side => [p[side+'Index'],p[side+'Pinky'],p[side+'Wrist']].find(inside)),
    ...sides.map(side => [p[side+'FootIndex'],p[side+'Heel'],p[side+'Ankle']].find(inside)),
  ]
  function valid(b,i) {
    const a=anchors[i]
    if (!a) return true
    const dx=Math.abs(b.x+b.width/2-a.x)/sx
    const dy=Math.abs(b.y+b.height/2-a.y)/sy
    if (i===2) return dx<.65 && a.y>=b.y-.1*sy && a.y<=b.y+b.height+.1*sy
    if (i<2) return dx<.46 && dy<.47
    if (i<5 && b.confidence<.8 && b.y+b.height<a.y && dy>.27) return false
    // Pose may stop at a long cuff. Only extend along a visible lowered arm,
    // with the candidate close to the same-side finger and above the knee.
    if ((i===3 || i===4) && b.confidence>=.65 && b.confidence<.8 &&
        dx<.22 && dy<.72 && b.y>a.y && b.y-a.y<.42*sy) {
      const side=sides[i-3]
      const wrist=p[side+'Wrist'], elbow=p[side+'Elbow'], knee=p[side+'Knee']
      if ([elbow,wrist,knee].every(inside) && wrist.y>elbow.y && a.y>wrist.y &&
          b.y+b.height/2<knee.y && b.y<hip.y+.55*torso) {
        const vx=(wrist.x-elbow.x)/sx, vy=(wrist.y-elbow.y)/sy
        const hx=(b.x+b.width/2-wrist.x)/sx, hy=(b.y+b.height/2-wrist.y)/sy
        if (vx*hx+vy*hy>.9*Math.hypot(vx,vy)*Math.hypot(hx,hy)) return true
      }
    }
    // A high-confidence hand can be more accurate than a displaced wrist.
    const tolerance = i>=5 ? .54 : b.confidence>=.8 ? 1.05 : b.confidence>=.6 ? .55 : .32
    return Math.hypot(dx,dy) <= tolerance && (i>=5 || b.y < hip.y+torso*.78)
  }
  const boxes=raw.boxes.map((b,i)=>{
    if (!b || valid(b,i)) return b
    rejected.push(b)
    return raw.detections.filter(d=>d.classId===i && !raw.excludedCandidates.includes(d))
      .sort((a,b)=>b.confidence-a.confidence)
      .map(d=>({...ROI7_ITEMS[i],x:d.x/w,y:d.y/h,width:d.width/w,height:d.height/h,confidence:d.confidence}))
      .find(candidate=>valid(candidate,i)) || null
  })
  // Two nearly identical detections cannot represent two separate limbs.
  for (const i of [3,5]) {
    const a=boxes[i], b=boxes[i+1]
    if (!a || !b || !anchors[i] || !anchors[i+1]) continue
    const overlap = Math.max(0, Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))
      * Math.max(0, Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y))
    if (overlap < .75*Math.min(a.width*a.height,b.width*b.height)) continue
    const distance = (box,point) => Math.hypot((box.x+box.width/2-point.x)/sx,(box.y+box.height/2-point.y)/sy)
    const drop = distance(a,anchors[i])>distance(b,anchors[i+1]) ? i : i+1
    rejected.push(boxes[drop])
    boxes[drop]=null
    // When both feet project onto one detection, use the other crop's
    // dimensions and reflect its offset around the two visible toe tips.
    if (i===5 && feet.every(inside) && sides.every(side=>inside(p[side+'FootIndex']))) {
      const other=boxes[drop===5 ? 6 : 5]
      const x=p.leftFootIndex.x+p.rightFootIndex.x-other.x-other.width
      const y=other.y+anchors[drop].y-anchors[drop===5 ? 6 : 5].y
      if (x>=0 && x+other.width<=1 && y>=0 && y+other.height<=1 &&
          Math.abs(x-other.x)>.7*other.width && Math.abs(y-other.y)<other.height) {
        boxes[drop]={...ROI7_ITEMS[drop], x,y,width:other.width,height:other.height,
          estimated:true,confidence:null,source:'pose_toe_symmetry_estimate'}
      }
    }
  }
  function estimate(i,cx,top,bottom,width) {
    const x=Math.max(0,cx-width/2), y=Math.max(0,top)
    const bw=Math.min(1,cx+width/2)-x, bh=Math.min(1,bottom)-y
    if (!boxes[i] && bw>.01 && bh>.01) boxes[i]={...ROI7_ITEMS[i],x,y,width:bw,height:bh,
      estimated:true,source:'pose_body_estimate',confidence:null}
  }
  if (face) {
    estimate(0,eyes.x,eyes.y-.54*sy,eyes.y+.015*sy,.7*sx)
    if (mouth && p.nose.y<shoulder.y && mouth.y<shoulder.y)
      estimate(1,(p.nose.x+mouth.x)/2,eyes.y+.025*sy,mouth.y+.2*sy,.57*sx)
  }
  estimate(2,(shoulder.x+hip.x)/2,shoulder.y-.23*sy,hip.y+.8*torso,1.12*sx)
  let localized = {...result,boxes}
  for (const fill of [fillMissingHandRoiByPose,fillMissingHandRoiBySymmetry,fillMissingShoeRoiByPose,fillMissingShoeRoiBySymmetry]) {
    localized=fill(localized,p)
  }
  // Never mirror a shoe into an empty strip of floor when a leg is off camera.
  localized.boxes=localized.boxes.map((b,i)=>{
    if (!b?.estimated || i<3) return b
    if (i>=5 && feet[i-5]?.y>1) return null
    if (b.source==='bilateral_symmetry_estimate' && !valid(b,i)) return null
    return b
  })
  return localized
}
