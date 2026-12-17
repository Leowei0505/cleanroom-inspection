const ids = ['leftFoot', 'rightFoot']
const visible = (p, min = .5) => p && Number.isFinite(p.x) && Number.isFinite(p.y)
  && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 && p.visibility >= min
const usable = r => r && r.quality?.valid !== false && r.width > 0 && r.height > 0
  && r.x >= 0 && r.y >= 0 && r.x + r.width <= 1.000001 && r.y + r.height <= 1.000001
const foot = (set, id) => set?.mainRois?.find(r => r.id === id)
export const needsFootRecovery = set => !!set && !set.unavailableReason && ids.some(id => !usable(foot(set,id)))

function replace(set, roi) {
  const update = list => [...list.filter(r => r.id !== roi.id), roi]
  const mainRois = update(set.mainRois || [])
  return { ...set, [roi.id]: roi, mainRois, analysisRois: mainRois,
    displayRois: update(set.displayRois || mainRois) }
}

function frame(points, width, height) {
  if (!visible(points?.leftShoulder) || !visible(points?.rightShoulder) || !(width > 0 && height > 0)) return null
  const span = Math.hypot((points.leftShoulder.x - points.rightShoulder.x) * width,
    (points.leftShoulder.y - points.rightShoulder.y) * height)
  if (!Number.isFinite(span) || span < 12) return null
  const pixel = p => ({ x: p.x * width, y: p.y * height })
  const anchors = ids.map(id => {
    const side = id.replace('Foot','')
    const [ankle, heel, toe, knee] = ['Ankle','Heel','FootIndex','Knee'].map(k => points[side+k])
    const support = [heel,toe].filter(p => visible(p))
    if (visible(ankle) || (visible(ankle,.3) && (support.length || visible(knee)))) return pixel(ankle)
    // A weak ankle can guide detector search only when consistent with the lower leg.
    if (visible(ankle,.2) && visible(knee) && ankle.y>knee.y &&
        Math.abs(ankle.x-knee.x)*width < span*.5 && (ankle.y-knee.y)*height < span*1.35) return pixel(ankle)
    return support.length === 2 ? pixel(heel) : null
  })
  return { span, pixel, anchors }
}

function box(id, x, y, w, h, width, height, reasonCode, qualityScore, landmarksUsed) {
  const left = Math.max(0,x), top = Math.max(0,y)
  const dx = Math.min(width,x+w)-left, dy = Math.min(height,y+h)-top
  if (!(dx >= 8 && dy >= 8 && dx*dy >= .8*w*h)) return null
  return { id, label: id === 'leftFoot' ? '左腳' : '右腳', x:left/width, y:top/height, width:dx/width, height:dy/height,
    quality:{ valid:true, reasonCode, qualityScore, landmarksUsed, clipped:dx<w || dy<h } }
}

export function recoverPoseFeet(set, points, width, height) {
  const f = frame(points,width,height)
  if (!f || !needsFootRecovery(set)) return set
  for (const [i,id] of ids.entries()) {
    const old = foot(set,id)
    if (usable(old)) continue
    const side = id.replace('Foot','')
    const names = ['Ankle','Heel','FootIndex'].map(k => side+k)
    const used = names.filter(k => visible(points[k],.3))
    const strong = used.filter(k => visible(points[k]))
    const anchor = f.anchors[i]
    if (!anchor || used.length < 2 || !strong.length) continue
    const pts = used.map(k => f.pixel(points[k]))
    if (pts.some(p => Math.hypot(p.x-anchor.x,p.y-anchor.y) > f.span*.85)) continue
    const other = f.anchors[1-i]
    if (other && Math.hypot(other.x-anchor.x,other.y-anchor.y)<.12*f.span) continue
    const req = old?.quality?.requested
    let roi
    if (old?.quality?.reasonCode === 'roi_clipped' && req && strong.length>=2
        && visible(points[side+'FootIndex']) && visible(points[side+'Ankle'])
        && old.width*old.height >= .8*req.width*req.height
        && pts.every(p => p.x>=2 && p.x<=width-2 && p.y>=2 && p.y<=height-2)) {
      roi = { ...old, quality:{...old.quality, valid:true,reasonCode:'shoe_padding_trimmed'} }
    } else if (!old && (strong.length >= 2 || visible(points[side+'Knee']))) {
      const xs=pts.map(p=>p.x), ys=pts.map(p=>p.y), pad=f.span*.14
      const knee=points[side+'Knee']
      if (visible(knee) && !visible(points[side+'FootIndex'])) {
        const k=f.pixel(knee)
        const dx=anchor.x-k.x, dy=anchor.y-k.y
        if (dy<=0) continue
        xs.push(anchor.x+Math.max(-pad,Math.min(pad,dx*.2)))
        ys.push(anchor.y+Math.min(.23*f.span,dy*.35))
      }
      roi=box(id,Math.min(...xs)-pad,Math.min(...ys)-pad,Math.max(...xs)-Math.min(...xs)+2*pad,
        Math.max(...ys)-Math.min(...ys)+2*pad,width,height,'shoe_pose_support',.5,used)
    }
    if (usable(roi)) set=replace(set,roi)
  }
  return set
}

