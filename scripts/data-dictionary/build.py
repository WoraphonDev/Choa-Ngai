# -*- coding: utf-8 -*-
"""Build docs/data-dictionary.xlsx from dd_tables.py in the user's data-dictionary format."""
import sys
sys.dont_write_bytecode = True
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.page import PageMargins

sys.path.insert(0, sys.argv[1])
import tables as D  # noqa: E402

OUT = sys.argv[2]
FONT = 'Arial'
NAVY, NAVY_TXT, GREY, LINE = '2F4F7F', '1F3864', 'D9D9D9', 'BFBFBF'
f = lambda **k: Font(name=FONT, size=k.pop('size', 10), **k)
fill = lambda c: PatternFill('solid', start_color=c, end_color=c)
thin = Side(style='thin', color=LINE)
BOX = Border(left=thin, right=thin, top=thin, bottom=thin)
WRAP = Alignment(vertical='center', wrap_text=True)
CENTER = Alignment(horizontal='center', vertical='center', wrap_text=True)

from common import APP_ROLE, describe, fields_of, footer_of, specs  # noqa: E402
from common import full as full_name  # noqa: E402


def constraints(t):
    return [(full_name(t), x['name'], x['type'], x['text'], x['note']) for x in specs(t)]


def policies(t):
    return ', '.join(x['name'].replace(t['name'] + '_', '') for x in specs(t) if x['type'] == 'RLS POLICY') or '-'


wb = Workbook()

# ============================================================ Data Dictionary (the user's format)
dd = wb.active
dd.title = 'Data Dictionary'
HEAD = ['Table Name', 'Field Name', 'Data Type', 'Size', 'Key', 'Nullable', 'Field Description']
for i, (h, w) in enumerate(zip(HEAD, [24, 26, 22, 8, 9, 11, 92]), 1):
    c = dd.cell(1, i, h)
    c.font, c.fill, c.alignment, c.border = f(bold=True, color='FFFFFF', size=11), fill(NAVY), CENTER, BOX
    dd.column_dimensions[get_column_letter(i)].width = w
dd.row_dimensions[1].height = 24
dd.freeze_panes = 'A2'

KEY_COLOR = {'PK': 'C00000', 'FK': '2F5597', 'UK': '7030A0'}
anchors = {}
r = 2


def band(text, color=NAVY_TXT):
    global r
    dd.merge_cells(start_row=r, start_column=1, end_row=r, end_column=7)
    c = dd.cell(r, 1, text)
    c.font, c.fill, c.alignment = f(bold=True, color=color, size=10.5), fill(GREY), Alignment(vertical='center')
    for col in range(1, 8):
        dd.cell(r, col).border, dd.cell(r, col).fill = BOX, fill(GREY)
    dd.row_dimensions[r].height = 20
    r += 1


def field_row(fd, table_name=''):
    global r
    key = fd['key'].replace(',', ', ')
    vals = [table_name, fd['name'], fd['type'], fd['size'], key, 'Null' if fd['null'] else 'Not Null', describe(fd)]
    for i, v in enumerate(vals, 1):
        c = dd.cell(r, i, v if v != '' else None)
        c.font, c.border = f(), BOX
        c.alignment = CENTER if i in (4, 5, 6) else WRAP
    if key:
        first = key.split(',')[0].strip()
        dd.cell(r, 5).font = f(bold=True, color=KEY_COLOR.get(first, '000000'))
    if fd['type'] in ('text', 'citext', 'char') and fd['size']:
        dd.cell(r, 4).number_format = '@'
    r += 1


for t in D.LIVE:
    full = f"{t['schema']}.{t['name']}"
    anchors[full] = r
    band(f"Table Description : {t['desc']}")
    for i, fd in enumerate(t['header']):
        field_row(fd, full if i == 0 else '')
    band('Body')
    for fd in t['body']:
        field_row(fd)
    if t['footer'] != 'own':
        band('Footer' + (' (เขียนเพิ่มอย่างเดียว)' if t['footer'] == 'log' else ''))
    for fd in footer_of(t):
        field_row(fd)
    r += 1  # one blank row between tables

dd.page_setup.orientation = 'landscape'
dd.page_setup.fitToWidth, dd.page_setup.fitToHeight = 1, 0
dd.sheet_properties.pageSetUpPr.fitToPage = True
dd.print_title_rows = '1:1'
dd.page_margins = PageMargins(left=0.4, right=0.4, top=0.5, bottom=0.5)

