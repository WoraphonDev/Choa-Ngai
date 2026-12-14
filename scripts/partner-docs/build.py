# Builds the 3 shop-side (partner) docs: docs/partner-workflow.html, partner-database.html, partner-security.html
# Source text: docs/partner-workflow.src.html · diagrams: wf_a.py (flowchart Style 3), er_a.py (ER Style A)
# Run: python3 scripts/partner-docs/build.py '{"wf":"<url>","db":"<url>","sec":"<url>"}'
import re, sys, html, json
import os
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from diagrams import D, E
import er_a, wf_a
def hoist(code):
    names = []
    def keep(m):
        decl = '  %s["%s"]' % (m.group(1), m.group(2))
        if decl not in names: names.append(decl)
        return m.group(1)
    lines = code.split('\n')
    body = [re.sub(r'(\w+)\["([^"]+)"\]', keep, l) for l in lines[1:]]
    body = [l for l in body if l.strip() and not re.fullmatch(r'\s*\w+\s*', l) or not l.strip()]
    return '\n'.join([lines[0]] + names + body)
E = {k: (t, hoist(c)) for k, (t, c) in E.items()}
ROOT = os.path.join(HERE, '..', '..', 'docs') + os.sep
URL = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
U = {k: URL.get(k, '#') for k in ('wf', 'db', 'sec')}
src = open(ROOT + 'partner-workflow.src.html', encoding='utf8').read()
css = re.search(r'<style>(.*?)</style>', src, re.S).group(1)
css += '''
.dia{border:1px solid var(--line);border-radius:14px;padding:14px 16px 10px;margin:18px 0;background:var(--bg)}
.dia figcaption{font-weight:600;font-size:15px;margin:0 0 8px}
.dia .scroll{overflow-x:auto}
.dia pre.mermaid{margin:0;font:13px/1.4 ui-monospace,Menlo,monospace;color:var(--mute);white-space:pre;background:none;display:flex;justify-content:center}
.dia pre.mermaid svg{max-width:100%;height:auto}
.dia.wide pre.mermaid svg{min-width:640px}
.dia .hint{margin:-4px 0 8px;font-size:14px;color:var(--mute)}
.dia.erd pre.mermaid{justify-content:flex-start}
.erd-svg{display:block;max-width:none;font-family:Anuphan,system-ui,sans-serif}
.erd-svg .erh{font-size:13.5px}
.erd-svg .ern{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace}
.erd-svg .erk{font-size:10.5px;font-weight:700;letter-spacing:.02em}
.erd-svg .ert2{font-size:11.5px}
.dia.erd .scroll{padding-bottom:4px}
.wf-svg{display:block;margin:0 auto;font-family:Anuphan,system-ui,sans-serif}
.wf-svg .wft{font-size:14px;font-weight:600}
.wf-svg .wfs{font-size:12.5px}
.wf-svg .wfl{font-size:12px;font-weight:600}
.wf-svg .wfh{font-size:13px;font-weight:600}
.docs{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px}
.docs a{display:inline-flex;align-items:center;min-height:40px;padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:var(--bg);color:var(--ink);text-decoration:none;font-weight:600;font-size:15px}
.docs a[aria-current]{background:var(--or);border-color:var(--or);color:#fff}
'''
def sec(id_):
    return re.search(r'(<section id="%s">.*?</section>)' % id_, src, re.S).group(1)
def dia(key, wide=False, store=D):
    if store is E:
        title, svg = er_a.render(key)
        return f'<figure class="dia erd"><figcaption>{html.escape(title)}</figcaption><p class="hint">เลื่อนซ้าย-ขวาในกรอบเพื่อดูทั้งหมดบนจอเล็ก</p><div class="scroll">{svg}</div></figure>'
    title, code = store[key]
    if key in wf_a.F or key in wf_a.S:
        return f'<figure class="dia wf"><figcaption>{html.escape(title)}</figcaption><div class="scroll">{wf_a.render(key)}</div></figure>'
    er = store is E
    cls = ' erd' if er else (' wide' if wide else '')
    hint = '<p class="hint">ER diagram แสดงขนาดจริง เลื่อนซ้าย-ขวาในกรอบเพื่อดูทั้งหมด</p>' if er else ''
    return f'<figure class="dia{cls}"><figcaption>{html.escape(title)}</figcaption>{hint}<div class="scroll"><pre class="mermaid">{html.escape(code, quote=False)}</pre></div></figure>'