// Detector boxes are localization evidence only. Never assign the same shoe to both sides.
export function addDetectedFootRois(set, points, detections, width, height) {
  const f=frame(points,width,height)
  if (!f || !needsFootRecovery(set) || !Array.isArray(detections)) return set
  const used=new Set()
  for (const [i,id] of ids.entries()) {
    const ankle=f.anchors[i], other=f.anchors[1-i]
    if (!ankle || usable(foot(set,id))) continue
    const candidates=[]
    for (const d of detections) {
      if (used.has(d) || ![d.x,d.y,d.width,d.height,d.confidence].every(Number.isFinite)
        || d.confidence<.25 || d.width<8 || d.height<8 || Math.max(d.width,d.height)>f.span) continue
      const x=d.x+d.width/2, y=d.y+d.height/2
      const distance=Math.hypot(x-ankle.x,y-ankle.y)
      const weak = !visible(points[id.replace('Foot','Ankle')],.3)
      if (weak && (d.confidence<.5 || distance>f.span*.4)) continue
      if (distance>f.span*.65 || y<ankle.y-f.span*.18 || (other && Math.hypot(x-other.x,y-other.y)<=distance)) continue
      const taken=foot(set,ids[1-i])
      if (usable(taken) && x/width>=taken.x && x/width<=taken.x+taken.width && y/height>=taken.y && y/height<=taken.y+taken.height) continue
      candidates.push({d,distance})
    }
    for (const {d} of candidates.sort((a,b)=>a.distance-b.distance)) {
      const pad=Math.max(0,(24-d.width)/2), vertical=Math.max(0,(40-d.height)/2)
      const roi=box(id,d.x-pad,d.y-vertical,d.width+2*pad,d.height+2*vertical,width,height,
        d.context ? 'shoe_context_fallback':'shoe_detection_fallback',d.confidence,
        [id.replace('Foot',visible(points[id.replace('Foot','Ankle')],.3)?'Ankle':'Heel')])
      if (roi) {set=replace(set,roi);used.add(d);break}
    }
  }
  return set
}

export function lowerLegSearch(points,width,height) {
  const f=frame(points,width,height)
  if (!f) return null
  const list=f.anchors.filter(Boolean)
  if (!list.length) return null
  const x=Math.max(0,Math.min(...list.map(p=>p.x))-f.span*.8)
  const y=Math.max(0,Math.min(...list.map(p=>p.y))-f.span*.55)
  return {x:x/width,y:y/height,width:(Math.min(width,Math.max(...list.map(p=>p.x))+f.span*.8)-x)/width,
    height:(Math.min(height,Math.max(...list.map(p=>p.y))+f.span*.85)-y)/height}
}

// Search only below a reliable knee. A blue patch proposes a crop, never a PASS.
export function recoverShoePixels(set, points, image, width, height, makeCanvas = () => document.createElement('canvas')) {
  const f = frame(points,width,height)
  if (!f || !needsFootRecovery(set)) return set
  const knees = ['leftKnee','rightKnee'].map(k => points[k])
  if (!knees.every(k => visible(k)) || Math.abs(knees[0].x-knees[1].x)*width < f.span*.18) return set
  const canvas = makeCanvas()
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext('2d', { willReadFrequently:true })
  for (const [i,id] of ids.entries()) {
    if (usable(foot(set,id))) continue
    const k = f.pixel(knees[i])
    const ankle = points[id.replace('Foot','Ankle')]
    if (!visible(ankle,0) || ankle.y*height <= k.y) continue
    const a = f.pixel(ankle)
    const span = f.span
    if (Math.abs(a.x-k.x) > span*.55 || a.y-k.y > span*1.35) continue
    const x = Math.max(0,a.x-.36*span)
    const y = Math.max(k.y,a.y-.16*span)
    const w = Math.min(width,a.x+.36*span)-x
    const h = Math.min(height,a.y+.6*span)-y
    if (w<24 || h<40) continue
    ctx.drawImage(image,x,y,w,h,0,0,96,96)
    const data = ctx.getImageData(0,0,96,96).data
    let minX=96,minY=96,maxX=0,maxY=0,count=0
    for (let p=0; p<96*96; p++) {
      const r=data[p*4],g=data[p*4+1],b=data[p*4+2]
      if (b<55 || b-r<28 || b-g<5 || g-r<12) continue
      const u=p%96,v=Math.floor(p/96)
      minX=Math.min(minX,u)
      maxX=Math.max(maxX,u)
      minY=Math.min(minY,v)
      maxY=Math.max(maxY,v)
      count++
    }
    if (count<460 || maxX-minX<14 || maxY-minY<14 ||
        count<.25*(maxX-minX+1)*(maxY-minY+1)) continue
    const cx=x+(minX+maxX)*w/192, cy=y+(minY+maxY)*h/192
    const other = f.pixel(knees[1-i])
    if (Math.abs(cx-k.x)>=Math.abs(cx-other.x) || cy<a.y-.08*span) continue
    const left=Math.max(0,x+minX*w/96-.075*span)
    const top=Math.max(0,Math.min(a.y,y+minY*h/96)-.09*span)
    const right=Math.min(width,x+(maxX+1)*w/96+.075*span)
    const bottom=Math.min(height,y+(maxY+1)*h/96+.075*span)
    const roi=box(id,left,top,right-left,bottom-top,width,height,'shoe_pixel_support',
      count/9216,[id.replace('Foot','Knee'),id.replace('Foot','Ankle')])
    if (roi && right-left>=24 && bottom-top>=40) set=replace(set,roi)
  }
  return set
}
