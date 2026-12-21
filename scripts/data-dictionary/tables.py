# -*- coding: utf-8 -*-
"""Tables of เช่าง่าย (ChouNgang) for the data dictionary: PostgreSQL 18, one schema per module."""


def F(name, type_, size='', key='', null=False, desc='', ref=None, values=None, default=None, nonneg=False, money=False, check=None, gen=None, since=None):
    """since: the migration that added this column to a table made earlier (written by hand there; sql.py leaves it out of the CREATE TABLE)"""
    return dict(name=name, type=type_, size=str(size) if size != '' else '', key=key, null=null, desc=desc, ref=ref,
                values=values, default=default, nonneg=nonneg, money=money, check=check, gen=gen, since=since)


def money(name, desc, null=False, nonneg=True):
    return F(name, 'bigint', '', '', null, desc, money=True, nonneg=nonneg)


ID = lambda: F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()')
ID_SEQ = lambda: F('id', 'bigint', '', 'PK', False, 'Primary key เลขเรียง (ตารางที่มีข้อมูลมาก เขียนอย่างเดียว)', default='GENERATED ALWAYS AS IDENTITY')
SHOP = lambda null=False, desc='ร้านเจ้าของข้อมูล ใช้กับ Row Level Security': F('shop_id', 'uuid', '', 'FK', null, desc, ref='shop.shops')
CITY = lambda null=False, desc='เมือง / จุดหมาย': F('city_id', 'uuid', '', 'FK', null, desc, ref='catalog.cities')
LANG = ['th', 'en', 'zh']

T = []


def table(schema, name, desc, header, body, footer='std', opt=(), checks=(), uniques=(), indexes=(), source='', status='มีในเดโม', rls=None, note='', since=None,
          manual=False, dropped=None):
    """since: the migration that creates it, e.g. '0016_settings' (sql.py writes db/migrations/<since>.sql); None = 0000_init
    manual: its migration is written by hand: in the dictionary, but sql.py never writes its SQL
    footer: 'std' (the standard set) · 'log' (written once: created_by, created_at) · 'own' (its own columns, all in body)
    dropped: the migration that removed it: sql.py still writes it into 0000_init (later migrations expect it), the dictionary leaves it out"""
    T.append(dict(schema=schema, name=name, desc=desc, header=header, body=body, footer=footer, opt=list(opt), checks=list(checks), since=since, manual=manual, dropped=dropped,
                  uniques=list(uniques), indexes=list(indexes), source=source, status=status,
                  rls=rls if rls is not None else any(f['name'] == 'shop_id' for f in header + body), note=note))


NEW_FEATURE = 'ใหม่ (ฟีเจอร์ที่แนะนำ)'
NEW_SYSTEM = 'ใหม่ (ต้องมีเมื่อขึ้นระบบจริง)'

# ---------------------------------------------------------------- catalog: master data the platform manages
table('catalog', 'cities', 'จุดหมาย (เมือง/เกาะ) ที่ค้นหาได้ และใช้สร้างคู่มือจุดหมาย',
      [ID()],
      [F('code', 'text', 10, 'UK', False, 'รหัสเมือง เช่น cnx, hkt'),
       F('slug', 'text', 60, 'UK', False, 'ใช้ใน URL ของคู่มือจุดหมาย เช่น chiang-mai'),
       F('name_th', 'text', 100, '', False, 'ชื่อภาษาไทย'),
       F('name_en', 'text', 100, '', False, 'ชื่อภาษาอังกฤษ'),
       F('name_zh', 'text', 100, '', True, 'ชื่อภาษาจีน'),
       F('centre_name_th', 'text', 100, '', False, 'จุดอ้างอิงระยะทาง เช่น ประตูท่าแพ'),
       F('centre_name_en', 'text', 100, '', False, 'จุดอ้างอิงระยะทาง (อังกฤษ)'),
       F('centre_point', 'geography(Point,4326)', '', '', False, 'พิกัดจุดอ้างอิง ใช้คำนวณ "ห่างจากใจกลาง"'),
       F('is_island', 'boolean', '', '', False, 'เป็นเกาะ (ใช้คำว่า "บน" แทน "ใน")', default='false'),
       F('sort_order', 'integer', '', '', False, 'ลำดับการแสดง', default='0')],
      source='CITIES ใน src/data/catalog.js', rls=False)

table('catalog', 'bike_types', 'ประเภทรถ ใช้เป็นตัวกรองและหมวดในหน้าแรก',
      [ID()],
      [F('code', 'text', 20, 'UK', False, 'รหัส เช่น scooter, maxi, adventure'),
       F('name_th', 'text', 60, '', False, 'ชื่อภาษาไทย'),
       F('name_en', 'text', 60, '', False, 'ชื่อภาษาอังกฤษ'),
       F('icon', 'text', 30, '', True, 'ชื่อไอคอนใน Gecko UI Kit'),
       F('sort_order', 'integer', '', '', False, 'ลำดับการแสดง', default='0')],
      source='TYPES ใน src/data/catalog.js', rls=False)

table('catalog', 'bike_models', 'รุ่นรถกลางของแพลตฟอร์ม ทุกร้านอ้างรุ่นเดียวกัน (เหมือน room type มาตรฐาน)',
      [ID()],
      [F('code', 'text', 30, 'UK', False, 'รหัสรุ่น เช่น click125, pcx160'),
       F('name', 'text', 100, '', False, 'ชื่อรุ่น เช่น Honda Click 125i'),
       F('bike_type_id', 'uuid', '', 'FK', False, 'ประเภทรถ', ref='catalog.bike_types'),
       F('engine_cc', 'integer', '', '', False, 'ขนาดเครื่องยนต์ (cc)', check='engine_cc > 0'),
       F('gear', 'text', 10, '', False, 'ระบบเกียร์', values=['auto', 'semi', 'manual']),
       F('tank_litres', 'numeric', '4,1', '', True, 'ความจุถังน้ำมัน (ลิตร)'),
       F('seats', 'smallint', '', '', False, 'จำนวนที่นั่ง', default='2', check='seats between 1 and 3'),
       F('needs_big_bike_licence', 'boolean', '', '', False, 'ต้องใช้ใบขับขี่บิ๊กไบค์', gen='engine_cc > 400'),
       F('description_th', 'text', 500, '', True, 'คำอธิบายรุ่น (ไทย)'),
       F('description_en', 'text', 500, '', True, 'คำอธิบายรุ่น (อังกฤษ)')],
      source='MODELS ใน src/data/catalog.js', rls=False)

table('catalog', 'bike_model_photos', 'รูปของรุ่นรถ (รูปกลาง ใช้เมื่อร้านไม่มีรูปของตัวเอง)',
      [ID()],
      [F('bike_model_id', 'uuid', '', 'FK', False, 'รุ่นรถ', ref='catalog.bike_models'),
       F('media_id', 'uuid', '', 'FK', False, 'ไฟล์รูป', ref='content.media'),
       F('sort_order', 'integer', '', '', False, 'ลำดับในแกลเลอรี (0 = รูปปก)', default='0')],
      uniques=[('bike_model_id', 'media_id')],
      source='modelShots ใน src/data/photos.json', rls=False)

table('catalog', 'city_photos', 'รูปของจุดหมาย ใช้ในหน้าแรก คู่มือจุดหมาย และเป็นรูปปกของร้านที่ยังไม่มีรูป',
      [ID()],
      [CITY(),
       F('media_id', 'uuid', '', 'FK', False, 'ไฟล์รูป', ref='content.media'),
       F('sort_order', 'integer', '', '', False, 'ลำดับ (0 = รูปปก)', default='0')],
      uniques=[('city_id', 'media_id')],
      source='placeShots ใน src/data/photos.json', rls=False)

table('catalog', 'facilities', 'บริการและสิ่งอำนวยความสะดวกของร้าน ใช้เป็นตัวกรอง',
      [ID()],
      [F('code', 'text', 30, 'UK', False, 'รหัส เช่น delivery, nopassport'),
       F('name_th', 'text', 100, '', False, 'ชื่อภาษาไทย'),
       F('name_en', 'text', 100, '', False, 'ชื่อภาษาอังกฤษ'),
       F('icon', 'text', 30, '', True, 'ชื่อไอคอนใน Gecko UI Kit'),
       F('is_popular_filter', 'boolean', '', '', False, 'แสดงใน "ตัวกรองยอดนิยม"', default='false')],
      source='FACILITIES ใน src/data/catalog.js', rls=False)

# ---------------------------------------------------------------- content
table('content', 'media', 'ไฟล์รูปทุกไฟล์ (รูปรุ่นรถ รูปร้าน รูปจุดหมาย) พร้อมเครดิตตามสัญญาอนุญาต',
      [ID()],
      [F('storage_key', 'text', 300, 'UK', False, 'ที่อยู่ไฟล์ใน object storage'),
       F('mime_type', 'text', 50, '', False, 'ชนิดไฟล์ เช่น image/jpeg'),
       F('width', 'integer', '', '', False, 'ความกว้าง (px)', check='width > 0'),
       F('height', 'integer', '', '', False, 'ความสูง (px)', check='height > 0'),
       F('byte_size', 'bigint', '', '', False, 'ขนาดไฟล์ (byte)', nonneg=True),
       F('sha256', 'text', 64, 'UK', False, 'checksum กันอัปโหลดไฟล์ซ้ำ'),
       F('author', 'text', 200, '', True, 'ช่างภาพ ต้องแสดงถ้าสัญญาอนุญาตเป็น CC BY / CC BY-SA'),
       F('licence', 'text', 30, '', True, 'สัญญาอนุญาต เช่น CC BY-SA 4.0 · Null = รูปของร้านเอง'),
       F('source_url', 'text', 500, '', True, 'ลิงก์ต้นฉบับ (เช่น Wikimedia Commons)')],
      source='src/data/photos.json + public/photos/', rls=False)

table('content', 'area_contents', 'เนื้อหาเสริมของคู่มือจุดหมายที่คนในพื้นที่เขียน (ส่วนที่สร้างจากข้อมูลร้านไม่ต้องเก็บ)',
      [ID(), CITY()],
      [F('language', 'text', 2, '', False, 'ภาษา', values=LANG),
       F('section_code', 'text', 40, '', False, 'หัวข้อตาม SECTIONS ใน src/data/places.js'),
       F('title', 'text', 200, '', False, 'หัวข้อ'),
       F('body', 'text', 5000, '', False, 'เนื้อหา'),
       F('status', 'text', 10, '', False, 'สถานะ', values=['draft', 'reviewed', 'published'], default="'draft'"),
       F('published_at', 'timestamptz', '', '', True, 'เผยแพร่เมื่อ')],
      opt=['remark', 'verify'],
      uniques=[('city_id', 'language', 'section_code')],
      source='docs/content/fact-sheet-template.md', status=NEW_FEATURE, rls=False)

# ---------------------------------------------------------------- core: people
table('core', 'users', 'ผู้ใช้ (ลูกค้าและพนักงานร้าน) · ข้อมูลล็อกอินอยู่ใน schema auth ของ Better Auth ไม่อยู่ในเอกสารนี้',
      [ID()],
      [F('email', 'citext', 254, 'UK', True, 'อีเมล (ไม่สนตัวพิมพ์เล็กใหญ่)'),
       F('phone', 'text', 30, '', True, 'เบอร์โทร รูปแบบ E.164 เช่น +66812345678'),
       F('display_name', 'text', 100, '', False, 'ชื่อที่แสดง'),
       F('first_name', 'text', 100, '', True, 'ชื่อ (ตามบัตร) ใช้เติมฟอร์มจองอัตโนมัติ'),
       F('last_name', 'text', 100, '', True, 'นามสกุล (ตามบัตร)'),
       F('country_code', 'char', 2, '', True, 'ประเทศ ISO 3166-1 เช่น TH'),
       F('language', 'text', 2, '', False, 'ภาษาที่ใช้', values=LANG, default="'th'"),
       F('currency', 'char', 3, '', False, 'สกุลเงินที่แสดง ISO 4217', default="'THB'"),
       F('marketing_opt_in', 'boolean', '', '', False, 'ยินยอมรับข่าวสาร (PDPA)', default='false'),
       F('licence_type', 'text', 10, '', True, 'ใบขับขี่ที่ใช้บ่อย ใช้เติมฟอร์มจองอัตโนมัติ', values=['th', 'idp', 'none']),
       F('email_reminders', 'boolean', '', '', False, 'รับอีเมลเตือนก่อนวันรับรถและวันคืนรถ', default='true'),
       F('email_review_requests', 'boolean', '', '', False, 'รับอีเมลชวนรีวิวหลังคืนรถ', default='true'),
       F('last_login_at', 'timestamptz', '', '', True, 'เข้าสู่ระบบล่าสุด')],
      checks=[('contact', 'email is not null or phone is not null', 'ต้องมีอีเมลหรือเบอร์โทรอย่างน้อยหนึ่งอย่าง')],
      source='state.guest ใน src/store.js (เดโมมีผู้ใช้ทดลองคนเดียว)', status=NEW_SYSTEM, rls=False)

table('core', 'saved_shops', 'ร้านที่ลูกค้ากดหัวใจบันทึกไว้',
      [ID()],
      [F('user_id', 'uuid', '', 'FK', False, 'ผู้ใช้', ref='core.users'),
       F('shop_id', 'uuid', '', 'FK', False, 'ร้านที่บันทึก', ref='shop.shops')],
      uniques=[('user_id', 'shop_id')],
      source='state.saved ใน src/store.js', rls=False)

table('core', 'notifications', 'การแจ้งเตือนในแอป (กระดิ่ง)',
      [ID_SEQ()],
      [F('user_id', 'uuid', '', 'FK', False, 'ผู้รับ', ref='core.users'),
       F('kind', 'text', 20, '', False, 'ประเภท', values=['booking', 'message', 'review', 'pms', 'system']),
       F('title', 'text', 200, '', False, 'หัวข้อ'),
       F('body', 'text', 1000, '', True, 'ข้อความ'),
       F('link', 'text', 300, '', True, 'ลิงก์ในแอป เช่น #/trips/5538.622.088'),
       F('read_at', 'timestamptz', '', '', True, 'อ่านเมื่อ (Null = ยังไม่อ่าน)'),
       F('shop_id', 'uuid', '', 'FK', True, 'ร้านที่เรื่องนี้เป็นของ (Null = กระดิ่งส่วนตัวในเว็บลูกค้า) · เว็บร้านแสดงเฉพาะของร้านที่เปิดอยู่ · เขียนผ่าน shop.notify_team', ref='shop.shops', since='0037_shop_bell')],
      footer='log', indexes=[('user_id', 'created_at'), ('shop_id',)],
      source='inbox ใน src/main.js', rls=False)

# ---------------------------------------------------------------- shop: the partner side (the "property")
table('shop', 'shops', 'ร้านเช่า (เทียบได้กับ property ของ Booking.com) เป็น tenant ของข้อมูลฝั่งร้านทั้งหมด',
      [ID()],
      [F('slug', 'text', 80, 'UK', False, 'ใช้ใน URL เช่น nimman-wheels'),
       F('name_th', 'text', 150, '', False, 'ชื่อร้าน (ไทย)'),
       F('name_en', 'text', 150, '', False, 'ชื่อร้าน (อังกฤษ)'),
       CITY(),
       F('area_name', 'text', 100, '', False, 'ย่าน เช่น นิมมานเหมินท์'),
       F('address', 'text', 500, '', True, 'ที่อยู่เต็ม'),
       F('location', 'geography(Point,4326)', '', '', False, 'พิกัดร้าน ใช้กับแผนที่และระยะทาง'),
       F('phone', 'text', 30, '', False, 'เบอร์โทรร้าน'),
       F('email', 'citext', 254, '', True, 'อีเมลร้าน'),
       F('open_time', 'time', '', '', False, 'เวลาเปิด'),
       F('close_time', 'time', '', '', False, 'เวลาปิด'),
       F('established_year', 'smallint', '', '', True, 'ปีที่เปิดร้าน (ค.ศ.)'),
       F('description_th', 'text', 2000, '', True, 'เกี่ยวกับร้าน (ไทย)'),
       F('description_en', 'text', 2000, '', True, 'เกี่ยวกับร้าน (อังกฤษ)'),
       money('deposit_per_bike', 'มัดจำต่อคันที่ร้านเก็บตอนรับรถ'),
       F('cancel_notice_hours', 'smallint', '', '', False, 'ยกเลิกฟรีก่อนรับรถกี่ชั่วโมง (ค่าเริ่มต้นของแพ็กเกจยืดหยุ่น)', default='24', nonneg=True),
       F('commission_rate', 'numeric', '5,4', '', False, 'ค่าคอมมิชชัน 0.1200 = 12%', default='0.1200', check='commission_rate between 0 and 1'),
       F('is_preferred', 'boolean', '', '', False, 'อยู่ในโปรแกรมร้านแนะนำ (คอมมิชชันสูงกว่า)', default='false'),
       F('auto_reply_enabled', 'boolean', '', '', False, 'เปิดตอบอัตโนมัติสำหรับคำถามที่พบบ่อย', default='false'),
       F('review_score', 'numeric', '3,1', '', True, 'คะแนนรีวิวเฉลี่ยเต็ม 10 (คำนวณจาก booking.reviews)', check='review_score between 0 and 10'),
       F('review_count', 'integer', '', '', False, 'จำนวนรีวิว', default='0', nonneg=True),
       F('status', 'text', 12, '', False, 'สถานะร้าน · closing = หยุดรับจองใหม่ ปิดเองเมื่อการจองสุดท้ายจบ (0059)', values=['pending', 'active', 'suspended', 'closing', 'closed'], default="'pending'"),
       F('listed_at', 'timestamptz', '', '', True, 'เปิดขายบนแพลตฟอร์มเมื่อ')],
      opt=['remark', 'verify'],
      indexes=[('city_id', 'status')],
      source='SHOPS ใน src/data/catalog.js', rls=True,
      note='ตารางนี้คือ tenant: RLS ใช้ id ของแถวเอง')

table('shop', 'shop_members', 'ผู้ใช้ที่จัดการร้านได้ และบทบาท',
      [ID(), SHOP()],
      [F('user_id', 'uuid', '', 'FK', False, 'ผู้ใช้', ref='core.users'),
       F('role', 'text', 10, '', False, 'บทบาท', values=['owner', 'manager', 'staff'])],
      uniques=[('shop_id', 'user_id')],
      source='MY_SHOP ใน src/store.js (เดโมผูกผู้ใช้กับร้านเดียว)', status=NEW_SYSTEM)

table('shop', 'shop_facilities', 'บริการที่ร้านมี',
      [ID(), SHOP()],
      [F('facility_id', 'uuid', '', 'FK', False, 'บริการ', ref='catalog.facilities')],
      uniques=[('shop_id', 'facility_id')],
      source='SHOPS[].facilities')

table('shop', 'shop_photos', 'รูปของร้าน (หน้าร้าน รถของร้าน)',
      [ID(), SHOP()],
      [F('media_id', 'uuid', '', 'FK', False, 'ไฟล์รูป', ref='content.media'),
       F('caption', 'text', 200, '', True, 'คำบรรยายรูป'),
       F('sort_order', 'integer', '', '', False, 'ลำดับในแกลเลอรี (0 = รูปปก)', default='0')],
      uniques=[('shop_id', 'media_id')],
      source='shopPhotos() ใน src/data/catalog.js (เดโมใช้รูปจุดหมาย + รูปรุ่น)', status=NEW_FEATURE)

table('shop', 'fleet_lines', 'รุ่นรถที่ร้านขาย: จำนวนคันและราคาพื้นฐาน (เทียบได้กับ room type ของโรงแรม)',
      [ID(), SHOP()],
      [F('bike_model_id', 'uuid', '', 'FK', False, 'รุ่นรถ', ref='catalog.bike_models'),
       F('units', 'integer', '', '', False, 'จำนวนคันที่เปิดขาย', nonneg=True),
       money('base_price_per_day', 'ราคาต่อวันพื้นฐาน (ก่อนส่วนลดและแพ็กเกจ)'),
       F('is_on_sale', 'boolean', '', '', False, 'เปิดขาย (ปิดชั่วคราวได้)', default='true'),
       F('source', 'text', 10, '', False, 'manual = ร้านตั้งเอง · pms = จำนวนคันมาจาก PMS', values=['manual', 'pms'], default="'manual'")],
      uniques=[('shop_id', 'bike_model_id')],
      source='SHOPS[].fleet + state.partner.patches')

table('shop', 'inventory_days', 'รถว่างและราคารายวันของแต่ละรุ่น (ปฏิทินแบบ Extranet) · การจองตัด units_sold ใน transaction เดียวกัน',
      [ID(), SHOP(), F('fleet_line_id', 'uuid', '', 'FK', False, 'รุ่นรถของร้าน', ref='shop.fleet_lines'),
       F('day', 'date', '', '', False, 'วันที่ (Transaction Date)')],
      [F('units_total', 'integer', '', '', False, 'จำนวนคันที่เปิดขายวันนั้น', nonneg=True),
       F('units_sold', 'integer', '', '', False, 'จองผ่านเช่าง่ายแล้ว', default='0', nonneg=True),
       F('units_blocked', 'integer', '', '', False, 'ไม่ว่างจาก PMS หรือขายหน้าร้าน', default='0', nonneg=True),
       F('price_per_day', 'bigint', '', '', True, 'ราคาของวันนั้น (สตางค์) · Null = ใช้ base_price_per_day', money=True, nonneg=True),
       F('stop_sell', 'boolean', '', '', False, 'ปิดขายวันนั้น', default='false'),
       F('min_rental_days', 'smallint', '', '', True, 'เช่าขั้นต่ำถ้ารับรถวันนี้', check='min_rental_days > 0')],
      uniques=[('fleet_line_id', 'day')], indexes=[('shop_id', 'day')],
      source='outOn() ใน src/data/catalog.js (ข้อมูลตัวอย่าง) + store.avail', status=NEW_FEATURE,
      note='ตอนจอง: UPDATE ... SET units_sold = units_sold + n WHERE units_total - units_sold - units_blocked >= n ถ้าไม่ได้ครบทุกวัน ให้ rollback (ไม่ใส่เป็น CHECK เพราะ PMS ปิดรถหลังขายแล้วได้ = จองซ้อน)')

