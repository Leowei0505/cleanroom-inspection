"""Reconcile item-level scores and the separate full-image runtime pass."""
from precision_roi import *
from collections import Counter,defaultdict
from html import escape
def audit():
    labels=read(OUT/'補強標註.csv')
    expected={(r[1],r[2]):r[3] for r in labels if r[-1]=='1'}
    assert len(labels)==680 and len(expected)==671
    assert len(list((OUT/'裁切').rglob('*.png')))==2040
    for f in ['候選分組預測.csv','逐項預測.csv']:
        rows=read(OUT/f)
        folds={}
        assert len(rows)==671 and {(r[1],r[2]):r[3] for r in rows}==expected
        for r in rows:assert folds.setdefault((r[2],r[4]),r[5])==r[5]
    rows=read(OUT/'規則探索回測.csv')
    assert len(rows)==671 and {(r[1],r[2]):r[3] for r in rows}==expected
    timings=read(OUT/'全圖辨識計時.csv')
    assert len(timings)==136 and set(r[1] for r in timings)==set(r[1] for r in labels)
    for r in timings:
        assert len(r)==10 and all(x in ('合格','NG') for x in r[4:])
        assert 0<float(r[2])<float(r[3])<2
        assert (r[-1]=='合格')==all(x=='合格' for x in r[4:9])
    ts=json.loads((OUT/'latency.json').read_text())
    assert ts['maximum']==max(float(r[3]) for r in timings)
    orig=read(OLD/'五項合併離線-v2/留出測試明細.csv')
    lookup={(r[1],r[2]):r[5] for r in rows}
    comp=[['項目','原測試筆數','v2正確','v3探索正確']]
    for item in PARTS:
        sub=[r for r in orig if r[2]==item]
        comp.append([item,len(sub),sum(r[4]==r[5] for r in sub),sum(lookup[r[1],item]==r[4] for r in sub)])
    save('舊版99筆對照.csv',comp)
    tab=[['項目','合格判對','合格誤擋','NG判對','NG漏放','正確率','誤判率','NG辨識率']]
    for item in [*PARTS,'合計']:
        sub=[r for r in rows if r[2]==item or item=='合計']
        a,b,c,e=[sum((r[3],r[5])==pair for r in sub) for pair in [('合格','合格'),('合格','NG'),('NG','NG'),('NG','合格')]]
        tab.append([item,a,b,c,e,f'{(a+c)/len(sub):.2%}',f'{(b+e)/len(sub):.2%}',f'{c/(c+e):.2%}'])
    save('候選結果總表.csv',tab)
    complete=[n for n in set(r[1] for r in labels) if all((n,k) in lookup for k in PARTS)]
    correct=sum(all(lookup[n,k]=='合格' for k in PARTS)==all(expected[n,k]=='合格' for k in PARTS) for n in complete)
    print(tab,correct,len(complete))
    def table(data):
        return '<table>'+''.join('<tr>'+''.join('<td>'+escape(str(v))+'</td>' for v in row)+'</tr>' for row in data)+'</table>'
    page=['''<!doctype html><meta charset=utf-8><title>無塵室五項辨識 v3</title><style>body{max-width:1060px;margin:auto;padding:26px;font:16px/1.65 system-ui;color:#173748;background:#f7faf9}table{border-collapse:collapse;width:100%;background:white}td{padding:7px;border-bottom:1px solid #d9e6e1}tr:first-child{background:#155b54;color:white}article{background:white;margin:14px 0;padding:16px;break-inside:avoid}img{object-fit:contain;width:19%;height:155px}a{color:#08665b}</style><h1>無塵室五項辨識 v3</h1>''',
    f'<p>136 張原圖，排除 9 筆未確認項目。候選規則使用本批錯誤分析調整，以下為開發回測，無獨立新照片驗證。五項都有可評標註的 {len(complete)} 張中，整體通過或 NG 判對 {correct} 張。</p>',
    '<h2>候選模型與規則回測</h2>',table(tab),
    '<p>翻領樣本 7 張均為合格，無法驗證翻領 NG。鞋套 NG 僅一組。第 75 頁手套依 PPT 保留合格。原有 9 筆待確認未用於該項訓練或準確率統計。</p>',
    '<h2>規則調整前的巢狀五折交叉驗證</h2>',table([tab[0][:-1]]+read(OUT/'分組交叉驗證.csv')),
    '<h2>舊版測試照片對照</h2><p>兩版的建模資料與分組方式不同，這是相同照片的回顧比較。</p>',table(comp),
    f"<h2>辨識時間</h2>本機離線載入 {ts['load']:.2f} 秒。載入後計入解碼、定位、裁切、五項模型、規則與總判。平均 {ts['mean']:.3f} 秒，P95 {ts['p95']:.3f} 秒，最慢 {ts['maximum']:.3f} 秒。計時使用全量訓練權重，未用於驗證正確率。",
    '<h2>候選回測誤判案例</h2>點圖可看原尺寸。']
    for r in sorted(rows,key=lambda r:int(r[0])):
        if r[3]==r[5]:continue
        page.append(f'<article>第 {r[0]} 頁　{r[2]}　PPT {r[3]} → 預測 {r[5]}<br>')
        for s in ['../原始照片/'+r[1]]+[f'裁切/{k}/{r[0].zfill(3)}.png' for k in PARTS[r[2]]]:
            assert (OUT/s).is_file()
            page.append(f'<a href="{s}" target="_blank"><img loading="lazy" src="{s}"></a>')
        page.append('</article>')
    (OUT/'診斷報告.html').write_text(''.join(page),encoding='utf8')
if __name__=='__main__':audit()
