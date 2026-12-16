from pathlib import Path
import csv,json,collections
from PIL import Image,ImageOps,ImageDraw
d=Path.home()/'Desktop/無塵一新版本/原始PPT-20區裁切覆核'
out=d/'95筆NG定位覆核'
out.mkdir(exist_ok=True)
a=list(csv.reader((d/'五項原判核對/NG全區待確認.csv').open(encoding='utf-8-sig')))[1:]
c={(int(r[0]),int(r[2][:2])):list(map(int,r[7:11])) for r in list(csv.reader((d/'裁切索引.csv').open(encoding='utf-8-sig')))[1:]}
def source(n):return ImageOps.exif_transpose(Image.open(d.parent/'原始照片'/next(r[1] for r in a if int(r[0])==n))).convert('RGB')
def box(n,k):
 l,t,r,b=c[n,k]
 x=(l+r)/2;y=(t+b)/2;w=r-l;h=b-t
 if k==1:return (x-.65*w,t,x+.65*w,b+.85*w)
 if k==8:return (x-.65*w,t-.12*w,x+.65*w,b+.75*w)
 if k in (11,12):return (x-.66*w,y-.65*w,x+.66*w,y+.85*w)
 if k==17:return (l-100,t-100,c[n,18][2]+100,b+100) if l<c[n,18][0] else (c[n,18][0]-100,t-100,r+100,b+100)
 return (l,t,r,b)

from collections import Counter
rows=[]
def add(loc,reason,rect,check=''):
    l,t,r,b=map(round,rect)
    rect=(max(0,l),max(0,t),min(im.width,r),min(im.height,b))
    status='待確認' if check else 'NG'
    file=out/'重新裁切'/item/status/loc/f'{n:03d}_{name}'
    file.parent.mkdir(parents=True,exist_ok=True)
    assert not file.exists(),file
    im.crop(rect).save(file,quality=97,subsampling=0)
    rows.append([n,name,item,'NG',note,loc,reason,status,check,row[5],*rect,file.relative_to(out).as_posix()])
def sub(k,x,y,w,h):
    l,t,r,b=box(n,k)
    return l+x*(r-l),t+y*(b-t),l+(x+w)*(r-l),t+(y+h)*(b-t)
for row in a:
    n=int(row[0])
    name,item,_,note=row[1:5]
    im=source(n)
    if item=='手套':
        if '指端' in note:
            for k,side in [(12,'右'),(11,'左')]:
                add(side+'手指','指端鬆垂',sub(k,.10,-.26 if n in [116,117] else .30,.82,.92 if n in [116,117] else .68),'手指是否套到底無法由正面確認')
            continue
        sides='左'
        if n in [13,14,15,27,28,29,43,44,46,50,55,56,65,129]: sides='左右'
        if n in [111,112,113]:sides='右'
        for side in sides:
            k=11 if side=='左' else 12
            x,y=.53,.41
            if 26<=n<=34:x,y=(.44,.35) if k==11 else (.60,.35)
            if n in [43,44,46,50]:x,y=(.56,.38) if k==11 else (.48,.41)
            if n==45:x,y=.63,.28
            if n==54:x,y=.39,.26
            if n in [61,62]:x,y=.63,.36
            if n==56 and k==11:x,y=.61,.69
            if n in [111,112,113]:x,y=.53,.32
            watch='手錶' in note
            add(side+'手腕'+('手錶' if watch else '露膚'),'手錶外露' if watch else '袖口與手套間露膚',sub(k,x-.28,y-.23,.56,.46))
    elif item=='頭套':
        if n in [38,134]:
            add('帽體','帽型待查',sub(1,0,-.18,1,.75),'需確認是否為指定帽款')
        elif '前額' in note:
            add('額頭帽緣','前額頭髮外露',sub(1,.10,.025,.80,.40))
        else:
            sides='右'
            if n in [49,96,97]:sides='左'
            if n in [1,2,80,108,109]:sides='左右'
            for side in sides:
                x=.58 if side=='左' else .015
                add(side+'耳側及頸邊','耳頸髮絲',sub(1,x,.16,.41,.61),'右耳下方細線與髮網邊緣難以區分' if n==128 else '')
    elif item=='口罩':
        add('完整口罩','鼻部外露',sub(5,-.06,-.27,1.12,1.43))
        add('鼻樑與口罩上緣','鼻部外露',sub(5,.05,-.24,.90,.73))
    elif item=='無塵衣':
        if n in [131,132,133]:
            add('胸前衣襟','衣襟開口',sub(8,.19,.17,.62,.82))
        elif '內衣' in note:
            add('領口內搭外露','內搭外露',sub(8,.1,-.09,.80,.65))
        else:
            add('領口開口','領口與上段衣襟',sub(8,.135,-.07,.73,.65))
    else:
        assert item=='鞋套'
        k=18 if n==131 else 17
        l,t,r,b=c[n,k]
        add(('右' if k==18 else '左')+'鞋套遮擋','褲管遮擋',(l-36,t-25,r+36,b+40),'無法確認褲管下是否有鞋套')
