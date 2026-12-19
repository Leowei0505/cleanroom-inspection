import { chromium } from 'playwright-core'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
const home = process.env.USERPROFILE
const root = path.join(home, 'Desktop', 'Test1022', 'Test1022')
const labels = JSON.parse(await readFile(path.join(root, 'V43-部位標註.json'), 'utf8'))
const files = []
for (const folder of ['NG','OK']) {
  for (const file of (await readdir(path.join(root, folder))).filter(f=>f.endsWith('.jpg')).sort()) {
    files.push({file, path:path.join(root,folder,file), truth:folder==='OK' ?
      {'無塵衣':'PASS','無塵鞋':'PASS'} : labels[file] || {}})
  }
}
if (process.argv[2]) files.push({file:'screenshot-crop', path:process.argv[2], truth:{'無塵衣':'NG','無塵鞋':'NG'}})
const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--enable-webgl']})
const page = await browser.newPage()
const results=[]
try {
  await page.goto('http://localhost:5195/inspection')
  for (const f of files) {
    try {
      const data=(await readFile(f.path)).toString('base64')
      const result=await page.evaluate(async data=>{
        const {detectPose}=await import('/src/services/ai/poseService.js')
        const {classifyPrecisionV45}=await import('/src/services/ai/precisionV3Service.js')
        const image=new Image()
        image.src='data:image/jpeg;base64,'+data
        await image.decode()
        const start=performance.now()
        const pose=await detectPose(image)
        if(!pose.detected)return {error:'no_pose'}
        const r=await classifyPrecisionV45(image,pose.rawLandmarks)
        return {items:r.items,evidence:r.evidence,ms:Math.round(performance.now()-start)}
      },data)
      results.push({file:f.file,truth:f.truth,...result})
    }catch(e){results.push({file:f.file,truth:f.truth,error:String(e)})}
  }
}finally{
  await browser.close()
  await writeFile(path.join(home,'Desktop','cleanroom-training','v45-public','examples.json'),JSON.stringify(results,null,2))
}
for(const item of ['無塵衣','鞋套']){
  const label=item==='鞋套'?'無塵鞋':item
  const valid=results.filter(r=>['PASS','NG'].includes(r.truth[label]))
  console.log(item,valid.filter(r=>r.items?.[item]===(r.truth[label]==='PASS'?'合格':'NG')).length,'/',valid.length)
}
console.log('Screenshot',results.find(r=>r.file==='screenshot-crop')?.items)