table('shop', 'rate_plans', 'แพ็กเกจราคาและเงื่อนไขการยกเลิกของร้าน (ยืดหยุ่น / รวมประกัน / ไม่คืนเงิน)',
      [ID(), SHOP()],
      [F('code', 'text', 20, '', False, 'รหัสแพ็กเกจในร้าน เช่น flex, full, nonref'),
       F('name_th', 'text', 100, '', False, 'ชื่อแพ็กเกจ (ไทย)'),
       F('name_en', 'text', 100, '', False, 'ชื่อแพ็กเกจ (อังกฤษ)'),
       F('payment_timing', 'text', 12, '', False, 'จ่ายเมื่อไร', values=['at_shop', 'at_booking']),
       F('free_cancel_hours', 'smallint', '', '', True, 'ยกเลิกฟรีก่อนรับรถกี่ชั่วโมง · Null = ไม่คืนเงิน', nonneg=True),
       F('late_cancel_fee_days', 'smallint', '', '', False, 'ค่ายกเลิกหลังหมดเวลา (จำนวนวันเช่าต่อคัน)', default='1', nonneg=True),
       F('discount_pct', 'numeric', '5,2', '', False, 'ส่วนลดจากราคาพื้นฐาน เช่น 10.00', default='0', check='discount_pct between 0 and 100'),
       F('includes_insurance', 'boolean', '', '', False, 'รวมประกันเต็มรูปแบบ', default='false'),
       F('is_active', 'boolean', '', '', False, 'เปิดใช้แพ็กเกจนี้', default='true')],
      checks=[('nonref', "payment_timing = 'at_booking' or free_cancel_hours is not null", 'แพ็กเกจไม่คืนเงินต้องจ่ายตอนจอง')],
      uniques=[('shop_id', 'code')],
      source='PLANS ใน src/data/catalog.js')

table('shop', 'long_stay_discounts', 'ส่วนลดเช่ายาว เช่น 7 วันขึ้นไปลด 10%',
      [ID(), SHOP()],
      [F('min_days', 'smallint', '', '', False, 'จำนวนวันขั้นต่ำ', check='min_days > 1'),
       F('discount_pct', 'numeric', '5,2', '', False, 'ส่วนลด (%)', check='discount_pct between 0 and 100'),
       F('label_th', 'text', 60, '', False, 'ชื่อที่แสดง เช่น ดีลรายสัปดาห์')],
      uniques=[('shop_id', 'min_days')],
      source='longStay() ใน src/data/catalog.js (เดโมใช้ค่าเดียวทุกร้าน)')

