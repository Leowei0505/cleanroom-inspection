from precision_roi import *
from collections import defaultdict,Counter
def annotate():
    prev=defaultdict(list)
    excluded=set()
    for r in read(OLD/'95筆NG定位覆核/定位明細.csv'):
        key=(int(r[0]),r[2])
        if r[7]=='待確認':excluded.add(key)
        else:prev[key].append(r[5])
    assert len(excluded)==9
    coords=read(OUT/'取景索引.csv')
    assert len(coords)==2040
    for i,n,item,k,l,t,r,b,file in coords:
        assert load(OUT/file).shape[:2]==(int(b)-int(t),int(r)-int(l))
    rows=[['頁碼','照片','項目','PPT判讀','原說明','拍攝群組','原分組','衣型','定位標註','覆核說明','納入']]
    for row in read(OLD/'原始判讀.csv'):
        i,n,item,y,note=row[:5]
        i=int(i)
        style=''
        if item=='無塵衣':
            style='襯衫翻領' if 58<=i<=64 else ('藍色立領' if i in [67,68,69,70,96,97,98,99,100] else '白色立領或黏貼')
        label='、'.join(prev[i,item])
        if not label and y=='NG':
            if '前額' in note:label='額頭帽緣'
            elif item=='口罩':label='鼻部外露'
            elif '鞋帶' in note:label='左鞋面鞋帶'
            elif '內衣' in note:label='領口內搭外露'
            elif '袋狀物，未見' in note:label='雙手袋狀物'
        flag=''
        if item=='手套' and i==75:flag='左腕有膚色帶，保留PPT合格，不用作左右腕局部負樣本'
        if item=='無塵衣' and i in [5,39,40]:flag='掛繩及識別證干擾對照'
        if item=='頭套' and i in [5,75]:flag='耳側線材或髮網內深色髮絲對照'
        if (i,item) in excluded:flag='前次覆核待確認，排除'
        assert label or y=='合格' or (i,item) in excluded,(i,item)
        rows.append([*row[:7],style,label or ('項目合格' if y=='合格' else '待確認'),flag,int((i,item) not in excluded)])
    assert len(rows)==681
    save('補強標註.csv',rows)
    print(Counter((r[2],r[3]) for r in rows[1:] if r[-1]))
if __name__=='__main__':annotate()
