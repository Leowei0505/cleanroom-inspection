import * as ort from 'onnxruntime-web/wasm'

import { PERSON_DETECTOR_CONFIG } from './personDetectionService.js'
import { initializeYoloPpeSession } from './yoloPpeDetectionService.js'
import { ROI7_MODEL_VERSION, ROI7_MODEL_URL, ROI7_MODEL_SHA256, ROI7_CONFIG } from './roi7LocalizationService.js'

export async function prepareRoi7() {
  await Promise.all([
    initializeYoloPpeSession(PERSON_DETECTOR_CONFIG),
    initializeYoloPpeSession({
      modelVersion: ROI7_MODEL_VERSION, modelUrl: ROI7_MODEL_URL,
      modelSha256: ROI7_MODEL_SHA256, config: ROI7_CONFIG,
    }),
    load(),
  ])
}

// Detector initialization configures shared WASM before the first asynchronous fetch.
let ready
function load() {
  ready ??= Promise.all([
    import('./roi7Cv.js').then(m => m.initialized),
    loadClassifier(),
  ]).catch(error => { ready = null; throw error })
  return ready
}

async function loadClassifier() {
  // Fetch in parallel with WASM initialization instead of waiting for the backend.
  const response = await fetch(import.meta.env.BASE_URL + 'models/roi7-classifier-498.onnx')
  if (!response.ok) throw new Error(`ROI7 classifier HTTP ${response.status}`)
  const model = new Uint8Array(await response.arrayBuffer())
  return ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
}

const N = 128 * 128
function percentile(values, q) {
  values.sort((a,b) => a-b)
  const k = (values.length-1)*q
  return values[Math.floor(k)] + (values[Math.ceil(k)]-values[Math.floor(k)])*(k%1)
}

function separated(mask, transpose = false, minimum = 2) {
  let count = 0
  for (let y=0; y<128; y++) {
    let runs = 0, prev = 0
    for (let x=0; x<128; x++) {
      const v = mask[transpose ? x*128+y : y*128+x]
      if (v && !prev) runs++
      prev = v
    }
    if (runs >= minimum) count++
  }
  return count/128
}

function glove(cv, keep, raw, mask, hue, cyan, ratio, prob) {
  const binary = keep(cv.matFromArray(128,128,cv.CV_8U,mask))
  const kernel = size => keep(cv.Mat.ones(size,size,cv.CV_8U))
  cv.morphologyEx(binary,binary,cv.MORPH_CLOSE,kernel(3))
  const contours = keep(new cv.MatVector())
  cv.findContours(binary,contours,keep(new cv.Mat()),cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)
  let pass = prob >= .5
  if (contours.size()) {
    let index = 0, area = -1
    for (let i=0; i<contours.size(); i++) {
      const c = contours.get(i)
      const a = cv.contourArea(c)
      c.delete()
      if (a > area) { area = a; index = i }
    }
    const hull = keep(new cv.Mat())
    cv.convexHull(keep(contours.get(index)),hull)
    const solidity = area/Math.max(1,cv.contourArea(hull))
    const fill = keep(cv.Mat.zeros(128,128,cv.CV_8U))
    cv.drawContours(fill,contours,index,new cv.Scalar(1),-1)
    const gap = separated(fill.data)
    if (prob >= .2 && (area<3200 || gap>.18 || solidity<.85)) pass = true
    if (area>3200 && solidity>.83 && gap<=.18 && separated(fill.data,true)<=.18 &&
        hue.length && percentile(hue,.5)>.58 && cyan>.25 && prob<.95) pass = false
  }
  if (prob>=.35 && prob<.5 && ratio<.05) {
    const light = keep(new cv.Mat()), hsv = keep(new cv.Mat())
    cv.cvtColor(raw,light,cv.COLOR_RGB2GRAY)
    cv.threshold(light,light,0,1,cv.THRESH_BINARY | cv.THRESH_OTSU)
    cv.morphologyEx(light,light,cv.MORPH_OPEN,kernel(5))
    cv.cvtColor(raw,hsv,cv.COLOR_RGB2HSV)
    const sat = [], pixels = hsv.data, flags = light.data
    for (let i=0;i<N;i++) if (flags[i]) sat.push(pixels[i*3+1])
    if (sat.length/N>.22 && separated(flags,false,3)>.08 && percentile(sat,.5)<55) pass = true
  }
  return pass
}

function classify(cv, keep, raw, gain, i, prob, estimated) {
  if (!raw || !Number.isFinite(prob)) return '待複核'
  const mask = new Uint8Array(N), hue = [], pixels = raw.data
  let cyan = 0, cap = 0
  for (let j=0;j<N;j++) {
    const r = Math.min(255,Math.round(pixels[3*j]*gain[0]))
    const g = Math.min(255,Math.round(pixels[3*j+1]*gain[1]))
    const b = Math.min(255,Math.round(pixels[3*j+2]*gain[2]))
    if (b-r>25 && b-g>8) hue.push((g-r)/(b-r))
    if (b-r>20 && b-g>7) mask[j]=1
    if (g-r>30 && b-g>10) cyan++
    if (b-r>45 && g-r>20) cap++
  }
  const ratio = hue.length/N
  if ((estimated && prob<.98) || (i>=5 && (ratio<.03 || (ratio<.1 && prob<.98)))) return '待複核'
  if (i===0 && cap/N>.2) return 'NG'
  const pass = i===3 || i===4 ? glove(cv,keep,raw,mask,hue,cyan/N,ratio,prob) : prob>=.5
  return pass ? 'PASS' : 'NG'
}

