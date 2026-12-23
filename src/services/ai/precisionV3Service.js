import * as ort from 'onnxruntime-web/wasm'
import { shouldProxyWasmInference } from './onnxRuntimePreferences.js'
import { applyV3Policy } from './precisionV3Policy'
import { initializeMobileNetFeatureExtractor } from './mobilenetFeatureService'
import { buildPrecisionFeatureMatrix } from './precisionFeatureMatrix'
import { applyLocalizedHandsToPrecisionBoxes, detectYolo11nHands, replaceHandRoisWithYoloDetections, YOLO11N_HAND_LOCALIZER_VERSION } from './yolo11nHandLocalizationService.js'
import { applyPoseGuidedHandBoxes, detectPoseGuidedYoloHands, splitPoseHandFallback } from './poseGuidedYoloHandLocalizationService.js'

const parts = {
  '頭套':['cap','fringe','earL','earR'], '口罩':['mask','nose'],
  '手套':['wristL','wristR','handL','handR'], '鞋套':['shoeL','shoeR'],
  '無塵衣':['style','collar','placket'],
}
const keys = Object.values(parts).flat()
const sessions = new Map()
const inferenceBatchSize = () => (
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1 ? 4 : Infinity
)
const headsPromises = new Map()
let batchSessionPromise = null
const norm = a => { const d = Math.max(1e-7, Math.sqrt(a.reduce((s,x)=>s+x*x,0))); return Float32Array.from(a,x=>x/d) }
const dot = (a,b) => a.reduce((s,x,i)=>s+x*b[i],0)
const add = (a,b,t=1) => [a[0]+b[0]*t,a[1]+b[1]*t]
const sub = (a,b) => [a[0]-b[0],a[1]-b[1]]
const mul = (a,t) => [a[0]*t,a[1]*t]
const mix = (a,b,t=.5) => add(mul(a,1-t),b,t)
const length = a => Math.hypot(...a)
const clamp = (x,a,b) => Math.max(a,Math.min(b,x))
const canvas = (w,h) => { const c=document.createElement('canvas'); c.width=w;c.height=h;return c }
function patch(image,box,flip=false) {
  const c=canvas(224,224), ctx=c.getContext('2d')
  const [l,t,r,b]=box
  if(flip){ctx.translate(224,0);ctx.scale(-1,1)}
  ctx.drawImage(image,l,t,r-l,b-t,0,0,224,224)
  return c
}
function sourceShoeBox(raw,w,h,j){
  const points=raw.map(q=>[q.x*w,q.y*h])
  const span=length(sub(points[11],points[12]))
  const foot=[points[27+j],points[29+j],points[31+j]]
  const lo=[0,1].map(k=>Math.min(...foot.map(a=>a[k])))
  const hi=[0,1].map(k=>Math.max(...foot.map(a=>a[k])))
  const pt=add(mix(lo,hi),[0,.05*span])
  const dx=Math.max(.50*span,hi[0]-lo[0]+.25*span)
  const dy=Math.max(.60*span,hi[1]-lo[1]+.27*span)
  const box=[Math.max(0,Math.round(pt[0]-dx/2)),Math.max(0,Math.round(pt[1]-dy/2)),
    Math.min(w,Math.round(pt[0]+dx/2)),Math.min(h,Math.round(pt[1]+dy/2))]
  return box[2]-box[0]>10 && box[3]-box[1]>10 ? box : null
}
function crops(image,raw,viewKeys=keys,version='v3') {
  const w=image.width || image.naturalWidth, h=image.height || image.naturalHeight
  if(!raw?.length || raw.length<33) throw Error('V3 無法取得人體定位')
  const p=raw.map(q=>[q.x*w,q.y*h]), s=mix(p[11],p[12]), hip=mix(p[23],p[24])
  const span=length(sub(p[11],p[12])), eyes=mix(p[2],p[5]), nose=p[0]
  const e=clamp(length(sub(p[2],p[5])),span*.17,span*.29), center=mix(nose,eyes,.6)
  const boxes={}
  function box(k,pt,dx,dy){
    const b=[Math.max(0,Math.round(pt[0]-dx/2)),Math.max(0,Math.round(pt[1]-dy/2)),Math.min(w,Math.round(pt[0]+dx/2)),Math.min(h,Math.round(pt[1]+dy/2))]
    if(b[2]-b[0]<=10 || b[3]-b[1]<=10) throw Error('V3 裁切範圍不足')
    boxes[k]=b
  }
  box('cap',add(eyes,[0,-.94*e]),3.48*e,2.85*e)
  box('fringe',add(eyes,[0,-.67*e]),2.46*e,1.39*e)
  box('nose',[nose[0],eyes[1]+.41*e],1.91*e,1.30*e)
  box('mask',add(center,[0,.68*e]),2.51*e,1.95*e)
  const neck=[s[0]*.65+eyes[0]*.35,s[1]]
  box('style',add(neck,[0,.16*span]),1.36*span,.96*span)
  box('collar',add(neck,[0,.055*span]),.85*span,.73*span)
  box('placket',add(neck,sub(hip,s),.28),.49*span,.62*(hip[1]-s[1]))
  if(version==='v4-ppt-test'){
    for(let j=0;j<2;j++){
      const shoulder=p[11+j], wrist=p[15+j]
      box('arm'+'LR'[j],mix(shoulder,wrist,.48),
        Math.abs(shoulder[0]-wrist[0])+.42*span,
        Math.abs(shoulder[1]-wrist[1])+.30*span)
    }
  }
  if(version==='v4-ppt-test'){
    box('fringe',add(eyes,[0,-.58*e]),2.60*e,1.70*e)
    for(let j=0;j<2;j++){
      const ear=p[7+j]
      box('ear'+'LR'[j],[ear[0]+(j===0?.16:-.16)*e,eyes[1]+.65*e],1.44*e,3.00*e)
    }
    box('style',add(neck,[0,.20*span]),1.48*span,1.13*span)
    box('collar',add(neck,[0,.06*span]),1.02*span,.84*span)
    box('placket',add(neck,sub(hip,s),.36),.74*span,.82*(hip[1]-s[1]))
    box('body',add(s,sub(hip,s),.36),1.62*span,.92*(hip[1]-s[1]))
  }
  const full=canvas(w,h),fc=full.getContext('2d',{willReadFrequently:true})
  fc.drawImage(image,0,0,w,h)
  const pix=fc.getImageData(0,0,w,h).data
  for(let j=0;j<2;j++){
    const side='LR'[j], ear=p[7+j]
    box('ear'+side,[ear[0]+(j===0?.19:-.19)*e,eyes[1]+.57*e],1.27*e,2.87*e)
    const wrist=p[15+j], tips=mul(add(add(p[17+j],p[19+j]),p[21+j]),1/3)
    const v=sub(tips,wrist), dir=mul(v,1/Math.max(length(v),1))
    let guess=add(wrist,dir,.11*span)
    if(raw[15+j].visibility<.8 && v[1]>0) guess[1]+=.09*span
    // Sample the same forearm search strip used by the training cropper.
    const blue=[]
    for(let i=0;i<36;i++){
      let count=0
      for(let z=0;z<15;z++){
        const pt=add(add(guess,dir,span*(-.23+.55*i/35)),[-dir[1],dir[0]],span*(-.08+.16*z/14))
        const x=Math.round(pt[0]),y=Math.round(pt[1]),idx=(y*w+x)*4
        if(x>=0&&x<w&&y>=0&&y<h){const [H,S,V]=hsv(pix[idx],pix[idx+1],pix[idx+2]); if(H>184&&H<312&&S>65/255&&V>35/255)count++}
      }
      blue.push(count/15)
    }
    let best=0,at=0
    for(let i=0;i<32;i++)if(blue[i+4]-blue[i]>best){best=blue[i+4]-blue[i];at=i+2}
    if(best>.48)guess=add(guess,dir,span*(-.23+.55*at/35))
    const bent=wrist[1]-p[13+j][1]<.36*span || v[1]<0
    if(bent)guess=mix(guess,wrist)
    box('wrist'+side,guess,(bent?.83:.55)*span,(bent?.83:.55)*span)
    box('hand'+side,add(guess,dir,.16*span),(bent?.94:.76)*span,(bent?.97:.82)*span)
    const shoeBox=sourceShoeBox(raw,w,h,j)
    if(!shoeBox) throw Error('V3 裁切範圍不足')
    boxes['shoe'+side]=shoeBox
  }
  return { views: Object.fromEntries(viewKeys.map(k=>[k,patch(image,boxes[k],k.endsWith('R'))])), boxes, width:w, height:h }
}
function hsv(r,g,b){
  const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min
  let h=0
  if(d) h=max===r?((g-b)/d)%6:max===g?(b-r)/d+2:(r-g)/d+4
  return [(h*60+360)%360,max?d/max:0,max/255]
}
function signals(c){
  const small=canvas(64,64),ctx=small.getContext('2d',{willReadFrequently:true});ctx.drawImage(c,0,0,64,64)
  const d=ctx.getImageData(0,0,64,64).data, vals=Array.from({length:6},()=>new Float32Array(4096)), yv=new Float32Array(4096)
  for(let i=0;i<4096;i++){
    const [r,g,b]=d.subarray(i*4,i*4+3),[h,s,v]=hsv(r,g,b)
    const y=.299*r+.587*g+.114*b,cr=(r-y)*.713+128,cb=(b-y)*.564+128
    yv[i]=y
    vals[0][i]=+(cr>137&&cr<185&&cb<129&&cb>70&&y>40)
    vals[1][i]=+(h>170&&h<300&&s>65/255)
    vals[2][i]=+(y<68)
    vals[4][i]=+(s>60/255);vals[5][i]=y/255
  }
  // Approximate Canny edge magnitude with a Sobel threshold.
  for(let y=1;y<63;y++)for(let x=1;x<63;x++){
    let i=y*64+x
    vals[3][i]=+(Math.abs(yv[i+1]-yv[i-1])+Math.abs(yv[i+64]-yv[i-64])>45)
  }
  const out=[]
  for(let y=0;y<4;y++)for(let x=0;x<4;x++)for(const a of vals){
    let n=0;for(let j=0;j<16;j++)for(let i=0;i<16;i++)n+=a[(y*16+j)*64+x*16+i]
    out.push(n/256)
  }
  for(const a of vals){let max=0;for(let y=0;y<64;y++){let n=0;for(let x=0;x<64;x++)n+=a[y*64+x];max=Math.max(max,n/64)}out.push(max)}
  for(const a of vals){let max=0;for(let x=0;x<64;x++){let n=0;for(let y=0;y<64;y++)n+=a[y*64+x];max=Math.max(max,n/64)}out.push(max)}
  return norm(out)
}
function skinCoverage(c){
  const small=canvas(64,64),ctx=small.getContext('2d',{willReadFrequently:true})
  ctx.drawImage(c,0,0,64,64)
  const data=ctx.getImageData(0,0,64,64).data
  let skin=0
  for(let i=0;i<4096;i++){
    const [r,g,b]=data.subarray(i*4,i*4+3)
    const y=.299*r+.587*g+.114*b,cr=(r-y)*.713+128,cb=(b-y)*.564+128
    if(cr>137&&cr<185&&cb<129&&cb>70&&y>40)skin++
  }
  return skin/4096
}
function redCoverage(c){
  const small=canvas(64,64),ctx=small.getContext('2d',{willReadFrequently:true})
  ctx.drawImage(c,0,0,64,64)
  const data=ctx.getImageData(0,0,64,64).data
  let red=0
  for(let i=0;i<4096;i++){
    const [r,g,b]=data.subarray(i*4,i*4+3),[h,s,v]=hsv(r,g,b)
    if((h<22||h>338)&&s>.35&&v>.18)red++
  }
  return red/4096
}
function tensor(c){
  const d=c.getContext('2d').getImageData(0,0,224,224).data
  const out=new Float32Array(3*224*224),mean=[.485,.456,.406],std=[.229,.224,.225]
  for(let i=0;i<224*224;i++)for(let k=0;k<3;k++)out[k*224*224+i]=(d[i*4+k]/255-mean[k])/std[k]
  return new ort.Tensor('float32',out,[1,3,224,224])
}
function batchTensor(views,names){
  const sampleSize=3*224*224, data=new Float32Array(names.length*sampleSize)
  names.forEach((name,index)=>data.set(tensor(views[name]).data,index*sampleSize))
  return new ort.Tensor('float32',data,[names.length,3,224,224])
}
function batchSession(){
  if(!batchSessionPromise){
    const base=import.meta.env.BASE_URL || '/'
    ort.env.wasm.wasmPaths={mjs:new URL('../../assets/onnxruntime/ort-wasm-simd-threaded.mjs',import.meta.url).href,wasm:base+'onnxruntime/ort-wasm-simd-threaded.wasm'}
    ort.env.wasm.numThreads=1
    ort.env.wasm.proxy=shouldProxyWasmInference()
    batchSessionPromise=ort.InferenceSession.create(base+'models/precision-v4-ppt-test/mobile-batch.onnx',{
      executionProviders:['wasm'],graphOptimizationLevel:'all'
    }).catch(error=>{batchSessionPromise=null;throw error})
  }
  return batchSessionPromise
}
export async function preloadPrecisionV4PptTest(){
  const base=import.meta.env.BASE_URL || '/'
  if(!headsPromises.has('v4-ppt-test')) headsPromises.set('v4-ppt-test',fetch(base+'models/precision-v4-ppt-test/heads.json').then(r=>{
    if(!r.ok)throw Error('V4 模型載入失敗')
    return r.json()
  }).catch(error=>{headsPromises.delete('v4-ppt-test');throw error}))
  await Promise.all([headsPromises.get('v4-ppt-test'),batchSession()])
}
async function session(name){
  if(!sessions.has(name)){
    const base=import.meta.env.BASE_URL || '/'
    ort.env.wasm.wasmPaths={mjs:new URL('../../assets/onnxruntime/ort-wasm-simd-threaded.mjs',import.meta.url).href,wasm:base+'onnxruntime/ort-wasm-simd-threaded.wasm'}
    ort.env.wasm.numThreads=1
    ort.env.wasm.proxy=shouldProxyWasmInference()
    sessions.set(name,(async()=>{
      return ort.InferenceSession.create(base+'models/precision-v3/'+name+'.onnx',{executionProviders:['wasm']})
    })().catch(e=>{sessions.delete(name);throw e}))
  }
  return sessions.get(name)
}
export function classifyPrecisionV3(image,raw){
  return classifyPrecision('v3', image, raw)
}
// Holdout-only browser benchmark. This export is not wired into production inspection.
export function classifyPrecisionV4PptTest(image,raw,{legacyRules=false}={}){
  return classifyPrecision('v4-ppt-test', image, raw, legacyRules)
}
export function classifyPrecisionV43Supplement(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v43-supplement')
}
const referencePromises = new Map()
let presencePromise = null
let presence451Promise = null
let presence46Promise = null
function loadPresence451(){
  if(!presence451Promise) presence451Promise=fetch(import.meta.env.BASE_URL+'models/precision-v451/presence.json')
    .then(r=>{if(!r.ok)throw Error('V4.5.1 裝備模型載入失敗');return r.json()})
    .catch(e=>{presence451Promise=null;throw e})
  return presence451Promise
}
function loadPresence46(){
  if(!presence46Promise) presence46Promise=fetch(import.meta.env.BASE_URL+'models/precision-v46/presence.json')
    .then(r=>{if(!r.ok)throw Error('V4.6 裝備模型載入失敗');return r.json()})
    .catch(e=>{presence46Promise=null;throw e})
  return presence46Promise
}
export function classifyPrecisionV451(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v451')
}
// PPT136 photo-only candidate. Its exported heads already include the learned
// local and style terms; keep legacy V4.6 presence and colour rules separate.
export function classifyPrecisionV46Ppt136(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v46-ppt136')
}
export function classifyPrecisionV47(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v47')
}
export function classifyPrecisionV471(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v471')
}
export function warmPrecisionV471(){
  return loadPrecisionAssets('v471').then(() => batchSession())
}
export function classifyPrecisionV472(image,raw,originalImage=null){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v472', originalImage)
}
export function warmPrecisionV472(){
  return loadPrecisionAssets('v472').then(() => batchSession())
}
export function classifyPrecisionV48(image,raw,originalImage=null){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v48', originalImage)
}
export function warmPrecisionV48(){
  return loadPrecisionAssets('v48').then(() => batchSession())
}
export function classifyPrecisionV481(image,raw,originalImage=null){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v481', originalImage)
}
export function warmPrecisionV481(){
  return loadPrecisionAssets('v481').then(() => batchSession())
}
export function classifyPrecisionV482(image,raw,originalImage=null,{ handDetectionPromise: suppliedDetection }={}){
  // Start direct hand localization while V4.8.2 assets are loading. Only the
  // glove hand crops consume these boxes. Pose remains the fallback per side.
  const handDetectionPromise = suppliedDetection || detectPoseGuidedYoloHands(image, raw).catch(error => ({
    available: false,
    modelVersion: YOLO11N_HAND_LOCALIZER_VERSION,
    detections: [],
    error: error?.message || String(error),
  }))
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v482', originalImage, handDetectionPromise)
}
export function classifyPrecisionV483(image,raw,originalImage=null,{ handDetectionPromise: suppliedDetection }={}){
  // V4.8.3 keeps every V4.8.2 classifier asset and decision rule. YOLO11n
  // searches the full source image for hands. Pose only associates detected
  // boxes with left/right sides and supplies the existing per-side fallback.
  const handDetectionPromise = suppliedDetection || detectYolo11nHands(image).catch(error => ({
    available: false,
    modelVersion: YOLO11N_HAND_LOCALIZER_VERSION,
    detections: [],
    error: error?.message || String(error),
  }))
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v482', originalImage, handDetectionPromise, 'full_frame_yolo')
}
export function warmPrecisionV482(){
  return loadPrecisionAssets('v482').then(() => batchSession())
}
export function warmPrecisionV47(){
  return loadPrecisionAssets('v47').then(() => batchSession())
}
let warm46Ppt136
export function warmPrecisionV46Ppt136(){
  if(!warm46Ppt136){
    warm46Ppt136=Promise.all([batchSession(),loadPrecisionAssets('v46-ppt136')]).then(async ([session,assets])=>{
      const count=Math.min(precisionRegions(assets.heads,assets.presence).size,inferenceBatchSize())
      const input=new ort.Tensor('float32',new Float32Array(count*3*224*224),[count,3,224,224])
      try {
        const outputs=await session.run({[session.inputNames[0]]:input})
        for(const output of Object.values(outputs)) output.dispose()
      } finally { input.dispose() }
    }).catch(error=>{warm46Ppt136=null;throw error})
  }
  return warm46Ppt136
}
export function classifyPrecisionV46(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v46')
}
function loadPresence(){
  if(!presencePromise) presencePromise=fetch(import.meta.env.BASE_URL+'models/precision-v45/presence.json')
    .then(r=>{if(!r.ok)throw Error('V4.5 裝備模型載入失敗');return r.json()})
    .catch(e=>{presencePromise=null;throw e})
  return presencePromise
}
export function classifyPrecisionV45(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v45')
}
export function warmPrecisionV442(){
  return batchSession()
}
export function classifyPrecisionV442(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v442')
}
export function classifyPrecisionV441(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v441')
}
export function classifyPrecisionV44(image,raw){
  return classifyPrecision('v4-ppt-test', image, raw, false, 'v44')
}
async function loadPrecisionAssets(headVersion){
  const baseHead=['v45','v451'].includes(headVersion)?'v442':headVersion
  const presence=headVersion==='v46'?loadPresence46():headVersion==='v451'?loadPresence451():headVersion==='v45'?loadPresence():null
  if(!headsPromises.has(baseHead)) headsPromises.set(baseHead,fetch(import.meta.env.BASE_URL+'models/precision-'+baseHead+'/heads.json').then(r=>{if(!r.ok)throw Error(baseHead.toUpperCase()+' 模型載入失敗');return r.json()}).catch(e=>{headsPromises.delete(baseHead);throw e}))
  // V4.5.1 uses the V4.4.2 linear heads as initialization, then applies the
  // dedicated presence head for suit and shoe. The V4.4.2 similarity gate
  // overrides those item decisions and bypasses the V4.5.1 presence result.
  // Keep the reference gate on earlier versions, while letting V4.5.1 combine
  // its linear head with the presence head as intended.
  const usesReferences=headVersion!=='v451' && ['v44','v441','v442'].includes(baseHead)
  if(usesReferences && !referencePromises.has(baseHead)){
    const root=import.meta.env.BASE_URL+'models/precision-'+baseHead+'/'
    referencePromises.set(baseHead,Promise.all(['references.json','references.f32'].map(async (file)=>{
      const r=await fetch(root+file)
      if(!r.ok)throw Error('V4.4 參考模型載入失敗')
      return file.endsWith('.json')?r.json():r.arrayBuffer()
    })).then(([metadata,buffer])=>{
      const values=new Float32Array(buffer)
      for(const gate of Object.values(metadata))gate.values=values
      return metadata
    })
      .catch(e=>{referencePromises.delete(baseHead);throw e}))
  }
  const [heads,gates,detector]=await Promise.all([
    headsPromises.get(baseHead), usesReferences?referencePromises.get(baseHead):null, presence
  ])
  return {baseHead,heads,gates,presence:detector}

}