assert len({(r[0],r[2]) for r in rows})==len(a)==95
assert len(list((out/'重新裁切').rglob('*.jpg')))==len(rows)
for r in rows:
    with Image.open(out/r[-1]) as f:
        f.load()
        assert f.size==(r[12]-r[10],r[13]-r[11])
print(Counter((r[2],r[7]) for r in rows))
print(Counter(r[5] for r in rows))
with (out/'定位明細.csv').open('w',encoding='utf-8-sig',newline='') as f:
    csv.writer(f).writerows([['頁碼','原圖','項目','PPT原判','原說明','穿戴者部位','定位','局部分類','待確認原因','原分組','左','上','右','下','路徑'],*rows])
for start in range(0,len(rows),60):
    sheet=Image.new('RGB',(1000,780),'white')
    for j,r in enumerate(rows[start:start+60]):
        img=Image.open(out/r[-1]);img.thumbnail((99,114))
        x=j%10*100;y=j//10*130
        sheet.paste(img,(x,y+16));ImageDraw.Draw(sheet).text((x,y),str(r[0]),fill='black')
    sheet.save(out/f'結果{start}.jpg',quality=95)
import html
from collections import defaultdict
grouped=defaultdict(list)
for r in rows:
    grouped[r[0],r[2]].append(r)
assert len(grouped)==95
print(Counter((k[1],v[0][7]) for k,v in grouped.items()))
page=['''<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>95 筆 NG 定位覆核</title>
<style>body{font:16px system-ui;color:#143446;background:#f2f6f5;max-width:1200px;margin:auto;padding:20px}nav{position:sticky;top:0;background:#143446;padding:14px;color:white}select{font:inherit;margin-right:16px}article{display:flex;align-items:center;gap:18px;flex-wrap:wrap;background:white;margin:12px 0;padding:14px}div{width:260px}figure{margin:0}img{max-width:230px;height:185px;object-fit:contain}small{color:#496478}b{color:#aa3624}article[hidden]{display:none}</style>
<h1>95 筆 NG 定位覆核</h1><p>82 張原圖，左右以穿戴者為準。每列對應原始 PPT 一個 NG 項目。點圖可看原尺寸。待確認的局部裁切另放，PPT 原判保持 NG。</p>
<nav><select id="part" onchange="refresh()"><option value="">全部項目</option><option>頭套</option><option>口罩</option><option>手套</option><option>無塵衣</option><option>鞋套</option></select>
<select id="statusFilter" onchange="refresh()"><option value="">全部局部分類</option><option>NG</option><option>待確認</option></select><span id="total"></span></nav>''']
def photo(src,label):
    return f'<figure><a target="_blank" href="{src}"><img loading="lazy" src="{src}"></a><figcaption>{label}</figcaption></figure>'
for (n,item),lst in grouped.items():
    r=lst[0]
    page.append(f'<article data-item="{item}" data-status="{r[7]}"><div><small>第 {n:03d} 頁　{r[1]}</small><h3>{item}　PPT 原判 NG</h3>{html.escape(r[4])}<p><b>局部 {r[7]}</b>　{r[8]}</p></div>')
    page.append(photo('../../原始照片/'+r[1],'原圖'))
    for q in lst:page.append(photo(q[-1],q[5]))
    page.append('</article>')
page.append('''<script>function refresh(){let count=0;for(let a of document.querySelectorAll("article")){a.hidden=!!((part.value&&part.value!==a.dataset.item)||(statusFilter.value&&statusFilter.value!==a.dataset.status));if(!a.hidden)count++}total.textContent=count+" 筆";window.scrollTo(0,0)}refresh()</script></html>''')
(out/'逐筆覆核.html').write_text(''.join(page),encoding='utf8')