table('shop', 'shop_rules', 'กฎของร้านที่ลูกค้าเห็นในหน้าร้าน (ก่อนเช่า) ร้านละ 1 แถว · ร้านแก้ใน กฎและแพ็กเกจของร้าน · ไม่มีแถว = ใช้ค่าเริ่มต้น',
      [ID(), F('shop_id', 'uuid', '', 'FK,UK', False, 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security (ร้านละ 1 แถว)', ref='shop.shops')],
      [F('fuel_policy', 'text', '', '', False, 'น้ำมัน · full รับเต็ม คืนเต็ม, same รับเท่าไรคืนเท่านั้น, none ไม่ต้องเติมคืน', values=['full', 'same', 'none'], default="'full'"),
       F('fuel_price_per_quarter', 'bigint', '', '', True, 'ค่าน้ำมันที่ขาดต่อ 1/4 ถัง (สตางค์) คิดให้อัตโนมัติตอนรับรถคืน · Null = ไม่ตั้ง', money=True, check='fuel_price_per_quarter between 0 and 100000'),
       F('km_per_day', 'smallint', '', '', True, 'ระยะทางสูงสุดต่อวัน (กม.) · Null = ไม่จำกัด', check='km_per_day between 50 and 2000'),
       F('may_leave_province', 'boolean', '', '', False, 'ขับออกนอกจังหวัดได้ (แจ้งร้านก่อน)', default='true'),
       F('min_age', 'smallint', '', '', False, 'อายุผู้ขับขี่ขั้นต่ำ รถต่ำกว่า 300 cc', default='18', check='min_age between 15 and 30'),
       F('min_age_big_bike', 'smallint', '', '', False, 'อายุผู้ขับขี่ขั้นต่ำ รถ 300 cc ขึ้นไป', default='21', check='min_age_big_bike between 15 and 30'),
       F('late_grace_minutes', 'smallint', '', '', False, 'คืนรถช้าได้กี่นาทีโดยไม่คิดเงิน', default='60', check='late_grace_minutes between 0 and 240'),
       F('late_fee_per_hour', 'bigint', '', '', True, 'ค่าคืนช้าต่อชั่วโมงหลังหมดเวลาผ่อนผัน (สตางค์) · Null = คิดเพิ่ม 1 วันทันที', money=True, check='late_fee_per_hour between 0 and 1000000'),
       F('late_full_day_hours', 'smallint', '', '', True, 'ช้าเกินกี่ชั่วโมงคิดเป็น 1 วัน (ใช้เมื่อมีค่าต่อชั่วโมง) · Null = คิดรายชั่วโมงตลอด', check='late_full_day_hours between 1 and 24'),
       F('pay_methods', 'text[]', '', '', False, 'วิธีรับเงินที่ร้าน (อย่างน้อย 1) · card ตรงกับบริการ card ใน shop.shop_facilities', values=['cash', 'transfer', 'card', 'wallet'], default="'{cash,transfer}'"),
       F('languages', 'text[]', '', '', False, 'ภาษาที่พนักงานพูดได้ (อย่างน้อย 1) · en ตรงกับบริการ english ใน shop.shop_facilities', values=['th', 'en', 'zh', 'ja', 'ko', 'ru', 'fr', 'de'], default="'{th}'")],
      checks=[('age_order', '(min_age_big_bike >= min_age)', 'อายุรถใหญ่ไม่น้อยกว่าอายุรถเล็ก'),
              ('late_day', '((late_full_day_hours IS NULL) OR (late_fee_per_hour IS NOT NULL))', 'คิดเป็นวันได้เมื่อมีค่าต่อชั่วโมง')],
      source='rules() ใน src/apps/customer/pages/shop.js (เดิมเขียนตายทุกร้าน)', status='มีแล้ว (migration 0064)', since='0064_shop_rules', manual=True)

table('shop', 'addons', 'บริการเสริมที่เลือกได้ตอนจอง',
      [ID(), SHOP()],
      [F('code', 'text', 30, '', False, 'รหัส เช่น helmet2, delivery'),
       F('name_th', 'text', 100, '', False, 'ชื่อ (ไทย)'),
       F('name_en', 'text', 100, '', False, 'ชื่อ (อังกฤษ)'),
       money('price', 'ราคา · 0 = ฟรี'),
       F('charge_per', 'text', 10, '', False, 'คิดเงินต่อ', values=['day', 'rental']),
       F('is_active', 'boolean', '', '', False, 'เปิดให้เลือก', default='true')],
      uniques=[('shop_id', 'code')],
      source='addonsOf() ใน src/data/catalog.js')

table('shop', 'partner_applications', 'คำขอลงทะเบียนร้านใหม่ (ปุ่ม "ลงทะเบียนร้านเช่า")',
      [ID()],
      [F('shop_name', 'text', 150, '', False, 'ชื่อร้าน'),
       F('contact_name', 'text', 150, '', False, 'ชื่อผู้ติดต่อ'),
       F('phone', 'text', 30, '', False, 'เบอร์โทร'),
       F('email', 'citext', 254, '', True, 'อีเมล'),
       CITY(),
       F('bike_count', 'integer', '', '', False, 'จำนวนรถโดยประมาณ', nonneg=True),
       F('status', 'text', 10, '', False, 'สถานะคำขอ', values=['new', 'reviewing', 'approved', 'rejected'], default="'new'"),
       F('shop_id', 'uuid', '', 'FK', True, 'ร้านที่สร้างเมื่ออนุมัติ', ref='shop.shops')],
      opt=['remark', 'verify'],
      indexes=[('status', 'created_at')],
      source='ฟอร์มลงทะเบียนร้านใน src/main.js', rls=False, dropped='0014_shop_onboarding', status='ลบแล้ว (migration 0014) ใช้ shop.applications แทน')

# ---------------------------------------------------------------- booking
table('booking', 'bookings', 'การจอง 1 ครั้ง (1 ร้าน 1 ช่วงเวลา หลายรุ่นหลายคันได้)',
      [ID(), SHOP(),
       F('customer_id', 'uuid', '', 'FK', False, 'ลูกค้าที่จอง (ต้องล็อกอินก่อนจอง)', ref='core.users')],
      [F('ref_no', 'text', 20, 'UK', False, 'หมายเลขการจองที่ลูกค้าเห็น เช่น 5538.622.088'),
       F('pin_hash', 'text', 100, '', False, 'PIN 4 หลัก (แจ้งร้านตอนรับรถ) เก็บแบบ hash'),
       F('status', 'text', 12, '', False, 'สถานะการจอง', values=['confirmed', 'picked_up', 'returned', 'cancelled', 'no_show'], default="'confirmed'"),
       F('pick_at', 'timestamptz', '', '', False, 'วันเวลารับรถ'),
       F('return_at', 'timestamptz', '', '', False, 'วันเวลาคืนรถ'),
       F('rental_days', 'smallint', '', '', False, 'จำนวนวันเช่า (รอบ 24 ชม. ตาม rentalDays)', check='rental_days > 0'),
       F('bike_count', 'smallint', '', '', False, 'จำนวนคันรวม', check='bike_count > 0'),
       F('currency', 'char', 3, '', False, 'สกุลเงิน', default="'THB'"),
       money('rent_amount', 'ค่าเช่ารวมทุกคัน'),
       money('addons_amount', 'บริการเสริมรวม'),
       money('discount_amount', 'ส่วนลดรวม (แสดงเป็น "ประหยัด")'),
       money('total_amount', 'ยอดรวมที่ลูกค้าจ่าย'),
       money('pay_now_amount', 'ส่วนที่จ่ายตอนจอง'),
       money('pay_at_shop_amount', 'ส่วนที่จ่ายที่ร้าน'),
       money('deposit_amount', 'มัดจำที่ร้านเก็บ (ได้คืน ไม่รวมใน total)'),
       F('payment_mode', 'text', 10, '', False, 'วิธีจ่ายที่ลูกค้าเลือก', values=['at_shop', 'pay_now']),
       F('free_cancel_until', 'timestamptz', '', '', True, 'ยกเลิกฟรีได้ถึง · Null = ไม่คืนเงิน'),
       F('delivery_address', 'text', 300, '', True, 'ที่พักให้ส่งรถ'),
       F('special_request', 'text', 1000, '', True, 'คำขอพิเศษถึงร้าน'),
       F('commission_rate', 'numeric', '5,4', '', False, 'อัตราคอมมิชชัน ณ วันจอง', check='commission_rate between 0 and 1'),
       money('commission_amount', 'ค่าคอมมิชชันของการจองนี้'),
       F('pms_status', 'text', 14, '', False, 'สถานะการส่งเข้า PMS ของร้าน', values=['not_required', 'pending', 'synced', 'conflict'], default="'not_required'"),
       F('cancelled_at', 'timestamptz', '', '', True, 'ยกเลิกเมื่อ'),
       F('cancelled_by', 'text', 10, '', True, 'ใครยกเลิก', values=['guest', 'shop', 'platform']),
       F('cancel_reason', 'text', 500, '', True, 'เหตุผลการยกเลิก'),
       F('cancel_fee', 'bigint', '', '', True, 'ค่าธรรมเนียมยกเลิก (สตางค์)', money=True, nonneg=True),
       F('picked_up_at', 'timestamptz', '', '', True, 'รับรถจริงเมื่อ'),
       F('returned_at', 'timestamptz', '', '', True, 'คืนรถจริงเมื่อ'),
       F('no_show_at', 'timestamptz', '', '', True, 'ร้านแจ้งลูกค้าไม่มารับรถเมื่อ'),
       F('reminded_pickup_at', 'timestamptz', '', '', True, 'ส่งอีเมลเตือนก่อนวันรับรถแล้วเมื่อ (server/reminders.js) ส่งครั้งเดียว'),
       F('reminded_return_at', 'timestamptz', '', '', True, 'ส่งอีเมลเตือนวันคืนรถแล้วเมื่อ'),
       F('review_asked_at', 'timestamptz', '', '', True, 'ส่งอีเมลชวนรีวิวแล้วเมื่อ')],
      opt=['remark', 'lock'],
      checks=[('dates', 'return_at > pick_at', 'คืนรถหลังรับรถ'),
              ('total', 'total_amount = rent_amount + addons_amount', 'ยอดรวม = ค่าเช่า + บริการเสริม'),
              ('split', 'pay_now_amount + pay_at_shop_amount = total_amount', 'แบ่งจ่ายครบยอด'),
              ('cancel', "(status = 'cancelled') = (cancelled_at is not null)", 'สถานะยกเลิกต้องมีเวลายกเลิก')],
      indexes=[('shop_id', 'pick_at'), ('customer_id', 'pick_at'), ('status', 'pick_at')],
      source='state.bookings ใน src/store.js (store.book)')

table('booking', 'booking_items', 'รายการรถในการจอง: รุ่น × แพ็กเกจ × จำนวนคัน',
      [ID(), SHOP(), F('booking_id', 'uuid', '', 'FK', False, 'การจอง', ref='booking.bookings')],
      [F('fleet_line_id', 'uuid', '', 'FK', False, 'รุ่นรถของร้าน', ref='shop.fleet_lines'),
       F('bike_model_id', 'uuid', '', 'FK', False, 'รุ่นรถ (เก็บไว้เผื่อร้านเลิกขายรุ่นนี้)', ref='catalog.bike_models'),
       F('rate_plan_id', 'uuid', '', 'FK', False, 'แพ็กเกจที่เลือก', ref='shop.rate_plans'),
       F('rate_plan_code', 'text', 20, '', False, 'รหัสแพ็กเกจ ณ วันจอง (snapshot)'),
       F('quantity', 'smallint', '', '', False, 'จำนวนคัน', check='quantity > 0'),
       money('price_per_day', 'ราคาต่อคันต่อวันหลังส่วนลด'),
       F('was_amount', 'bigint', '', '', True, 'ราคาก่อนส่วนลด (สตางค์) · Null = ไม่มีส่วนลด', money=True, nonneg=True),
       money('line_amount', 'ราคารวมรายการนี้'),
       F('deal_code', 'text', 20, '', True, 'ส่วนลดที่ได้', values=['weekly', 'monthly']),
       money('insurance_per_day', 'ค่าประกันต่อคันต่อวันที่รวมอยู่ (0 = ไม่มี)')],
      source='booking.lines ใน src/store.js')

table('booking', 'booking_addons', 'บริการเสริมในการจอง',
      [ID(), SHOP(), F('booking_id', 'uuid', '', 'FK', False, 'การจอง', ref='booking.bookings')],
      [F('addon_id', 'uuid', '', 'FK', False, 'บริการเสริม', ref='shop.addons'),
       F('name_snapshot', 'text', 100, '', False, 'ชื่อ ณ วันจอง'),
       money('unit_price', 'ราคาต่อหน่วย ณ วันจอง'),
       F('charge_per', 'text', 10, '', False, 'คิดเงินต่อ', values=['day', 'rental']),
       F('quantity', 'smallint', '', '', False, 'จำนวน', default='1', check='quantity > 0'),
       money('line_amount', 'ราคารวม')],
      uniques=[('booking_id', 'addon_id')],
      source='booking.addons ใน src/store.js')

table('booking', 'booking_guests', 'ผู้ขับขี่หลักของการจอง (เก็บแยกจากบัญชีผู้ใช้ เพราะจองให้คนอื่นได้)',
      [ID(), SHOP(), F('booking_id', 'uuid', '', 'FK,UK', False, 'การจอง (1 การจองมีผู้ขับขี่หลัก 1 คน)', ref='booking.bookings')],
      [F('first_name', 'text', 100, '', False, 'ชื่อตามบัตร'),
       F('last_name', 'text', 100, '', False, 'นามสกุลตามบัตร'),
       F('email', 'citext', 254, '', False, 'อีเมลรับใบยืนยัน'),
       F('phone', 'text', 30, '', False, 'เบอร์มือถือ'),
       F('country_code', 'char', 2, '', False, 'ประเทศ ISO 3166-1'),
       F('licence_type', 'text', 6, '', False, 'ใบขับขี่', values=['th', 'idp', 'none'])],
      source='booking.guest ใน src/store.js')

table('booking', 'booking_events', 'ประวัติของการจอง (สร้าง เปลี่ยนวัน ยกเลิก รับรถ ส่ง PMS) เขียนเพิ่มอย่างเดียว',
      [ID_SEQ(), SHOP(), F('booking_id', 'uuid', '', 'FK', False, 'การจอง', ref='booking.bookings')],
      [F('kind', 'text', 20, '', False, 'เหตุการณ์', values=['created', 'dates_changed', 'cancelled', 'picked_up', 'returned', 'no_show', 'pms_sent', 'pms_conflict', 'conflict_settled']),
       F('actor_type', 'text', 10, '', False, 'ใครทำ', values=['guest', 'shop', 'platform', 'system']),
       F('before', 'jsonb', '', '', True, 'ค่าก่อนเปลี่ยน'),
       F('after', 'jsonb', '', '', True, 'ค่าหลังเปลี่ยน'),
       F('amount_change', 'bigint', '', '', True, 'ยอดที่เปลี่ยน (สตางค์ ติดลบได้)', money=True)],
      footer='log', indexes=[('booking_id', 'created_at')],
      source='store.rebook / updateBooking ใน src/store.js', status=NEW_SYSTEM)

table('booking', 'reviews', 'รีวิวหลังคืนรถ คะแนนเต็ม 10 (1 การจอง 1 รีวิว)',
      [ID(), SHOP(), F('booking_id', 'uuid', '', 'FK,UK', False, 'การจองที่รีวิว (ต้องคืนรถแล้ว)', ref='booking.bookings')],
      [F('customer_id', 'uuid', '', 'FK', False, 'ผู้รีวิว (เจ้าของการจอง)', ref='core.users'),
       F('score', 'numeric', '3,1', '', False, 'คะแนนรวม 1–10', check='score between 1 and 10'),
       F('body', 'text', 2000, '', True, 'ข้อความรีวิว'),
       F('language', 'text', 2, '', False, 'ภาษาของรีวิว', values=LANG),
       F('status', 'text', 10, '', False, 'สถานะ', values=['published', 'hidden'], default="'published'"),
       F('published_at', 'timestamptz', '', '', True, 'เผยแพร่เมื่อ'),
       F('shop_reply', 'text', 1000, '', True, 'คำตอบจากร้าน'),
       F('shop_replied_at', 'timestamptz', '', '', True, 'ร้านตอบเมื่อ')],
      opt=['remark'],
      indexes=[('shop_id', 'published_at')],
      source='reviewsOf() ใน src/data/catalog.js + booking.review')

table('booking', 'review_scores', 'คะแนนย่อย 5 ด้านของรีวิว',
      [ID(), SHOP(), F('review_id', 'uuid', '', 'FK', False, 'รีวิว', ref='booking.reviews')],
      [F('aspect', 'text', 10, '', False, 'ด้านที่ให้คะแนน', values=['bike', 'clean', 'staff', 'value', 'handover']),
       F('score', 'smallint', '', '', False, 'คะแนน 1–10', check='score between 1 and 10')],
      footer='log', uniques=[('review_id', 'aspect')],
      source='aspectsOf() ใน src/data/catalog.js')

# ---------------------------------------------------------------- pay: money
table('pay', 'payments', 'การรับชำระเงินจากลูกค้า (ตอนจอง หรือบันทึกว่าจ่ายที่ร้าน)',
      [ID(), SHOP(), F('booking_id', 'uuid', '', 'FK', False, 'การจอง', ref='booking.bookings')],
      [F('method', 'text', 12, '', False, 'ช่องทาง', values=['promptpay', 'card', 'cash_at_shop', 'transfer']),
       F('provider', 'text', 30, '', True, 'ผู้ให้บริการรับเงิน เช่น omise, 2c2p'),
       F('provider_ref', 'text', 100, '', True, 'เลขอ้างอิงจากผู้ให้บริการ'),
       F('idempotency_key', 'text', 100, 'UK', False, 'กันเรียกเก็บเงินซ้ำเมื่อส่งคำขอซ้ำ'),
       F('amount', 'bigint', '', '', False, 'จำนวนเงิน (สตางค์)', money=True, check='amount > 0'),
       F('currency', 'char', 3, '', False, 'สกุลเงิน', default="'THB'"),
       F('status', 'text', 10, '', False, 'สถานะ', values=['pending', 'succeeded', 'failed', 'cancelled'], default="'pending'"),
       F('paid_at', 'timestamptz', '', '', True, 'ชำระสำเร็จเมื่อ'),
       F('failure_reason', 'text', 300, '', True, 'เหตุผลที่ไม่สำเร็จ')],
      indexes=[('booking_id',), ('status', 'created_at')],
      source='ยังไม่มี (เดโมไม่เชื่อมระบบชำระเงิน)', status=NEW_SYSTEM)

table('pay', 'refunds', 'การคืนเงินให้ลูกค้า (ต้องมีคนอนุมัติ)',
      [ID(), SHOP(), F('payment_id', 'uuid', '', 'FK', False, 'รายการรับเงินที่คืน', ref='pay.payments')],
      [F('booking_id', 'uuid', '', 'FK', False, 'การจอง', ref='booking.bookings'),
       F('amount', 'bigint', '', '', False, 'จำนวนเงินที่คืน (สตางค์)', money=True, check='amount > 0'),
       F('reason', 'text', 300, '', False, 'เหตุผล'),
       F('status', 'text', 10, '', False, 'สถานะ', values=['requested', 'approved', 'sent', 'failed'], default="'requested'"),
       F('provider_ref', 'text', 100, '', True, 'เลขอ้างอิงการคืนเงิน'),
       F('refunded_at', 'timestamptz', '', '', True, 'คืนเงินสำเร็จเมื่อ')],
      opt=['remark', 'verify'],
      source='cancelFee() ใน src/store.js (เดโมคำนวณค่ายกเลิกแต่ไม่คืนเงินจริง)', status=NEW_SYSTEM)

table('pay', 'payouts', 'รอบจ่ายเงินให้ร้านรายสัปดาห์ (จันทร์–อาทิตย์) ยอดจองหักคอมมิชชันและค่าโฆษณา',
      [ID(), SHOP(), F('period_start', 'date', '', '', False, 'วันเริ่มรอบ (วันจันทร์)')],
      [F('period_end', 'date', '', '', False, 'วันสิ้นสุดรอบ (วันอาทิตย์ = period_start + 6)'),
       money('gross_amount', 'ยอดจองที่ผ่านแพลตฟอร์ม'),
       money('commission_amount', 'ค่าคอมมิชชัน'),
       money('ad_fee_amount', 'ค่าโฆษณา'),
       F('net_amount', 'bigint', '', '', False, 'ยอดโอนให้ร้าน (สตางค์ ติดลบได้ = ร้านค้างจ่าย)', money=True),
       F('status', 'text', 10, '', False, 'สถานะ', values=['draft', 'approved', 'paid', 'failed'], default="'draft'"),
       F('paid_at', 'timestamptz', '', '', True, 'โอนเงินเมื่อ'),
       F('bank_ref', 'text', 100, '', True, 'เลขอ้างอิงการโอน')],
      opt=['remark', 'verify'],
      checks=[('period', 'extract(isodow from period_start) = 1 and period_end = period_start + 6', 'รอบรายสัปดาห์ เริ่มวันจันทร์ จบวันอาทิตย์'),
              ('net', 'net_amount = gross_amount - commission_amount - ad_fee_amount', 'ยอดสุทธิตรงกับรายการหัก')],
      uniques=[('shop_id', 'period_start')],
      source='หน้า จัดการร้าน › ภาพรวม ("ยอดที่จะได้รับ" รอบจ่ายถัดไป: ทุกวันจันทร์)', status=NEW_SYSTEM)

table('pay', 'ledger_entries', 'บัญชีแยกประเภทแบบบัญชีคู่ ทุกการเคลื่อนไหวของเงิน เขียนเพิ่มอย่างเดียว ห้ามแก้',
      [ID_SEQ(), SHOP(True, 'ร้านที่เกี่ยวข้อง (Null = รายการของแพลตฟอร์ม)')],
      [F('entry_group_id', 'uuid', '', '', False, 'กลุ่มรายการคู่ ผลรวม amount ในกลุ่มต้องเป็น 0'),
       F('account', 'text', 30, '', False, 'บัญชี', values=['guest_receivable', 'shop_payable', 'platform_commission', 'platform_ads', 'payment_fees', 'refunds_payable', 'cash']),
       F('booking_id', 'uuid', '', 'FK', True, 'การจองที่เกี่ยวข้อง', ref='booking.bookings'),
       F('payout_id', 'uuid', '', 'FK', True, 'รอบจ่ายเงินที่เกี่ยวข้อง', ref='pay.payouts'),
       F('amount', 'bigint', '', '', False, 'จำนวนเงิน (สตางค์) บวก = เดบิต ลบ = เครดิต', money=True, check='amount <> 0'),
       F('currency', 'char', 3, '', False, 'สกุลเงิน', default="'THB'"),
       F('description', 'text', 300, '', False, 'คำอธิบายรายการ')],
      footer='log', indexes=[('entry_group_id',), ('shop_id', 'created_at')],
      source='ยังไม่มี', status=NEW_SYSTEM,
      note='ผลรวมต่อ entry_group_id = 0 ตรวจด้วย constraint trigger (CHECK ข้ามแถวไม่ได้)')

# ---------------------------------------------------------------- msg: messaging
table('msg', 'threads', 'บทสนทนาระหว่างลูกค้ากับร้าน',
      [ID(), SHOP()],
      [F('customer_id', 'uuid', '', 'FK', False, 'ลูกค้า', ref='core.users'),
       F('booking_id', 'uuid', '', 'FK', True, 'การจองที่คุยถึง (Null = ถามก่อนจอง)', ref='booking.bookings'),
       F('last_message_at', 'timestamptz', '', '', True, 'ข้อความล่าสุดเมื่อ ใช้เรียงกล่องข้อความ'),
       F('guest_unread_count', 'integer', '', '', False, 'ข้อความที่ลูกค้ายังไม่อ่าน', default='0', nonneg=True),
       F('shop_unread_count', 'integer', '', '', False, 'ข้อความที่ร้านยังไม่อ่าน', default='0', nonneg=True),
       F('status', 'text', 8, '', False, 'สถานะ', values=['open', 'closed'], default="'open'")],
      uniques=[('shop_id', 'customer_id', 'booking_id', 'NULLS NOT DISTINCT')],
      indexes=[('shop_id', 'last_message_at'), ('customer_id', 'last_message_at')],
      source='state.threads / state.partner.guests ใน src/store.js')

table('msg', 'messages', 'ข้อความในบทสนทนา เขียนเพิ่มอย่างเดียว',
      [ID_SEQ(), SHOP(), F('thread_id', 'uuid', '', 'FK', False, 'บทสนทนา', ref='msg.threads')],
      [F('sender_type', 'text', 10, '', False, 'ผู้ส่ง', values=['guest', 'shop', 'auto_reply', 'system']),
       F('sender_user_id', 'uuid', '', 'FK', True, 'ผู้ใช้ที่ส่ง (Null = ระบบหรือตอบอัตโนมัติ)', ref='core.users'),
       F('body', 'text', 4000, '', False, 'ข้อความ')],
      footer='log', indexes=[('thread_id', 'created_at')],
      source='thread messages ใน src/store.js')

table('msg', 'quick_replies', 'คำตอบสำเร็จรูปของร้าน และคำตอบอัตโนมัติ',
      [ID(), SHOP()],
      [F('title', 'text', 100, '', False, 'ชื่อที่แสดงบนปุ่ม'),
       F('body', 'text', 1000, '', False, 'ข้อความที่ส่ง · ใส่ค่าจากข้อมูลร้านได้: {เวลาเปิด} {เวลาปิด} {มัดจำ} {ค่าส่งรถ} {แผนที่}'),
       F('is_auto_reply', 'boolean', '', '', False, 'ส่งให้ลูกค้าเองเมื่อร้านเปิดตอบอัตโนมัติและข้อความมีคำค้น (มาก่อนคำตอบจากข้อมูลร้าน ตรงหลายข้อส่งข้อบนสุด)', default='false'),
       F('keywords', 'text[]', '', '', True, 'คำค้นที่ทำให้ส่งเอง ไม่สนตัวพิมพ์เล็กใหญ่ เช่น {ส่งรถ,deliver} · 1–20 คำเมื่อ is_auto_reply'),
       F('sort_order', 'integer', '', '', False, 'ลำดับ', default='0')],
      checks=[('title', '(length(btrim(title)) >= 1)', 'หัวข้อไม่ว่าง (0064)'), ('body', '(length(btrim(body)) >= 1)', 'ข้อความไม่ว่าง (0064)'),
              ('keywords_count', '(keywords IS NULL OR cardinality(keywords) <= 20)', 'คำค้นไม่เกิน 20 คำ (0065)'),
              ('auto_has_keywords', '(NOT is_auto_reply OR cardinality(keywords) >= 1)', 'ส่งเองต้องมีคำค้น (0065)')],
      source='partner inbox ใน src/apps/partner/pages/partner-more.js · ชุดเริ่มต้นจาก shop.seed_quick_replies() (0064)', status='มีแล้ว (ใช้จริงตั้งแต่ migration 0064 · ส่งเองตามคำค้น 0065)',
      note='RLS: สมาชิกร้านจัดการของร้านตัวเอง · ลูกค้าอ่านได้เฉพาะคำตอบที่ส่งเอง (quick_replies_auto_public_read, 0065)')

# ---------------------------------------------------------------- pms: channel manager link
table('pms', 'connections', 'การเชื่อมต่อ PMS ของร้าน (ร้านละ 1 การเชื่อมต่อ) · ไม่เก็บ API key จริงในฐานข้อมูล',
      [ID(), F('shop_id', 'uuid', '', 'FK,UK', False, 'ร้าน (1 ร้าน 1 การเชื่อมต่อ)', ref='shop.shops')],
      [F('kind', 'text', 6, '', False, 'ชนิดระบบ', values=['mock', 'rest']),
       F('base_url', 'text', 300, '', False, 'API Base URL ของ PMS'),
       F('api_key_ref', 'text', 200, '', False, 'ที่อยู่ของ API key ใน secret store (OpenBao)'),
       F('webhook_secret_ref', 'text', 200, '', False, 'ที่อยู่ของ signing secret ใน secret store'),
       F('pull_interval_minutes', 'smallint', '', '', False, 'ดึงอัปเดตทุกกี่นาที (0 = ซิงก์เอง)', default='5', check='pull_interval_minutes in (0, 1, 5, 15)'),
       F('price_source', 'text', 12, '', False, 'ราคาหลักมาจากไหน', values=['pms', 'chounngang'], default="'pms'"),
       F('status', 'text', 12, '', False, 'สถานะ', values=['connected', 'error', 'disconnected'], default="'disconnected'"),
       F('event_cursor', 'text', 100, '', True, 'id ของเหตุการณ์ล่าสุดที่ดึงแล้ว (GET /events)'),
       F('last_sync_at', 'timestamptz', '', '', True, 'ซิงก์สำเร็จล่าสุด'),
       F('last_error', 'text', 500, '', True, 'ข้อผิดพลาดล่าสุด'),
       F('connected_at', 'timestamptz', '', '', True, 'เชื่อมต่อเมื่อ')],
      source='state.pms ใน src/store.js + src/api/pms.js')

table('pms', 'units', 'รถรายคันตามที่ PMS ส่งมา และการจับคู่กับรุ่นที่ขายบนเช่าง่าย',
      [ID(), SHOP(), F('connection_id', 'uuid', '', 'FK', False, 'การเชื่อมต่อ', ref='pms.connections')],
      [F('external_id', 'text', 60, '', False, 'id ใน PMS เช่น U-101'),
       F('name', 'text', 100, '', False, 'ชื่อใน PMS เช่น Honda Scoopy i #1'),
       F('model_name', 'text', 100, '', False, 'ชื่อรุ่นตาม PMS (ใช้จับคู่อัตโนมัติ)'),
       F('bike_type', 'text', 30, '', True, 'ประเภทตาม PMS'),
       F('engine_cc', 'integer', '', '', True, 'ขนาดเครื่องตาม PMS'),
       F('rate', 'bigint', '', '', True, 'ราคาต่อวันตาม PMS (สตางค์)', money=True, nonneg=True),
       F('status', 'text', 12, '', False, 'สถานะใน PMS', values=['active', 'maintenance']),
       F('mapping_mode', 'text', 8, '', False, 'auto = จับคู่จากชื่อรุ่น · manual = ร้านเลือก · ignore = ไม่ซิงก์', values=['auto', 'manual', 'ignore'], default="'auto'"),
       F('fleet_line_id', 'uuid', '', 'FK', True, 'รุ่นที่ขายบนเช่าง่าย (Null เมื่อ ignore)', ref='shop.fleet_lines')],
      checks=[('mapping', "(mapping_mode = 'ignore') = (fleet_line_id is null)", 'ถ้าไม่ ignore ต้องจับคู่กับรุ่น')],
      uniques=[('connection_id', 'external_id')],
      source='state.pms.units / mapping ใน src/store.js')

table('pms', 'unit_blocks', 'วันที่รถแต่ละคันไม่ว่างตาม PMS (ใช้คำนวณ inventory_days.units_blocked)',
      [ID_SEQ(), SHOP(), F('unit_id', 'uuid', '', 'FK', False, 'รถใน PMS', ref='pms.units'),
       F('day', 'date', '', '', False, 'วันที่ไม่ว่าง')],
      [F('source', 'text', 10, '', False, 'ที่มา', values=['pms', 'walk_in'], default="'pms'")],
      footer='log', uniques=[('unit_id', 'day')],
      source='state.pms.blocked ใน src/store.js')

table('pms', 'reservations', 'การจองที่ส่งเข้า PMS (1 reservation ต่อ 1 คัน)',
      [ID(), SHOP(), F('booking_item_id', 'uuid', '', 'FK', False, 'รายการรถในการจอง', ref='booking.booking_items')],
      [F('unit_id', 'uuid', '', 'FK', True, 'คันที่ PMS รับ (Null = ยังส่งไม่สำเร็จ)', ref='pms.units'),
       F('external_id', 'text', 60, '', True, 'เลข reservation ใน PMS'),
       F('status', 'text', 10, '', False, 'สถานะ', values=['pending', 'sent', 'cancelled', 'conflict'], default="'pending'"),
       F('attempts', 'smallint', '', '', False, 'ส่งไปแล้วกี่ครั้ง', default='0', nonneg=True),
       F('last_error', 'text', 500, '', True, 'ข้อผิดพลาดล่าสุด เช่น 409 คันนี้ไม่ว่าง'),
       F('sent_at', 'timestamptz', '', '', True, 'PMS รับเมื่อ'),
       F('cancelled_at', 'timestamptz', '', '', True, 'ยกเลิกใน PMS เมื่อ')],
      indexes=[('status', 'created_at')],
      source='booking.pmsReservations ใน src/store.js (deliver ใน src/api/pms.js)')

table('pms', 'inbound_events', 'เหตุการณ์ที่ได้จาก PMS (webhook หรือ GET /events) เก็บไว้กันประมวลผลซ้ำ',
      [ID_SEQ(), SHOP(), F('connection_id', 'uuid', '', 'FK', False, 'การเชื่อมต่อ', ref='pms.connections')],
      [F('external_event_id', 'text', 100, '', False, 'id ของเหตุการณ์ใน PMS'),
       F('event_type', 'text', 40, '', False, 'ชนิด', values=['availability.updated', 'unit.updated', 'reservation.cancelled']),
       F('payload', 'jsonb', '', '', False, 'ข้อมูลที่ได้รับทั้งก้อน'),
       F('processed_at', 'timestamptz', '', '', True, 'ประมวลผลเสร็จเมื่อ (Null = รอคิว)'),
       F('error', 'text', 500, '', True, 'ข้อผิดพลาดตอนประมวลผล')],
      footer='log', uniques=[('connection_id', 'external_event_id')],
      source='pullEvents / applyEvent ใน src/api/pms.js', status=NEW_SYSTEM)

table('pms', 'sync_logs', 'บันทึกกิจกรรมการเชื่อมต่อที่ร้านเห็นในหน้า "เชื่อมต่อ PMS"',
      [ID_SEQ(), SHOP(), F('connection_id', 'uuid', '', 'FK', False, 'การเชื่อมต่อ', ref='pms.connections')],
      [F('level', 'text', 6, '', False, 'ระดับ', values=['info', 'good', 'warn', 'bad']),
       F('message', 'text', 500, '', False, 'ข้อความ'),
       F('meta', 'jsonb', '', '', True, 'รายละเอียดเพิ่ม เช่น id ของการจอง')],
      footer='log', indexes=[('connection_id', 'created_at')],
      source='state.pms.logs ใน src/store.js')

# ---------------------------------------------------------------- ads
table('ads', 'shop_promotions', 'การตั้งค่าโปรโมตของร้าน: โปรแกรมร้านแนะนำ และโฆษณาในผลการค้นหา',
      [ID(), F('shop_id', 'uuid', '', 'FK,UK', False, 'ร้าน (1 ร้าน 1 แถว)', ref='shop.shops')],
      [F('preferred_enabled', 'boolean', '', '', False, 'สมัครโปรแกรมร้านแนะนำ', default='false'),
       F('preferred_since', 'timestamptz', '', '', True, 'เข้าโปรแกรมเมื่อ'),
       F('ads_enabled', 'boolean', '', '', False, 'เปิดโฆษณาในผลการค้นหา', default='false'),
       money('bid_per_click', 'ราคาประมูลต่อคลิก'),
       F('daily_budget', 'bigint', '', '', True, 'งบต่อวัน (สตางค์) · Null = ไม่จำกัด', money=True, nonneg=True)],
      source='state.partner.promo ใน src/store.js')

table('ads', 'ad_events', 'การแสดงและการคลิกการ์ดโฆษณา ไม่เก็บข้อมูลส่วนตัว · เมื่อข้อมูลมากค่อยแบ่ง partition รายเดือน หรือย้ายไป ClickHouse',
      [ID_SEQ(), SHOP()],
      [F('kind', 'text', 6, '', False, 'เหตุการณ์ (view = การ์ดอยู่บนจอครึ่งหนึ่งนาน 1 วินาที)', values=['view', 'click']),
       F('placement', 'text', 14, '', False, 'ตำแหน่ง', values=['search_top', 'search_inline']),
       CITY(True, 'เมืองที่ค้นหา'),
       F('session_hash', 'text', 64, '', False, 'hash ของ session ใช้นับไม่ซ้ำ (ไม่ใช่ข้อมูลส่วนตัว)'),
       F('cost', 'bigint', '', '', False, 'ค่าใช้จ่ายของเหตุการณ์นี้ (สตางค์ คิดเฉพาะคลิก)', default='0', money=True, nonneg=True)],
      footer='log', indexes=[('shop_id', 'created_at')],
      source='state.ads (adSeen) ใน src/store.js')

# ---------------------------------------------------------------- search
table('search', 'search_queries', 'การค้นหา ใช้ดูความต้องการที่ยังไม่มีรถรองรับ ไม่เก็บข้อมูลส่วนตัว · เมื่อข้อมูลมากค่อยแบ่ง partition รายเดือน',
      [ID_SEQ()],
      [CITY(True, 'จุดหมายที่ค้นหา (Null = ทุกจุดหมาย)'),
       F('pick_date', 'date', '', '', False, 'วันรับรถ'),
       F('return_date', 'date', '', '', False, 'วันคืนรถ'),
       F('rental_days', 'smallint', '', '', False, 'จำนวนวันเช่า', check='rental_days > 0'),
       F('sort', 'text', 12, '', False, 'การเรียง', values=['recommended', 'price', 'score', 'distance']),
       F('filters', 'jsonb', '', '', True, 'ตัวกรองที่ใช้'),
       F('results_count', 'integer', '', '', False, 'จำนวนร้านที่มีรถว่าง', nonneg=True),
       F('session_hash', 'text', 64, '', False, 'hash ของ session')],
      footer='log', indexes=[('city_id', 'pick_date')],
      source='store.setSearch ใน src/store.js', status=NEW_SYSTEM, rls=False)

# ---------------------------------------------------------------- sys
table('sys', 'audit_log', 'ประวัติการแก้ไขข้อมูลทุกตาราง: ใคร ทำอะไร จากไหน ค่าก่อน–หลัง (รับ updwrkstn, vrfwrkstn, pgmnam จาก template เดิม)',
      [ID_SEQ(), SHOP(True, 'ร้านที่เกี่ยวข้อง (Null = ข้อมูลกลาง)')],
      [F('actor_user_id', 'uuid', '', 'FK', True, 'ผู้ทำ (Null = ระบบ)', ref='core.users'),
       F('action', 'text', 60, '', False, 'การกระทำ เช่น booking.cancel, fleet.price_change'),
       F('entity_type', 'text', 60, '', False, 'ตาราง เช่น booking.bookings'),
       F('entity_id', 'text', 60, '', True, 'id ของแถวที่ถูกแก้'),
       F('risk', 'text', 6, '', False, 'ระดับความเสี่ยง', values=['normal', 'risky'], default="'normal'"),
       F('before', 'jsonb', '', '', True, 'ค่าก่อนแก้'),
       F('after', 'jsonb', '', '', True, 'ค่าหลังแก้'),
       F('reason', 'text', 300, '', True, 'เหตุผล (บังคับสำหรับรายการเสี่ยง)'),
       F('ip', 'inet', '', '', True, 'IP ของผู้ทำ (แทน working station)'),
       F('user_agent', 'text', 300, '', True, 'เบราว์เซอร์ / อุปกรณ์'),
       F('program_name', 'text', 60, '', True, 'หน้าจอหรือโปรแกรมที่แก้ (แทน pgmnam)')],
      footer='log', indexes=[('entity_type', 'entity_id'), ('shop_id', 'created_at')],
      checks=[('reason', "risk <> 'risky' or reason is not null", 'รายการเสี่ยงต้องมีเหตุผล')],
      source='ยังไม่มี', status=NEW_SYSTEM)

table('sys', 'outbox', 'เหตุการณ์ที่รอส่งออก (อีเมล LINE PMS) เขียนใน transaction เดียวกับข้อมูล แล้ว worker ส่งทีหลัง',
      [ID_SEQ()],
      [F('event_type', 'text', 100, '', False, 'ชนิด เช่น booking.confirmed'),
       F('aggregate_type', 'text', 60, '', False, 'ตารางต้นเรื่อง เช่น booking.bookings'),
       F('aggregate_id', 'uuid', '', '', False, 'id ของแถวต้นเรื่อง'),
       F('payload', 'jsonb', '', '', False, 'ข้อมูลที่ส่ง'),
       F('attempts', 'smallint', '', '', False, 'ส่งไปแล้วกี่ครั้ง', default='0', nonneg=True),
       F('next_attempt_at', 'timestamptz', '', '', False, 'ส่งได้ตั้งแต่เมื่อไร: ตอนเขียนคือทันที ส่งไม่สำเร็จจะเลื่อนออกไปเรื่อย ๆ', default='now()'),
       F('last_error', 'text', 1000, '', True, 'ข้อผิดพลาดของการส่งครั้งล่าสุด (Null = ยังไม่เคยพลาด หรือส่งสำเร็จแล้ว)'),
       F('published_at', 'timestamptz', '', '', True, 'ส่งสำเร็จเมื่อ (Null = รอส่ง)')],
      footer='log', indexes=[('published_at', 'next_attempt_at')],
      source='ยังไม่มี', status=NEW_SYSTEM, rls=False)

table('sys', 'schema_migrations', 'migration ที่ฐานข้อมูลนี้รันแล้ว แถวละไฟล์: deploy/migrate.sh รันเฉพาะไฟล์ที่ยังไม่มีแถว ระบบจริงจึงอัปเดตได้โดยไม่รันซ้ำ',
      [ID()],
      [F('version', 'text', '', 'UQ', False, 'เลข 4 หลักหน้าชื่อไฟล์ เช่น 0070', check="version ~ '^[0-9]{4}$'"),
       F('file_name', 'text', 120, '', True, 'ชื่อไฟล์ที่รัน (Null = ใส่ย้อนหลังตอนสร้างตารางนี้)')],
      footer='log', source='deploy/migrate.sh', status='มีแล้ว (migration 0070)', since='0070_schema_migrations', manual=True, rls=False)

SETTING_TYPES = ['number', 'integer', 'percent', 'money', 'boolean', 'text']
table('sys', 'settings', 'ค่าตั้งค่ากลางของแพลตฟอร์ม เช่น ค่าคอมมิชชัน ค่าประกัน ระยะเวลารีวิว: ทีมงาน admin แก้ในหลังบ้านได้โดยไม่ต้อง deploy · '
      'ทุกการแก้ลง sys.audit_log พร้อมเหตุผล · ห้ามเก็บความลับ (คีย์ รหัสผ่าน อยู่ใน .env) เพราะทุกคนอ่านได้',
      [ID()],
      [F('key', 'text', 60, 'UK', False, 'รหัสที่โค้ดใช้อ้าง เช่น commission.rate · เพิ่มรหัสใหม่ด้วย migration พร้อมโค้ดที่ใช้',
         check="key ~ '^[a-z][a-z0-9_]*(\\.[a-z0-9_]+)+$'"),
       F('group_code', 'text', 20, '', False, 'หมวด ใช้จัดกลุ่มในหน้าตั้งค่า', values=['commission', 'pricing', 'review', 'seo', 'legal', 'booking', 'company', 'site', 'ads', 'new_shop', 'notify', 'backoffice']),
       F('name_th', 'text', 100, '', False, 'ชื่อที่แสดงในหลังบ้าน'),
       F('description_th', 'text', 500, '', True, 'ค่านี้มีผลกับอะไร'),
       F('value_type', 'text', 10, '', False, 'ชนิดค่า ใช้ตรวจตอนแก้ · percent เก็บเป็นสัดส่วน 0–1 · money เก็บเป็นสตางค์', values=SETTING_TYPES),
       F('value', 'jsonb', '', '', False, 'ค่าที่ใช้อยู่ (ตัวเลข true/false หรือข้อความ ตาม value_type)'),
       F('default_value', 'jsonb', '', '', False, 'ค่าเริ่มต้นจาก migration ใช้กับปุ่ม "คืนค่าเริ่มต้น"'),
       F('min_value', 'numeric', '', '', True, 'ค่าต่ำสุดที่รับ (ชนิดตัวเลข) · Null = ไม่จำกัด'),
       F('max_value', 'numeric', '', '', True, 'ค่าสูงสุดที่รับ (ชนิดตัวเลข) · Null = ไม่จำกัด'),
       F('unit_th', 'text', 20, '', True, 'หน่วยที่แสดง เช่น วัน, คัน, คะแนน'),
       F('sort_order', 'integer', '', '', False, 'ลำดับในหมวด', default='0')],
      checks=[('value_kind', "jsonb_typeof(value) = (case value_type when 'boolean' then 'boolean' when 'text' then 'string' else 'number' end)"
               " and jsonb_typeof(default_value) = jsonb_typeof(value)"
               " and (case when value_type in ('integer', 'money') and jsonb_typeof(value) = 'number' and jsonb_typeof(default_value) = 'number'"
               " then (value)::numeric = trunc((value)::numeric) and (default_value)::numeric = trunc((default_value)::numeric) else true end)",
               'ค่าต้องตรงกับ value_type (integer และ money ต้องเป็นจำนวนเต็ม)'),
              ('range', "min_value is null or max_value is null or min_value <= max_value", 'ช่วงค่าต้องถูกลำดับ'),
              ('in_range', "case when jsonb_typeof(value) <> 'number' then true else (min_value is null or (value)::numeric >= min_value) and (max_value is null or (value)::numeric <= max_value) end",
               'ค่าต้องอยู่ในช่วง min_value–max_value')],
      indexes=[('group_code', 'sort_order')],
      source='src/config.js (COMMISSION, PREFERRED_*, REVIEW_DAYS, INDEX_MIN, BOOKING_RECORDS_YEARS, COMPANY, LEGAL_*, THIRD_PARTY_SPONSORS) ค่าประกันใน server/lib/pricing.js และค่าที่เคยเขียนตายในเซิร์ฟเวอร์ (0061) · ปัดราคา คืนช้ากี่นาทีนับเพิ่มวัน รถขั้นต่ำตอนสมัคร กำหนดตอบเรื่องร้องเรียน เกณฑ์ร้านยกเลิก (0066)',
      status='มีแล้ว (migration 0016)', rls=False, since='0016_settings')


# ---------------------------------------------------------------- tables made by hand-written migrations (0011–0034)
# manual=True: listed here for the data dictionary only; their SQL stays in db/migrations/<since>.sql (sql.py never writes it)
# written from the live database by a one-off introspection, then kept by hand like the rest of this file

table('catalog', 'districts', 'ย่านของจุดหมาย มีหน้าคู่มือของตัวเอง /th|en|zh/rent/<เมือง>/<slug> · ร้านในรัศมี 3 กม. จาก centre_point (src/data/guides.js DISTRICT_KM)',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()')],
      [F('city_id', 'uuid', '', 'FK', False, 'เมือง / จุดหมาย', ref='catalog.cities'),
       F('slug', 'text', '', '', False, 'ส่วนของ URL ตามชื่ออังกฤษ (nimmanhaemin) · ไม่ซ้ำกับ slug ของ catalog.places ในเมืองเดียวกัน · เปลี่ยนแล้วลิงก์เดิมเสีย'),
       F('name_th', 'text', '', '', False, 'ชื่อย่านภาษาไทย ตรงกับ shop.shops.area_name ของร้านในย่าน'),
       F('name_en', 'text', '', '', False, 'ชื่อภาษาอังกฤษ'),
       F('name_zh', 'text', 100, '', True, 'ชื่อภาษาจีน (ตัวย่อ) · Null = ใช้ชื่ออังกฤษจนกว่าผู้แปลตรวจ'),
       F('centre_point', 'geography', '', '', False, 'จุดกลางย่าน (ค่าประมาณ) ใช้วัดระยะถึงร้าน'),
       F('sort_order', 'integer', '', '', False, 'ลำดับการแสดง', default='0')],
      footer='std', checks=[('name_en', '(((length(btrim(name_en)) >= 1) AND (length(btrim(name_en)) <= 100)))', ''), ('name_th', '(((length(btrim(name_th)) >= 1) AND (length(btrim(name_th)) <= 100)))', ''), ('slug', "(((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND (length(slug) <= 60)))", '')], uniques=[('city_id', 'slug'), ('id', 'city_id')], status='มีแล้ว (migration 0020)', rls=False, since='0020_area_guides', manual=True)

table('catalog', 'choices', 'ตัวเลือกในรายการที่ร้าน ลูกค้า และทีมงานเลือกจาก (เหตุผลยกเลิก ธนาคาร ประเภทเรื่องร้องเรียน ...) · แก้ในหลังบ้าน › รายการตัวเลือก · ตารางที่เก็บรหัสตรวจด้วย trigger catalog.check_choice()',
      [ID()],
      [F('list_code', 'text', '', 'UK', False, 'รายการ: cancel_reason เหตุผลยกเลิกการจอง · close_reason เหตุผลปิดร้าน · reject_reason เหตุผลไม่อนุมัติใบสมัคร · case_kind ประเภทเรื่องร้องเรียน · case_outcome ผลสรุปเรื่องร้องเรียน · contact_channel ช่องทางติดต่อร้าน · bank ธนาคาร · handover_doc เอกสารที่ตรวจตอนส่งมอบรถ · tour_category หมวดทริป · faq_group หมวดคำถามที่พบบ่อย (0063) · sponsor_category หมวดสิทธิพิเศษ (0063)',
         values=['cancel_reason', 'close_reason', 'reject_reason', 'case_kind', 'case_outcome', 'contact_channel', 'bank', 'handover_doc', 'tour_category', 'faq_group', 'sponsor_category']),
       F('code', 'text', '', 'UK', False, 'รหัสที่ตารางอื่นเก็บ (a–z 0–9 _ ยาว 2–30) · ตั้งตอนสร้าง เปลี่ยนไม่ได้', check="code ~ '^[a-z][a-z0-9_]{1,29}$'"),
       F('name_th', 'text', '', '', False, 'ชื่อที่แสดงภาษาไทย · เหตุผลยกเลิก/ปิดร้าน/ไม่อนุมัติอยู่ในอีเมลด้วย', check='length(btrim(name_th)) between 1 and 120'),
       F('name_en', 'text', '', '', False, 'ชื่อภาษาอังกฤษ', check='length(btrim(name_en)) between 1 and 120'),
       F('name_zh', 'text', '', '', True, 'ชื่อภาษาจีน (ตัวย่อ) · Null = ใช้ชื่ออังกฤษ', check='length(btrim(name_zh)) between 1 and 120'),
       F('detail_th', 'text', '', '', True, 'คำอธิบายบรรทัดที่สอง เช่น สิ่งที่ผู้สมัครต้องแก้ หรือผลกับเงิน · Null = ไม่มี', check='length(btrim(detail_th)) between 1 and 300'),
       F('detail_en', 'text', '', '', True, 'คำอธิบายภาษาอังกฤษ', check='length(btrim(detail_en)) between 1 and 300'),
       F('audiences', 'text[]', '', '', True, 'ใช้กับใคร (cancel_reason: ฝ่ายที่ขอยกเลิก) · guest, shop, team · Null = ทุกฝ่าย', check="cardinality(audiences) between 1 and 3 and audiences <@ array['guest','shop','team']"),
       F('is_system', 'boolean', '', '', False, 'โค้ดอ่านรหัสนี้โดยตรง · ปิดใช้งานไม่ได้ แก้ได้แค่ชื่อ', default='false'),
       F('sort_order', 'integer', '', '', False, 'ลำดับในรายการ (น้อยขึ้นก่อน)', default='0', check='sort_order between 0 and 9999')],
      footer='std', checks=[('system_live', '((NOT is_system) OR (archived_at IS NULL))', 'ตัวเลือกของระบบปิดใช้งานไม่ได้')], uniques=[('list_code', 'code')],
      status='มีแล้ว (migration 0062)', rls=False, since='0062_choice_lists', manual=True)

table('content', 'faqs', 'คำถามที่พบบ่อยในหน้าช่วยเหลือ ทีมงานแก้ในหลังบ้าน › คำถามที่พบบ่อย · ร่างไม่ขึ้นเว็บ · ภาษาที่ยังไม่มีใช้ภาษาไทย (จีนใช้อังกฤษก่อน)',
      [ID()],
      [F('code', 'text', '', 'UK', False, 'รหัสคงที่ ใช้ทำลิงก์ #/help?q=<code> · ตั้งตอนสร้าง เปลี่ยนไม่ได้', check="code ~ '^[a-z][a-z0-9_]{1,39}$'"),
       F('group_code', 'text', '', '', False, 'หมวด: รหัสใน catalog.choices รายการ faq_group (trigger catalog.check_choice)'),
       F('question_th', 'text', '', '', False, 'คำถามภาษาไทย', check='length(btrim(question_th)) between 3 and 200'),
       F('question_en', 'text', '', '', True, 'คำถามภาษาอังกฤษ · Null = ใช้ภาษาไทย', check='length(btrim(question_en)) between 3 and 200'),
       F('question_zh', 'text', '', '', True, 'คำถามภาษาจีน · Null = ใช้ภาษาอังกฤษ', check='length(btrim(question_zh)) between 1 and 200'),
       F('answer_th', 'text', '', '', False, 'คำตอบ · ลิงก์ [ข้อความ](partner:join) [ข้อความ](#/trips) [ข้อความ](https://…) · {คีย์ค่าตั้งค่า} แสดงเป็นค่าปัจจุบัน', check='length(btrim(answer_th)) between 3 and 2000'),
       F('answer_en', 'text', '', '', True, 'คำตอบภาษาอังกฤษ (มีคู่กับคำถามภาษาอังกฤษ)', check='length(btrim(answer_en)) between 3 and 2000'),
       F('answer_zh', 'text', '', '', True, 'คำตอบภาษาจีน (มีคู่กับคำถามภาษาจีน)', check='length(btrim(answer_zh)) between 1 and 2000'),
       F('shows_when', 'text', '', '', True, 'แสดงเฉพาะเมื่อ · Null = แสดงเสมอ', values=['payments_on', 'payments_off']),
       F('status', 'text', '', '', False, 'สถานะ · draft ร่าง (ไม่ขึ้นเว็บ), published เผยแพร่', values=['draft', 'published'], default="'draft'"),
       F('published_at', 'timestamptz', '', '', True, 'เผยแพร่เมื่อ'),
       F('sort_order', 'integer', '', '', False, 'ลำดับในหมวด (น้อยขึ้นก่อน)', default='0', check='sort_order between 0 and 9999')],
      footer='std', checks=[('en_pair', '((question_en IS NULL) = (answer_en IS NULL))', 'คำถามและคำตอบภาษาอังกฤษมีคู่กัน'),
                            ('zh_pair', '((question_zh IS NULL) = (answer_zh IS NULL))', 'คำถามและคำตอบภาษาจีนมีคู่กัน'),
                            ('published_at', "((status <> 'published') OR (published_at IS NOT NULL))", 'เผยแพร่แล้วต้องมีเวลาเผยแพร่')],
      indexes=[('group_code', 'sort_order')],
      source='FAQ ใน src/apps/customer/pages/help.js', status='มีแล้ว (migration 0063) · ภาษาจีน 13 ข้อเริ่มต้น 0067', rls=False, since='0063_content_pages', manual=True)

table('ads', 'sponsors', 'แบรนด์ที่จ่ายเพื่อแสดงในเว็บลูกค้า (แถบผู้สนับสนุน หน้าสิทธิพิเศษ การ์ดโฆษณาในผลค้นหา) · แสดงเมื่อเปิดสวิตช์ site.sponsors อยู่ในช่วงสัญญา และไม่ได้พัก',
      [ID()],
      [F('code', 'text', '', 'UK', False, 'ส่วนของลิงก์ #/sponsors/<code> · ตั้งตอนสร้าง เปลี่ยนไม่ได้', check="code ~ '^[a-z][a-z0-9-]{1,39}$'"),
       F('name', 'text', '', '', False, 'ชื่อแบรนด์', check='length(btrim(name)) between 1 and 60'),
       F('tier', 'text', '', '', False, 'ระดับ · main ผู้สนับสนุนหลัก, gold ผู้สนับสนุน, partner พาร์ทเนอร์', values=['main', 'gold', 'partner']),
       F('category_code', 'text', '', '', False, 'หมวดในหน้าสิทธิพิเศษ: รหัสใน catalog.choices รายการ sponsor_category'),
       F('icon', 'text', '', '', False, 'ไอคอนในโลโก้ (ชื่อไอคอนของ @gecko-ui-kit/icons)', default="'sparkle'", check="icon ~ '^[a-z0-9-]{1,40}$'"),
       F('color', 'text', '', '', False, 'สีแบรนด์ #RRGGBB', check="color ~ '^#[0-9a-fA-F]{6}$'"),
       F('tagline_th', 'text', '', '', False, 'คำอธิบายสั้นใต้ชื่อ', check='length(btrim(tagline_th)) between 1 and 80'),
       F('tagline_en', 'text', '', '', True, 'คำอธิบายสั้นภาษาอังกฤษ · Null = ใช้ภาษาไทย', check='length(btrim(tagline_en)) between 1 and 80'),
       F('offer_th', 'text', '', '', False, 'ข้อเสนอในหน้าสิทธิพิเศษ', check='length(btrim(offer_th)) between 3 and 200'),
       F('offer_en', 'text', '', '', True, 'ข้อเสนอภาษาอังกฤษ', check='length(btrim(offer_en)) between 3 and 200'),
       F('promo_code', 'text', '', '', True, 'โค้ดส่วนลดที่ลูกค้าคัดลอก · Null = ไม่มีโค้ด', check="promo_code ~ '^[A-Za-z0-9_-]{2,30}$'"),
       F('cta_th', 'text', '', '', False, 'ข้อความปุ่ม', check='length(btrim(cta_th)) between 1 and 40'),
       F('cta_en', 'text', '', '', True, 'ข้อความปุ่มภาษาอังกฤษ', check='length(btrim(cta_en)) between 1 and 40'),
       F('url', 'text', '', '', True, 'ลิงก์ไปเว็บแบรนด์ (https เท่านั้น) · Null = ไม่มีลิงก์ออก', check="url ~ '^https://[^\\s]+$' and length(url) <= 500"),
       F('ad_title_th', 'text', '', '', True, 'หัวข้อการ์ดโฆษณา (มีคู่กับข้อความ)', check='length(btrim(ad_title_th)) between 3 and 80'),
       F('ad_title_en', 'text', '', '', True, 'หัวข้อการ์ดโฆษณาภาษาอังกฤษ', check='length(btrim(ad_title_en)) between 3 and 80'),
       F('ad_text_th', 'text', '', '', True, 'ข้อความการ์ดโฆษณา', check='length(btrim(ad_text_th)) between 3 and 160'),
       F('ad_text_en', 'text', '', '', True, 'ข้อความการ์ดโฆษณาภาษาอังกฤษ', check='length(btrim(ad_text_en)) between 3 and 160'),
       F('placements', 'text[]', '', '', False, 'ที่ที่การ์ดโฆษณาแสดง · feed ผลค้นหา, detail หน้าร้าน, saved หน้าที่บันทึก · ว่าง = ไม่มีการ์ดโฆษณา', default="'{}'", check="placements <@ array['feed', 'detail', 'saved']::text[]"),
       CITY(True, 'แสดงเฉพาะเมืองนี้ (Null = ทุกเมือง)'),
       F('starts_on', 'date', '', '', False, 'วันแรกของสัญญา', default='current_date'),
       F('ends_on', 'date', '', '', True, 'วันสุดท้ายของสัญญา · Null = ไม่มีวันหมด'),
       F('paused_at', 'timestamptz', '', '', True, 'พักการแสดงเมื่อ · Null = ไม่ได้พัก'),
       F('sort_order', 'integer', '', '', False, 'ลำดับในแถบและหน้าสิทธิพิเศษ (น้อยขึ้นก่อน)', default='0', check='sort_order between 0 and 9999')],
      footer='std', checks=[('period', '((ends_on IS NULL) OR (ends_on >= starts_on))', 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม'),
                            ('ad_pair', '((ad_title_th IS NULL) = (ad_text_th IS NULL))', 'หัวข้อและข้อความโฆษณามีคู่กัน'),
                            ('ad_placements', '((cardinality(placements) = 0) OR (ad_title_th IS NOT NULL))', 'ตำแหน่งโฆษณาต้องมีหัวข้อโฆษณา')],
      indexes=[('city_id',)],
      source='SPONSORS และ ADS ใน src/data/sponsors.js (แบรนด์สมมติของเดโม อยู่ใน db/seed/demo.sql)', status='มีแล้ว (migration 0063)', rls=False, since='0063_content_pages', manual=True)

table('ads', 'sponsor_events', 'การแสดงและการคลิกของผู้สนับสนุน ไม่เก็บข้อมูลส่วนตัว (session เก็บเป็น hash) · เว็บเขียนผ่านฟังก์ชัน ads.record_sponsor_event เท่านั้น (เฉพาะผู้สนับสนุนที่แสดงอยู่ นับการแสดง 1 ครั้งต่อชั่วโมง คลิก 1 ครั้งต่อวัน ต่อแท็บ) · ใช้นับสถิติในหลังบ้าน › ผู้สนับสนุน',
      [ID_SEQ()],
      [F('sponsor_id', 'uuid', '', 'FK', False, 'ผู้สนับสนุน', ref='ads.sponsors'),
       F('kind', 'text', '', '', False, 'เหตุการณ์', values=['view', 'click']),
       F('placement', 'text', '', '', False, 'ที่ที่เห็น · bar แถบบนสุด, page หน้าสิทธิพิเศษ, feed ผลค้นหา, detail หน้าร้าน, saved หน้าที่บันทึก', values=['bar', 'page', 'feed', 'detail', 'saved']),
       CITY(True, 'เมืองที่ดูอยู่'),
       F('session_hash', 'text', 64, '', False, 'hash ของ session ใช้นับไม่ซ้ำ (ไม่ใช่ข้อมูลส่วนตัว)')],
      footer='log', indexes=[('sponsor_id', 'created_at'), ('city_id',)],
      source='store.adSeen ใน src/store.js (นับในเบราว์เซอร์อย่างเดียว)', status='มีแล้ว (migration 0063)', rls=False, since='0063_content_pages', manual=True)

table('catalog', 'places', 'ที่ที่นักเดินทางมาถึง (สนามบิน ท่าเรือ สถานีขนส่ง สถานีรถไฟ) มีหน้าคู่มือ "เช่ามอเตอร์ไซค์ใกล้<สถานที่>" · ร้านเรียงตามระยะเส้นตรง',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()')],
      [F('city_id', 'uuid', '', 'FK', False, 'เมือง / จุดหมาย', ref='catalog.cities'),
       F('slug', 'text', '', '', False, 'ส่วนของ URL (a-z 0-9 และ -)'),
       F('kind', 'text', '', '', False, 'airport, pier, bus (สถานีขนส่ง), train (สถานีรถไฟ) · ใช้เลือกคำ ไอคอน และชนิด schema.org (Airport, BoatTerminal, BusStation, TrainStation)', values=['airport', 'pier', 'bus', 'train']),
       F('code', 'text', '', '', True, 'รหัสสนามบิน IATA (CNX) · Null = ไม่ใช่สนามบิน'),
       F('name_th', 'text', '', '', False, 'ชื่อภาษาไทย'),
       F('name_en', 'text', '', '', False, 'ชื่อภาษาอังกฤษ'),
       F('name_zh', 'text', 100, '', True, 'ชื่อภาษาจีน'),
       F('point', 'geography', '', '', False, 'ตำแหน่ง (ค่าประมาณ อาคารผู้โดยสารหรือท่าเรือ) ใช้วัดระยะเส้นตรงถึงร้าน'),
       F('sort_order', 'integer', '', '', False, 'ลำดับการแสดง', default='0')],
      footer='std', checks=[('code', "((code ~ '^[A-Z]{3}$'::text))", ''), ('name_en', '(((length(btrim(name_en)) >= 1) AND (length(btrim(name_en)) <= 100)))', ''), ('name_th', '(((length(btrim(name_th)) >= 1) AND (length(btrim(name_th)) <= 100)))', ''), ('slug', "(((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND (length(slug) <= 60)))", '')], uniques=[('city_id', 'slug'), ('id', 'city_id')], status='มีแล้ว (migration 0020)', rls=False, since='0020_area_guides', manual=True)

table('content', 'area_tips', 'เคล็ดลับที่ร้านเขียนเกี่ยวกับจุดหมายของตัวเอง ขึ้นในคู่มือจุดหมายพร้อมชื่อร้านและวันที่ทีมงานตรวจ · pending → published/rejected (หลังบ้าน) · withdrawn = ร้านถอนเอง',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()'),
       F('shop_id', 'uuid', '', 'FK', False, 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security', ref='shop.shops')],
      [F('city_id', 'uuid', '', 'FK', False, 'จุดหมายของร้าน (ร้านเขียนได้เฉพาะเมืองของตัวเอง: policy ด้านล่าง)', ref='catalog.cities'),
       F('district_id', 'uuid', '', '', True, 'เคล็ดลับของย่านนี้ · Null ทั้ง district_id และ place_id = ทั้งเมือง'),
       F('place_id', 'uuid', '', '', True, 'เคล็ดลับของสนามบิน ท่าเรือ หรือสถานีนี้'),
       F('section_code', 'text', '', '', False, 'หัวข้อตาม SECTIONS ใน src/data/places.js: intro, roads, documents (ใบขับขี่ หมวก ประกัน: ต้องมี source_url), fuel, seasons, tips', values=['intro', 'roads', 'documents', 'fuel', 'seasons', 'tips']),
       F('language', 'text', '', '', False, 'ภาษาที่ร้านเขียน แสดงเฉพาะในหน้าภาษานั้น', values=['th', 'en', 'zh'], default="'th'::text"),
       F('body', 'text', '', '', False, 'เนื้อความ'),
       F('source_url', 'text', '', '', True, 'ลิงก์แหล่งข้อมูล · บังคับสำหรับหัวข้อกฎหมาย (แหล่งทางการ เช่น กรมการขนส่งทางบก)'),
       F('status', 'text', '', '', False, 'สถานะ', values=['pending', 'published', 'rejected', 'withdrawn'], default="'pending'::text"),
       F('review_note', 'text', 1000, '', True, 'ข้อความจากทีมงานถึงร้าน (บังคับเมื่อไม่อนุมัติ)')],
      footer='std', opt=['verify'], checks=[('body', '(((length(btrim(body)) >= 20) AND (length(btrim(body)) <= 1000)))', ''), ('legal_source', "(((section_code <> 'documents'::text) OR (source_url IS NOT NULL)))", ''), ('rejected_note', "(((status <> 'rejected'::text) OR (review_note IS NOT NULL)))", ''), ('scope', '(((district_id IS NULL) OR (place_id IS NULL)))', ''), ('source_url', "(((source_url ~ '^https?://[^\\s]{4,}$'::text) AND (length(source_url) <= 500)))", ''), ('verified', "(((status <> ALL (ARRAY['published'::text, 'rejected'::text])) OR ((verified_by IS NOT NULL) AND (verified_at IS NOT NULL))))", '')], status='มีแล้ว (migration 0020)', rls=True, since='0020_area_guides', manual=True)

table('core', 'platform_staff', 'ทีมงานแพลตฟอร์มที่เข้าหลังบ้านได้ · support: ดูและช่วยลูกค้า ซ่อนรีวิว · admin: ทุกอย่างรวมถึงระงับร้าน · archived_at = ไม่มีสิทธิ์แล้ว',
      [F('user_id', 'uuid', '', 'PK', False, 'ผู้ใช้', ref='core.users')],
      [F('role', 'text', '', '', False, 'บทบาท', values=['support', 'admin'], default="'support'::text"),
       F('note', 'text', 200, '', True, 'หมายเหตุ')],
      footer='std', status='มีแล้ว (migration 0013)', rls=True, since='0013_back_office', manual=True)

table('shop', 'applications', 'ร้านที่สมัครเข้าร่วม · new → contacted → approved / rejected (ทีมงานเปลี่ยนในหลังบ้าน) · ส่งกลับให้แก้ได้ (needs_fix, 0058) ผู้สมัครแก้แล้วส่งใหม่ (shop.resend_application) กลับเป็น new · อนุมัติแล้วยังต้องสร้างร้านเอง',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()'),
       F('shop_id', 'uuid', '', 'FK', True, 'ร้านที่สร้างให้ตอนอนุมัติ', ref='shop.shops')],
      [F('user_id', 'uuid', '', 'FK', False, 'ผู้ใช้', ref='core.users', default='app.user_id()'),
       F('shop_name', 'text', '', '', False, 'ชื่อร้านที่ผู้สมัครกรอก'),
       F('city_id', 'uuid', '', 'FK', False, 'เมือง / จุดหมาย', ref='catalog.cities'),
       F('bike_count', 'integer', '', '', False, 'จำนวนรถโดยประมาณที่ผู้สมัครบอก'),
       F('phone', 'text', '', '', False, 'เบอร์โทร'),
       F('status', 'text', '', '', False, 'สถานะ: new ใหม่หรือส่งกลับมาหลังแก้ · contacted ติดต่อแล้ว · needs_fix ส่งกลับให้แก้ · approved อนุมัติ · rejected ไม่อนุมัติ', values=['new', 'contacted', 'needs_fix', 'approved', 'rejected'], default="'new'::text"),
       F('fix_items', 'text[]', '', '', True, 'สิ่งที่ต้องแก้ที่ส่งให้ผู้สมัคร 1–10 ข้อ (0058)', check='cardinality(fix_items) between 1 and 10', since='0058_shop_page_commission_review'),
       F('review_message', 'text', 1000, '', True, 'ข้อความถึงผู้สมัคร ส่งในอีเมลตามนี้ทุกคำ (0058) · ต่างจาก remark ที่เป็นบันทึกภายใน', since='0058_shop_page_commission_review'),
       F('reject_reasons', 'text[]', '', '', True, 'รหัสเหตุผลที่ไม่อนุมัติ 1–7 ข้อ เช่น {docs,fleet} (server/lib/application-review.js, 0058)', check='cardinality(reject_reasons) between 1 and 7', since='0058_shop_page_commission_review'),
       F('fix_due_at', 'timestamptz', '', '', True, 'ต้องแก้แล้วส่งใหม่ภายใน (14 หรือ 30 วัน) เกินแล้วใบสมัครปิดเอง (0058)', since='0058_shop_page_commission_review'),
       F('resent_at', 'timestamptz', '', '', True, 'เวลาที่ผู้สมัครแก้แล้วส่งกลับมาครั้งล่าสุด (0058)', since='0058_shop_page_commission_review')],
      footer='std', opt=['remark', 'verify'], checks=[('bike_count', '(((bike_count >= 1) AND (bike_count <= 500)))', ''), ('phone', '(((length(phone) >= 6) AND (length(phone) <= 30)))', ''), ('shop_name', '(((length(btrim(shop_name)) >= 2) AND (length(btrim(shop_name)) <= 120)))', '')], status='มีแล้ว (migration 0013)', rls=True, since='0013_back_office', manual=True)

table('shop', 'application_documents', 'เอกสารที่ร้านที่สมัครแนบในหน้าสถานะใบสมัคร (0021) · ชนิดละ 1 ไฟล์ที่ใช้อยู่ (archived_at ว่าง) · ไฟล์อยู่ใน storage ส่วนตัว ไม่มีที่อยู่สาธารณะ',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()')],
      [F('application_id', 'uuid', '', 'FK', False, 'ใบสมัครร้าน', ref='shop.applications'),
       F('kind', 'text', '', '', False, 'id = บัตรประชาชนเจ้าของร้าน (จำเป็น) · business = ทะเบียนพาณิชย์หรือหนังสือรับรองบริษัท (จำเป็น) · insurance = ตัวอย่างประกันภัยรถ (ถ้ามี)', values=['id', 'business', 'insurance']),
       F('storage_key', 'text', '', 'UK', False, 'private/applications/<application_id>/<uuid>.pdf|jpg|png (server/lib/storage.js PRIVATE_KEY) อ่านได้ด้วย storage.get() เท่านั้น'),
       F('file_name', 'text', '', '', False, 'ชื่อไฟล์เดิมจากเครื่องผู้สมัคร (ไว้แสดงเท่านั้น)'),
       F('mime', 'text', '', '', False, 'ชนิดไฟล์ (application/pdf, image/jpeg, image/png)', values=['application/pdf', 'image/jpeg', 'image/png']),
       F('byte_size', 'integer', '', '', False, 'ขนาดไฟล์ที่เก็บจริง (รูปถูกเขียนใหม่โดยไม่มีข้อมูลในไฟล์เดิม PDF เก็บตามที่ส่งมา) ไม่เกิน 10 MB'),
       F('sha256', 'text', '', '', False, 'hash ของไฟล์ที่เก็บ'),
       F('purged_at', 'timestamptz', '', '', True, 'เวลาที่ลบไฟล์ออกจาก storage แล้ว (เปิดดูไม่ได้อีก)')],
      footer='std', checks=[('byte_size', '(((byte_size >= 1) AND (byte_size <= 10485760)))', ''), ('ext', '(("right"(storage_key, 4) =\nCASE mime\n    WHEN \'application/pdf\'::text THEN \'.pdf\'::text\n    WHEN \'image/jpeg\'::text THEN \'.jpg\'::text\n    ELSE \'.png\'::text\nEND))', ''), ('file_name', '(((length(file_name) >= 1) AND (length(file_name) <= 200)))', ''), ('key', "((storage_key ~ (('^private/applications/'::text || (application_id)::text) || '/[0-9a-f-]{36}\\.(pdf|jpg|png)$'::text)))", ''), ('purged', '(((purged_at IS NULL) OR (archived_at IS NOT NULL)))', ''), ('sha256', "((sha256 ~ '^[0-9a-f]{64}$'::text))", '')], status='มีแล้ว (migration 0021)', rls=True, since='0021_application_documents', manual=True)

table('shop', 'business_profiles', 'ข้อมูลผู้ประกอบการและบัญชีรับเงินของร้าน (0053) · ร้านละ 1 แถวที่ใช้อยู่ · เจ้าของร้านกรอก ทีมงานตรวจ · แก้หลังส่งหรือหลังอนุมัติ = กลับเป็นร่าง',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()'), SHOP()],
      [F('entity_type', 'text', '', '', False, 'person = บุคคลธรรมดา (ทะเบียนพาณิชย์) · company = นิติบุคคล (บริษัท ห้างหุ้นส่วน)', values=['person', 'company'], default="'person'::text"),
       F('legal_name', 'text', 200, '', True, 'ชื่อตามทะเบียน (บุคคล: ชื่อ-นามสกุลเจ้าของ · นิติบุคคล: ชื่อบริษัทเต็ม) ใช้ในเอกสารภาษี'),
       F('tax_id', 'text', 13, '', True, 'เลขประจำตัวผู้เสียภาษี 13 หลัก (บุคคล = เลขบัตรประชาชน) · API ตรวจหลักสุดท้าย (server/lib/business.js)'),
       F('branch_code', 'text', 5, '', False, 'รหัสสาขา 5 หลัก · 00000 = สำนักงานใหญ่', default="'00000'::text"),
       F('vat_registered', 'boolean', '', '', False, 'จดทะเบียนภาษีมูลค่าเพิ่มแล้วหรือไม่ (มีผลกับใบกำกับภาษีค่าคอมมิชชัน)', default='false'),
       F('registered_address', 'text', 500, '', True, 'ที่อยู่ตามทะเบียน (อาจไม่ใช่ที่ตั้งร้าน)'),
       F('payout_method', 'text', '', '', False, 'ช่องทางหลักที่รับเงิน: promptpay (แนะนำ) หรือ bank', values=['promptpay', 'bank'], default="'promptpay'::text"),
       F('promptpay_id', 'text', 13, '', True, 'พร้อมเพย์: เบอร์มือถือ 10 หลัก หรือเลข 13 หลัก'),
       F('bank_code · รหัสใน catalog.choices รายการ bank (0062)', 'text', '', '', True, 'ธนาคาร (บังคับเมื่อเลือก bank · เป็นบัญชีสำรองเมื่อเลือก promptpay)'),
       F('bank_account_no', 'text', 15, '', True, 'เลขบัญชี ตัวเลขล้วน'),
       F('account_name', 'text', 200, '', True, 'ชื่อบัญชีที่รับเงิน ต้องตรงกับชื่อตามทะเบียน (ทีมงานตรวจกับหน้าสมุดบัญชี)'),
       F('book_key', 'text', '', 'UK', True, 'หน้าสมุดบัญชีหรือหน้าแอปที่เห็นชื่อและเลขบัญชี: private/shops/<shop_id>/<uuid>.pdf|jpg|png อ่านได้ด้วย storage.get() เท่านั้น'),
       F('book_name', 'text', 200, '', True, 'ชื่อไฟล์เดิมจากเครื่องของร้าน (ไว้แสดงเท่านั้น)'),
       F('book_mime', 'text', '', '', True, 'ชนิดไฟล์ (application/pdf, image/jpeg, image/png)', values=['application/pdf', 'image/jpeg', 'image/png']),
       F('book_size', 'integer', '', '', True, 'ขนาดไฟล์ที่เก็บจริง ไม่เกิน 10 MB (รูปถูกเขียนใหม่โดยไม่มีข้อมูลในไฟล์เดิม)'),
       F('book_sha256', 'text', '', '', True, 'hash ของไฟล์ที่เก็บ'),
       F('status', 'text', '', '', False, 'draft = ร้านกำลังกรอกหรือแก้ · submitted = รอทีมงานตรวจ · approved = ตรวจผ่าน ใช้โอนเงินได้ · rejected = ส่งกลับให้แก้ (review_note)', values=['draft', 'submitted', 'approved', 'rejected'], default="'draft'::text"),
       F('submitted_at', 'timestamptz', '', '', True, 'ร้านกด "ส่งให้ทีมตรวจ" ครั้งล่าสุดเมื่อไร'),
       F('review_note', 'text', 1000, '', True, 'เหตุผลที่ทีมงานส่งกลับ (ร้านเห็น) · ล้างเมื่อร้านส่งใหม่')],
      footer='std', opt=['verify'], checks=[('bank_pair', '(((bank_code IS NULL) = (bank_account_no IS NULL)))', ''), ('book_all', '((num_nulls(book_key, book_name, book_mime, book_size, book_sha256) = ANY (ARRAY[0, 5])))', ''), ('book_key', "((book_key ~ (('^private/shops/'::text || (shop_id)::text) || '/[0-9a-f-]{36}\\.(pdf|jpg|png)$'::text)))", ''), ('complete', "(((status = 'draft'::text) OR ((legal_name IS NOT NULL) AND (tax_id IS NOT NULL) AND (registered_address IS NOT NULL) AND (account_name IS NOT NULL) AND (book_key IS NOT NULL) AND ((payout_method <> 'promptpay'::text) OR (promptpay_id IS NOT NULL)) AND ((payout_method <> 'bank'::text) OR (bank_account_no IS NOT NULL)))))", ''), ('submitted', "(((status = 'draft'::text) OR (submitted_at IS NOT NULL)))", ''), ('verified', "(((status <> ALL (ARRAY['approved'::text, 'rejected'::text])) OR ((verified_by IS NOT NULL) AND (verified_at IS NOT NULL))))", ''), ('rejected_note', "(((status <> 'rejected'::text) OR (review_note IS NOT NULL)))", '')], status='มีแล้ว (migration 0053)', rls=True, since='0053_shop_business_profiles', manual=True)

table('shop', 'bikes', 'รถแต่ละคันของร้าน (0054) · อยู่ใต้รุ่นที่ขาย (fleet_lines) · ร้านเลือกคันจริงตอนส่งมอบ · ออกเช่าอยู่ดูจาก booking.handover_bikes ที่ยังไม่รับคืน',
      [ID(), SHOP(), F('fleet_line_id', 'uuid', '', 'FK', False, 'รุ่นของรถคันนี้ในร้าน (ราคาและจำนวนที่ขายอยู่ที่ fleet_lines)', ref='shop.fleet_lines')],
      [F('plate_no', 'text', 20, '', False, 'เลขทะเบียน เช่น 1กข 1234'),
       F('plate_province', 'text', 40, '', False, 'จังหวัดของทะเบียน เช่น เชียงใหม่'),
       F('model_year', 'smallint', '', '', True, 'ปีรถ (ค.ศ.) 1990–2100'),
       F('color', 'text', 30, '', True, 'สีรถ'),
       F('odometer_km', 'integer', '', '', False, 'เลขไมล์ที่ร้านกรอกล่าสุด (กม.) · เลขไมล์ปัจจุบัน = ค่ามากสุดของช่องนี้กับเลขไมล์ในบันทึกส่งมอบ/รับคืน', default='0', nonneg=True),
       F('insurance_expires_on', 'date', '', '', True, 'วันหมดอายุ พ.ร.บ. · หมดแล้วเลือกส่งมอบไม่ได้'),
       F('tax_expires_on', 'date', '', '', True, 'วันหมดอายุภาษีรถ (ป้ายวงกลม) · หมดแล้วเลือกส่งมอบไม่ได้'),
       F('status', 'text', '', '', False, 'ready = พร้อมให้เช่า · repair = ซ่อมหรือตรวจสภาพ เลือกส่งมอบไม่ได้', values=['ready', 'repair'], default="'ready'::text"),
       F('status_note', 'text', 200, '', True, 'รายละเอียดสถานะ เช่น เปลี่ยนยาง'),
       F('expiry_reminded_on', 'date', '', '', True, 'วันที่ส่งอีเมลเตือนร้านว่า พ.ร.บ./ภาษีใกล้หมด · เตือนอีกครั้งเมื่อมีวันหมดอายุใหม่ที่ใกล้ถึง (server/reminders.js)')],
      footer='std', opt=['remark'], uniques=[('shop_id', 'plate_no', 'plate_province')], status='มีแล้ว (migration 0054)', rls=True, since='0054_bikes_and_handovers', manual=True)

table('booking', 'booking_handovers', 'บันทึกส่งมอบและรับคืนรถ (0054) · หนึ่งครั้งต่อการจอง · รายละเอียดแต่ละคันอยู่ที่ handover_bikes · ลูกค้าได้สรุปทางอีเมลทั้งตอนส่งมอบและรับคืน',
      [ID(), SHOP(), F('booking_id', 'uuid', '', 'FK,UK', False, 'การจอง', ref='booking.bookings')],
      [F('docs_checked', 'text[]', '', '', False, 'เอกสารตัวจริงที่ร้านตรวจ 1–5 อย่าง: id_card บัตรประชาชน · passport พาสปอร์ต · licence_th ใบขับขี่ไทย · licence_intl ใบขับขี่สากล (IDP) · licence_home ใบขับขี่ประเทศของลูกค้า · รหัสใน catalog.choices รายการ handover_doc (0062)'),
       F('deposit_method', 'text', '', '', False, 'วิธีเก็บมัดจำ: cash เงินสด · transfer โอน · passport ยึดพาสปอร์ต (ไม่แนะนำ) · none ไม่เก็บ', values=['cash', 'transfer', 'passport', 'none']),
       F('deposit_amount', 'bigint', '', '', False, 'มัดจำที่เก็บจริง (สตางค์) · ปกติเท่ากับ bookings.deposit_amount · 0 เมื่อยึดพาสปอร์ตหรือไม่เก็บ', default='0', money=True, nonneg=True),
       F('out_at', 'timestamptz', '', '', False, 'ส่งมอบเมื่อ (เวลาเดียวกับ bookings.picked_up_at)', default='now()'),
       F('out_by', 'uuid', '', 'FK', True, 'คนในร้านที่ส่งมอบ', ref='core.users', default='app.user_id()'),
       F('in_at', 'timestamptz', '', '', True, 'รับคืนเมื่อ (เวลาเดียวกับ bookings.returned_at) · Null = ยังไม่รับคืน'),
       F('in_by', 'uuid', '', 'FK', True, 'คนในร้านที่รับคืน', ref='core.users'),
       F('fuel_charge', 'bigint', '', '', True, 'ค่าน้ำมันที่ขาด (สตางค์)', money=True, nonneg=True),
       F('late_charge', 'bigint', '', '', True, 'ค่าคืนช้า (สตางค์)', money=True, nonneg=True),
       F('damage_charge', 'bigint', '', '', True, 'ค่าความเสียหาย (สตางค์) · รายละเอียดอยู่ที่ handover_bikes.in_damage', money=True, nonneg=True),
       F('deposit_returned', 'bigint', '', '', True, 'มัดจำที่คืนให้ลูกค้า (สตางค์) · ไม่เกินมัดจำที่เก็บ · ค่าใช้จ่ายที่เกินมัดจำ ร้านเก็บเพิ่มเอง', money=True, nonneg=True),
       F('return_note', 'text', 500, '', True, 'หมายเหตุตอนรับคืน (ลูกค้าเห็นในอีเมลสรุป)')],
      footer='std', checks=[('deposit_back', '((deposit_returned <= deposit_amount))', ''), ('in_after_out', '((in_at >= out_at))', ''),
                            ('returned', '((((in_at IS NULL) AND (in_by IS NULL) AND (fuel_charge IS NULL) AND (late_charge IS NULL) AND (damage_charge IS NULL) AND (deposit_returned IS NULL) AND (return_note IS NULL)) OR ((in_at IS NOT NULL) AND (fuel_charge IS NOT NULL) AND (late_charge IS NOT NULL) AND (damage_charge IS NOT NULL) AND (deposit_returned IS NOT NULL))))', '')],
      status='มีแล้ว (migration 0054)', rls=True, since='0054_bikes_and_handovers', manual=True)

table('booking', 'handover_bikes', 'รถแต่ละคันในการส่งมอบ (0054) · ตอนส่ง: คันไหน เลขไมล์ น้ำมัน รอยเดิม · ตอนรับคืน: เลขไมล์ น้ำมัน ความเสียหาย',
      [ID(), SHOP(), F('handover_id', 'uuid', '', 'FK', False, 'การส่งมอบ', ref='booking.booking_handovers')],
      [F('slot', 'smallint', '', '', False, 'คันที่เท่าไรของการจอง (0 = คันแรก) ใช้ผูกรูปที่อัปโหลดก่อนกดบันทึก (handover_photos.slot)'),
       F('bike_id', 'uuid', '', 'FK', True, 'รถคันที่ให้ · Null = ร้านยังไม่ได้ลงทะเบียนรถรายคัน · คันหนึ่งออกเช่าได้ครั้งละการจองเดียว', ref='shop.bikes'),
       F('plate', 'text', 70, '', True, 'ทะเบียนและจังหวัด ณ ตอนส่งมอบ (เก็บไว้แม้แก้รถทีหลัง)'),
       F('out_odometer_km', 'integer', '', '', False, 'เลขไมล์ตอนส่งมอบ (กม.)', nonneg=True),
       F('out_fuel', 'smallint', '', '', False, 'น้ำมันตอนส่งมอบ 0–4 (หมด 1/4 1/2 3/4 เต็ม)'),
       F('out_marks', 'text', 300, '', True, 'รอยเดิมที่เห็นตอนส่งมอบ (ไม่บังคับ)'),
       F('in_odometer_km', 'integer', '', '', True, 'เลขไมล์ตอนรับคืน · Null = ยังไม่รับคืน (รถคันนี้ออกเช่าอยู่)', nonneg=True),
       F('in_fuel', 'smallint', '', '', True, 'น้ำมันตอนรับคืน 0–4'),
       F('in_damage', 'text', 300, '', True, 'ความเสียหายที่พบตอนรับคืน · Null = ไม่มี')],
      footer='std', uniques=[('handover_id', 'slot')],
      checks=[('damage_on_return', '(((in_damage IS NULL) OR (in_fuel IS NOT NULL)))', ''), ('in_pair', '(((in_odometer_km IS NULL) = (in_fuel IS NULL)))', ''),
              ('odometer_forward', '((in_odometer_km >= out_odometer_km))', ''), ('plate_of_bike', '(((bike_id IS NULL) OR (plate IS NOT NULL)))', '')],
      status='มีแล้ว (migration 0054)', rls=True, since='0054_bikes_and_handovers', manual=True)

table('booking', 'handover_photos', 'รูปสภาพรถตอนส่งมอบ (บังคับ 4 ด้านต่อคัน) และตอนรับคืน (ไม่บังคับ) (0054) · อัปโหลดก่อนกดบันทึก ผูกด้วย (การจอง ขั้น คันที่ ด้าน) · ถ่ายใหม่ = แถวเดิมถูกเก็บถาวร ไฟล์เดิมถูกลบ',
      [ID(), SHOP(), F('booking_id', 'uuid', '', 'FK', False, 'การจอง', ref='booking.bookings')],
      [F('stage', 'text', '', '', False, 'out = ตอนส่งมอบ · in = ตอนรับคืน', values=['out', 'in']),
       F('slot', 'smallint', '', '', False, 'คันที่เท่าไรของการจอง ตรงกับ handover_bikes.slot'),
       F('side', 'text', '', '', False, 'ด้านของรถ: front หน้า · back หลัง · left ซ้าย · right ขวา', values=['front', 'back', 'left', 'right']),
       F('file_key', 'text', '', 'UK', False, 'private/handovers/<shop_id>/<uuid>.jpg|png อ่านได้ด้วย storage.get() เท่านั้น'),
       F('file_mime', 'text', '', '', False, 'ชนิดไฟล์ (image/jpeg, image/png)', values=['image/jpeg', 'image/png']),
       F('file_size', 'integer', '', '', False, 'ขนาดไฟล์ที่เก็บจริง ไม่เกิน 10 MB (รูปถูกเขียนใหม่โดยไม่มีข้อมูลในไฟล์เดิม)'),
       F('file_sha256', 'text', '', '', False, 'hash ของไฟล์ที่เก็บ')],
      footer='std', checks=[('key', "((file_key ~ (('^private/handovers/'::text || (shop_id)::text) || '/[0-9a-f-]{36}\\.(jpg|png)$'::text)))", '')],
      status='มีแล้ว (migration 0054)', rls=True, since='0054_bikes_and_handovers', manual=True)

table('core', 'customer_blocks', 'การบล็อกลูกค้าแต่ละครั้ง (0055) · บล็อกอยู่ = จองใหม่ไม่ได้ทั้งเว็บ (POST /api/bookings ตอบ customer_blocked) การจองเดิมยังอยู่ · ปลดแล้วแถวยังอยู่เป็นประวัติ · ทีมงานบล็อกและปลดที่หน้า ลูกค้า ในหลังบ้าน',
      [ID(), F('user_id', 'uuid', '', 'FK', False, 'บัญชีลูกค้าที่ถูกบล็อก · บล็อกที่ยังไม่ปลดมีได้ครั้งละหนึ่งแถวต่อคน', ref='core.users')],
      [F('reason', 'text', 300, '', False, 'เหตุผลที่บล็อก 5–300 ตัวอักษร (ทีมงานเห็น ลูกค้าไม่เห็น) เช่น ไม่มารับรถ 3 ครั้งใน 60 วัน'),
       F('blocked_by', 'uuid', '', 'FK', True, 'ทีมงานที่บล็อก', ref='core.users', default='app.user_id()'),
       F('blocked_at', 'timestamptz', '', '', False, 'บล็อกเมื่อ', default='now()'),
       F('lifted_at', 'timestamptz', '', '', True, 'ปลดบล็อกเมื่อ · Null = ยังบล็อกอยู่'),
       F('lifted_by', 'uuid', '', 'FK', True, 'ทีมงานที่ปลดบล็อก', ref='core.users'),
       F('lift_reason', 'text', 300, '', True, 'เหตุผลที่ปลดบล็อก 5–300 ตัวอักษร')],
      footer='std', checks=[('lifted', '((((lifted_at IS NULL) = (lift_reason IS NULL)) AND ((lifted_at IS NULL) OR (lifted_at >= blocked_at))))', '')],
      status='มีแล้ว (migration 0055)', rls=True, since='0055_customers_and_complaints', manual=True)

table('core', 'customer_notes', 'บันทึกของทีมงานเกี่ยวกับลูกค้า (0055) · ลูกค้าและร้านไม่เห็น · เขียนที่หน้า ลูกค้า ในหลังบ้าน',
      [ID(), F('user_id', 'uuid', '', 'FK', False, 'ลูกค้าที่บันทึกถึง', ref='core.users')],
      [F('body', 'text', 1000, '', False, 'ข้อความ เช่น โทรคุยแล้ว ลูกค้าแจ้งว่าเที่ยวบินเลื่อน')],
      footer='std', status='มีแล้ว (migration 0055)', rls=True, since='0055_customers_and_complaints', manual=True)

table('booking', 'staff_notes', 'บันทึกของทีมงานในการจอง (0057) · ลูกค้าและร้านไม่เห็น · ทุกครั้งที่ทีมงานเปิดดูแชตก็บันทึกที่นี่พร้อมเหตุผล · เขียนที่หน้า การจอง ในหลังบ้าน',
      [ID(), F('booking_id', 'uuid', '', 'FK', False, 'การจองที่บันทึกถึง', ref='booking.bookings')],
      [F('kind', 'text', '', '', False, 'note บันทึกทีมงาน · chat_view เปิดดูแชต (body = เหตุผล)', values=['note', 'chat_view']),
       F('body', 'text', 1000, '', False, 'ข้อความหรือเหตุผลที่เปิดดูแชต 1–1000 ตัวอักษร')],
      footer='std', status='มีแล้ว (migration 0057)', rls=True, since='0057_admin_booking_actions', manual=True)

table('shop', 'contact_notes', 'บันทึกการติดต่อของทีมงานกับร้าน (0058) · ร้านไม่เห็น · เขียนที่หน้าร้านในหลังบ้าน (การ์ดด้านซ้าย และแท็บ บันทึก)',
      [ID(), F('shop_id', 'uuid', '', 'FK', False, 'ร้านที่ติดต่อ', ref='shop.shops')],
      [F('channel · รหัสใน catalog.choices รายการ contact_channel (0062)', 'text', '', '', False, 'ช่องทาง: call โทร · line LINE · email อีเมล · visit เข้าพบ · note บันทึกเฉยๆ', default="'note'::text"),
       F('body', 'text', 1000, '', False, 'คุยเรื่องอะไร ตกลงอะไรไว้ 1–1000 ตัวอักษร')],
      footer='std', status='มีแล้ว (migration 0058)', rls=True, since='0058_shop_page_commission_review', manual=True)

table('shop', 'notify_prefs', 'การแจ้งเตือนที่แต่ละคนในทีมร้านเลือก (0060) · หนึ่งแถวต่อคน ต่อร้าน ต่อเรื่อง · ไม่มีแถว = ค่าเริ่มต้น: กระดิ่งทุกเรื่อง อีเมลเฉพาะเจ้าของและผู้จัดการ (ยกเว้นข้อความ รีวิว คำถาม) · จองซ้อนและเรื่องจากทีมงานปิดไม่ได้ (shop.notify_wants) · แต่ละคนแก้ของตัวเองที่หน้า การแจ้งเตือน ในเว็บร้าน',
      [ID(), F('shop_id', 'uuid', '', 'FK', False, 'ร้าน', ref='shop.shops'), F('user_id', 'uuid', '', 'FK', False, 'คนในทีมร้านเจ้าของการตั้งค่า', ref='core.users')],
      [F('event', 'text', '', '', False, 'เรื่อง: booking_new การจองใหม่ · booking_cancelled ยกเลิก · booking_dates เปลี่ยนวัน · booking_addons เพิ่มส่วนเสริม · overbooking จองซ้อน · tour_booked จองทริป · tour_cancelled ยกเลิกทริป · message ข้อความ · review รีวิว · question คำถาม · bike_papers ภาษีหรือ พ.ร.บ. ใกล้หมด · change_result ผลตรวจการแก้ข้อมูลร้าน · team_notice เรื่องจากทีมงาน',
         values=['booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'overbooking', 'tour_booked', 'tour_cancelled', 'message', 'review', 'question', 'bike_papers', 'change_result', 'team_notice']),
       F('email', 'boolean', '', '', False, 'ส่งอีเมลเรื่องนี้ถึงคนนี้'),
       F('bell', 'boolean', '', '', False, 'แจ้งในกระดิ่งของเว็บร้าน')],
      footer='std', uniques=[('shop_id', 'user_id', 'event')], status='มีแล้ว (migration 0060)', rls=True, since='0060_shop_services_notify', manual=True)

table('shop', 'commission_deals', 'โปรค่าคอมชั่วคราวของร้าน (0058) · ใช้แทนอัตราปกติ (shops.commission_rate) กับการจองที่สร้างระหว่าง starts_on–ends_on (เวลาไทย) แล้วกลับเป็นอัตราปกติเอง · shop.commission_now(shop) ให้อัตราที่ใช้ตอนจอง · ช่วงของร้านเดียวกันไม่ทับกัน (ตรวจที่ API) · ยกเลิกก่อนเริ่ม = archived_at · ยกเลิกระหว่างโปร = ends_on เป็นเมื่อวาน',
      [ID(), F('shop_id', 'uuid', '', 'FK', False, 'ร้านที่ได้โปร', ref='shop.shops')],
      [F('rate', 'numeric', '5,4', '', False, 'อัตราค่าคอมช่วงโปร 0.1000 = 10%', check='rate between 0 and 1'),
       F('starts_on', 'date', '', '', False, 'วันแรกที่ใช้อัตราโปร (เวลาไทย)'),
       F('ends_on', 'date', '', '', False, 'วันสุดท้ายที่ใช้อัตราโปร วันถัดไปกลับเป็นอัตราปกติ', check='ends_on >= starts_on'),
       F('reason', 'text', 300, '', False, 'เหตุผล 5–300 ตัวอักษร ส่งให้ร้านในอีเมลด้วย')],
      footer='std', status='มีแล้ว (migration 0058)', rls=True, since='0058_shop_page_commission_review', manual=True)

table('booking', 'complaints', 'เรื่องร้องเรียน (0055) · หนึ่งเรื่องผูกกับการจองหนึ่งรายการ · ลูกค้าหรือร้านแจ้ง ทีมงานเปิดเรื่องแทน รับเรื่อง ขอข้อมูล ตัดสิน ปิดพร้อมผล · หลักฐาน = บันทึกส่งมอบ/รับคืน (0054) · ผลบันทึกอย่างเดียว เงินคืนทำที่หน้า คืนเงินและโอนให้ร้าน',
      [ID(), F('ref_no', 'text', 12, 'UK', False, 'เลขเรื่องที่คนอ่าน เช่น C-1042 (sequence booking.complaint_no)', default="('C-' || nextval('booking.complaint_no'))"),
       F('booking_id', 'uuid', '', 'FK', False, 'การจองที่ร้องเรียน', ref='booking.bookings'), SHOP(desc='ร้านของการจอง (ซ้ำกับ bookings.shop_id ไว้กรอง)'),
       F('customer_id', 'uuid', '', 'FK', False, 'ลูกค้าของการจอง (ซ้ำกับ bookings.customer_id ไว้กรอง)', ref='core.users')],
      [F('raised_by', 'text', '', '', False, 'ใครแจ้ง: customer ลูกค้า · shop ร้าน', values=['customer', 'shop']),
       F('kind · รหัสใน catalog.choices รายการ case_kind (0062)', 'text', '', '', False, 'เรื่อง: deposit มัดจำ · damage ความเสียหาย · no_bike ร้านไม่มีรถ · extra_charge ค่าใช้จ่ายเพิ่ม · service บริการ · refund การคืนเงิน · other อื่นๆ',
         values=['deposit', 'damage', 'no_bike', 'extra_charge', 'service', 'refund', 'other']),
       F('title', 'text', 120, '', False, 'หัวเรื่องสั้นๆ 3–120 ตัวอักษร'),
       F('detail', 'text', 2000, '', False, 'สิ่งที่ผู้แจ้งเล่า 5–2000 ตัวอักษร'),
       F('amount', 'bigint', '', '', True, 'ยอดที่โต้แย้ง (สตางค์) · Null = ไม่เกี่ยวกับเงิน', money=True, nonneg=True),
       F('status', 'text', '', '', False, 'new เปิดใหม่ · in_review กำลังดู · waiting_shop รอร้านตอบ · waiting_customer รอลูกค้าตอบ · closed ปิดแล้ว',
         values=['new', 'in_review', 'waiting_shop', 'waiting_customer', 'closed'], default="'new'"),
       F('assignee_id', 'uuid', '', 'FK', True, 'ทีมงานที่รับผิดชอบ · Null = ยังไม่มีคนรับ', ref='core.users'),
       F('due_at', 'timestamptz', '', '', False, 'ต้องตอบหรือปิดภายใน (เริ่มต้น 2 วันหลังเปิด)', default="(now() + '2 days'::interval)"),
       F('outcome', 'text', '', '', True, 'ผล: shop_right ร้านถูก · partial_refund คืนบางส่วน · full_refund คืนเต็ม · customer_pays ลูกค้าจ่ายร้าน · withdrawn ถอนเรื่อง',
         values=['shop_right', 'partial_refund', 'full_refund', 'customer_pays', 'withdrawn']),
       F('outcome_amount', 'bigint', '', '', True, 'ยอดตามผล (สตางค์) · มีเมื่อคืนเงินหรือลูกค้าต้องจ่าย', money=True, nonneg=True),
       F('outcome_note', 'text', 500, '', True, 'เหตุผลของผล (ส่งถึงลูกค้าและร้านในอีเมลปิดเรื่อง)'),
       F('closed_at', 'timestamptz', '', '', True, 'ปิดเรื่องเมื่อ'),
       F('closed_by', 'uuid', '', 'FK', True, 'ทีมงานที่ปิดเรื่อง', ref='core.users')],
      footer='std', checks=[('closed', "((((status = 'closed') = (closed_at IS NOT NULL)) AND ((status <> 'closed') OR ((outcome IS NOT NULL) AND (outcome_note IS NOT NULL)))))", ''),
                            ('outcome_amount', "(((outcome IN ('partial_refund', 'full_refund', 'customer_pays')) = (outcome_amount IS NOT NULL)) OR (outcome IS NULL))", '')],
      status='มีแล้ว (migration 0055)', rls=True, since='0055_customers_and_complaints', manual=True)

table('booking', 'complaint_events', 'ความเคลื่อนไหวของเรื่องร้องเรียน (0055) · บันทึกภายใน ข้อความถึงลูกค้าหรือร้าน (ส่งอีเมล email.complaint_update) การเปลี่ยนสถานะ ผู้รับผิดชอบ และผล',
      [ID(), F('complaint_id', 'uuid', '', 'FK', False, 'เรื่องร้องเรียน', ref='booking.complaints')],
      [F('kind', 'text', '', '', False, 'opened เปิดเรื่อง · note บันทึกภายใน · message ข้อความถึงลูกค้าหรือร้าน · status เปลี่ยนสถานะ · assign เปลี่ยนผู้รับผิดชอบ · closed ปิดพร้อมผล · reopened เปิดใหม่',
         values=['opened', 'note', 'message', 'status', 'assign', 'closed', 'reopened']),
       F('audience', 'text', '', '', False, 'ใครเห็น: team ทีมงานเท่านั้น · customer ส่งถึงลูกค้า · shop ส่งถึงร้าน', values=['team', 'customer', 'shop'], default="'team'"),
       F('body', 'text', 2000, '', True, 'ข้อความ (บันทึกหรือข้อความที่ส่ง)'),
       F('before', 'jsonb', '', '', True, 'ค่าก่อนเปลี่ยน เช่น {"status":"new"}'),
       F('after', 'jsonb', '', '', True, 'ค่าหลังเปลี่ยน เช่น {"status":"in_review"}')],
      footer='std', checks=[('message', "(((kind <> 'message') OR ((audience <> 'team') AND (body IS NOT NULL))))", '')],
      status='มีแล้ว (migration 0055)', rls=True, since='0055_customers_and_complaints', manual=True)

table('shop', 'opening_hours', 'เวลาเปิดปิดของร้านแต่ละวันในสัปดาห์ (0056) · ไม่มีแถว = เปิดทุกวันตาม shops.open_time/close_time · ลูกค้ารับหรือคืนรถได้เฉพาะในเวลาเปิด วันที่ปิดรับหรือคืนไม่ได้ แต่เช่าคร่อมได้ · แก้ที่หน้า ข้อมูลร้าน › เวลาเปิดปิดรายวัน',
      [ID(), SHOP()],
      [F('weekday', 'smallint', '', '', False, 'วันในสัปดาห์แบบ ISO: 1 จันทร์ … 7 อาทิตย์', check='weekday between 1 and 7'),
       F('is_open', 'boolean', '', '', False, 'เปิดวันนี้ไหม', default='true'),
       F('open_time', 'time', '', '', True, 'เวลาเปิด (เวลาไทย) · Null เมื่อปิด'),
       F('close_time', 'time', '', '', True, 'เวลาปิด (เวลาไทย) ต้องหลังเวลาเปิด · Null เมื่อปิด')],
      footer='std', uniques=[('shop_id', 'weekday')],
      checks=[('times', '(CASE WHEN is_open THEN ((open_time IS NOT NULL) AND (close_time IS NOT NULL) AND (close_time > open_time)) ELSE ((open_time IS NULL) AND (close_time IS NULL)) END)', '')],
      status='มีแล้ว (migration 0056)', rls=True, since='0056_shop_hours_and_addons', manual=True)

table('shop', 'closures', 'วันหยุดพิเศษของร้าน (0056) เช่น หยุดปีใหม่ สงกรานต์ · ช่วงวันที่ปิดทั้งวัน ลูกค้าเห็นเหตุผล · ปิดวันที่มีการจองอยู่ไม่ยกเลิกการจอง ร้านเห็นรายการให้ติดต่อลูกค้า · ลบ = archived_at',
      [ID(), SHOP()],
      [F('starts_on', 'date', '', '', False, 'วันแรกที่ปิด'),
       F('ends_on', 'date', '', '', False, 'วันสุดท้ายที่ปิด (รวมวันนั้น) · ไม่เกิน 60 วันหลังวันแรก'),
       F('reason', 'text', 120, '', False, 'เหตุผลที่ลูกค้าเห็น 2–120 ตัวอักษร เช่น หยุดปีใหม่')],
      footer='std', indexes=[('shop_id', 'ends_on')],
      checks=[('span', '((ends_on >= starts_on) AND ((ends_on - starts_on) <= 60))', '')],
      status='มีแล้ว (migration 0056)', rls=True, since='0056_shop_hours_and_addons', manual=True)

table('shop', 'change_requests', 'ร้านที่เปิดแล้วขอแก้ชื่อ ย่าน ที่อยู่ หรือตำแหน่ง · changes = ค่าใหม่ {nameTh, nameEn, areaName, address, lat, lng} · ทีมงานอนุมัติในหลังบ้าน',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()'),
       F('shop_id', 'uuid', '', 'FK', False, 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security', ref='shop.shops')],
      [F('changes', 'jsonb', '', '', False, 'ค่าที่ขอเปลี่ยน (ชื่อฟิลด์ → ค่าใหม่)'),
       F('status', 'text', '', '', False, 'สถานะ', values=['pending', 'approved', 'rejected', 'withdrawn'], default="'pending'::text")],
      footer='std', opt=['remark', 'verify'], checks=[('changes', "(((jsonb_typeof(changes) = 'object'::text) AND (changes <> '{}'::jsonb) AND (length((changes)::text) <= 4000)))", '')], status='มีแล้ว (migration 0015)', rls=True, since='0015_shop_photos_and_changes', manual=True)

table('shop', 'questions', 'คำถามจากนักเดินทางถึงร้าน และคำตอบของร้าน (แสดงในหน้าร้านเมื่อร้านตอบแล้ว)',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()'),
       F('shop_id', 'uuid', '', 'FK', False, 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security', ref='shop.shops')],
      [F('customer_id', 'uuid', '', 'FK', False, 'ลูกค้าเจ้าของการจอง', ref='core.users'),
       F('body', 'text', '', '', False, 'คำถาม 5–500 ตัวอักษร · ลูกค้าเขียน แก้ไม่ได้หลังส่ง'),
       F('language', 'text', '', '', False, 'ภาษา (th, en, zh)', values=['th', 'en', 'zh'], default="'th'::text"),
       F('status', 'text', '', '', False, 'open = รอร้านตอบ · answered = ตอบแล้ว แสดงต่อสาธารณะ · hidden = ร้านซ่อน (ไม่เกี่ยวกับร้าน ซ้ำ หรือไม่เหมาะสม) · Default: open', values=['open', 'answered', 'hidden'], default="'open'::text"),
       F('answer', 'text', 1000, '', True, 'คำตอบของร้าน ไม่เกิน 1000 ตัวอักษร · ตั้งผ่าน shop.answer_question() เท่านั้น'),
       F('answered_at', 'timestamptz', '', '', True, 'ร้านตอบเมื่อ'),
       F('answered_by', 'uuid', '', 'FK', True, 'คนในร้านที่ตอบ', ref='core.users')],
      footer='std', checks=[('answered', "((((status = 'answered'::text) = (answer IS NOT NULL)) OR (status = 'hidden'::text)))", ''), ('body_len', '(((length(body) >= 5) AND (length(body) <= 500)))', '')], status='มีแล้ว (migration 0011)', rls=True, since='0011_shop_questions', manual=True)

table('shop', 'shop_invites', 'คำเชิญเข้าร่วมทีมของร้าน ผูกกับอีเมล ผู้รับกดรับเองหลังเข้าสู่ระบบด้วยอีเมลนั้น',
      [F('id', 'uuid', '', 'PK', False, 'Primary key · Default: uuidv7()', default='uuidv7()'),
       F('shop_id', 'uuid', '', 'FK', False, 'ร้านที่เชิญ ใช้กับ Row Level Security → shop.shops.id', ref='shop.shops')],
      [F('email', 'citext', '', '', False, 'อีเมลของผู้ได้รับเชิญ (ไม่สนตัวพิมพ์)'),
       F('role', 'text', '', '', False, 'บทบาทเมื่อรับคำเชิญ · ค่า: manager, staff (เจ้าของเชิญไม่ได้)', values=['manager', 'staff']),
       F('expires_at', 'timestamptz', '', '', False, 'หมดอายุเมื่อ ส่งอีกครั้งแล้วต่ออายุ · Default: now() + 7 วัน', default="(now() + '7 days'::interval)"),
       F('sent_at', 'timestamptz', '', '', False, 'ส่งอีเมลเชิญล่าสุดเมื่อ ใช้กันส่งถี่ · Default: now()', default='now()'),
       F('accepted_at', 'timestamptz', '', '', True, 'รับคำเชิญเมื่อ · Null = ยังไม่รับ'),
       F('accepted_by', 'uuid', '', 'FK', True, 'ผู้ใช้ที่รับคำเชิญ → core.users.id', ref='core.users')],
      footer='std', checks=[('email', "((email ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'::citext))", '')], status='มีแล้ว (migration 0030)', rls=True, since='0030_shop_team', manual=True)

table('sys', 'rate_counters', 'ตัวนับจำกัดความถี่ (ค้นหาการจองด้วย PIN) ต่อ key ต่อช่วงเวลา ใช้ร่วมกันทุกเครื่อง API',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()')],
      [F('key', 'text', 200, '', False, 'สิ่งที่นับ (hash ของเลขการจองหรือ IP ไม่เก็บค่าจริง)'),
       F('bucket_start', 'timestamptz', '', '', False, 'ต้นช่วงเวลาที่นับ'),
       F('hits', 'integer', '', '', False, 'จำนวนครั้งในช่วงนี้', default='0', nonneg=True),
       F('expires_at', 'timestamptz', '', '', False, 'หมดอายุเมื่อ'),
       F('created_at', 'timestamptz', '', '', False, 'วันเวลาที่สร้าง', default='now()')],
      footer='own', uniques=[('key', 'bucket_start')], status='มีแล้ว (migration 0034)', rls=False, since='0034_rate_counters', manual=True)

table('tour', 'trips', 'ทริปและกิจกรรมที่ร้านขาย ขึ้นในคู่มือจุดหมาย หน้าร้าน และหน้าจองรถเมื่อทีมงานผ่าน · ลูกค้าจ่ายที่ผู้จัดวันเดินทาง',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()'),
       F('shop_id', 'uuid', '', 'FK', False, 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security', ref='shop.shops')],
      [F('city_id', 'uuid', '', 'FK', False, 'เมือง / จุดหมาย', ref='catalog.cities'),
       F('slug', 'text', '', '', False, 'ส่วนของลิงก์ทริป (#/tours/<slug>) ตามชื่ออังกฤษ ไม่ซ้ำในจุดหมายเดียวกัน'),
       F('category · รหัสใน catalog.choices รายการ tour_category (0062)', 'text', '', '', False, 'snorkel ดำน้ำตื้น, dive ดำน้ำลึก, island เที่ยวเกาะ/เรือ, fishing ตกปลา ตกหมึก, land เที่ยวบนบก จุดชมวิว (TOUR_CATEGORIES ใน src/data/tours.js)'),
       F('title_th', 'text', '', '', False, 'ชื่อภาษาไทย'),
       F('title_en', 'text', '', '', True, 'ชื่อภาษาอังกฤษ'),
       F('summary_th', 'text', 600, '', True, 'สรุปสั้น (ไทย)'),
       F('summary_en', 'text', 600, '', True, 'สรุปสั้น (อังกฤษ)'),
       F('itinerary', 'jsonb', '', '', False, 'กำหนดการ [{ "time": "09:00", "th": "...", "en": "..." }] ไม่เกิน 15 ข้อ', default="'[]'::jsonb"),
       F('includes_th', 'text', 500, '', True, 'สิ่งที่รวมในราคา (ไทย)'),
       F('includes_en', 'text', 500, '', True, 'สิ่งที่รวมในราคา (อังกฤษ)'),
       F('excludes_th', 'text', 500, '', True, 'สิ่งที่ไม่รวม (ไทย)'),
       F('excludes_en', 'text', 500, '', True, 'สิ่งที่ไม่รวม (อังกฤษ)'),
       F('pricing', 'text', '', '', False, 'person: ราคาต่อคน (ผู้ใหญ่ เด็ก) · group: เหมาทั้งกลุ่ม/ลำ ราคา adult_price ต่อกลุ่ม ไม่เกิน group_max คน', values=['person', 'group'], default="'person'::text"),
       F('adult_price', 'bigint', '', '', False, 'ราคาต่อผู้ใหญ่ หรือต่อกลุ่มเมื่อ pricing = group (สตางค์)'),
       F('child_price', 'bigint', '', '', True, 'ราคาต่อเด็กอายุ child_min_age–child_max_age (สตางค์) · Null = ไม่มีราคาเด็ก'),
       F('child_min_age', 'smallint', '', '', True, 'อายุเด็กต่ำสุดที่รับ'),
       F('child_max_age', 'smallint', '', '', True, 'อายุสูงสุดที่ยังคิดราคาเด็ก'),
       F('min_age', 'smallint', '', '', True, 'อายุต่ำสุดที่ไปได้ (ดำน้ำลึก 10 ปี) · Null = ไม่จำกัด'),
       F('group_max', 'smallint', '', '', True, 'จำนวนคนสูงสุดต่อกลุ่ม · Null = ไม่จำกัด'),
       F('seats', 'smallint', '', '', False, 'ที่นั่งต่อรอบ (pricing = person) หรือจำนวนกลุ่ม/ลำต่อรอบ (pricing = group) · รอบกำหนดเองได้ที่ tour.departures.seats'),
       F('duration_minutes', 'integer', '', '', False, 'ระยะเวลาทริป (นาที)'),
       F('meeting_point_th', 'text', '', '', False, 'จุดนัดพบ (ไทย)'),
       F('meeting_point_en', 'text', 300, '', True, 'จุดนัดพบ (อังกฤษ)'),
       F('pickup', 'boolean', '', '', False, 'รับจากที่พักได้ (ลูกค้ากรอกชื่อที่พักตอนจอง) · pickup_note = รับพื้นที่ไหน', default='false'),
       F('pickup_note_th', 'text', 200, '', True, 'เงื่อนไขการรับที่ที่พัก (ไทย)'),
       F('pickup_note_en', 'text', 200, '', True, 'เงื่อนไขการรับที่ที่พัก (อังกฤษ)'),
       F('cancel_hours', 'smallint', '', '', False, 'ยกเลิกฟรีก่อนออกเดินทางกี่ชั่วโมง · หลังจากนั้นยกเลิกในเว็บไม่ได้ ติดต่อผู้จัด (ยังไม่มีค่าธรรมเนียม เพราะจ่ายวันเดินทาง)', default='24'),
       F('photos', 'jsonb', '', '', False, 'รูปของทริป: storage key เรียงตามที่ร้านจัด ไม่เกิน 6 รูป (server/lib/storage.js)', default="'[]'::jsonb"),
       F('status', 'text', '', '', False, 'pending รอทีมงานตรวจ, published ขึ้นเว็บ, rejected ไม่ผ่าน (review_note), paused ร้านพักขาย, withdrawn ร้านถอน', values=['pending', 'published', 'rejected', 'paused', 'withdrawn'], default="'pending'::text"),
       F('review_note', 'text', 1000, '', True, 'ข้อความจากทีมงานถึงร้าน (บังคับเมื่อไม่อนุมัติ)')],
      footer='std', opt=['verify'], checks=[('slug', "(((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND (length(slug) <= 80)))", ''), ('title_th', '(((length(btrim(title_th)) >= 5) AND (length(btrim(title_th)) <= 120)))', ''), ('title_en', '(((length(btrim(title_en)) >= 5) AND (length(btrim(title_en)) <= 120)))', ''), ('itinerary', "(((jsonb_typeof(itinerary) = 'array'::text) AND (jsonb_array_length(itinerary) <= 15)))", ''), ('adult_price', '(((adult_price > 0) AND (adult_price <= 10000000)))', ''), ('child_price', '(((child_price >= 0) AND (child_price <= 10000000)))', ''), ('child_min_age', '(((child_min_age >= 0) AND (child_min_age <= 17)))', ''), ('child_max_age', '(((child_max_age >= 0) AND (child_max_age <= 17)))', ''), ('min_age', '(((min_age >= 0) AND (min_age <= 99)))', ''), ('group_max', '(((group_max >= 1) AND (group_max <= 60)))', ''), ('seats', '(((seats >= 1) AND (seats <= 200)))', ''), ('duration_minutes', '(((duration_minutes >= 30) AND (duration_minutes <= 1440)))', ''), ('meeting_point_th', '(((length(btrim(meeting_point_th)) >= 3) AND (length(btrim(meeting_point_th)) <= 300)))', ''), ('cancel_hours', '(((cancel_hours >= 0) AND (cancel_hours <= 168)))', ''), ('photos', "(((jsonb_typeof(photos) = 'array'::text) AND (jsonb_array_length(photos) <= 6)))", ''), ('child', "(((child_price IS NULL) OR ((pricing = 'person'::text) AND (child_min_age IS NOT NULL) AND (child_max_age IS NOT NULL) AND (child_min_age <= child_max_age))))", ''), ('group', "(((pricing = 'group'::text) = (group_max IS NOT NULL)))", ''), ('rejected_note', "(((status <> 'rejected'::text) OR (review_note IS NOT NULL)))", ''), ('verified', "(((status <> ALL (ARRAY['published'::text, 'rejected'::text])) OR ((verified_by IS NOT NULL) AND (verified_at IS NOT NULL))))", '')], uniques=[('city_id', 'slug'), ('id', 'shop_id')], status='มีแล้ว (migration 0024)', rls=True, since='0024_tours', manual=True)

table('tour', 'departures', 'รอบออกเดินทางของทริป · archived_at = เลิกใช้รอบนี้ (การจองเดิมยังอยู่)',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()'),
       F('shop_id', 'uuid', '', '', False, 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security')],
      [F('trip_id', 'uuid', '', '', False, 'ทริป'),
       F('start_time', 'time without time zone', '', '', False, 'เวลาออกเดินทาง'),
       F('end_time', 'time without time zone', '', '', True, 'เวลากลับโดยประมาณ · Null = ไม่แน่นอน (เหมาลำ)'),
       F('weekdays', 'smallint[]', '', '', False, 'วันที่มีรอบนี้ 0 = อาทิตย์ ... 6 = เสาร์', default="'{0,1,2,3,4,5,6}'::smallint[]"),
       F('label_th', 'text', 60, '', True, 'ป้ายสั้นๆ ของรอบ เช่น "เรือใหญ่" "เรือเร็ว"'),
       F('label_en', 'text', 60, '', True, 'ชื่อรอบ (อังกฤษ)'),
       F('seats', 'smallint', '', '', True, 'ที่นั่งของรอบนี้ · Null = ใช้ tour.trips.seats')],
      footer='std', checks=[('seats', '(((seats >= 1) AND (seats <= 200)))', ''), ('weekdays', "((((cardinality(weekdays) >= 1) AND (cardinality(weekdays) <= 7)) AND (weekdays <@ '{0,1,2,3,4,5,6}'::smallint[])))", '')], uniques=[('id', 'trip_id')], status='มีแล้ว (migration 0024)', rls=True, since='0024_tours', manual=True)

table('tour', 'departure_days', 'ที่นั่งที่จองแล้วของรอบในวันหนึ่ง (seats_sold เปลี่ยนผ่าน tour.take_seats / tour.release_seats เท่านั้น) และการปิดรอบ',
      [F('departure_id', 'uuid', '', 'PK', False, 'รอบออกเดินทาง', ref='tour.departures'),
       F('day', 'date', '', 'PK', False, 'วันที่')],
      [F('shop_id', 'uuid', '', 'FK', False, 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security', ref='shop.shops'),
       F('seats_sold', 'integer', '', '', False, 'ที่นั่งที่ขายแล้ว', default='0', nonneg=True),
       F('closed_at', 'timestamptz', '', '', True, 'ร้านปิดรอบนี้ (เช่น คลื่นลมแรง) การจองของรอบถูกยกเลิกพร้อมแจ้งลูกค้า'),
       F('close_reason', 'text', 300, '', True, 'เหตุผลที่ปิดรอบวันนี้')],
      footer='std', status='มีแล้ว (migration 0024)', rls=True, since='0024_tours', manual=True)

table('tour', 'bookings', 'การจองทริป 1 รอบ 1 วัน · จ่ายที่ผู้จัดวันเดินทาง · ลูกค้าแจ้ง PIN ตอนขึ้นเรือ (เก็บแบบ hash)',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()'),
       F('shop_id', 'uuid', '', '', False, 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security')],
      [F('ref_no', 'text', '', 'UK', False, 'เลขการจอง รูปแบบเดียวกับการจองรถ (สุ่ม 10 หลัก ชนกันได้ยากมาก · ชนกันในตารางนี้ API สุ่มใหม่)'),
       F('pin_hash', 'text', 100, '', False, 'PIN 4 หลัก เก็บเป็น "h1:" + HMAC-SHA256 ด้วย PIN_HASH_KEY · แถวเก่าเป็น SHA-256 จนกว่าจะกรอกถูกครั้งแรก'),
       F('trip_id', 'uuid', '', '', False, 'ทริป'),
       F('departure_id', 'uuid', '', '', False, 'รอบออกเดินทาง'),
       F('customer_id', 'uuid', '', 'FK', False, 'ลูกค้าเจ้าของการจอง', ref='core.users'),
       F('bike_booking_id', 'uuid', '', 'FK', True, 'จองพร้อมการจองรถครั้งนี้ (หน้าจองรถ) · Null = จองทริปอย่างเดียว', ref='booking.bookings'),
       F('day', 'date', '', '', False, 'วันที่'),
       F('start_at', 'timestamptz', '', '', False, 'เวลาออกเดินทาง (วันและเวลา)'),
       F('adults', 'smallint', '', '', False, 'จำนวนผู้ใหญ่'),
       F('children', 'smallint', '', '', False, 'จำนวนเด็ก', default='0'),
       F('units', 'smallint', '', '', False, 'ที่นั่งที่ใช้: ผู้ใหญ่ + เด็ก (ราคาต่อคน) หรือ 1 กลุ่ม/ลำ (เหมา)'),
       F('adult_price', 'bigint', '', '', False, 'ราคาต่อผู้ใหญ่ (หรือต่อกลุ่ม) ตอนจอง (สตางค์)', nonneg=True),
       F('child_price', 'bigint', '', '', True, 'ราคาเด็กต่อคน (สตางค์) · Null = ไม่รับเด็ก', nonneg=True),
       F('total_amount', 'bigint', '', '', False, 'ยอดที่ลูกค้าจ่ายผู้จัดในวันเดินทาง (สตางค์)', nonneg=True),
       F('currency', 'character(3)', '', '', False, 'สกุลเงิน (ISO 4217)', default="'THB'::bpchar"),
       F('first_name', 'text', '', '', False, 'ชื่อ'),
       F('last_name', 'text', '', '', False, 'นามสกุล'),
       F('email', 'text', 254, '', False, 'อีเมล'),
       F('phone', 'text', '', '', False, 'เบอร์โทร'),
       F('country_code', 'character(2)', '', '', True, 'ประเทศ (ISO 3166-1 alpha-2)'),
       F('pickup_address', 'text', 300, '', True, 'ที่อยู่ให้ไปรับ'),
       F('note', 'text', 500, '', True, 'หมายเหตุ'),
       F('free_cancel_until', 'timestamptz', '', '', False, 'ยกเลิกในเว็บได้ถึงเวลานี้ (start_at - tour.trips.cancel_hours ตอนจอง)'),
       F('status', 'text', '', '', False, 'สถานะ', values=['confirmed', 'attended', 'cancelled', 'no_show'], default="'confirmed'::text"),
       F('cancelled_at', 'timestamptz', '', '', True, 'ยกเลิกเมื่อ'),
       F('cancelled_by', 'text', '', '', True, 'ใครยกเลิก (customer, shop, system)', values=['guest', 'shop', 'platform']),
       F('cancel_reason', 'text', 500, '', True, 'เหตุผลที่ยกเลิก'),
       F('attended_at', 'timestamptz', '', '', True, 'ร้านยืนยันว่ามาเมื่อ (ตรวจ PIN)'),
       F('no_show_at', 'timestamptz', '', '', True, 'ร้านบันทึกว่าไม่มาเมื่อ'),
       F('reminded_at', 'timestamptz', '', '', True, 'ส่งอีเมลเตือนก่อนวันเดินทางแล้วเมื่อ'),
       F('pin_failed_count', 'smallint', '', '', False, 'PIN ผิดติดกันกี่ครั้ง ถึง 5 = ล็อก 15 นาทีนับจาก pin_last_failed_at · ถูกหนึ่งครั้งกลับเป็น 0', default='0'),
       F('pin_last_failed_at', 'timestamptz', '', '', True, 'เวลาที่กรอก PIN ผิดครั้งล่าสุด')],
      footer='std', checks=[('ref_no', "((ref_no ~ '^\\d{4}\\.\\d{3}\\.\\d{3}$'::text))", ''), ('adults', '(((adults >= 0) AND (adults <= 60)))', ''), ('children', '(((children >= 0) AND (children <= 60)))', ''), ('units', '(((units >= 1) AND (units <= 60)))', ''), ('first_name', '(((length(btrim(first_name)) >= 1) AND (length(btrim(first_name)) <= 100)))', ''), ('last_name', '(((length(btrim(last_name)) >= 1) AND (length(btrim(last_name)) <= 100)))', ''), ('phone', '(((length(phone) >= 6) AND (length(phone) <= 30)))', ''), ('country_code', "((country_code ~ '^[A-Z]{2}$'::text))", ''), ('tour_bookings_people', '(((adults + children) >= 1))', ''), ('tour_bookings_cancel', "(((status = 'cancelled'::text) = (cancelled_at IS NOT NULL)))", ''), ('tour_bookings_pin_failed_count', '(((pin_failed_count >= 0) AND (pin_failed_count <= 100)))', '')], status='มีแล้ว (migration 0024)', rls=True, since='0024_tours', manual=True)

table('tour', 'packages', 'แพ็กเกจรถ + ทริปของร้าน: รุ่นรถของร้าน + ทริปของร้าน เช่าอย่างน้อย min_days วัน ได้ส่วนลดที่ร้านจ่ายเอง · ขึ้นในหน้ากิจกรรม หน้าร้าน และคู่มือจุดหมาย',
      [F('id', 'uuid', '', 'PK', False, 'Primary key', default='uuidv7()'),
       F('shop_id', 'uuid', '', 'FK', False, 'ร้านเจ้าของข้อมูล ใช้กับ Row Level Security', ref='shop.shops')],
      [F('trip_id', 'uuid', '', '', False, 'ทริป'),
       F('bike_model_id', 'uuid', '', 'FK', False, 'รุ่นรถในแพ็กเกจ (ร้านต้องมีรุ่นนี้ใน shop.fleet_lines) · ลูกค้าเลือกแพ็กเกจราคา (rate plan) เองตอนจอง', ref='catalog.bike_models'),
       F('slug', 'text', '', '', False, 'รหัสแพ็กเกจในลิงก์ (#/activities?package=<slug>) ไม่ซ้ำในร้านเดียวกัน'),
       F('min_days', 'smallint', '', '', False, 'เช่ารถอย่างน้อยกี่วันถึงได้ส่วนลด'),
       F('discount_type', 'text', '', '', False, 'baht: ลดเป็นเงิน (discount_value สตางค์) · percent: ลดเป็น % ของราคาเต็ม (ค่าเช่ารถ + ทริป) discount_value 1–90', values=['baht', 'percent']),
       F('discount_value', 'bigint', '', '', False, 'สตางค์ (baht) หรือเปอร์เซ็นต์เต็มหน่วย (percent) · ส่วนลดตอนจองไม่เกินค่าเช่ารถ'),
       F('title_th', 'text', '', '', True, 'ชื่อแพ็กเกจ (ไม่บังคับ) · Null = ชื่อรถ + ชื่อทริป'),
       F('title_en', 'text', '', '', True, 'ชื่อภาษาอังกฤษ'),
       F('status', 'text', '', '', False, 'pending รอทีมงานตรวจ, published ขึ้นเว็บ, rejected ไม่ผ่าน (review_note), paused ร้านพักขาย, withdrawn ร้านถอน', values=['pending', 'published', 'rejected', 'paused', 'withdrawn'], default="'pending'::text"),
       F('review_note', 'text', 1000, '', True, 'ข้อความจากทีมงานถึงร้าน (บังคับเมื่อไม่อนุมัติ)')],
      footer='std', opt=['verify'], checks=[('baht', "(((discount_type <> 'baht'::text) OR (discount_value <= 10000000)))", ''), ('discount_value', '((discount_value > 0))', ''), ('min_days', '(((min_days >= 1) AND (min_days <= 30)))', ''), ('percent', "(((discount_type <> 'percent'::text) OR ((discount_value >= 1) AND (discount_value <= 90))))", ''), ('rejected_note', "(((status <> 'rejected'::text) OR (review_note IS NOT NULL)))", ''), ('slug', "(((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND (length(slug) <= 80)))", ''), ('title_en', '(((length(btrim(title_en)) >= 5) AND (length(btrim(title_en)) <= 120)))', ''), ('title_th', '(((length(btrim(title_th)) >= 5) AND (length(btrim(title_th)) <= 120)))', '')], uniques=[('shop_id', 'slug')], status='มีแล้ว (migration 0026)', rls=True, since='0026_packages', manual=True)


# ---------------------------------------------------------------- who may read and write what (role chounngang_app, under RLS)
# grant:  read = SELECT · append = SELECT, INSERT · rw = SELECT, INSERT, UPDATE · insert = INSERT only
#         (the app role never deletes: rows are archived) · default: catalog/content/pay = read, log footer = append, else rw
# public: rows anyone may read (search, shop pages) · via: the customer reaches the row through its parent
# insert_any: anyone may add a row (events counted from every visitor) · insert_check: anyone may add a row that passes this check
ACCESS = {
    'content.area_contents': dict(grant='read'),
    'core.users': dict(self_row=True),
    'core.notifications': dict(grant='rw'),
    'shop.shops': dict(public="status = 'active' and archived_at is null"),
    'shop.shop_members': dict(own_read_only=True),
    'shop.shop_facilities': dict(public='archived_at is null'),
    'shop.shop_photos': dict(public='archived_at is null'),
    'shop.fleet_lines': dict(public='is_on_sale and archived_at is null'),
    'shop.inventory_days': dict(public='archived_at is null'),
    'shop.rate_plans': dict(public='is_active and archived_at is null'),
    'shop.long_stay_discounts': dict(public='archived_at is null'),
    'shop.addons': dict(public='is_active and archived_at is null'),
    'shop.partner_applications': dict(grant='insert'),
    'booking.booking_items': dict(via=('booking.bookings', 'booking_id')),
    'booking.booking_addons': dict(via=('booking.bookings', 'booking_id')),
    'booking.booking_guests': dict(via=('booking.bookings', 'booking_id')),
    'booking.booking_events': dict(via=('booking.bookings', 'booking_id')),
    'booking.reviews': dict(public="status = 'published' and archived_at is null"),
    'booking.review_scores': dict(via=('booking.reviews', 'review_id'),
                                  public="exists (select 1 from booking.reviews r where r.id = review_id and r.status = 'published')"),
    'pay.payments': dict(via=('booking.bookings', 'booking_id')),
    'pay.refunds': dict(via=('booking.bookings', 'booking_id')),
    'msg.messages': dict(via=('msg.threads', 'thread_id')),
    'pms.unit_blocks': dict(grant='read'),
    'pms.reservations': dict(grant='read'),
    'pms.inbound_events': dict(grant='read'),
    'pms.sync_logs': dict(grant='read'),
    'ads.ad_events': dict(insert_any=True),
    'search.search_queries': dict(grant='insert'),
    'sys.audit_log': dict(grant='insert', insert_check='actor_user_id = app.user_id()'),   # anyone records what they themselves did
    'sys.outbox': dict(grant='insert'),
    'sys.settings': dict(grant='read'),   # everyone reads (GET /api/settings); only the back office changes values
}
for _t in T:
    _t.update(ACCESS.get(f"{_t['schema']}.{_t['name']}", {}))

# ---------------------------------------------------------------- columns added later, by hand-written migrations (F since=…)
# in the dictionary with the migration that added them; sql.py leaves them out of the CREATE TABLE (sql.py as_created)
LATER = {
    ('ads', 'sponsors'): [
        F('logo_key', 'text', '', '', True, 'โลโก้ ที่อยู่ไฟล์ในที่เก็บไฟล์ (uploads/sponsors/<id>/<uuid>.webp สี่เหลี่ยมจัตุรัส 512 px พื้นโปร่งใส) · Null = ใช้ไอคอนกับสีแบรนด์',
          check="logo_key ~ '^uploads/sponsors/[0-9a-f-]{36}/[0-9a-f-]{36}\\.webp$'", since='0068_sponsor_images'),
        F('image_key', 'text', '', '', True, 'ภาพโฆษณาแนวนอน (uploads/sponsors/<id>/<uuid>.jpg ไม่เกิน 1600 px) ใช้ในโฆษณาแทรกผลค้นหา หน้าร้าน ร้านที่บันทึก · Null = วาดจากสีแบรนด์และโลโก้',
          check="image_key ~ '^uploads/sponsors/[0-9a-f-]{36}/[0-9a-f-]{36}\\.jpg$'", since='0068_sponsor_images'),
    ],
    ('shop', 'shop_facilities'): [
        F('note', 'text', 80, '', True, 'เงื่อนไขสั้นๆ ที่ลูกค้าเห็นใต้ชื่อบริการ 1–80 ตัวอักษร เช่น ฟรีในรัศมี 5 กม. · Null = ไม่มี', check='length(btrim(note)) between 1 and 80', since='0060_shop_services_notify')],
    ('core', 'notifications'): [
        F('event', 'text', '', '', True, 'เรื่องตาม shop.notify_prefs.event เช่น booking_new · ใช้นับเรื่องใน 30 วันและกรองตามการตั้งค่า · Null = แถวก่อน 0060 หรือเรื่องที่ไม่มีให้เลือก', since='0060_shop_services_notify')],
    ('shop', 'addons'): [
        F('is_custom', 'boolean', '', '', False, 'ร้านเพิ่มเอง (ลบได้) · false = ส่วนเสริมมาตรฐาน ปิดได้แต่ลบไม่ได้', default='false', since='0056_shop_hours_and_addons'),
        F('free_from_days', 'smallint', '', '', True, 'ฟรีเมื่อเช่าตั้งแต่กี่วัน 1–60 · Null = ไม่มี', check='free_from_days between 1 and 60', since='0056_shop_hours_and_addons'),
        F('note_th', 'text', 200, '', True, 'หมายเหตุที่ลูกค้าเห็น (ไทย) เช่น พื้นที่ที่ส่งรถ', since='0056_shop_hours_and_addons'),
        F('note_en', 'text', 200, '', True, 'หมายเหตุที่ลูกค้าเห็น (อังกฤษ)', since='0056_shop_hours_and_addons')],
    ('booking', 'booking_guests'): [
        F('rider_first_name', 'text', '', '', True, 'ชื่อผู้ขับขี่ เมื่อจองให้คนอื่น (ว่าง = ผู้จองขับเอง)', since='0012_booking_rider'),
        F('rider_last_name', 'text', '', '', True, 'นามสกุลผู้ขับขี่ เมื่อจองให้คนอื่น (ว่าง = ผู้จองขับเอง)', since='0012_booking_rider')],
    ('booking', 'booking_items'): [
        F('free_cancel_hours', 'smallint', '', '', True, 'สำเนาจากแพ็กเกจตอนจอง: ยกเลิกฟรีก่อนรับรถกี่ชั่วโมง · Null = ไม่คืนเงิน', nonneg=True, since='0022_cancel_policy'),
        F('late_cancel_fee_days', 'smallint', '', '', True, 'สำเนาจากแพ็กเกจตอนจอง: ค่าเช่ากี่วันต่อคันเมื่อยกเลิกช้า · Null = ทั้งหมด', nonneg=True, since='0022_cancel_policy'),
        F('cancel_terms_at', 'timestamptz', '', '', True, 'เวลาที่คัดลอกเงื่อนไข (ตอน insert)', since='0022_cancel_policy')],
    ('booking', 'bookings'): [
        F('overbooked_at', 'timestamptz', '', '', True, 'PMS ปฏิเสธเมื่อไร (จองซ้อน)', since='0018_pms_server'),
        F('overbooking_deadline', 'timestamptz', '', '', True, 'ร้านต้องจัดการจองซ้อนก่อนเวลานี้ (sys.settings pms.overbooking_*)', since='0018_pms_server'),
        F('overbooking_escalated_at', 'timestamptz', '', '', True, 'เกินเวลาแล้ว แจ้งลูกค้า (ยกเลิกฟรี ย้ายร้านได้) และทีมงานเมื่อไร', since='0018_pms_server'),
        F('overbooking_short', 'jsonb', '', '', True, 'รุ่นที่ PMS ไม่มีให้ [{ model, qty }]', since='0018_pms_server'),
        F('moved_to_booking_id', 'uuid', '', 'FK', True, 'ลูกค้าย้ายไปจองร้านอื่นแทน (หลังจองซ้อนเกินเวลา): การจองใหม่ · index 0038', ref='booking.bookings', since='0018_pms_server'),
        F('package_id', 'uuid', '', 'FK', True, 'จองเป็นแพ็กเกจรถ + ทริป · ทริปของแพ็กเกจคือ tour.bookings ที่ bike_booking_id = การจองนี้', ref='tour.packages', since='0026_packages'),
        money('package_discount', 'ส่วนลดแพ็กเกจที่ร้านให้ (รวมอยู่ใน discount_amount แล้ว) · 0 เมื่อลูกค้ายกเลิกทริปของแพ็กเกจ') | {'default': '0', 'since': '0026_packages'},
        F('pin_failed_count', 'smallint', '', '', False, 'PIN ผิดติดกันกี่ครั้ง ถึง 5 = ล็อก 15 นาทีนับจาก pin_last_failed_at · ถูกหนึ่งครั้งกลับเป็น 0', default='0',
          check='pin_failed_count between 0 and 100', since='0031_pin_tries'),
        F('pin_last_failed_at', 'timestamptz', '', '', True, 'เวลาที่กรอก PIN ผิดครั้งล่าสุด', since='0031_pin_tries'),
        F('shop_rules', 'jsonb', '', '', True, 'สำเนากฎของร้าน ณ วันจอง (shop.rules_json) ใช้ในอีเมล หน้าการจอง และค่าน้ำมัน/ค่าคืนช้าตอนรับคืน · Null = จองก่อนมีสำเนา ใช้กฎปัจจุบันของร้าน', since='0065_booking_rules'),
        F('arrival_note', 'text', 120, '', True, 'เที่ยวบินหรือเที่ยวเรือที่มาถึง (ไม่บังคับ) ใช้กับการส่งรถถึงที่พัก', since='0025_booking_addons_after')],
    ('core', 'users'): [
        F('email_trip_ideas', 'boolean', '', '', False, 'แนะนำทริปในจุดหมายที่เช่ารถ ในอีเมลเตือนก่อนวันรับรถ · ปิดได้ในบัญชี', default='true', since='0024_tours')],
    ('pms', 'connections'): [
        F('last_pull_at', 'timestamptz', '', '', True, 'ดึง GET /events ล่าสุดเมื่อไร (ใช้นับรอบ pull_interval_minutes)', since='0018_pms_server'),
        F('property_name', 'text', 150, '', True, 'ชื่อร้านในระบบ PMS (จาก GET /health)', since='0018_pms_server'),
        F('api_key_hint', 'text', 12, '', True, '4 ตัวท้ายของ API key ให้ร้านจำได้ว่าใช้คีย์ไหน', since='0018_pms_server')],
    ('pms', 'inbound_events'): [
        F('attempts', 'smallint', '', '', False, 'ประมวลผลไปแล้วกี่ครั้ง (ครั้งแรก + ที่ลองใหม่) · สูงสุด 5', default='0', nonneg=True, since='0028_pms_event_retry'),
        F('retry_at', 'timestamptz', '', '', True, 'ลองใหม่ได้ตั้งแต่เมื่อ (Null = ไม่ต้องลอง: ใช้แล้ว หรือครบจำนวนครั้งแล้ว)', since='0028_pms_event_retry')],
    ('shop', 'shops'): [
        F('review_base_count', 'integer', '', '', False, 'จำนวนรีวิวที่มีมาก่อนและไม่อยู่ใน booking.reviews (ย้ายมาจากระบบเดิม)', default='0', nonneg=True, since='0008_review_totals'),
        F('review_base_sum', 'numeric(12,1)', '', '', False, 'ผลรวมคะแนนของรีวิวเหล่านั้น (คะแนนเต็ม 10 ต่อรีวิว)', default='0', since='0008_review_totals'),
        F('open_requested_at', 'timestamptz', '', '', True, 'ร้านที่ยังไม่เปิด (pending) กด "ส่งให้ทีมตรวจ" เมื่อไร · Null = ยังตั้งค่าอยู่ หรือทีมส่งกลับให้แก้', since='0014_shop_onboarding'),
        F('review_note', 'text', 1000, '', True, 'ข้อความจากทีมงานถึงร้าน เมื่อส่งกลับให้แก้ก่อนเปิดร้าน (ร้านเห็น)', since='0014_shop_onboarding'),
        F('cancel_policy', 'text', 10, '', False, 'เงื่อนไขการยกเลิกที่ร้านเลือก (ชั่วโมงอยู่ที่ cancel_notice_hours)', values=['free', 'flex24', 'mod48', 'strict7', 'custom'], default="'flex24'", since='0022_cancel_policy'),
        F('cancel_fee_days', 'smallint', '', '', True, 'ยกเลิกหลังหมดเวลา คิดค่าเช่ากี่วันต่อคัน · Null = ค่าเช่าทั้งหมด', default='1', check='cancel_fee_days between 1 and 30', since='0022_cancel_policy'),
        F('language', 'text', 2, '', False, 'ภาษาของอีเมลที่ส่งถึงร้าน เจ้าของ และผู้จัดการ · ร้านเปลี่ยนเองที่ ข้อมูลร้าน', values=['th', 'en'], default="'th'", since='0023_shop_language'),
        F('closing_since', 'timestamptz', '', '', True, 'เวลาที่ทีมงานสั่งหยุดรับจองเพื่อปิดร้าน (status closing) · Null = ไม่ได้กำลังปิด', since='0059_shop_closing_audit_search'),
        F('closes_on', 'date', '', '', True, 'วันที่คาดว่าร้านจะปิด = วันคืนรถของการจองสุดท้ายที่ยังไม่จบ (เวลาไทย) · งานเบื้องหลังปรับตามการจองที่เหลือ', since='0059_shop_closing_audit_search'),
        F('closed_at', 'timestamptz', '', '', True, 'เวลาที่ร้านปิดถาวร (status closed) · Null เมื่อเปิดคืน', since='0059_shop_closing_audit_search'),
        F('close_reason', 'text', 500, '', True, 'เหตุผลที่ปิดร้าน ส่งให้เจ้าของร้านในอีเมลและแสดงในแถบบนเว็บร้าน', check='length(close_reason) between 5 and 500', since='0059_shop_closing_audit_search'),
        F('close_reminded_on', 'date', '', '', True, 'วันที่ส่งอีเมลเตือน 7 วันก่อนร้านปิด · กันส่งซ้ำ', since='0059_shop_closing_audit_search')],
}
for _t in T:
    _t['body'] += LATER.pop((_t['schema'], _t['name']), [])
assert not LATER, f'no such table: {list(LATER)}'

LIVE = [t for t in T if not t['dropped']]   # the tables there are now: the dictionary, ER and class diagrams