function precisionRegions(heads,presence){
  const requiredKeys=new Set()
  for(const head of Object.values(heads)){
    head.ks.forEach(k=>requiredKeys.add(k))
    for(const local of head.local)for(const k of local.ks)requiredKeys.add(k)
    if(head.style)requiredKeys.add('style')
  }
  if(presence) for(const head of Object.values(presence)) for(const k of head.ks) requiredKeys.add(k)
  return requiredKeys
}

let warm451
export function warmPrecisionV451(){
  if(!warm451){
    warm451=Promise.all([batchSession(),loadPrecisionAssets('v451')]).then(async ([session,assets])=>{
      const count=Math.min(precisionRegions(assets.heads,assets.presence).size,inferenceBatchSize())
      const input=new ort.Tensor('float32',new Float32Array(count*3*224*224),[count,3,224,224])
      try {
        const outputs=await session.run({[session.inputNames[0]]:input})
        for(const output of Object.values(outputs)) output.dispose()
      } finally {
        input.dispose()
      }
    }).catch(error=>{warm451=null;throw error})
  }
  return warm451
}
let warm46
export function warmPrecisionV46(){
  if(!warm46){
    warm46=Promise.all([batchSession(),loadPrecisionAssets('v46')]).then(async ([session,assets])=>{
      const count=Math.min(precisionRegions(assets.heads,assets.presence).size,inferenceBatchSize())
      const input=new ort.Tensor('float32',new Float32Array(count*3*224*224),[count,3,224,224])
      try {
        const outputs=await session.run({[session.inputNames[0]]:input})
        for(const output of Object.values(outputs)) output.dispose()
      } finally {
        input.dispose()
      }
    }).catch(error=>{warm46=null;throw error})
  }
  return warm46
}

