from pathlib import Path
import csv,hashlib,json,sys
d=Path.home()/'Desktop'
run=d/'ROI7_463'/sys.argv[1]
def read(p):
    with p.open(encoding='utf-8-sig') as f:return list(csv.reader(f))[1:]
def write(p,h,rows):
    with p.open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows([h.split(),*rows])
reports=[(run/(n+'實驗報告.md')).read_text(encoding='utf8') for n in 'ABC']
files=[run/(n+'逐張.csv') for n in 'ABC']+[d/'ROI7_4622'/'結構分數.csv',d/'ROI7_462'/'4553'/'結果.json',Path(__file__)]
sig=hashlib.sha256(b''.join(p.read_bytes() for p in files)).hexdigest()
report=run/'D實驗報告.md'
if report.exists() and sig in report.read_text(encoding='utf8') and (run/'D逐張.csv').exists():
    print('D already evaluated');quit()
a,b,c,s=map(read,files[:4])
old={(r[0],int(r[1])):r[5] for r in s}
base=json.loads(files[4].read_text(encoding='utf8'))
def merge(v):return max(v,key=['PASS','待複核','NG'].index)
rows=[]
for x,y,z in zip(a,b,c):
    k=x[0]
    assert x[:3]==y[:3]==z[:3] and x[-1]==y[-1]==z[-1]==base[k]['captureGroup']
    v=x[4:11]
    for i in (4,5):
        if old[k,i]=='NG' and y[i+3]=='NG':v[i-1]='NG'
    for i in (1,2,3,6,7):
        if v[i-1]=='待複核' and z[i+3]=='PASS' and (i<6 or base[k]['shoeBlueRatio'][str(i)]>=.30):
            v[i-1]='PASS'
    rows.append([*x[:3],merge(v),*v,x[-1]])
assert len(set(r[0] for r in rows))==136
write(run/'D逐張.csv','照片 人工 舊版 本版 頭套 口罩 衣服 右手 左手 右鞋 左鞋 排除組',rows)
stats=read(run/'總表.csv')
def count(t,p):return sum(r[1]==t and r[3]==p for r in rows)
def gloves(t,p):return sum(base[r[0]]['actualByRoi'][str(i)]==t and r[i+3]==p for r in rows for i in (4,5))
stat=['D',count('PASS','PASS'),count('PASS','NG'),count('PASS','待複核'),count('NG','NG'),gloves('PASS','NG'),gloves('PASS','待複核'),gloves('NG','NG'),sum(r[2]=='PASS' and r[3]!='PASS' for r in rows)]
bad=[r for r in rows if r[3]!='PASS']
miss=[(r[0],i) for r in rows for i in range(1,8) if base[r[0]]['actualByRoi'][str(i)]=='NG' and r[i+3]!='NG']
print(stat,miss,bad)
write(run/'方案比較.csv','方案 合格放行 誤判 複核 NG攔截 手套誤判 手套複核 違規手套攔截 新退化',[['4.6.2.2',112,11,12,1,11,1,2,0],*stats,stat])
report.write_text(f"""# D 雙重證據與跨組複查

先讀 A、B、C 報告。A 漏掉雙手，B 的結構條件單用會增加誤判，C 放行了違規頭套。D 保留 A 的分類及原頭套 NG，結構加判 NG 需 B 和 4.6.2.2 同意。其他部位限原待複核才用 C 複查，鞋套藍色比例需達 30%。沿用各自排除自身及同組的結果。

照片合格放行 {stat[1]}/135，誤判 {stat[2]}，複核 {stat[3]}，違規攔截 {stat[4]}/1。合格手套誤判 {stat[5]}，複核 {stat[6]}。違規手套攔截 {stat[7]}/2。舊版放行退化 {stat[8]}。未攔下的 NG 部位 {miss}。
本批整體直接相符率 {(stat[1]+stat[4])/136:.2%}，複核未算正確。已依同批錯誤挑選規則，僅供開發驗收。不可當獨立測試或手機速度。下一次應優先測其他人員單手違規與遮擋，不重複調本批分數。

## 非放行照片及原因

"""+'\n\n'.join(r[0]+'　'+r[3]+'　'+ '、'.join(f'{i:02} {p}' for i,p in enumerate(r[4:11],1) if p!='PASS') for r in bad)+'\n\n'+sig,encoding='utf8')
