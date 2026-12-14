import html
e = lambda s: html.escape(str(s), quote=True)
CW, NW, GAPY, PAD, LANEH = 256, 222, 56, 24, 44
MARKS = set(chr(c) for c in [0x0E31] + list(range(0x0E34, 0x0E3B)) + list(range(0x0E47, 0x0E4F)))
def vlen(t):
    return sum(1 for ch in t if ch not in MARKS)
KIND = {  # fill, stroke, title color, sub color, dash
  'start': ('var(--or-bg)', 'var(--or)', 'var(--or)', 'var(--ink)', ''),
  'step':  ('var(--bg)', 'var(--line)', 'var(--ink)', 'var(--mute)', ''),
  'dec':   ('var(--bg)', 'var(--mute)', 'var(--ink)', 'var(--mute)', '5 4'),
  'ok':    ('var(--ok-bg)', 'var(--ok)', 'var(--ok)', 'var(--ink)', ''),
  'bad':   ('var(--bad-bg)', 'var(--bad)', 'var(--bad)', 'var(--ink)', ''),
  'warn':  ('var(--warn-bg)', 'var(--warn)', 'var(--warn)', 'var(--ink)', ''),
  'note':  ('var(--card)', 'var(--line)', 'var(--mute)', 'var(--mute)', ''),
}
ECOL = {'': 'var(--mute)', 'ok': 'var(--ok)', 'bad': 'var(--bad)', 'back': 'var(--mute)'}
def wrap(t, n):
    out, cur = [], ''
    for w in t.split(' '):
        if cur and vlen(cur) + 1 + vlen(w) > n: out.append(cur); cur = w
        else: cur = (cur + ' ' + w).strip()
    if cur: out.append(cur)
    return out
def defs(uid):
    return '<defs>' + ''.join(
        f'<marker id="{uid}-{k or "n"}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1.5 1L8.5 5L1.5 9" fill="none" stroke="{c}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>'
        for k, c in ECOL.items()) + '</defs>'
EXT = [0]
def label(out, x, y, text, col):
    w = 6.6 * vlen(text) + 16
    EXT[0] = max(EXT[0], x + w / 2)
    out.append(f'<rect x="{x-w/2:.1f}" y="{y-10}" width="{w:.1f}" height="20" rx="6" fill="var(--bg)" stroke="{col}" stroke-opacity=".35"/>')
    out.append(f'<text x="{x:.1f}" y="{y}" text-anchor="middle" dominant-baseline="central" class="wfl" fill="{col}">{e(text)}</text>')