export async function judgeRoi7(image, items, boxes, pose) {
  const startedAt = performance.now()
  const [{cv},session] = await load()
  const ordered = items.map(item => boxes.find(box => box?.id === item.id))
  const w = image.naturalWidth || image.videoWidth || image.width
  const h = image.naturalHeight || image.videoHeight || image.height
  const allocated = []
  const keep = m => { allocated.push(m); return m }
  const stride = 160*160*3
  const pixels = new Uint8Array(7*stride)
  const gain = [1,1,1]
  try {
    const src = keep(new cv.Mat()), rgb = keep(new cv.Mat()), temp = keep(new cv.Mat())
    const canvas = document.createElement('canvas')
    const bounds = Array(7).fill(null)
    const crops = ordered.map((box,i) => {
      if (!box) return null
      const x = Math.max(0,Math.floor(w*box.x)), y = Math.max(0,Math.floor(h*box.y))
      canvas.width = Math.max(0,Math.min(w,Math.ceil(w*(box.x+box.width)))-x)
      canvas.height = Math.max(0,Math.min(h,Math.ceil(h*(box.y+box.height)))-y)
      if (!canvas.width || !canvas.height) return null
      bounds[i] = {
        ...box, x: x/w, y: y/h, width: canvas.width/w, height: canvas.height/h,
        pixels: { x, y, width: canvas.width, height: canvas.height },
      }
      const ctx = canvas.getContext('2d',{willReadFrequently:true})
      ctx.drawImage(image,x,y,canvas.width,canvas.height,0,0,canvas.width,canvas.height)
      src.create(canvas.height,canvas.width,cv.CV_8UC4)
      src.data.set(ctx.getImageData(0,0,canvas.width,canvas.height).data)
      cv.cvtColor(src,rgb,cv.COLOR_RGBA2RGB)
      cv.resize(rgb,temp,new cv.Size(160,160))
      pixels.set(temp.data,i*stride)
      if (i===2) {
        cv.resize(rgb,temp,new cv.Size(64,64))
        for (let c=0;c<3;c++) {
          const ref = percentile(temp.data.filter((_,j)=>j%3===c),.8)
          gain[c] = Math.min(1.85,Math.max(.65,[193,190,173][c]/Math.max(1,ref)))
        }
      }
      const raw = keep(new cv.Mat())
      cv.resize(rgb,raw,new cv.Size(128,128))
      return raw
    })
    const hist = new Float32Array(384)
    const white = [0, 0]
    // Adapt neutral footwear to dim lighting only when the garment provides a reference.
    const whiteFloor = Math.max(88, 120 / Math.max(1, Math.min(...gain)))
    const hsv = keep(new cv.Mat())
    for (let side = 0; side < 2; side++) {
      const shoe = keep(cv.matFromArray(160,160,cv.CV_8UC3,pixels.subarray((5+side)*stride,(6+side)*stride)))
      cv.cvtColor(shoe,hsv,cv.COLOR_RGB2HSV)
      const rgbData = shoe.data, data = hsv.data
      for (let j=0;j<stride;j+=3) {
        const lo = Math.min(rgbData[j],rgbData[j+1],rgbData[j+2])
        if (lo>whiteFloor && data[j+2]-lo<35) white[side]++
        hist[side*192+Math.floor(data[j]/15)*16+(data[j+1]>>6)*4+(data[j+2]>>6)]++
      }
    }
    for (let j=0;j<hist.length;j++) hist[j]=Math.sqrt(hist[j]/25600)
    const inferenceStartedAt = performance.now()
    const outputs = await session.run({
      pixels:new ort.Tensor('uint8',pixels,[7,160,160,3]),
      hist:new ort.Tensor('float32',hist,[2,192]),
    })
    const modelInferenceMs = roundElapsedMs(inferenceStartedAt)
    const {prob, guard, new_scores: scores} = outputs
    const postprocessStartedAt = performance.now()
    const previous = crops.map((raw,i)=> {
      if (!raw || !Number.isFinite(guard.data[i])) return '待複核'
      if (guard.data[i] < .25) return ordered[i]?.estimated ? '待複核' : 'NG'
      // Only an old NG overrides the new head for mask, suit and gloves.
      // Above these cutoffs the legacy rules cannot emit NG.
      if ((i===1 || i===2) && prob.data[i]>=.5) return 'PASS'
      if ((i===3 || i===4) && prob.data[i]>=.95) return 'PASS'
      return classify(cv,keep,raw,gain,i,prob.data[i],ordered[i]?.estimated)
    })
    const labels = previous.map((old,i)=>{
      if (!crops[i]) return '待複核'
      if (old==='NG') return old
      const ng=scores.data[2*i], review=scores.data[2*i+1]
      if (!Number.isFinite(ng) || !Number.isFinite(review)) return '待複核'
      const next = Math.max(ng,review)<=0 ? 'PASS' : ng>=review ? 'NG' : '待複核'
      if (i>=5 && old==='待複核') {
        if (next==='PASS' && white[i-5]<10240) return old
        // Estimated boxes can still show ordinary shoes. Keep borderline
        // or occlusion-like logits in review, independently for each foot.
        if (next==='NG' && ordered[i].estimated && !(ng>=3 && review<=-1)) return old
      }
      return next
    })
    const decision = labels.includes('NG') ? 'NG' : !pose || labels.includes('待複核') ? '待複核' : 'PASS'
    const classifierWallMs = roundElapsedMs(startedAt)
    return {
      labels,
      decision,
      crops: bounds,
      preprocessingMs: Math.max(0, roundElapsedMs(startedAt) - roundElapsedMs(inferenceStartedAt)),
      modelInferenceMs,
      postprocessingMs: roundElapsedMs(postprocessStartedAt),
      classifierWallMs,
    }
  } finally {
    allocated.reverse().forEach(m => m.delete())
  }
}

function roundElapsedMs(startedAt) {
  return Math.round((performance.now() - startedAt) * 10) / 10
}

