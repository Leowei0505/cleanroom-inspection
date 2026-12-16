from precision_roi import *
def wrist(im):
    im=cv2.resize(im,(96,96))
    y,cr,cb=cv2.split(cv2.cvtColor(im,cv2.COLOR_BGR2YCrCb))
    m=(cr>138)&(cb<127)&(cb>75)&(y>35)
    return cv2.connectedComponentsWithStats(m[14:82,12:84].astype('uint8'))[2][1:,4].max(initial=0)
def lace(im):
    im=cv2.resize(im,(120,144))
    gray=cv2.cvtColor(im,cv2.COLOR_BGR2GRAY)
    h,s,v=cv2.split(cv2.cvtColor(im,cv2.COLOR_BGR2HSV))
    blue=((h>85)&(h<133)&(s>72)&(v>38)).astype('float32')
    # Look for a highly textured non-blue patch immediately above a blue toe.
    edges=(cv2.Canny(gray,62,135)/255).astype('float32')*(1-blue)
    texture=cv2.blur(edges,(19,24))
    support=cv2.blur(blue,(47,34))
    return float((texture[12:103,15:105]*support[45:136,15:105]).max())
def mask_risk(im):
    y,cr,cb=cv2.split(cv2.cvtColor(cv2.resize(im,(100,72)),cv2.COLOR_BGR2YCrCb))
    g=cr.astype(float)-cb
    # vertical skin-to-fabric transition in a band around nose
    curve=cv2.blur(g,(7,5))
    grad=curve[:-6]-curve[6:]
    line=grad[4:59].argmax(0)+7
    mid=int(np.median(line[40:60]))
    depth=mid-np.mean([np.median(line[11:26]),np.median(line[74:89])])
    strength=g[mid-7:mid,38:62].mean()-g[mid+3:mid+9,38:62].mean()
    # look for local pair of dark spots near the center just above the fabric
    dark=cv2.blur(y.astype(float),(17,13))-y
    area=dark[max(0,mid-11):mid,25:75]
    pair=min(np.quantile(area[:,:25],.96),np.quantile(area[:,25:],.96))
    return [depth,strength,pair,np.clip(depth,-6,10)+pair*.35, g[max(0,mid-13):mid,33:67].mean()]
def garment(im):
    im=cv2.resize(im,(96,96))
    h,s,v=cv2.split(cv2.cvtColor(im,cv2.COLOR_BGR2HSV))
    red=((h>165)|(h<7))&(s>90)&(v>38)
    blue=(h>95)&(h<138)&(s>92)
    m=(s>80)&(v>25)
    a=[]
    for x in [red,blue,m,(v<68)]:
        a.extend([x[:48,20:76].mean(),x[20:58,28:68].mean(),x[47:85,36:60].mean()])
    return a
def gap(im):
    y=cv2.cvtColor(cv2.resize(im,(64,100)),cv2.COLOR_BGR2GRAY)
    # Vertical strip in a light placket with no similarly dark crossing strap.
    dark=y<80
    strip=cv2.blur(dark.astype('float32'),(5,47))[36:72,14:50].max()
    outside=dark[:42, np.r_[0:13,51:64]].mean()
    return float(strip),float(outside)
def band(im):
    v=cv2.resize(im,(96,96))
    h,s,b=cv2.split(cv2.cvtColor(v,cv2.COLOR_BGR2HSV))
    blue=(h>92)&(h<130)&(s>100)&(b>58)
    black=(b<62)&(s<115)
    blobs=cv2.connectedComponentsWithStats(black.astype('uint8'))[2][1:]
    best=0
    for x,y,w,h,area in blobs:
        if x>3 and x+w<93 and y>3 and 15<=x+w/2<=81 and 12<=y+h/2<=77 and w>=12 and h>=7:
            below=blue[y+h:y+h+15,x:x+w]
            if below.size and below.mean()>.18:best=max(best,area)
    return float(best)
def strands(im):
    im=cv2.resize(im,(72,144))
    gray=cv2.cvtColor(im,cv2.COLOR_BGR2GRAY)
    valley=cv2.morphologyEx(gray,cv2.MORPH_BLACKHAT,np.ones((1,11),np.uint8))
    roi=valley[58:111,26:69]
    pixels=roi>21
    return pixels.mean(),(pixels.sum(1)>=4).mean(),((roi>12)&(roi<62)).mean()
def fringe(im):
    a=cv2.cvtColor(cv2.resize(im,(110,62)),cv2.COLOR_BGR2GRAY).astype(float)
    # Top-to-bottom transition from bright cap to a broad dark band near the forehead.
    x=cv2.blur(a,(3,4))[:,24:86]
    diff=x[:-9]-x[9:]
    coverage=((diff>64)&(x[9:]<55)).mean(1)
    y=coverage[8:31].argmax()+8
    textured=np.abs(a[y+10:y+19,26:86]-a[y+10:y+19,23:83]).mean()
    return coverage[y],textured
def geometry(images):
    l,r=[lace(images['shoe'+k]) for k in 'LR']
    a,b=[wrist(images['wrist'+k]) for k in 'LR']
    return {'額頭':fringe(images['fringe']),'頭套':np.maximum(strands(images['earL']),strands(cv2.flip(images['earR'],1))).tolist(),'口罩':mask_risk(images['nose']),'手套':[max(a,b),min(a,b),max(band(images[k]) for k in ['wristL','wristR'])],'鞋套':[max(l,r),abs(l-r)],'無塵衣':garment(images['collar'])+list(gap(images['placket']))}
if __name__=='__main__':
    a=[geometry({k:load(OUT/'裁切'/k/f'{i:03}.png') for k in ['fringe','earL','earR','shoeL','shoeR','wristL','wristR','nose','collar','placket']}) for i in range(1,137)]
    (OUT/'geometry.json').write_text(json.dumps(a,default=float))