def flow(uid, cols, nodes, edges, lanes=None):
    top = PAD + (LANEH if lanes else 0)
    EXT[0] = 0
    N = {}
    for n in nodes:
        nid, r, c, kind, title = n[:5]; sub = n[5] if len(n) > 5 else ''
        tl, sl = wrap(title, 28), wrap(sub, 34) if sub else []
        h = 16 + 20 * len(tl) + 17 * len(sl) + (2 if sl else 0)
        N[nid] = dict(r=r, c=c, kind=kind, tl=tl, sl=sl, h=max(h, 40))
    rows = max(n['r'] for n in N.values()) + 1
    rh = [max([n['h'] for n in N.values() if n['r'] == r] or [40]) for r in range(rows)]
    ry = []; y = top
    for r in range(rows): ry.append(y); y += rh[r] + GAPY
    height = y - GAPY + PAD
    occ = {(n['r'], n['c']) for n in N.values()}
    for n in N.values():
        n['cx'] = PAD + n['c'] * CW + CW / 2
        n['y'] = ry[n['r']] + (rh[n['r']] - n['h']) / 2
        n['x'] = n['cx'] - NW / 2
        n['b'] = n['y'] + n['h']; n['cy'] = n['y'] + n['h'] / 2
    right = PAD + cols * CW; left = PAD
    lane_r = lane_l = 0
    out = []
    if lanes:
        for i, t in enumerate(lanes):
            x = PAD + i * CW + 6
            out.append(f'<rect x="{x}" y="{PAD-8}" width="{CW-12}" height="{height-PAD}" rx="12" fill="var(--card)" opacity=".7"/>')
            out.append(f'<text x="{x+(CW-12)/2}" y="{PAD+14}" text-anchor="middle" dominant-baseline="central" class="wfh" fill="var(--mute)">{e(t)}</text>')
    extra = 0
    for ed in edges:
        a, b = N[ed[0]], N[ed[1]]; lab = ed[2] if len(ed) > 2 else ''; st = ed[3] if len(ed) > 3 else ''
        col = ECOL.get(st, ECOL['']); dash = ' stroke-dasharray="5 4"' if st == 'back' else ''
        mk = f'marker-end="url(#{uid}-{st or "n"})"'
        lp = None
        if a['r'] == b['r']:
            if b['c'] > a['c']: x1, x2 = a['x'] + NW, b['x']
            else: x1, x2 = a['x'], b['x'] + NW
            y0 = a['cy']; d = f'M{x1} {y0} H{x2 + (-2 if x2 > x1 else 2)}'; lp = ((x1 + x2) / 2, y0)
        elif b['r'] > a['r']:
            ax, bx, ay, by = a['cx'], b['cx'], a['b'], b['y'] - 2
            if a['c'] == b['c']:
                d = f'M{ax} {ay} V{by}'; lp = (ax, (ay + by) / 2)
            else:
                free_a = all((r, a['c']) not in occ for r in range(a['r'] + 1, b['r']))
                free_b = all((r, b['c']) not in occ for r in range(a['r'] + 1, b['r']))
                if free_b or not free_a:
                    ym = a['b'] + GAPY / 2
                    d = f'M{ax} {ay} V{ym} H{bx} V{by}'; lp = ((ax + bx) / 2, ym)
                else:
                    ym = b['y'] - GAPY / 2
                    d = f'M{ax} {ay} V{ym} H{bx} V{by}'; lp = ((ax + bx) / 2, ym)
        else:
            free_b = a['c'] != b['c'] and all((r, b['c']) not in occ for r in range(b['r'] + 1, a['r'] + 1))
            side = ed[4] if len(ed) > 4 else ''
            if free_b and not side:
                x1 = a['x'] + NW if b['c'] > a['c'] else a['x']
                d = f'M{x1} {a["cy"]} H{b["cx"]} V{b["b"] + 2}'; lp = ((x1 + b['cx']) / 2, a['cy'])
            elif side == 'L':
                lane_l += 1; lx = left - 4 - 10 * (lane_l - 1)
                d = f'M{a["x"]} {a["cy"]} H{lx} V{b["cy"]} H{b["x"] - 2}'; lp = (lx, (a['cy'] + b['cy']) / 2)
            else:
                lane_r += 1; lx = right + 4 + 12 * (lane_r - 1)
                d = f'M{a["x"] + NW} {a["cy"]} H{lx} V{b["cy"]} H{b["x"] + NW + 2}'; lp = (lx, (a['cy'] + b['cy']) / 2)
        out.append(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="1.3"{dash} {mk}/>')
        if lab: out.append(('L', lp, lab, col))
    labels = [o for o in out if isinstance(o, tuple)]; out = [o for o in out if not isinstance(o, tuple)]
    for n in N.values():
        f, s, tc, sc, da = KIND[n['kind']]
        dash = f' stroke-dasharray="{da}"' if da else ''
        out.append(f'<rect x="{n["x"]}" y="{n["y"]:.1f}" width="{NW}" height="{n["h"]}" rx="10" fill="{f}" stroke="{s}" stroke-width="{1.2 if n["kind"]!="step" else 1}"{dash}/>')
        yy = n['y'] + 8 + 10
        for t in n['tl']:
            out.append(f'<text x="{n["cx"]}" y="{yy:.1f}" text-anchor="middle" dominant-baseline="central" class="wft" fill="{tc}">{e(t)}</text>'); yy += 20
        yy += 1
        for t in n['sl']:
            out.append(f'<text x="{n["cx"]}" y="{yy-1:.1f}" text-anchor="middle" dominant-baseline="central" class="wfs" fill="{sc}">{e(t)}</text>'); yy += 17
    for _, (x, y), lab, col in labels: label(out, x, y, lab, col)
    lx0 = left - 4 - 10 * max(lane_l - 1, 0) - 30 if lane_l else 0
    shift = -lx0 if lx0 < 0 else 0
    width = max(right + PAD + (12 * lane_r + 16 if lane_r else 0), EXT[0] + 8) + shift
    g = f'<g transform="translate({shift} 0)">' if shift else '<g>'
    return width, height, defs(uid) + g + ''.join(out) + '</g>'

def seq(uid, parts, steps):
    PW = 230; x0 = PAD + 70
    X = {k: x0 + i * PW for i, (k, _) in enumerate(parts)}
    width = x0 + (len(parts) - 1) * PW + 70 + PAD + 150
    out = []; y = PAD + 76
    body = []; alt = None
    for s in steps:
        k = s[0]
        if k == 'msg':
            _, a, b, t, *rest = s; dashed = rest and rest[0]
            col = 'var(--mute)' if dashed else 'var(--ink)'
            x1, x2 = X[a], X[b]; dirn = 1 if x2 > x1 else -1
            da = ' stroke-dasharray="5 4"' if dashed else ''
            body.append(f'<path d="M{x1} {y} H{x2 - 2*dirn}" fill="none" stroke="{col}" stroke-width="1.3"{da} marker-end="url(#{uid}-n)"/>')
            body.append(('T', (x1 + x2) / 2, y - 11, t)); y += 46
        elif k == 'self':
            _, a, t = s; x = X[a]
            body.append(f'<path d="M{x} {y-8} H{x+26} V{y+8} H{x+3}" fill="none" stroke="var(--ink)" stroke-width="1.3" marker-end="url(#{uid}-n)"/>')
            body.append(('S', x + 34, y, t)); y += 46
        elif k == 'alt':
            alt = [y - 14]; body.append(('A', y - 14, s[1])); y += 22
        elif k == 'else':
            body.append(('E', y - 14, s[1])); y += 22
        elif k == 'end':
            body.append(('Z', alt[0], y - 18)); y += 6
    height = y + 30
    for k, t in parts:
        x = X[k]
        out.append(f'<line x1="{x}" y1="{PAD+36}" x2="{x}" y2="{height-PAD}" stroke="var(--line)" stroke-width="1.2"/>')
        w = max(120, 7.6 * vlen(t) + 28)
        out.append(f'<rect x="{x-w/2}" y="{PAD}" width="{w}" height="36" rx="10" fill="var(--or-bg)" stroke="var(--or)" stroke-width="1.2"/>')
        out.append(f'<text x="{x}" y="{PAD+18}" text-anchor="middle" dominant-baseline="central" class="wft" fill="var(--or)">{e(t)}</text>')
    xl, xr = X[parts[0][0]] - 60, X[parts[-1][0]] + 60 + 130
    for b in body:
        if isinstance(b, str): out.append(b); continue
        k = b[0]
        if k == 'T': out.append(f'<text x="{b[1]}" y="{b[2]}" text-anchor="middle" class="wfs" fill="var(--ink)" paint-order="stroke" stroke="var(--bg)" stroke-width="5" stroke-linejoin="round">{e(b[3])}</text>')
        elif k == 'S': out.append(f'<text x="{b[1]}" y="{b[2]}" dominant-baseline="central" class="wfs" fill="var(--ink)" paint-order="stroke" stroke="var(--bg)" stroke-width="5" stroke-linejoin="round">{e(b[3])}</text>')
        elif k in 'AE':
            if k == 'E': out.append(f'<line x1="{xl}" y1="{b[1]}" x2="{xr}" y2="{b[1]}" stroke="var(--mute)" stroke-dasharray="5 4"/>')
            w = 6.8 * vlen(b[2]) + 18
            out.append(f'<rect x="{xl}" y="{b[1]}" width="{w}" height="20" rx="0" fill="var(--note)"/><text x="{xl+9}" y="{b[1]+10}" dominant-baseline="central" class="wfl" fill="var(--blue)">{e(b[2])}</text>')
        elif k == 'Z':
            out.insert(0, f'<rect x="{xl}" y="{b[1]}" width="{xr-xl}" height="{b[2]-b[1]}" rx="8" fill="none" stroke="var(--mute)" stroke-dasharray="5 4"/>')
    return width, height, defs(uid) + ''.join(out)

F = {}
F['overview'] = dict(cols=3, lanes=['ร้าน · /partner/', 'ทีมงาน · /admin/', 'ลูกค้า · /'], nodes=[
  ('s1',0,0,'start','เข้าสู่ระบบ','อีเมล · Google · LINE · passkey'),
  ('s2',1,0,'step','สมัคร + ส่งเอกสาร'),
  ('a3',2,1,'dec','ตรวจใบสมัคร'),
  ('s4',3,0,'step','ตั้งค่าร้าน 3 ส่วน'),
  ('s5',4,0,'step','ส่งให้ทีมตรวจ'),
  ('a6',5,1,'dec','ตรวจร้าน'),
  ('s7',6,0,'ok','รับจอง · ส่งมอบ · รับรถคืน'),
  ('c1',6,2,'start','ค้นหาและจอง')],
 edges=[('s1','s2'),('s2','a3'),('a3','s4','อนุมัติ','ok'),('a3','s2','ไม่อนุมัติ','bad'),('s4','s5'),('s5','a6'),('a6','s7','เปิดร้าน','ok'),('a6','s4','ขอให้แก้','bad'),('c1','s7','จอง')])
F['apply'] = dict(cols=3, nodes=[
  ('st',0,1,'start','ผู้ใช้ที่ยังไม่มีร้าน'),
  ('f',1,1,'step','กรอกใบสมัคร','ชื่อร้าน · เมือง · จำนวนรถ · เบอร์'),
  ('q',2,1,'dec','มีใบสมัคร new / contacted อยู่?'),
  ('e1',2,2,'note','already_applied'),
  ('n',3,1,'step','status = new','เห็นการ์ดสถานะใบสมัคร'),
  ('d',4,1,'step','ส่งเอกสาร','บัตรประชาชน + ทะเบียนพาณิชย์ · ประกันถ้ามี'),
  ('c',5,1,'step','ทีมโทรกลับ → contacted'),
  ('dec',6,1,'dec','ทีมงานตัดสิน'),
  ('ap',7,0,'ok','สร้างร้าน pending','ผู้สมัคร = owner · อีเมล + กระดิ่ง'),
  ('sp',7,1,'note','สแปม','archived_at + เหตุผล'),
  ('rj',7,2,'bad','rejected','อีเมลแจ้งผล'),
  ('setup',8,0,'step','หน้าตั้งค่าร้าน'),
  ('purge',8,1,'note','ลบไฟล์เอกสาร','ครบ 90 วันหลังตัดสิน')],
 edges=[('st','f'),('f','q'),('q','e1','มี'),('q','n','ไม่มี'),('n','d'),('d','c'),('c','dec'),('dec','ap','อนุมัติ','ok'),('dec','sp','สแปม'),('dec','rj','ไม่อนุมัติ','bad'),('rj','f','แก้แล้วสมัครใหม่','back'),('ap','setup'),('sp','purge')])
F['open'] = dict(cols=2, nodes=[
  ('s',0,0,'start','ร้าน pending','ข้อมูลร้าน · ที่อยู่ + หมุด · รุ่นรถและราคา'),
  ('r',1,0,'dec','ครบ 3 ส่วน?'),
  ('sub',2,0,'step','ส่งให้ทีมตรวจ','open_requested_at'),
  ('rev',3,0,'dec','ทีมงานตรวจ'),
  ('note',3,1,'warn','ขอให้แก้ + เหตุผล','review_note · อีเมล shop_returned'),
  ('act',4,0,'ok','active · listed_at','อีเมล shop_opened'),
  ('sus',5,0,'bad','suspended','หายจากผลค้นหา')],
 edges=[('s','r'),('r','sub','ครบ'),('r','s','ยัง','back'),('sub','rev'),('rev','note','ขอให้แก้'),('note','s','แก้แล้วส่งใหม่','back'),('rev','act','เปิดร้าน','ok'),('act','sus','admin ระงับ','bad'),('sus','act','admin เปิดอีกครั้ง','back')])
F['settings'] = dict(cols=2, nodes=[
  ('q',0,0,'start','ลูกค้าค้นหา','เมือง + วันรับ-คืน'),
  ('a',1,0,'dec','ร้าน active?'),('x1',1,1,'note','ไม่แสดงร้าน'),
  ('b',2,0,'dec','รุ่นเปิดขาย (is_on_sale)?'),('x2',2,1,'note','ไม่แสดงรุ่นนี้'),
  ('c',3,0,'dec','ทุกวันในช่วงเช่าผ่าน?','ไม่ปิดขาย · รถว่างพอ · ครบขั้นต่ำ'),('x3',3,1,'note','รุ่นนี้เต็มหรือเช่าสั้นเกิน'),
  ('p',4,0,'step','ราคาต่อวัน','ของรุ่น หรือราคาของวันนั้น'),
  ('r',5,0,'step','เลือกแพ็กเกจราคา','rate_plans · เงื่อนไขยกเลิก'),
  ('ad',6,0,'step','บริการเสริม','addons'),
  ('bk',7,0,'ok','ยืนยันการจอง','ตัดรถว่าง · สำเนาเงื่อนไขลง booking_items')],
 edges=[('q','a'),('a','x1','ไม่','bad'),('a','b','ใช่'),('b','x2','ไม่','bad'),('b','c','ใช่'),('c','x3','ไม่ผ่าน','bad'),('c','p','ผ่าน'),('p','r'),('r','ad'),('ad','bk')])
F['bookstate'] = dict(cols=3, nodes=[
  ('st',0,1,'start','ลูกค้าจอง'),
  ('conf',1,1,'step','confirmed','ยืนยันทันที'),
  ('pu',2,0,'step','picked_up','ส่งมอบรถ (PIN)'),
  ('can',2,1,'bad','cancelled','ลูกค้า · จองซ้อน · PMS'),
  ('ns',2,2,'warn','no_show','เลยเวลารับรถ'),
  ('ret',3,0,'ok','returned','รับรถคืน')],
 edges=[('st','conf'),('conf','pu'),('conf','can'),('conf','ns'),('pu','ret')])
F['handover'] = dict(cols=3, nodes=[
  ('o',0,1,'start','เปิดการจองในเว็บร้าน'),
  ('h',1,1,'dec','ลูกค้าบอก PIN?'),
  ('ck',2,0,'dec','PIN ถูก?'),
  ('id',2,2,'step','ยืนยันว่าตรวจบัตรแล้ว','pinChecked = false'),
  ('wp',3,0,'bad','wrong_pin','ให้ลูกค้าบอกใหม่'),
  ('pu',3,1,'ok','picked_up','กระดิ่งถึงลูกค้า'),
  ('rt',4,1,'step','รับรถคืน → returned'),
  ('rv',5,1,'step','อีเมลชวนรีวิว','20 ชม. ถึง 7 วันหลังคืน')],
 edges=[('o','h'),('h','ck','บอก'),('h','id','ไม่มี PIN'),('ck','wp','ผิด','bad'),('ck','pu','ถูก','ok'),('id','pu'),('pu','rt'),('rt','rv')])
F['cancel'] = dict(cols=3, nodes=[
  ('c',0,1,'dec','ลูกค้ากดยกเลิก','status = confirmed?'),('x',0,2,'note','not_cancellable'),
  ('e',1,1,'dec','จองซ้อนเลยกำหนดแล้ว?'),
  ('n',2,1,'dec','แพ็กเกจไม่คืนเงิน?'),('full',2,2,'bad','เต็มจำนวนรายการ'),
  ('t',3,1,'dec','เหลือเวลาก่อนรับรถ ≥ free_cancel_hours?'),('f0',3,0,'ok','ค่ายกเลิก 0'),
  ('d',4,1,'dec','late_cancel_fee_days มีค่า?'),
  ('fd',5,1,'warn','วัน × ราคาต่อวัน × จำนวนคัน'),
  ('out',6,1,'step','cancelled_by = guest','อีเมลถึงร้าน · ทริปของแพ็กเกจยกเลิกตาม')],
 edges=[('c','x','ไม่ใช่'),('c','e','ใช่'),('e','f0','ใช่','ok'),('e','n','ไม่'),('n','full','ใช่','bad'),('n','t','ไม่'),('t','f0','ใช่','ok'),('t','d','ไม่'),('d','fd','มี'),('d','full','ว่าง','bad','R'),('f0','out'),('full','out'),('fd','out')])
F['shopcancel'] = dict(cols=3, nodes=[
  ('s',0,1,'start','ร้านเลือก: ขอยกเลิก / เสนอแก้','เลือกเหตุผล'),
  ('o',1,1,'step','change_offers','pending · หมดอายุ 24 ชม.'),
  ('now',1,2,'bad','cancelled_by = shop','นับในสถิติร้าน · เสนอร้านอื่นแบบจองซ้อน'),
  ('m',2,1,'step','ลูกค้าได้อีเมล + กระดิ่ง'),
  ('a',3,1,'dec','ลูกค้าตอบ'),
  ('y',4,0,'ok','ยกเลิกโดยไม่มีค่าธรรมเนียม','หรือแก้การจองตามที่เสนอ'),
  ('n',4,1,'step','การจองคงเดิม','แจ้งร้าน'),
  ('ex',4,2,'warn','หมดอายุ','ทีมงานติดต่อ')],
 edges=[('s','o'),('s','now','ฉุกเฉิน: ยกเลิกเลย','bad'),('o','m'),('m','a'),('a','y','ยอมรับ','ok'),('a','n','ปฏิเสธ'),('a','ex','ไม่ตอบ')])
F['overbook'] = dict(cols=3, nodes=[
  ('b',0,1,'start','การจองยืนยันแล้ว'),
  ('s',1,1,'step','ส่งเข้า PMS'),
  ('r',2,1,'dec','PMS ตอบ'),('ok',2,0,'ok','synced','ได้เลข reservation'),
  ('other',3,1,'dec','มีคันอื่นรุ่นเดียวกัน?'),
  ('cf',4,1,'warn','conflict · อีเมลถึงร้าน','กำหนด 2 ชม. หรือ 3 ชม. ก่อนรับรถ'),
  ('sh',5,1,'dec','ร้านทำก่อนกำหนด?'),
  ('res',6,0,'ok','resolved','จัดรถทดแทน'),('esc',6,1,'warn','แจ้งลูกค้า + ทีมงาน'),('can',6,2,'bad','ยกเลิกโดยร้าน','ไม่มีค่าธรรมเนียม'),
  ('cu',7,1,'dec','ลูกค้าเลือก'),
  ('mv',8,1,'step','ย้ายไปร้านอื่นในเมือง','moved_to_booking_id'),('can2',8,2,'bad','ยกเลิกฟรี','0 บาท')],
 edges=[('b','s'),('s','r'),('r','ok','รับ','ok'),('r','other','409 ไม่ว่าง'),('other','ok','มี','ok'),('other','cf','ไม่มี'),('cf','sh'),('sh','res','จัดรถทดแทน','ok'),('sh','esc','เลยกำหนด'),('sh','can','ยกเลิก','bad'),('esc','cu'),('cu','res','รอร้าน'),('cu','mv','ย้ายร้าน'),('cu','can2','ยกเลิก','bad')])
F['review'] = dict(cols=3, nodes=[
  ('e',0,1,'start','ร้านส่ง','คำขอแก้ข้อมูล · ทริป · แพ็กเกจ · เคล็ดลับ'),
  ('p',1,1,'step','pending'),
  ('t',2,1,'dec','ทีมงานตรวจ'),('w',2,2,'note','withdrawn','ร้านถอนเอง'),
  ('pub',3,0,'ok','approved / published'),('rej',3,2,'bad','rejected · แจ้งร้าน','เหตุผลอย่างน้อย 5 ตัวอักษร')],
 edges=[('e','p'),('p','t'),('p','w','ร้านถอน'),('t','pub','ผ่าน','ok'),('t','rej','ไม่ผ่าน','bad'),('pub','p','ร้านแก้เนื้อหา','back','L'),('rej','p','แก้แล้วส่งใหม่','back','R')])
F['team'] = dict(cols=3, nodes=[
  ('i',0,1,'start','เจ้าของ / ผู้จัดการ','ใส่อีเมล + บทบาท'),
  ('chk',1,1,'dec','ทีมรวมคำเชิญ < 30 และยังไม่เป็นสมาชิก?'),('er',1,2,'bad','team_full / already_member'),
  ('m',2,1,'step','อีเมลคำเชิญ','หมดอายุใน 7 วัน'),
  ('exp',3,0,'warn','invite_expired','ส่งใหม่ได้'),('lg',3,1,'step','ผู้ได้รับเชิญเข้าสู่ระบบ','ด้วยอีเมลที่ถูกเชิญ'),('rv',3,2,'note','revoked'),
  ('a',4,1,'dec','รับคำเชิญ?'),
  ('mem',5,0,'ok','เป็นสมาชิก · เห็นร้าน'),('dec',5,2,'note','declined')],
 edges=[('i','chk'),('chk','er','ไม่ผ่าน','bad'),('chk','m','ผ่าน'),('m','exp','เกิน 7 วัน'),('m','lg'),('m','rv','ยกเลิกคำเชิญ'),('lg','a'),('a','mem','รับ','ok'),('a','dec','ไม่รับ')])
F['tour'] = dict(cols=3, nodes=[
  ('t',0,1,'start','ร้านเพิ่มทริป'),
  ('p',1,1,'step','pending'),
  ('rv',2,1,'dec','ทีมงานตรวจ'),('rej',2,2,'bad','rejected'),
  ('pub',3,1,'ok','published','ลูกค้าจองได้'),
  ('bk',4,1,'step','ลูกค้าจองรอบ','ตัดที่นั่ง'),
  ('day',5,1,'dec','วันเดินทาง'),
  ('att',6,0,'ok','attended','มาแล้ว (PIN)'),('ns',6,1,'warn','no_show','หลังเวลาเริ่ม'),('cl',6,2,'bad','ร้านปิดรอบ + เหตุผล','ยกเลิกทั้งรอบ · อีเมล + กระดิ่ง · ไม่มีค่าใช้จ่าย')],
 edges=[('t','p'),('p','rv'),('rv','rej','ไม่ผ่าน','bad'),('rv','pub','เผยแพร่','ok'),('pub','bk'),('bk','day'),('day','att','มา','ok'),('day','ns','ไม่มา'),('day','cl','ปิดรอบ','bad')])
F['upload'] = dict(cols=3, nodes=[
  ('u',0,1,'start','ผู้สมัครเลือกไฟล์'),
  ('s',1,1,'dec','ไม่เกิน 10 MB?'),('e1',1,2,'bad','file_too_large'),
  ('m',2,1,'dec','ไบต์แรกเป็น PDF / JPEG / PNG?'),('e2',2,2,'bad','not_a_document'),
  ('img',3,0,'step','sharp เขียนรูปใหม่','ไม่เกิน 3000 px · ลบ GPS'),('pdf',3,1,'step','ต้องมี %%EOF','เก็บตามที่ส่ง'),
  ('st',4,1,'step','private/applications/…','ไม่มีลิงก์สาธารณะ'),
  ('v',5,0,'step','ทีมงานเปิดดู','บันทึก audit ทุกครั้ง'),('pg',5,2,'warn','ลบไฟล์','ครบ 90 วันหลังตัดสิน')],
 edges=[('u','s'),('s','e1','ไม่','bad'),('s','m','ใช่'),('m','e2','ไม่','bad'),('m','img','รูป'),('m','pdf','PDF'),('img','st'),('pdf','st'),('st','v'),('st','pg')])
S = {}
S['reqflow'] = ([('B','เว็บร้าน'),('A','API (Hono)'),('D','PostgreSQL')], [
  ('msg','B','A','คำขอ + cookie session + X-Shop-Id'),
  ('self','A','ตรวจ session (Better Auth) · ตรวจข้อมูล (Zod)'),
  ('msg','A','D','BEGIN · set_config(app.user_id, app.shop_id)'),
  ('msg','A','D','app.is_member()'),
  ('alt','ไม่ใช่สมาชิก'),('msg','A','B','403 not_a_member',True),
  ('else','เป็นสมาชิก'),
  ('self','A','เช็กบทบาท manager() ถ้าเป็นงานเจ้าของหรือผู้จัดการ'),
  ('msg','A','D','SQL (RLS กรอง shop_id + สิทธิ์คอลัมน์)'),
  ('msg','A','D','insert sys.audit_log'),
  ('msg','D','A','ผล · COMMIT',True),
  ('msg','A','B','JSON',True),('end',)])
S['webhook'] = ([('P','PMS ของร้าน'),('A','API'),('D','PostgreSQL'),('W','worker')], [
  ('msg','P','A','POST /api/webhooks/pms/:id + ลายเซ็น'),
  ('msg','A','D','อ่าน webhook secret (enc:v1)'),
  ('self','A','ถอด AES-256-GCM · HMAC-SHA256 · timingSafeEqual'),
  ('alt','ลายเซ็นไม่ตรง'),('msg','A','P','bad_signature',True),
  ('else','ลายเซ็นตรง'),
  ('msg','A','D','insert inbound_events (ซ้ำ = ข้าม)'),
  ('msg','A','P','200',True),
  ('msg','W','D','ประมวลผล · ลองใหม่ 1/5/15/60 นาที สูงสุด 5 ครั้ง'),('end',)])

def render(key):
    if key in F:
        f = F[key]; w, h, body = flow('wf-' + key, f['cols'], f['nodes'], f['edges'], f.get('lanes'))
    else:
        p, st = S[key]; w, h, body = seq('wf-' + key, p, st)
    w = int(w + 1); h = int(h + 1)
    return f'<svg class="wf-svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" style="width:100%;max-width:{w}px;min-width:{int(w*0.78)}px;height:auto" role="img">' + body + '</svg>'