def after(s, marker, add, nth=1):
    i = -1
    for _ in range(nth):
        i = s.index(marker, i + 1)
    j = i + len(marker)
    return s[:j] + add + s[j:]
def after_intro(s, add):
    m = re.search(r'<p class="intro">.*?</p>', s, re.S)
    if m: return s[:m.end()] + add + s[m.end():]
    m = re.search(r'</h2>', s)
    return s[:m.end()] + add + s[m.end():]
def renumber(parts):
    out = []
    for n, p in enumerate(parts, 1):
        out.append(re.sub(r'<small>ส่วนที่ \d+</small>', f'<small>ส่วนที่ {n}</small>', p, count=1))
    return out
def toc(parts):
    items = []
    for n, p in enumerate(parts, 1):
        id_ = re.search(r'<section id="([^"]+)"', p).group(1)
        t = re.sub(r'<[^>]+>', '', re.search(r'<h2>(?:<small>.*?</small>)?(.*?)</h2>', p, re.S).group(1)).strip()
        items.append(f'<li><a href="#{id_}"><span>{n}</span>{html.escape(t)}</a></li>')
    return '<nav class="toc" aria-label="สารบัญ"><details class="toc-m" open><summary>สารบัญ</summary><ol>' + ''.join(items) + '</ol></details></nav>'
def docs(cur):
    lab = [('wf', 'Workflow ทุกเคส'), ('db', 'ฐานข้อมูล และ ER diagram'), ('sec', 'ความปลอดภัย')]
    return '<nav class="docs" aria-label="ชุดเอกสารฝั่งร้าน">' + ''.join(
        ('<a href="%s"%s>%s</a>' % (U[k], ' aria-current="page"' if k == cur else '', t)) for k, t in lab) + '</nav>'
