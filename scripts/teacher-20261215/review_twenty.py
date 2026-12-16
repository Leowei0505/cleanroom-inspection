from pathlib import Path
import csv,json
d=Path.home()/'Desktop/無塵一新版本/原始PPT-20區裁切覆核'
a=list(csv.reader((d/'裁切索引.csv').open(encoding='utf-8-sig')))[1:]
pages=[sorted(a[i:i+20],key=lambda r:r[2]) for i in range(0,len(a),20)]
assert all(len(set(r[1] for r in page))==1 for page in pages)
html="""<!doctype html><meta charset=utf-8><title>20 區裁切覆核</title>
<style>body{font:15px system-ui;background:#f1f5f5;color:#163449;margin:2%}header{position:sticky;top:0;background:white;padding:12px}button,input{font:inherit;padding:5px}main{display:grid;grid-template-columns:25% 1fr;gap:14px}section{display:grid;grid-template-columns:repeat(4,1fr);gap:9px}article{background:white;padding:9px}img{width:100%;height:145px;object-fit:contain}aside{position:sticky;top:85px;align-self:start}aside img{height:auto}b{color:#007567}b.NG{color:#bc3021}b.待確認{color:#986011}small{display:block}</style>
<header>原始 PPT　<button onclick="show(-1)">上一張</button> <input id="num" type=number min=1 max=136 value=1 onchange="show(0)"> / 136 <button onclick="show(1)">下一張</button>　左右以穿戴者為準，點圖查看原尺寸</header>
<main><aside id="photo"></aside><section id="grid"></section></main>
<script>const pages=DATA;
function show(step){
let n=Math.min(136,Math.max(1,Math.round(+num.value)+step));num.value=n;
let p=pages[n-1],f=p[0][1],src='../原始照片/'+f;
photo.innerHTML='<h3>'+f+'</h3><a target="_blank" href="'+src+'"><img src="'+src+'"></a>'+[0,4,6,10,16].map((k,i)=>'<p>'+['頭套','口罩','無塵衣','手套','鞋套'][i]+' · '+p[k][3]+'<small>'+p[k][4]+'</small></p>').join('');
grid.innerHTML=p.map(r=>'<article>'+r[2]+'<a target="_blank" href="'+r[13]+'"><img src="'+r[13]+'"></a>PPT '+r[3]+' ／ 局部 <b class="'+r[5]+'">'+r[5]+'</b><small>'+r[6]+'</small></article>').join('');
window.scrollTo(0,0)}
show(0)</script>"""
(d/'照片覆核.html').write_text(html.replace('DATA',json.dumps(pages,ensure_ascii=False).replace(chr(92)*2,'/')),encoding='utf8')
