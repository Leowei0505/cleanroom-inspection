import { chromium } from 'playwright-core'
import {createServer} from 'vite'
import fs from 'node:fs'
const root=process.argv[2], rows=JSON.parse(fs.readFileSync(root+'/../4.9.6_ROI7_165張/A.json'))
const v=await createServer({server:{host:'127.0.0.1',open:false,hmr:false,watch:null},logLevel:'silent'})
await v.listen()
const browser=await chromium.launch({channel:'chrome'})
try{
const page=await browser.newPage()
await page.goto('http://127.0.0.1:'+v.httpServer.address().port+'/',{waitUntil:'domcontentloaded'})
await page.evaluate(async()=>{document.body.innerHTML='<input type=file id=s>';window.svc=await import('/src/services/ai/roi7Local.js');window.items=(await import('/src/services/ai/roi7LocalizationService.js')).ROI7_ITEMS;await svc.prepareRoi7()})
let out=[]
for(const r of rows){
await page.locator('#s').setInputFiles(r.path)
out.push(await page.evaluate(async r=>{const im=new Image;im.src=URL.createObjectURL(document.querySelector('#s').files[0]);await im.decode();const d=await svc.judgeRoi7(im,items,r.after,r.pose);URL.revokeObjectURL(im.src);return d},r))
if(out.length%25===0)console.log(out.length)
}
fs.writeFileSync(root+'/baseline.json',JSON.stringify(out))
}finally{await browser.close();await v.close()}
