import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { createInterface } from 'node:readline'
import {resolve} from 'node:path'
const vite=await createServer({server:{host:'127.0.0.1',port:5189,open:false},logLevel:'silent'})
await vite.listen()
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-gpu']})
try {
 const page=await browser.newPage()
 await page.goto('http://127.0.0.1:'+vite.httpServer.address().port+'/',{waitUntil:'domcontentloaded'})
 await page.evaluate(async()=>{
   document.body.innerHTML='<input type="file" id="source">'
   window.services=await Promise.all(['personDetectionService','poseService','roi7LocalizationService'].map(n=>import('/src/services/ai/'+n+'.js')))
 })
 console.log('RESULT ready')
 for await(const path of (process.argv.length>2?process.argv.slice(2):createInterface({input:process.stdin}))){
   if(!path)break
   await page.locator('#source').setInputFiles(resolve(path))
   const r=await page.evaluate(async()=>{
     const [people,pose,roi]=window.services
     const im=new Image();im.src=URL.createObjectURL(document.querySelector('#source').files[0])
     await im.decode()
     const pr=await people.detectPeople(im)
     const person=pr.available&&people.selectPrimaryPersonDetection(pr.personDetections,pr.sourceSize)
     if(!person){URL.revokeObjectURL(im.src);return {boxes:[],error:pr.reasonCode||'missing'}}
     const ps=await pose.detectPoseForPerson(im,person)
     let r=await roi.detectRoi7ForPerson(im,person,{modelUrl:'/models/roi7-yolo11n-personcrop-v3.onnx',modelVersion:'roi7-yolo11n-personcrop-v3'})
     for(const fn of ['fillMissingHandRoiByPose','fillMissingHandRoiBySymmetry','fillMissingShoeRoiByPose','fillMissingShoeRoiBySymmetry'])r=roi[fn](r,ps.landmarks)
     URL.revokeObjectURL(im.src)
     return {boxes:r.boxes,pose:ps.detected,error:r.reasonCode}
   })
   console.log('RESULT '+JSON.stringify(r))
 }
} finally {await browser.close();await vite.close()}