SCRIPT = '''<script src="https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js"></script>
<script>
{
const links=[...document.querySelectorAll('.toc a')];
const map=new Map(links.map(a=>[a.getAttribute('href').slice(1),a]));
const io=new IntersectionObserver(es=>{for(const e of es){if(e.isIntersecting){links.forEach(a=>a.classList.remove('is-on'));map.get(e.target.id)?.classList.add('is-on')}}},{rootMargin:'-20% 0px -70% 0px'});
document.querySelectorAll('main>section').forEach(s=>io.observe(s));
const mq=window.matchMedia('(max-width:1079px)');
const d=document.querySelector('details.toc-m');
if(mq.matches)d.open=false;
links.forEach(a=>a.addEventListener('click',()=>{if(mq.matches)d.open=false}));
if(window.mermaid){
const t=document.documentElement.dataset.theme;
const dark=t?t==='dark':matchMedia('(prefers-color-scheme: dark)').matches;
mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:dark?'dark':'base',fontFamily:'Anuphan, system-ui, sans-serif',
themeVariables:dark?{fontSize:'15px'}:{fontSize:'15px',primaryColor:'#fff1ec',primaryBorderColor:'#d9431e',primaryTextColor:'#1d2129',lineColor:'#5d6370',secondaryColor:'#eef3ff',tertiaryColor:'#f6f7f9',clusterBkg:'#f6f7f9',clusterBorder:'#e2e5ea'},
flowchart:{curve:'basis',htmlLabels:true,padding:12},sequence:{mirrorActors:false},er:{layoutDirection:'TB'}});
mermaid.run({querySelector:'pre.mermaid'}).then(()=>{for(const g of document.querySelectorAll('.dia pre.mermaid svg')){const w=g.viewBox.baseVal.width;if(!w)continue;const er=g.closest('.erd');const k=er?0.9:0.75;const box=g.closest('.scroll').clientWidth;if(er||box<w*k){g.style.maxWidth='none';g.style.flexShrink='0';g.style.width=Math.round(w*k)+'px';g.style.height='auto';g.closest('pre').style.justifyContent='flex-start'}else{g.style.maxWidth=Math.round(w)+'px';g.style.width='100%';g.style.height='auto'}}}).catch(e=>console.warn(e));
}
}
</script>'''
def page(file, title, search, eyebrow, h1, lead, kpis, cur, parts, extra_head=''):
    parts = renumber(parts)
    k = ''.join(f'<div class="kpi"><b>{a}</b><span>{b}</span></div>' for a, b in kpis)
    out = f'''<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="claude:search" content="{search}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Anuphan:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@500;700&display=swap" rel="stylesheet">
<style>{css}</style>
<script>new MutationObserver(()=>{{for(const c of document.querySelectorAll('.stack td:not([data-l])')){{let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}}}).observe(document,{{childList:true,subtree:true}})</script>
</head>
<body>
<header class="hero"><div class="wrap">
{docs(cur)}
<p class="eyebrow">{eyebrow}</p>
<h1>{h1}</h1>
<p class="lead">{lead}</p>
{extra_head}
<div class="kpis">{k}</div>
<p class="meta">อ้างอิงจากโค้ดในโปรเจกต์ (db/migrations 0000–0030, server/, src/apps/partner/) ณ 13 ธ.ค. 2026 · สิ่งที่ยังไม่ได้สร้างเขียนกำกับว่า "ข้อเสนอ"</p>
</div></header>
<div class="wrap layout">
{toc(parts)}
<main>
{chr(10).join(parts)}
</main>
</div>
<footer><div class="wrap">ฝั่งร้าน (Partner) · เช่าง่าย / Easy Rent · ชุดเอกสาร 3 หน้า: Workflow · ฐานข้อมูล · ความปลอดภัย · ไฟล์ต้นฉบับ docs/{file}</div></footer>
{SCRIPT if 'class="mermaid"' in chr(10).join(parts) else SCRIPT.split('</script>',1)[1].strip()}
</body>
</html>'''
    open(ROOT + file, 'w', encoding='utf8').write(out)
    print(file, len(out))

legend = re.search(r'(<ol class="flow">.*?</ol>\s*<div class="legend">.*?</div></div>)', src, re.S).group(1)

# ---------- workflow
s = {i: sec(i) for i in ['actors','signin','apply','open','settings','bookings','overbook','talk','team','extra','notify','compare','roadmap']}
s['actors'] = after_intro(s['actors'], dia('overview', True))
s['apply'] = after_intro(s['apply'], dia('apply'))
s['open'] = after_intro(s['open'], dia('open'))
s['settings'] = after_intro(s['settings'], dia('settings', True))
s['bookings'] = after_intro(s['bookings'], dia('bookstate') + dia('handover') + dia('cancel'))
s['bookings'] = s['bookings'].replace('</section>', dia('shopcancel') + '</section>')
s['overbook'] = after_intro(s['overbook'], dia('overbook'))
s['team'] = after_intro(s['team'], dia('team'))
s['extra'] = after_intro(s['extra'], dia('tour') + dia('review', True))
s['compare'] = s['compare'].replace('ส่วนที่ 14', 'ส่วนที่ 14')
s['roadmap'] = s['roadmap'].replace('PIN และสิทธิ์พนักงาน</b>', 'PIN และสิทธิ์พนักงาน</b> <a href="%s">(ดูหน้าความปลอดภัย)</a>' % U['sec'], 1)
page('partner-workflow.html', 'ฝั่งร้าน เช่าง่าย · Workflow ทุกเคส',
  'เอกสาร workflow ฝั่งร้านเช่า (partner) ของเช่าง่าย Easy Rent แยกเป็น 48 เคส ตั้งแต่สมัครร้าน ตรวจเอกสาร ตั้งค่า เปิดร้าน รับจอง ส่งมอบรถด้วย PIN คืนรถ ยกเลิก จองซ้อน ทีม ทริป พร้อมแผนภาพ flow 12 รูป การตั้งค่าที่มีผลกับการจองของลูกค้า และเทียบกับ Booking.com Extranet และ Agoda YCS เหมือน partner extranet handbook',
  'ชุดเอกสารฝั่งร้าน (Partner) · หน้า 1 จาก 3 · /partner/', 'ฝั่งร้าน เช่าง่าย: Workflow ทุกเคส',
  'ระบบฝั่งร้านทำงานครบตั้งแต่สมัครร้านจนรับรถคืนแล้ว แต่ยังมีช่องว่างสำคัญ 3 เรื่องที่ควรปิดก่อนขึ้นระบบจริง: <b>ความปลอดภัยของ PIN และสิทธิ์พนักงาน</b>, <b>ร้านยกเลิกหรือเสนอแก้การจองเองไม่ได้</b> และ <b>หน้าตั้งค่าการจองที่มีในฐานข้อมูลแต่ร้านยังตั้งไม่ได้</b> หน้านี้แยกทุกเคสพร้อมแผนภาพ flow และเทียบกับ Booking.com และ Agoda',
  [('48','เคสฝั่งร้าน'),('12','แผนภาพ flow'),('14','อีเมลที่ส่งถึงร้าน'),('8','ข้อที่ควรทำต่อ')], 'wf',
  [s[i] for i in ['actors','signin','apply','open','settings','bookings','overbook','talk','team','extra','notify','compare','roadmap']], legend)