# ============================================================ Table List
tl = wb.create_sheet('Table List', 0)
TH = ['No.', 'Schema', 'Table', 'Full Name (คลิกเพื่อไปที่ตาราง)', 'Description', 'Footer', 'Footer เพิ่ม', 'RLS policy', 'สถานะ', 'ที่มาในเดโม']
for i, (h, w) in enumerate(zip(TH, [6, 10, 22, 30, 70, 16, 18, 34, 28, 52]), 1):
    c = tl.cell(1, i, h)
    c.font, c.fill, c.alignment, c.border = f(bold=True, color='FFFFFF', size=11), fill(NAVY), CENTER, BOX
    tl.column_dimensions[get_column_letter(i)].width = w
tl.row_dimensions[1].height = 30
tl.freeze_panes = 'A2'
OPT = {'remark': 'remark', 'verify': 'verified_by/at', 'lock': 'locked_by/at'}
for n, t in enumerate(D.LIVE, 1):
    full = f"{t['schema']}.{t['name']}"
    row = [n, t['schema'], t['name'], full, t['desc'],
           {'std': 'มาตรฐาน', 'log': 'เขียนเพิ่มอย่างเดียว'}.get(t['footer'], 'ของตัวเอง'),
           ', '.join(OPT[o] for o in t['opt']) or '-', policies(t), t['status'], t['source']]
    for i, v in enumerate(row, 1):
        c = tl.cell(n + 1, i, v)
        c.font, c.border = f(), BOX
        c.alignment = CENTER if i in (1, 2, 6, 7, 8) else WRAP
    link = tl.cell(n + 1, 4)
    link.hyperlink = f"#'Data Dictionary'!A{anchors[full]}"
    link.font = f(color='0563C1', underline='single')
    if t['status'] != 'มีในเดโม':
        tl.cell(n + 1, 9).font = f(color='C55A11')
tl.auto_filter.ref = f'A1:J{len(D.LIVE) + 1}'
LAST = len(D.LIVE) + 1

# ============================================================ Constraints & Indexes
ci = wb.create_sheet('Constraints & Indexes')
CH = ['Table', 'Name', 'Type', 'Columns / Expression', 'หมายเหตุ']
for i, (h, w) in enumerate(zip(CH, [26, 44, 16, 80, 46]), 1):
    c = ci.cell(1, i, h)
    c.font, c.fill, c.alignment, c.border = f(bold=True, color='FFFFFF', size=11), fill(NAVY), CENTER, BOX
    ci.column_dimensions[get_column_letter(i)].width = w
ci.freeze_panes = 'A2'
TYPE_COLOR = {'PRIMARY KEY': 'C00000', 'FOREIGN KEY': '2F5597', 'UNIQUE INDEX': '7030A0', 'RLS POLICY': '548235', 'NOTE': 'C55A11'}
rr = 2
for t in D.LIVE:
    for row in constraints(t):
        for i, v in enumerate(row, 1):
            c = ci.cell(rr, i, v or None)
            c.font, c.border, c.alignment = f(), BOX, WRAP
        ci.cell(rr, 3).font = f(bold=True, color=TYPE_COLOR.get(row[2], '000000'))
        rr += 1
ci.auto_filter.ref = f'A1:E{rr - 1}'

# ============================================================ README (first sheet)
rd = wb.create_sheet('README', 0)
rd.column_dimensions['A'].width = 30
rd.column_dimensions['B'].width = 30
rd.column_dimensions['C'].width = 80
rd.sheet_view.showGridLines = False
y = 1


def put(a, b=None, c=None, style='body'):
    global y
    for col, v in ((1, a), (2, b), (3, c)):
        if v is None:
            continue
        cell = rd.cell(y, col, v)
        cell.alignment = WRAP
        cell.font = {'title': f(bold=True, size=16, color=NAVY_TXT), 'h': f(bold=True, size=12, color=NAVY_TXT),
                     'th': f(bold=True, color='FFFFFF'), 'body': f(), 'note': f(italic=True, color='595959')}[style]
        if style == 'th':
            cell.fill, cell.border = fill(NAVY), BOX
        elif style == 'body' and b is not None:
            cell.border = BOX
    y += 1


