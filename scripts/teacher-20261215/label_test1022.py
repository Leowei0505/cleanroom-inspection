"""Local photo annotation UI. Saves labels beside the source folder."""
import base64
import io
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from PIL import Image, ImageOps

root = Path.home() / 'Desktop/Test1022/Test1022'
files = sorted((root / 'NG').glob('*.jpg'))
output = root / 'V43-部位標註.json'
parts = ['無塵帽', '口罩', '無塵衣', '手套', '無塵鞋']
photos = []
for i, path in enumerate(files, 1):
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert('RGB')
        im.thumbnail((1100, 900))
        buf = io.BytesIO()
        im.save(buf, 'JPEG', quality=85)
    photos.append({'name': path.name, 'image': 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()})

page = """<!doctype html><html lang="zh-Hant"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>照片部位標註</title>
<style>
body{font:17px system-ui,sans-serif;background:#f1f5f4;color:#18352f;margin:0}
main{max-width:1150px;margin:auto;padding:20px}h1{margin:0 0 8px}button,select{font:inherit;padding:9px 14px;border:1px solid #a6bdb6;border-radius:8px;background:white;color:inherit;cursor:pointer}
button.primary{background:#116b5b;color:white} .grid{display:grid;grid-template-columns:1.7fr 1fr;gap:18px;margin:18px 0}
section{background:white;border-radius:14px;padding:16px}img{width:100%;max-height:68vh;object-fit:contain;background:#172421;border-radius:8px}
label{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:12px 0}
.nav{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.bar{height:9px;border-radius:8px;background:#d6e1dd;overflow:hidden;margin:12px 0}.fill{height:100%;background:#16836d}
@media(max-width:700px){.grid{grid-template-columns:1fr}}
</style><main><h1>照片部位標註</h1><div id="progress"></div><div class="bar"><div class="fill" id="fill"></div></div>
<div class="nav"><button id="prev">上一張</button><select id="jump"></select><button id="next">下一張</button></div>
<div class="grid"><section><img id="photo"><p id="filename"></p></section><section><h2>各部位判讀</h2><p>逐項選擇合格、NG 或待確認。看不清楚請保留待確認。</p><div id="fields"></div>
<button id="pass">其餘待確認設為合格</button><p><button class="primary" id="save">儲存標註</button></p><div id="message" role="status"></div></section></div></main>
<script>
const photos=__PHOTOS__, parts=__PARTS__;
let labels={},index=0;
const el=id=>document.getElementById(id);
async function init(){labels=await (await fetch('/labels')).json(); photos.forEach((p,i)=>{let o=document.createElement('option');o.value=i;o.textContent='第 '+(i+1)+' 張';el('jump').append(o)});render()}
function get(){return labels[photos[index].name]??={}}
function progress(){let n=photos.filter(p=>parts.every(k=>['PASS','NG'].includes(labels[p.name]?.[k]))).length;el('progress').textContent='已完整標註 '+n+' / '+photos.length+' 張';el('fill').style.width=(100*n/photos.length)+'%'}
function render(){let p=photos[index];el('photo').src=p.image;el('filename').textContent=p.name;el('jump').value=index;el('prev').disabled=index===0;el('next').disabled=index===photos.length-1;el('fields').replaceChildren();for(const k of parts){let l=document.createElement('label');l.append(k);let s=document.createElement('select');for(const [v,t] of [['UNKNOWN','待確認'],['PASS','合格'],['NG','NG']]){let o=document.createElement('option');o.value=v;o.textContent=t;s.append(o)}s.value=get()[k]||'UNKNOWN';s.onchange=()=>{get()[k]=s.value;progress();el('message').textContent='尚有變更，請儲存'};l.append(s);el('fields').append(l)}progress()}
el('prev').onclick=()=>{index--;render()};el('next').onclick=()=>{index++;render()};el('jump').onchange=e=>{index=Number(e.target.value);render()};
el('pass').onclick=()=>{for(const k of parts)if(!get()[k]||get()[k]==='UNKNOWN')get()[k]='PASS';render();el('message').textContent='尚有變更，請儲存'};
el('save').onclick=async()=>{try{let r=await fetch('/labels',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(labels)});if(!r.ok)throw Error();el('message').textContent='已儲存至電腦'}catch{el('message').textContent='儲存失敗，請重試'}};
init();
</script></html>"""
page = page.replace('__PHOTOS__', json.dumps(photos)).replace('__PARTS__', json.dumps(parts)).encode()

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/labels':
            data = output.read_bytes() if output.exists() else b'{}'
            kind = 'application/json'
        else:
            data, kind = page, 'text/html; charset=utf-8'
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        try:
            size = int(self.headers.get('Content-Length', 0))
            if self.path != '/labels' or not 0 < size < 100000:
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            names = {p.name for p in files}
            if not isinstance(data, dict) or any(n not in names or not isinstance(v, dict) or any(k not in parts or s not in ['PASS','NG','UNKNOWN'] for k,s in v.items()) for n,v in data.items()):
                raise ValueError()
            temp = output.with_suffix('.tmp')
            temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
            temp.replace(output)
            self.send_response(200)
            self.end_headers()
        except Exception:
            self.send_error(400)

if __name__ == '__main__':
    HTTPServer(('127.0.0.1', 8769), Handler).serve_forever()
