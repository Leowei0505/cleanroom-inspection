"""Exploratory rules derived on this dataset. Do not treat replay as independent accuracy."""
from precision_geometry import *
def decide(item,margin,features):
    if item=='頭套':
        broad,texture=features['額頭']
        if broad>.90 and texture>10:return False
        density,continuity,thin=features[item]
        if margin<.35 and thin>.17 and continuity>.60:return False
    if item=='口罩':
        depth,contrast,pair,_,skin=features[item]
        if contrast>20 and skin>15 and (depth>=3 or pair>60):return False
    if item=='鞋套':
        texture,diff=features[item]
        if texture>.30 and diff>.08:return False
    if item=='手套':
        area,_,watch=features[item]
        if watch>200:return False
        if area>=60:return False

    if item=='無塵衣':
        red,lowred,_,blue,lowblue,*_=features[item]
        gap,outside=features[item][-2:]
        dark_top,dark_mid,dark_base=features[item][9:12]
        # Reduce sensitivity to crossing straps and require contrast at the neck.
        if (red>.12 or lowred>.12) and dark_top>.08:return False
        if gap>.55 and outside<.06 and dark_base<.15:return False
        if lowblue>.2 and dark_top>.30:return False
        if margin<0 and dark_base>.15 and lowblue<.15 and red<.10:return True
    return margin>=0
def replay():
    import collections
    features=json.loads((OUT/'geometry.json').read_text())
    rows=[['頁碼','照片','項目','原判','原始預測','融合結果','結果']]
    for r in read(OUT/'候選分組預測.csv'):
        result=decide(r[2],float(r[8])-float(r[9]),features[int(r[0])-1])
        pred='合格' if result else 'NG'
        rows.append([*r[:4],r[10],pred,'正確' if r[3]==pred else '誤判'])
    summary=[['項目','合格判對','合格誤擋','NG判對','NG漏放','正確率','誤判率']]
    for item in PARTS:
        counts=collections.Counter((r[3],r[5]) for r in rows[1:] if r[2]==item)
        tp,fn,tn,fp=[counts[k] for k in [('合格','合格'),('合格','NG'),('NG','NG'),('NG','合格')]]
        acc=(tp+tn)/sum(counts.values())
        summary.append([item,tp,fn,tn,fp,f'{acc:.2%}',f'{1-acc:.2%}'])
        print(summary[-1], [r[0] for r in rows if r[2]==item and r[-1]=='誤判'])
    save('規則探索回測.csv',rows)
    save('規則探索統計.csv',summary)
if __name__=='__main__':replay()