put('Data Dictionary · เช่าง่าย (ChouNgang)', style='title')
put('ฐานข้อมูล PostgreSQL 18 (+ PostGIS, citext) · รูปแบบเอกสารตาม template Draft Credit Approve ที่ปรับชื่อ field และชนิดข้อมูลเป็นแบบ PostgreSQL แล้ว', style='note')
put('ร่างแรก: ออกแบบจากข้อมูลที่เดโมใช้อยู่ (src/store.js, src/data/catalog.js, src/api/pms.js) และฟีเจอร์ที่ต้องมีเมื่อขึ้นระบบจริง ยังไม่มี migration จริง', style='note')
y += 1

put('สรุป', style='h')
put('รายการ', 'จำนวน', style='th')
summary = [('ตารางทั้งหมด', f"=COUNTA('Table List'!C2:C{LAST})"),
           ('มีในเดโม', f"=COUNTIF('Table List'!I2:I{LAST},\"มีในเดโม\")"),
           ('ใหม่ (ฟีเจอร์ที่แนะนำ)', f"=COUNTIF('Table List'!I2:I{LAST},\"ใหม่ (ฟีเจอร์ที่แนะนำ)\")"),
           ('ใหม่ (ต้องมีเมื่อขึ้นระบบจริง)', f"=COUNTIF('Table List'!I2:I{LAST},\"ใหม่ (ต้องมีเมื่อขึ้นระบบจริง)\")"),
           ('มีแล้ว (สร้างใน migration หลัง 0000)', f"=COUNTIF('Table List'!I2:I{LAST},\"มีแล้ว*\")"),
           ('ตารางที่เปิด Row Level Security', f"=COUNTIF('Table List'!H2:H{LAST},\"<>-\")"),
           ('ตารางเขียนเพิ่มอย่างเดียว', f"=COUNTIF('Table List'!F2:F{LAST},\"เขียนเพิ่มอย่างเดียว\")")]
for k, v in summary:
    put(k, v)
    rd.cell(y - 1, 2).alignment = CENTER
y += 1

put('Schema (แทนคอลัมน์ application ใน template เดิม)', style='h')
put('Schema', 'จำนวนตาราง', 'เก็บอะไร', style='th')
SCHEMAS = [('catalog', 'ข้อมูลกลางที่แพลตฟอร์มดูแล: เมือง ประเภทรถ รุ่นรถ บริการ'),
           ('content', 'ไฟล์รูปและเครดิต เนื้อหาคู่มือจุดหมาย'),
           ('core', 'ผู้ใช้ ร้านที่บันทึก การแจ้งเตือน (ข้อมูลล็อกอินอยู่ใน schema auth ของ Better Auth)'),
           ('shop', 'ร้านเช่า (tenant) รุ่นรถที่ขาย รถว่างรายวัน แพ็กเกจราคา บริการเสริม'),
           ('booking', 'การจอง รายการรถ ผู้ขับขี่ ประวัติ รีวิว'),
           ('pay', 'รับเงิน คืนเงิน จ่ายเงินให้ร้าน บัญชีแยกประเภท'),
           ('msg', 'แชตระหว่างลูกค้ากับร้าน คำตอบสำเร็จรูป'),
           ('pms', 'การเชื่อมต่อระบบหลังร้าน รถรายคัน การจองที่ส่งเข้า PMS'),
           ('ads', 'โปรแกรมร้านแนะนำ โฆษณาในผลการค้นหา สถิติ'),
           ('search', 'สถิติการค้นหา (ไม่มีข้อมูลส่วนตัว)'),
           ('sys', 'audit log และ outbox')]
for s, what in SCHEMAS:
    put(s, f"=COUNTIF('Table List'!B2:B{LAST},\"{s}\")", what)
    rd.cell(y - 1, 2).alignment = CENTER
y += 1

