"""Build a new PPTX using the supplied 136-slide layout and browser image captures."""
import json
import os
import posixpath
import re
import zipfile
from io import BytesIO
from pathlib import Path
from lxml import etree as ET
from PIL import Image

home = Path.home()
source = home / 'Desktop/2026-12-15/原始修改前資料夾/2026-12-15 整理檢查服裝儀容分析報告.pptx'
assets = home / 'Desktop/無塵一新版本/系統簡報分析素材'
output = home / 'Desktop/無塵一新版本/目前系統檢測分析-原始PPT標註修正版.pptx'
rows = json.loads((assets / 'results.json').read_text(encoding='utf-8'))
by_stamp = {r['timestamp']: r for r in rows}
assert len(rows) == len(by_stamp) == 136
ns = {'a':'http://schemas.openxmlformats.org/drawingml/2006/main',
      'p':'http://schemas.openxmlformats.org/presentationml/2006/main',
      'r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
rel_ns = 'http://schemas.openxmlformats.org/package/2006/relationships'
keys = ['hood','mask','gloves','shoes','suit']
labels = {'PASS':'合格','NG':'NG','UNKNOWN':'待覆核'}
colors = {'PASS':'007D70','NG':'C0392B','UNKNOWN':'60788B'}

def set_text(shape, value, status=None):
    texts = shape.findall('.//a:t', ns)
    if not texts:
        return
    texts[0].text = value
    for t in texts[1:]:
        t.text = ''
    if status:
        for run in shape.findall('.//a:r', ns):
            if run.find('a:rPr', ns) is None:
                run.insert(0, ET.Element('{%s}rPr' % ns['a']))
        for props in shape.findall('.//a:rPr', ns):
            for fill in list(props):
                if ET.QName(fill).localname in ('solidFill','noFill','gradFill'):
                    props.remove(fill)
            fill = ET.Element('{%s}solidFill' % ns['a'])
            props.insert(0, fill)
            ET.SubElement(fill, '{%s}srgbClr' % ns['a'], val=colors[status])

def shape_x(shape):
    off = shape.find('.//a:xfrm/a:off', ns)
    return int(off.get('x')) / 914400 if off is not None else 0

with zipfile.ZipFile(source) as zin:
    replacements = {}
    additions = {}
    seen = set()
    differences = []
    original_rows = []
    for i in range(1, 137):
        slide_path = f'ppt/slides/slide{i}.xml'
        rel_path = f'ppt/slides/_rels/slide{i}.xml.rels'
        root = ET.fromstring(zin.read(slide_path))
        shapes = root.findall('.//p:sp', ns)
        texts = [''.join(s.xpath('.//a:t/text()', namespaces=ns)) for s in shapes]
        stamp = None
        for text in texts:
            m = re.search(r'(\d{4})/(\d{2})/(\d{2}).*?(\d{2}):(\d{2}):(\d{2})', text)
            if m:
                y,mo,d,h,mi,s = m.groups()
                stamp = f'{y}{mo}{d}-{h}{mi}{s}'
                break
        if stamp not in by_stamp:
            raise ValueError(f'Unmatched slide {i}: {stamp}')
        row = by_stamp[stamp]
        seen.add(stamp)
        system_index = label_index = 0
        original_labels = {}
        overall = row.get('overall') if row.get('overall') in colors else 'UNKNOWN'
        for shape, text in zip(shapes, texts):
            x = shape_x(shape)
            if text.startswith('無塵室儀容檢查'):
                pass  # Preserve the original photo verdict in the title.
            elif 11.5 < x < 12.0:
                if text in ('系統原判','系統判定'):
                    set_text(shape, '系統本次')
                elif system_index < 5:
                    key = keys[system_index]
                    status = row.get('items', {}).get(key, {}).get('status', 'UNKNOWN')
                    set_text(shape, labels.get(status, '待覆核'), status if status in colors else 'UNKNOWN')
                    system_index += 1
            elif 10.0 < x < 11.0 and text in ('合格','NG','待確認','待複核','通過','不合格'):
                key = keys[label_index]
                original = 'PASS' if text in ('合格','通過') else 'NG' if text in ('NG','不合格') else 'UNKNOWN'
                original_labels[key] = original
                if original != row['labels'][key]:
                    differences.append({'slide':i, 'photo':row['photo'], 'item':key,
                                        'originalPpt':original, 'datasetLabel':row['labels'][key]})
                label_index += 1
            elif text.startswith('照片判讀以'):
                note = f'照片判讀沿用原始 PPT。系統本次整體：{labels[overall]}。'
                if row['personCount'] > 1:
                    note += ' 多人照片須逐人覆核。'
                set_text(shape, note)
        if system_index != 5 or label_index != 5:
            raise ValueError(f'Unexpected columns slide {i}: {system_index}, {label_index}')
        original_rows.append({'slide':i, 'photo':row['photo'], 'personCount':row['personCount'],
                              'originalLabels':original_labels, 'systemItems':row.get('items', {}),
                              'systemOverall':overall})
        rels = ET.fromstring(zin.read(rel_path))
        picture = root.find('.//p:pic', ns)
        # Some source slides have oversized pictures outside the photo frame.
        transform = picture.find('.//p:spPr/a:xfrm', ns)
        transform.find('a:off', ns).attrib.update({'x':'285750', 'y':'990600'})
        transform.find('a:ext', ns).attrib.update({'cx':'6858000', 'cy':'5143500'})
        embed = picture.find('.//a:blip', ns).get('{%s}embed' % ns['r'])
        for rel in rels:
            if rel.get('Id') == embed:
                name = f'system_capture_{i:03d}.jpeg'
                rel.set('Target', '../media/' + name)
                with Image.open(assets / row['photo']) as capture:
                    capture.thumbnail((1280, 960), Image.Resampling.LANCZOS)
                    buffer = BytesIO()
                    capture.convert('RGB').save(buffer, format='JPEG', quality=86, optimize=True)
                    additions['ppt/media/' + name] = buffer.getvalue()
                break
        replacements[slide_path] = ET.tostring(root, xml_declaration=True, encoding='UTF-8', standalone=True)
        replacements[rel_path] = ET.tostring(rels, xml_declaration=True, encoding='UTF-8', standalone=True)
    assert len(seen) == 136
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as zout:
        for entry in zin.infolist():
            zout.writestr(entry, replacements.get(entry.filename, zin.read(entry.filename)))
        for name, data in additions.items():
            zout.writestr(name, data)
print(output)
(assets / 'original-ppt-label-differences.json').write_text(
    json.dumps(differences, ensure_ascii=False, indent=2), encoding='utf-8')
print(f'Original PPT and dataset label differences: {len(differences)}')
def comparison(records, key):
    counts = {'correct':0, 'wrong':0, 'unknown':0}
    for row in records:
        expected = row['originalLabels'][key]
        actual = row['systemItems'].get(key, {}).get('status', 'UNKNOWN')
        if expected not in ('PASS','NG') or actual not in ('PASS','NG'):
            counts['unknown'] += 1
        else:
            counts['correct' if expected == actual else 'wrong'] += 1
    return counts
single = [r for r in original_rows if r['personCount'] == 1]
(assets / 'original-ppt-comparison.json').write_text(json.dumps({
    'labelSource':str(source), 'singlePersonCount':len(single),
    'singlePersonItems':{key:comparison(single,key) for key in keys},
    'slides':original_rows,
}, ensure_ascii=False, indent=2), encoding='utf-8')