# ---------- database
db = sec('db')
a, rest = db.split('<h3>ตารางตามกลุ่ม</h3>')
groups, props = rest.split('<h3>ข้อเสนอเปลี่ยนแปลงฐานข้อมูล (ยังไม่ได้สร้าง)</h3>')
groups = groups.replace('</section>', '')
props = props.replace('</section>', '')
rules = a.replace('ออกแบบฐานข้อมูล', 'โครงสร้างและกฎกลาง', 1) + '</section>'
er = ('<section id="er"><h2><small>ส่วนที่ 2</small>ER diagram แยกตามกลุ่ม</h2><p class="intro">แต่ละรูปแสดงเฉพาะคอลัมน์สำคัญ (ไม่รวม footer) · เส้นสองขีด = ฝั่ง "หนึ่ง" · ตีนกา = ฝั่ง "หลาย" · กล่องเส้นประ = ตารางของกลุ่มอื่นที่อ้างถึง · ป้าย <b style="color:var(--or)">PK</b> <b style="color:var(--blue)">FK</b> UK · FK ที่ไม่มีเส้นบอกปลายทางเป็น → ชื่อตาราง</p>'
      + ''.join(dia(k, True, E) for k in ['er_shop','er_booking','er_pms','er_talk','er_tour','er_sys']) + '</section>')
tables = '<section id="tables"><h2><small>ส่วนที่ 3</small>รายละเอียดตารางตามกลุ่ม</h2>' + groups + '</section>'
std = open(os.path.join(HERE, 'db-standard.html'), encoding='utf8').read()
proposals = '<section id="proposals"><h2><small>ส่วนที่ 5</small>ข้อเสนอเปลี่ยนแปลงฐานข้อมูล</h2><p class="intro">ยังไม่ได้สร้าง ทุกตารางใหม่ควรเพิ่มใน tables.py ให้ footer และ index ครบตามมาตรฐาน</p>' + props + '</section>'
page('partner-database.html', 'ฝั่งร้าน เช่าง่าย · ฐานข้อมูล และ ER diagram',
  'เอกสารออกแบบฐานข้อมูลฝั่งร้าน (partner) ของเช่าง่าย Easy Rent บน PostgreSQL มี ER diagram 6 กลุ่ม ร้าน ทีม สมัคร รถ ราคา การจอง PMS ข้อความ ทริป และระบบกลาง กฎกลางเรื่องเงินสตางค์ footer และการไม่ลบจริง ผลตรวจตารางเทียบมาตรฐาน data dictionary และข้อเสนอตารางใหม่ เหมือน database design spec',
  'ชุดเอกสารฝั่งร้าน (Partner) · หน้า 2 จาก 3 · PostgreSQL 18', 'ฝั่งร้าน เช่าง่าย: ฐานข้อมูล และ ER diagram',
  'ตารางใน 0000 ที่สร้างจาก tables.py ตรงมาตรฐานทั้งหมด แต่ <b>14 ตารางที่เพิ่มภายหลังใน migration 0011–0030 เขียน SQL เอง</b> จึงไม่อยู่ใน data dictionary และหลุดมาตรฐานบางข้อ เช่น footer ไม่ครบ ชื่อคอลัมน์อนุมัติไม่ตรงชุด verify และ FK ไม่มี index 14 คอลัมน์ ควรย้ายเข้า tables.py ก่อนเพิ่มตารางใหม่',
  [('6','ER diagram'),('8','กลุ่มตาราง'),('14','ตารางที่ไม่อยู่ใน data dictionary'),('9','ข้อเสนอเปลี่ยนแปลง')], 'db',
  [rules, er, tables, std, proposals])