put('กติกาการตั้งชื่อและชนิดข้อมูล', style='h')
put('เรื่อง', 'Pattern', 'ตัวอย่าง / เหตุผล', style='th')
for row in [
    ('ชื่อตาราง', 'schema.ชื่อพหูพจน์ snake_case', 'booking.bookings, shop.fleet_lines'),
    ('ชื่อ field', 'snake_case ตัวพิมพ์เล็กทั้งหมด ชื่อเต็ม ไม่ย่อ', 'Postgres แปลงชื่อเป็นตัวเล็กเอง rowVer จะกลายเป็น rowver'),
    ('Primary key', 'id uuid DEFAULT uuidv7()', 'ตารางที่มีข้อมูลมากและเขียนเพิ่มอย่างเดียวใช้ bigint GENERATED ALWAYS AS IDENTITY'),
    ('Foreign key', '<ชื่อ>_id', 'shop_id → shop.shops.id · ทุก FK ต้องมี index (Postgres ไม่สร้างให้)'),
    ('Tenant', 'shop_id ในทุกตารางข้อมูลของร้าน + RLS', 'แทน cmpcde / offcde ของ template เดิม'),
    ('เงิน', 'bigint หน่วยสตางค์', '฿405 เก็บเป็น 40500 ไม่มีปัญหาทศนิยมปัดเศษ'),
    ('ค่าที่มีให้เลือก', 'text + CHECK (x in (...))', 'เพิ่มค่าใหม่ได้ด้วยการแก้ CHECK ไม่ต้อง ALTER TYPE'),
    ('ข้อความ', 'text + CHECK length() เมื่อมีขนาดในคอลัมน์ Size', 'ใน Postgres text กับ varchar(n) เร็วเท่ากัน'),
    ('เวลา', 'timestamptz ทุกคอลัมน์ ชื่อลงท้าย _at', 'วันที่ล้วนใช้ date (day, pick_date)'),
    ('สถานะที่เกิดครั้งเดียว', '*_at แทน boolean', 'cancelled_at บอกทั้ง "ยกเลิกแล้ว" และ "เมื่อไร"'),
    ('การลบ', 'ไม่ลบจริง ใช้ archived_at', 'FK ทั้งหมดเป็น ON DELETE restrict'),
    ('ชื่อ constraint', '<table>_<field>_check · _fk · _key · _idx', 'ตาม migration ของ Motocycle ดูทั้งหมดในแผ่น Constraints & Indexes'),
]:
    put(*row)
y += 1

put('Footer', style='h')
put('ชุด', 'Field', 'ใช้กับ', style='th')
put('มาตรฐาน (ทุกตาราง)', 'archived_at, created_by, created_at, updated_by, updated_at, row_version', 'ตารางที่แก้ไขได้ทั้งหมด')
put('เขียนเพิ่มอย่างเดียว', 'created_by, created_at', 'ประวัติ ล็อก ข้อความแชต บัญชีแยกประเภท (แก้ไม่ได้ จึงไม่มี updated_* และ row_version)')
put('เพิ่ม: remark', 'remark', 'ตารางที่พนักงานต้องจดหมายเหตุ')
put('เพิ่ม: verify', 'verified_by, verified_at', 'ตารางที่ต้องมีคนอนุมัติ เช่น คืนเงิน จ่ายเงินให้ร้าน อนุมัติร้านใหม่')
put('เพิ่ม: lock', 'locked_by, locked_at', 'ตารางที่แก้ผ่านฟอร์มยาวในระบบหลังบ้าน (bookings)')
put('ย้ายไป sys.audit_log', 'ip, user_agent, program_name', 'แทน updwrkstn, vrfwrkstn, pgmnam เพื่อเก็บประวัติทุกครั้ง ไม่ใช่แค่ค่าล่าสุด')
y += 1

put('สิทธิ์และ Row Level Security (db/migrations/0001_security.sql)', style='h')
put('Role', 'ใช้ทำอะไร', 'สิทธิ์', style='th')
put(APP_ROLE, 'API ของเว็บและแอป (ต่อด้วย login role ที่เป็นสมาชิก)', 'ตามคอลัมน์ GRANT ของแต่ละตาราง · อยู่ใต้ RLS เสมอ · ไม่มี DELETE')
put('chounngang_worker', 'งานเบื้องหลัง: รับเงิน PMS จ่ายเงินร้าน', 'SELECT, INSERT, UPDATE ทุกตาราง · ข้าม RLS (BYPASSRLS) · ไม่มี DELETE')
put('Policy', 'เงื่อนไข', 'ใช้กับ', style='th')
put('shop_member', 'shop_id = app.shop_id() และเป็นพนักงานร้านนั้น', 'ทุกตารางที่มี shop_id')
put('customer_access', 'customer_id = app.user_id() หรือผ่านตารางแม่', 'การจอง รีวิว แชต การชำระเงินของลูกค้าเอง')
put('own_rows / self', 'user_id หรือ id = app.user_id()', 'ผู้ใช้ ร้านที่บันทึก การแจ้งเตือน')
put('public_read', 'อ่านได้ทุกคน (เฉพาะแถวที่เปิดใช้งาน)', 'ร้าน รุ่นที่ขาย รถว่าง แพ็กเกจ รีวิวที่เผยแพร่')
put('insert_any', 'ทุกคนเพิ่มแถวได้', 'ad_events (นับการแสดงและคลิกจากผู้เข้าชมทุกคน)')
y += 1