async function classifyPrecision(version,image,raw,legacyRules=version==='v3',headVersion=version,originalImage=null,handDetectionPromise=null,handLocalizationMode='pose_guided_local_yolo'){
  const start=performance.now()
  // Reuse a running warm-up. A failed preload must not block a real inspection.
  if(headVersion==='v451' && warm451) await warm451.catch(()=>{})
  if(headVersion==='v46-ppt136' && warm46Ppt136) await warm46Ppt136.catch(()=>{})
  if(headVersion==='v46' && warm46) await warm46.catch(()=>{})
  const {baseHead,heads,gates,presence}=await loadPrecisionAssets(headVersion)
  const colors={}, features={}
  const requiredKeys=precisionRegions(heads,presence)
  const viewKeys=version.startsWith('v4')?[...requiredKeys]:keys
  const cropStart=performance.now()
  const { views, boxes: initialBoxes, width, height }=crops(image,raw,viewKeys,version)
  let boxes = initialBoxes
  let handRoiLocalization = null
  if (headVersion === 'v482') {
    let detection
    try {
      detection = await handDetectionPromise
    } catch (error) {
      detection = { available: false, modelVersion: YOLO11N_HAND_LOCALIZER_VERSION, detections: [], error: error?.message || String(error) }
    }
    const poseRoiSet = {
      sourceSize: { width, height },
      mainRois: [
        ['leftHand', boxes.wristL],
        ['rightHand', boxes.wristR],
      ].map(([id, [left, top, right, bottom]]) => ({
        id, x: left / width, y: top / height, width: (right - left) / width, height: (bottom - top) / height,
        quality: { valid: true, qualityScore: 1 },
      })),
    }
    const localized = handLocalizationMode === 'full_frame_yolo'
      ? replaceHandRoisWithYoloDetections(poseRoiSet, detection, raw, detection?.sourceSize)
      : applyPoseGuidedHandBoxes(poseRoiSet, detection)
    const fallback = splitPoseHandFallback(localized.poseFallbackRoiIds, raw)
    boxes = applyLocalizedHandsToPrecisionBoxes(boxes, localized.roiSet, localized.directRoiIds, width, height)
    for (const roiId of localized.directRoiIds) {
      const pixelKey = roiId === 'leftHand' ? 'wristL' : 'wristR'
      views[pixelKey] = patch(image, boxes[pixelKey], pixelKey.endsWith('R'))
    }
    handRoiLocalization = {
      modelVersion: detection?.modelVersion || YOLO11N_HAND_LOCALIZER_VERSION,
      mode: handLocalizationMode === 'full_frame_yolo'
        ? (localized.directRoiIds.length ? 'full_frame_yolo_with_pose_fallback' : 'full_frame_yolo_no_hand_boxes_pose_fallback')
        : (detection?.mode || 'pose_guided_local_yolo'),
      radiusFactor: detection?.radiusFactor ?? null,
      available: Boolean(detection?.available),
      directRoiIds: localized.directRoiIds,
      ...fallback,
      reasonCode: localized.reasonCode,
      inferenceMs: detection?.totalMs ?? detection?.inferenceMs ?? null,
      error: detection?.error || null,
    }
  }
  // Match the shoe training crops to the decoded source, keeping pose and the
  // other four items on the existing preview pipeline.
  if(['v472','v48','v481','v482'].includes(headVersion) && originalImage){
    const w=originalImage.naturalWidth || originalImage.width
    const h=originalImage.naturalHeight || originalImage.height
    for(let j=0;j<2;j++){
      const key='shoe'+'LR'[j], box=sourceShoeBox(raw,w,h,j)
      if(box && views[key]) views[key]=patch(originalImage,box,key.endsWith('R'))
    }
  }
  const timings={cropMs:performance.now()-cropStart}
  const colorStart=performance.now()
  for(const k of viewKeys)colors[k]=signals(views[k])
  timings.colorMs=performance.now()-colorStart
  for(const name of (version.startsWith('v4')?['mobile']:['efficient','dino','mobile'])){
    const modelStart=performance.now()
    const needed=new Set()
    for(const head of Object.values(heads))if(head.name===name){
      head.ks.forEach(k=>needed.add(k))
      for(const local of head.local)for(const k of local.ks)needed.add(k)
      if(head.style)needed.add('style')
    }
    if(name==='mobile' && presence) for(const head of Object.values(presence)) for(const k of head.ks) needed.add(k)
    if(name==='mobile' && version.startsWith('v4')){
      const sess=await batchSession(),names=[...needed]
      const batchSize=inferenceBatchSize()
      for(let offset=0;offset<names.length;offset+=batchSize){
        const batch=names.slice(offset,offset+batchSize)
        const input=batchTensor(views,batch)
        let result
        try {
          result=await sess.run({[sess.inputNames[0]]:input})
          const values=result[sess.outputNames.find(n=>n==='features')||sess.outputNames[0]].data
          batch.forEach((k,i)=>features[k]=norm(values.subarray(i*576,(i+1)*576)))
        } finally {
          input.dispose()
          Object.values(result || {}).forEach(output=>output.dispose())
        }
      }
    }else if(name==='mobile'){
      const sess=await initializeMobileNetFeatureExtractor()
      // Use the same normalized input as the Python encoder.
      for(const k of needed){const r=await sess.run({[sess.inputNames[0]]:tensor(views[k])});features[k]=norm(r[sess.outputNames.find(n=>n==='features')||sess.outputNames[0]].data)}
    }else{
      const sess=await session(name)
      for(const k of needed){const r=await sess.run({image:tensor(views[k])});features[k]=norm(r.features.data)}
    }
    timings[name+'Ms']=performance.now()-modelStart
  }
  const items={}, scores={}, details={}
  for(const [item,head] of Object.entries(heads)){
    let score=dot(buildPrecisionFeatureMatrix(head.ks,head.ratio,features,colors),head.w)+head.b
    const globalScore=score
    let limitingRegion=null, localScore=null
    if(head.local.length){
      let local=Infinity
      for(const l of head.local)for(const k of l.ks){
        const value=dot(buildPrecisionFeatureMatrix([k],.45,features,colors),l.w)+l.b
        if(value<local){local=value;limitingRegion=k}
      }
      localScore=local
      score=.5*score+.5*local
    }
    if(head.style)score+=.12*clamp(dot(buildPrecisionFeatureMatrix(['style'],0,features,colors),head.style.w)+head.style.b,0,1)
    scores[item]=score-head.threshold
    items[item]=score>=head.threshold?'合格':'NG'
    details[item]={score,globalScore,localScore,limitingRegion,regions:head.ks}
    if(gates?.[item]){
      const vector=buildPrecisionFeatureMatrix(head.ks,head.ratio,features,colors)
      const gate=gates[item]
      if(baseHead==='v442'){
        let positive=-1,negative=-1
        for(let i=0;i<gate.count;i++){
          const start=gate.offset+i*gate.width
          const similarity=dot(vector,gate.values.subarray(start,start+gate.width))
          if(gate.positive[i])positive=Math.max(positive,similarity)
          else negative=Math.max(negative,similarity)
        }
        const difference=positive-negative
        details[item].positiveSimilarity=positive
        details[item].negativeSimilarity=negative
        details[item].referenceDifference=difference
        details[item].referenceThreshold=gate.threshold
        details[item].referenceDecision=difference>=gate.threshold?'合格':'NG'
        items[item]=details[item].referenceDecision
        continue
      }
      let similarity=-1
      for(let i=0;i<gate.count;i++){
        const start=gate.offset+i*gate.width
        similarity=Math.max(similarity,dot(vector,gate.values.subarray(start,start+gate.width)))
      }
      details[item].similarity=similarity
      details[item].minimumSimilarity=gate.minimumSimilarity
      details[item].gateRejected=similarity<gate.minimumSimilarity
      if(details[item].gateRejected && items[item]==='合格')
        items[item]=headVersion==='v441'?'待確認':'NG'
    }
  }
  if(presence){
    for(const [item,head] of Object.entries(presence)){
      const score=dot(buildPrecisionFeatureMatrix(head.ks,head.ratio,features,colors),head.w)+head.b
      details[item].presenceScore=score
      details[item].presenceThreshold=head.threshold
      details[item].presenceRejected=score<head.threshold
      if(details[item].presenceRejected)items[item]='NG'
    }
  }
  // V4.6 supplement for visibly exposed skin at either glove cuff. The
  // lightweight colour check uses the same YCrCb bounds already used by the
  // feature pipeline and does not add another neural inference.
  if(headVersion==='v46'){
    const wristSkin=Object.fromEntries(['wristL','wristR'].map(key=>[key,skinCoverage(views[key])]))
    const maxWristSkin=Math.max(...Object.values(wristSkin))
    details['手套'].wristSkinCoverage=wristSkin
    details['手套'].wristSkinThreshold=.10
    details['手套'].wristSkinRejected=maxWristSkin>=.10
    if(details['手套'].wristSkinRejected)items['手套']='NG'
    const shoeRed=Object.fromEntries(['shoeL','shoeR'].map(key=>[key,redCoverage(views[key])]))
    const maxShoeRed=Math.max(...Object.values(shoeRed))
    details['鞋套'].redShoeCoverage=shoeRed
    details['鞋套'].redShoeThreshold=.18
    details['鞋套'].redShoeRejected=maxShoeRed>=.18
    if(details['鞋套'].redShoeRejected)items['鞋套']='NG'
  }
  if(legacyRules){
    applyV3Policy(items,scores,views)
    for(let j=0;j<2;j++){
    const c=views['shoe'+'LR'[j]], ctx=c.getContext('2d',{willReadFrequently:true})
    const d=ctx.getImageData(0,0,c.width,c.height).data
    let blue=0
    for(let i=0;i<d.length;i+=4){
      const [H,S,V]=hsv(d[i],d[i+1],d[i+2])
      if(H>170&&H<266&&S>60/255&&V>38/255)blue++
    }
    const coverage=blue/(d.length/4), foot=[27+j,29+j,31+j]
    const reliable=foot.filter(i=>raw[i].visibility>=.3&&raw[i].x>=0&&raw[i].x<1&&raw[i].y>=0&&raw[i].y<1).length
    const supported=raw[25+j].visibility>.5&&coverage>=.05&&raw[25+j].y<raw[27+j].y&&raw[27+j].y<1
      if((reliable<2&&!supported)||coverage<.025){items['鞋套']='待確認';break}
    }
  }
  if (handRoiLocalization?.reviewRoiIds?.length && items['手套'] === '合格') items['手套'] = '待確認'
  items['整體']=Object.values(items).includes('NG')?'NG':Object.values(items).every(x=>x==='合格')?'合格':'待確認'
  const rois=Object.fromEntries(Object.entries(boxes).map(([key,[l,t,r,b]])=>[key,{
    x:l/width,y:t/height,width:(r-l)/width,height:(b-t)/height
  }]))
  const evidence=Object.fromEntries(Object.entries(heads).map(([item,head])=>[item,{
    ...details[item],status:items[item],margin:scores[item],threshold:head.threshold,model:head.name,
    ruleAdjusted:items[item] !== (scores[item]>=0?'合格':'NG')
  }]))
  timings.totalMs=performance.now()-start
  return {items,rois,evidence,ms:timings.totalMs,timings,...(handRoiLocalization ? {handRoiLocalization} : {})}
}