# ---------- security
sc = sec('security')
top, weak = sc.split('<h3>จุดอ่อนที่พบ เรียงตามความเสี่ยง</h3>')
top = top.replace('</div>\n<p>Role ฐานข้อมูล', '</div>' + dia('reqflow', True) + '\n<p>Role ฐานข้อมูล', 1).replace('ความปลอดภัย</h2>', 'ชั้นป้องกันของคำขอ</h2>', 1) + '</section>'
perm = re.search(r'(<h3>ตารางสิทธิ์ \(ตามที่ควรเป็น\)</h3>.*?</table></div>)', sec('team'), re.S).group(1)
perm = '<section id="perm"><h2><small>ส่วนที่ 2</small>สิทธิ์ตามบทบาท</h2><p class="intro">ตารางนี้คือสิทธิ์ที่ควรเป็น คอลัมน์สุดท้ายบอกว่าโค้ดตอนนี้ต่างจากนี้ตรงไหน</p>' + perm.replace('<h3>ตารางสิทธิ์ (ตามที่ควรเป็น)</h3>', '') + '</section>'
files = '<section id="files"><h2><small>ส่วนที่ 3</small>ไฟล์และการเชื่อมต่อภายนอก</h2><p class="intro">เอกสารของผู้สมัครเก็บแยกในพื้นที่ส่วนตัว ส่วน PMS ของร้านต้องผ่านการตรวจ URL และลายเซ็นทุกครั้ง</p>' + dia('upload', True) + dia('webhook', True) + '</section>'
weak = '<section id="weak"><h2><small>ส่วนที่ 4</small>จุดอ่อนที่พบ เรียงตามความเสี่ยง</h2>' + weak
page('partner-security.html', 'ฝั่งร้าน เช่าง่าย · ความปลอดภัย',
  'เอกสารความปลอดภัยฝั่งร้าน (partner) ของเช่าง่าย Easy Rent: ชั้นป้องกันตั้งแต่ยืนยันตัวตน Better Auth เลือกร้าน Row Level Security สิทธิ์คอลัมน์ ไปจนถึง audit log ตารางสิทธิ์เจ้าของ ผู้จัดการ พนักงาน แผนภาพลำดับคำขอและ webhook ของ PMS การส่งไฟล์ และจุดอ่อน 13 ข้อพร้อมวิธีแก้ เหมือน security review หรือ threat model',
  'ชุดเอกสารฝั่งร้าน (Partner) · หน้า 3 จาก 3', 'ฝั่งร้าน เช่าง่าย: ความปลอดภัย',
  'ข้อมูลแต่ละร้านแยกกันด้วย Row Level Security ในฐานข้อมูล จึงยังกันข้ามร้านได้แม้ API มีบั๊ก แต่ภายในร้านเดียวกันยังมีช่องโหว่ <b>3 ข้อระดับสูง</b>: PIN 4 หลักถอดกลับได้ ตรวจ PIN ได้ไม่จำกัดครั้ง และพนักงานแก้ราคาหรือยกเลิกการจองได้เกินสิทธิ์',
  [('7','ชั้นป้องกัน'),('3','จุดอ่อนระดับสูง'),('13','จุดอ่อนทั้งหมด'),('3','role ฐานข้อมูล')], 'sec',
  [top, perm, files, weak])