put('เทียบกับ template เดิม', style='h')
put('Field เดิม (SQL Server)', 'PostgreSQL', 'หมายเหตุ', style='th')
for row in [
    ('rowId bigint', 'id uuid PK', 'Postgres ไม่มี clustered index จึงไม่ต้องมี key แยกสำหรับ clustering'),
    ('application nvarchar(10) PK', 'แยก schema', 'catalog, shop, booking, pms ...'),
    ('cmpcde / offcde nvarchar(2) PK', 'shop_id uuid FK', 'เช่าง่ายแยกข้อมูลตามร้าน · ถ้ามีสาขาเพิ่ม branch_id'),
    ('trandte datetime2', 'day date / *_at timestamptz', 'แยกวันทางธุรกิจกับเวลาที่เกิด'),
    ('remark nvarchar(1000)', 'remark text', 'CHECK length <= 1000 · เฉพาะตารางที่ต้องใช้'),
    ('recsts A/N', 'archived_at timestamptz', 'Null = ใช้งาน'),
    ('crtby / crtdte', 'created_by uuid / created_at timestamptz', 'อ้าง id ผู้ใช้ ไม่ใช่ username'),
    ('updby / upddte', 'updated_by uuid / updated_at timestamptz', 'updated_at ตั้งด้วย trigger'),
    ('updwrkstn / vrfwrkstn / pgmnam', 'sys.audit_log (ip, user_agent, program_name)', ''),
    ('vrfby', 'verified_by uuid + verified_at timestamptz', 'เฉพาะตารางที่ต้องอนุมัติ'),
    ('rowVer rowversion', 'row_version integer', '+1 ด้วย trigger · UPDATE ... WHERE row_version = :v'),
    ('lockBy / lockDte', 'locked_by uuid / locked_at timestamptz', 'เฉพาะตารางที่แก้ผ่านฟอร์มยาว'),
    ('nvarchar(n)', 'text', 'ทุกข้อความใน Postgres เป็น UTF-8 อยู่แล้ว'),
    ('datetime2', 'timestamptz', 'เก็บเป็น UTC แสดงตามเขตเวลาผู้ใช้'),
]:
    put(*row)
y += 1

put('สีในแผ่น Data Dictionary', style='h')
for k, color, what in [('PK', 'C00000', 'Primary key'), ('FK', '2F5597', 'Foreign key (ปลายทางอยู่ท้ายคำอธิบาย →)'), ('UK', '7030A0', 'Unique')]:
    put(k, what)
    rd.cell(y - 1, 1).font = f(bold=True, color=color)
y += 1
put('ตัดสินใจแล้ว', style='h')
put('เรื่อง', 'ตัดสินใจ', 'ผลในเอกสารนี้', style='th')
for row in [
    ('เวอร์ชันฐานข้อมูล', 'PostgreSQL 18', 'ใช้ uuidv7() ในตัวเป็นค่าเริ่มต้นของ id'),
    ('การจอง', 'ต้องล็อกอินก่อนจอง', 'booking.bookings.customer_id และ booking.reviews.customer_id เป็น Not Null'),
    ('จ่ายเงินให้ร้าน', 'รายสัปดาห์', 'pay.payouts หนึ่งแถวต่อร้านต่อสัปดาห์ (จันทร์–อาทิตย์) มี CHECK บังคับ'),
]:
    put(*row)
y += 1
put('ยังต้องตัดสินใจ', style='h')
put('ผู้ให้บริการรับชำระเงิน (pay.payments.provider)')

wb.active = 0
wb.calculation.fullCalcOnLoad = True   # Excel works the summary counts out when the file opens
wb.save(OUT)
print('saved', OUT, 'dictionary rows', r - 1, 'constraint rows', rr - 2)
