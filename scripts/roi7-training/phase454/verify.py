from audit import *
fl={(k,int(i)):float(w) for k,i,v,w in read('第四階段_4.5.4_遮擋與複核/鏡像測試.csv')}
a=[['照片','預期','4.5.3','移除鞋套人工標記','可見度檢查','加鏡像複核','剩餘複核框']]
b=[['照片','鞋框','來源','藍色比例','距離','鏡像','可見度不足','候選判定']]
for k in sorted(set(k for k,i in data)):
 vals=[base[k,i][0] for i in range(1,6)] if k in photos else []
 stages=[vals.copy() for _ in range(3)]
 for i in (6,7):
  path,src,s=data[k,i];v=blue(path);w=fl.get((k,i))
  p=R if s>.22713443636894226 else P
  q=R if v<.10 else p
  u=P if q==R and src=='直接' and v>=.30 and w is not None and w<.22713443636894226 else q
  for arr,h in zip(stages,[p,q,u]):arr.append(h)
  b.append([k,i,src,v,s,w,v<.10,u if w is not None else '僅檢查可見度'])
 if k in photos:a.append([k,*photos[k],*map(merge,stages),','.join('%02d'%i for i,p in enumerate(stages[-1],1) if p==R)])
save('逐張前後對照',a);save('鞋套可見度',b)
assert len(a)==62 and len(b)==273
print([r for r in b if r[-2]])
print([r for r in a if r[2]!=P or r[5]!=P])
assert all(r[2]==r[3]==r[4] for r in a[1:])
for sub,num in [('*.png',8),('*.jpg',5)]:assert len(list(Path('01_五張合格待複核').glob('*/'+sub)))==num
