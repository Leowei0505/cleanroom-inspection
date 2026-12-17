const clip=(x,a,b)=>Math.max(a,Math.min(b,x))
function pixels(c,w,h){
 const t=document.createElement('canvas');t.width=w;t.height=h
 const ctx=t.getContext('2d',{willReadFrequently:true});ctx.drawImage(c,0,0,w,h)
 const d=ctx.getImageData(0,0,w,h).data
 const gray=new Float32Array(w*h), hue=new Float32Array(w*h),sat=new Float32Array(w*h),val=new Float32Array(w*h),cr=new Float32Array(w*h),cb=new Float32Array(w*h)
 for(let i=0;i<w*h;i++){
  const r=d[i*4],g=d[i*4+1],b=d[i*4+2],m=Math.max(r,g,b),n=Math.min(r,g,b),v=m-n
  let a=v===0?0:m===r?((g-b)/v)%6:m===g?(b-r)/v+2:(r-g)/v+4
  hue[i]=((a*60+360)%360)/2;sat[i]=m?255*v/m:0;val[i]=m
  gray[i]=.299*r+.587*g+.114*b;cr[i]=(r-gray[i])*.713+128;cb[i]=(b-gray[i])*.564+128
 }
 return {w,h,gray,hue,sat,val,cr,cb}
}
function blur(a,w,h,kw,kh){
 const stride=w+1,integ=new Float64Array(stride*(h+1)),out=new Float32Array(w*h)
 for(let y=0;y<h;y++){let sum=0;for(let x=0;x<w;x++){sum+=a[y*w+x];integ[(y+1)*stride+x+1]=integ[y*stride+x+1]+sum}}
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const l=Math.max(0,x-(kw>>1)),r=Math.min(w,x+Math.ceil(kw/2)),t=Math.max(0,y-(kh>>1)),b=Math.min(h,y+Math.ceil(kh/2))
  out[y*w+x]=(integ[b*stride+r]-integ[t*stride+r]-integ[b*stride+l]+integ[t*stride+l])/((r-l)*(b-t))
 }
 return out
}
function mean(a,w,x1,y1,x2,y2){let s=0,n=0;for(let y=Math.max(0,y1);y<y2;y++)for(let x=x1;x<x2;x++){s+=a[y*w+x];n++}return s/Math.max(1,n)}
function quant(a,q){a.sort((x,y)=>x-y);return a[Math.floor((a.length-1)*q)]||0}
function wrist(c){
 const p=pixels(c,96,96),seen=new Uint8Array(9216);let best=0
 for(let y=14;y<82;y++)for(let x=12;x<84;x++){
  const i=y*96+x
  if(seen[i]||!(p.cr[i]>138&&p.cb[i]<127&&p.cb[i]>75&&p.gray[i]>35))continue
  const q=[i];seen[i]=1
  for(let j=0;j<q.length;j++){
   const u=q[j],xx=u%96,yy=Math.floor(u/96)
   for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
    const nx=xx+dx,ny=yy+dy,v=ny*96+nx
    if(nx<12||nx>=84||ny<14||ny>=82||seen[v])continue
    seen[v]=1;if(p.cr[v]>138&&p.cb[v]<127&&p.cb[v]>75&&p.gray[v]>35)q.push(v)
   }
  }best=Math.max(best,q.length)
 }return best
}
function band(c){
 const p=pixels(c,96,96);let best=0
 // Connected dark regions adjacent to saturated blue fabric.
 const seen=new Uint8Array(9216)
 for(let i=0;i<9216;i++){
  if(seen[i]||p.val[i]>=62||p.sat[i]>=115)continue
  const q=[i];seen[i]=1;let l=96,r=0,t=96,b=0
  for(let j=0;j<q.length;j++){let u=q[j],x=u%96,y=Math.floor(u/96);l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
   for(const v of [u-96,u+96,x>0?u-1:-1,x<95?u+1:-1]){
    if(v<0||v>=9216||seen[v])continue;seen[v]=1
    if(p.val[v]<62&&p.sat[v]<115)q.push(v)
   }
  }
  if(l>3&&r<93&&t>3&&r-l>=11&&b-t>=6&&(l+r)/2>=15&&(l+r)/2<=81&&(t+b)/2>=12&&(t+b)/2<=77){
   let n=0,k=0;for(let y=b+1;y<Math.min(96,b+16);y++)for(let x=l;x<=r;x++){let z=y*96+x;n+=+(p.hue[z]>92&&p.hue[z]<130&&p.sat[z]>100&&p.val[z]>58);k++}
   if(n/Math.max(k,1)>.18)best=Math.max(best,q.length)
  }
 }return best
}
function garment(c,placket){
 const p=pixels(c,96,96),darkTop=mean(p.val.map(v=>+(v<68)),96,20,0,76,48)
 const red=mean(p.hue.map((h,i)=>+((h>165||h<7)&&p.sat[i]>90&&p.val[i]>38)),96,20,0,76,48)
 const lowred=mean(p.hue.map((h,i)=>+((h>165||h<7)&&p.sat[i]>90&&p.val[i]>38)),96,28,20,68,58)
 const lowblue=mean(p.hue.map((h,i)=>+(h>95&&h<138&&p.sat[i]>92)),96,28,20,68,58)
 const darkMid=mean(p.val.map(v=>+(v<68)),96,36,47,60,85)
 const q=pixels(placket,64,100),dark=q.gray.map(v=>+(v<80)),strip=blur(dark,64,100,5,47)
 let gap=0;for(let y=36;y<72;y++)for(let x=14;x<50;x++)gap=Math.max(gap,strip[y*64+x])
 let outside=0,n=0;for(let y=0;y<42;y++)for(let x=0;x<64;x++)if(x<13||x>=51){outside+=dark[y*64+x];n++}
 return {red,lowred,lowblue,darkTop,darkMid,gap,outside:outside/n}
}
function maskRisk(c){
 const p=pixels(c,100,72),g=p.cr.map((v,i)=>v-p.cb[i]),curve=blur(g,100,72,7,5),lines=[]
 for(let x=0;x<100;x++){let best=-Infinity,at=7;for(let y=4;y<59;y++){let v=curve[y*100+x]-curve[(y+6)*100+x];if(v>best){best=v;at=y+3}}lines.push(at)}
 const med=a=>quant([...a],.5),mid=med(lines.slice(40,60))
 const depth=mid-(med(lines.slice(11,26))+med(lines.slice(74,89)))/2
 const contrast=mean(g,100,38,mid-7,62,mid)-mean(g,100,38,mid+3,62,mid+9)
 const smooth=blur(p.gray,100,72,17,13),a=[],b=[]
 for(let y=Math.max(0,mid-11);y<mid;y++)for(let x=25;x<75;x++)(x<50?a:b).push(smooth[y*100+x]-p.gray[y*100+x])
 return {depth,contrast,pair:Math.min(quant(a,.96),quant(b,.96)),skin:mean(g,100,33,Math.max(0,mid-13),67,mid)}
}
function lace(c){
 const p=pixels(c,120,144),blue=p.hue.map((h,i)=>+(h>85&&h<133&&p.sat[i]>72&&p.val[i]>38))
 const edge=new Float32Array(120*144)
 for(let y=1;y<143;y++)for(let x=1;x<119;x++){let i=y*120+x;edge[i]=+(!blue[i]&&(Math.abs(p.gray[i+1]-p.gray[i-1])+Math.abs(p.gray[i+120]-p.gray[i-120])>110))}
 const a=blur(edge,120,144,19,24),b=blur(blue,120,144,47,34);let best=0
 for(let y=12;y<103;y++)for(let x=15;x<105;x++)best=Math.max(best,a[y*120+x]*b[(y+33)*120+x])
 return best
}
function headRisk(c){
 const p=pixels(c,110,62),a=blur(p.gray,110,62,3,4);let best=-1,at=8
 for(let y=8;y<31;y++){let n=0;for(let x=24;x<86;x++)n+=+(a[y*110+x]-a[(y+9)*110+x]>64&&a[(y+9)*110+x]<55);if(n/62>best){best=n/62;at=y}}
 let tex=0,n=0;for(let y=at+10;y<at+19;y++)for(let x=26;x<86;x++){tex+=Math.abs(p.gray[y*110+x]-p.gray[y*110+x-3]);n++}
 return [best,tex/n]
}
function strands(c){
 const p=pixels(c,72,144),a=new Float32Array(72*144);let count=0,rows=0,thin=0
 for(let y=58;y<111;y++){let row=0;for(let x=26;x<69;x++){let i=y*72+x,m=p.gray[i];for(let z=Math.max(0,x-5);z<=Math.min(71,x+5);z++)m=Math.max(m,p.gray[y*72+z]);let v=m-p.gray[i];count+=+(v>21);row+=+(v>21);thin+=+(v>12&&v<62)}rows+=+(row>=4)}
 return [count/(53*43),rows/53,thin/(53*43)]
}
export function applyV3Policy(items,scores,v){
 const [b,t]=headRisk(v.fringe),ss=[strands(v.earL),strands(v.earR)],thin=Math.max(ss[0][2],ss[1][2]),cont=Math.max(ss[0][1],ss[1][1])
 if((b>.90&&t>10)||(scores['頭套']<.35&&thin>.17&&cont>.60))items['頭套']='NG'
 const m=maskRisk(v.nose)
 if(m.contrast>20&&m.skin>15&&(m.depth>=3||m.pair>60))items['口罩']='NG'
 const a=lace(v.shoeL),z=lace(v.shoeR)
 if(Math.max(a,z)>.30&&Math.abs(a-z)>.08)items['鞋套']='NG'
 if(Math.max(wrist(v.wristL),wrist(v.wristR))>=60||Math.max(band(v.wristL),band(v.wristR))>200)items['手套']='NG'
 const g=garment(v.collar,v.placket)
 if(((g.red>.12||g.lowred>.12)&&g.darkTop>.08)||(g.gap>.55&&g.outside<.06&&g.darkMid<.15)||(g.lowblue>.2&&g.darkTop>.30))items['無塵衣']='NG'
 else if(scores['無塵衣']<0&&g.darkMid>.15&&g.lowblue<.15&&g.red<.10)items['無塵衣']='合格'
 return items
}
