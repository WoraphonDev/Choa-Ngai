# mermaid sources for the shop-side documents
D = {}
D['overview'] = ('ภาพรวมเส้นทางร้าน: ร้าน ทีมงาน และลูกค้า', r'''flowchart TB
  subgraph S["ร้าน /partner/"]
    s1["เข้าสู่ระบบ"] --> s2["สมัคร + ส่งเอกสาร"]
    s4["ตั้งค่าร้าน 3 ส่วน"] --> s5["ส่งให้ทีมตรวจ"]
    s7["รับจอง · ส่งมอบ · รับรถคืน"]
  end
  subgraph A["ทีมงาน /admin/"]
    a3{"ตรวจใบสมัคร"}
    a6{"ตรวจร้าน"}
  end
  subgraph C["ลูกค้า /"]
    c1["ค้นหาและจอง"]
  end
  s2 --> a3
  a3 -->|"อนุมัติ"| s4
  a3 -->|"ไม่อนุมัติ"| s2
  s5 --> a6
  a6 -->|"ขอให้แก้"| s4
  a6 -->|"เปิดร้าน"| s7
  c1 --> s7''')
D['apply'] = ('สมัครร้านและตรวจเอกสาร (A-01 ถึง A-04)', r'''flowchart TD
  st(["ผู้ใช้ที่ยังไม่มีร้าน"]) --> f["กรอกใบสมัคร<br>ชื่อร้าน · เมือง · จำนวนรถ · เบอร์"]
  f --> q{"มีใบสมัคร new/contacted อยู่?"}
  q -->|"มี"| e1["already_applied"]
  q -->|"ไม่มี"| n["status = new<br>การ์ดสถานะใบสมัคร"]
  n --> d["ส่งเอกสาร<br>บัตรประชาชน + ทะเบียนพาณิชย์ · ประกันถ้ามี"]
  d --> c["ทีมโทรกลับ → contacted"]
  c --> dec{"ทีมงานตัดสิน"}
  dec -->|"อนุมัติ"| ap["สร้างร้าน pending<br>ผู้สมัคร = owner · อีเมล + กระดิ่ง"]
  dec -->|"ไม่อนุมัติ"| rj["rejected · อีเมล"]
  dec -->|"สแปม"| sp["archived_at + เหตุผล"]
  rj -->|"แก้แล้วสมัครใหม่"| f
  ap --> setup["หน้าตั้งค่าร้าน"]
  rj --> purge["ครบ 90 วัน: ลบไฟล์เอกสาร"]
  sp --> purge
  ap --> purge''')
D['open'] = ('ตั้งค่า เปิดร้าน และระงับร้าน (O-01 ถึง O-04)', r'''flowchart TD
  s["ร้าน pending<br>ข้อมูลร้าน · ที่อยู่ + หมุด · รุ่นรถและราคา"] --> r{"ครบ 3 ส่วน?"}
  r -->|"ยัง"| s
  r -->|"ครบ"| sub["ส่งให้ทีมตรวจ<br>open_requested_at"]
  sub --> rev{"ทีมงานตรวจ"}
  rev -->|"ขอให้แก้ + เหตุผล"| note["review_note<br>อีเมล shop_returned"]
  note --> s
  rev -->|"เปิดร้าน"| act["active · listed_at<br>อีเมล shop_opened"]
  act -->|"admin ระงับ + เหตุผล"| sus["suspended<br>หายจากผลค้นหา"]
  sus -->|"admin เปิดอีกครั้ง"| act''')
D['settings'] = ('การตั้งค่าของร้านไปถึงการจองของลูกค้าอย่างไร', r'''flowchart TD
  q["ลูกค้าค้นหา<br>เมือง + วันรับ-คืน"] --> a{"ร้าน active?"}
  a -->|"ใช่"| b{"รุ่นเปิดขาย<br>is_on_sale"}
  b -->|"ใช่"| c{"ทุกวันในช่วงเช่า<br>ไม่ปิดขาย · รถว่างพอ<br>เช่าครบขั้นต่ำ"}
  c -->|"ผ่าน"| p["ราคาต่อวัน<br>ของรุ่น / ของวัน"]
  p --> r["เลือกแพ็กเกจราคา<br>rate_plans"]
  r --> ad["บริการเสริม<br>addons"]
  ad --> bk["ยืนยันการจอง<br>ตัดรถว่าง · สำเนาเงื่อนไขยกเลิก<br>ลง booking_items"]''')
D['bookstate'] = ('สถานะการจองหนึ่งรายการ', r'''stateDiagram-v2
  [*] --> confirmed: ลูกค้าจอง
  confirmed --> picked_up: ส่งมอบรถ (PIN)
  picked_up --> returned: รับรถคืน
  confirmed --> cancelled: ลูกค้ายกเลิก / จองซ้อน / PMS
  confirmed --> no_show: หลังเวลารับรถ
  returned --> [*]
  cancelled --> [*]
  no_show --> [*]''')
D['handover'] = ('ส่งมอบรถและรับรถคืน (B-02, B-03)', r'''flowchart TD
  o["เปิดการจองในเว็บร้าน"] --> h{"ลูกค้าบอก PIN?"}
  h -->|"บอก"| ck{"PIN ถูก?"}
  ck -->|"ถูก"| pu["picked_up<br>กระดิ่งถึงลูกค้า"]
  ck -->|"ผิด"| wp["wrong_pin"]
  wp --> h
  h -->|"ไม่มี PIN"| id["ยืนยันว่าตรวจบัตรแล้ว<br>pinChecked = false"]
  id --> pu
  pu --> rt["รับรถคืน → returned"]
  rt --> rv["อีเมลชวนรีวิว<br>20 ชม. – 7 วันหลังคืน"]''')
D['cancel'] = ('คิดค่ายกเลิกเมื่อลูกค้ายกเลิก (B-07)', r'''flowchart TD
  c{"ลูกค้ากดยกเลิก<br>status = confirmed?"} -->|"ไม่ใช่"| x["not_cancellable"]
  c -->|"ใช่"| e{"จองซ้อนเลยกำหนดแล้ว?"}
  e -->|"ใช่"| f0["ค่ายกเลิก 0"]
  e -->|"ไม่"| n{"แพ็กเกจไม่คืนเงิน?"}
  n -->|"ใช่"| full["เต็มจำนวนรายการ"]
  n -->|"ไม่"| t{"เหลือเวลาก่อนรับรถ<br>≥ free_cancel_hours?"}
  t -->|"ใช่"| f0
  t -->|"ไม่"| d{"late_cancel_fee_days"}
  d -->|"มีตัวเลข"| fd["วัน × ราคาต่อวัน × จำนวนคัน"]
  d -->|"ว่าง"| full
  f0 --> out["cancelled_by = guest<br>อีเมลถึงร้าน · ทริปของแพ็กเกจยกเลิกตาม"]
  full --> out
  fd --> out''')
D['shopcancel'] = ('ข้อเสนอ: ร้านขอยกเลิกหรือเสนอแก้การจอง (B-08, B-10)', r'''flowchart TD
  s["ร้านเลือก: ขอยกเลิก / เสนอแก้<br>เลือกเหตุผล"] --> o["change_offers<br>status = pending · หมดอายุ 24 ชม."]
  o --> m["ลูกค้าได้อีเมล + กระดิ่ง"]
  m --> a{"ลูกค้าตอบ"}
  a -->|"ยอมรับ"| y["ยกเลิกไม่มีค่าธรรมเนียม<br>หรือแก้การจองตามที่เสนอ"]
  a -->|"ปฏิเสธ"| n["การจองคงเดิม · แจ้งร้าน"]
  a -->|"ไม่ตอบ"| ex["หมดอายุ · ทีมงานติดต่อ"]
  s -->|"กรณีฉุกเฉิน: ยกเลิกเลย"| now["cancelled_by = shop<br>นับในสถิติร้าน<br>เสนอร้านอื่นแบบจองซ้อน"]''')
D['overbook'] = ('จองซ้อนกับ PMS (P-02 ถึง P-04)', r'''flowchart TD
  b["การจองยืนยันแล้ว"] --> s["ส่งเข้า PMS"]
  s --> r{"PMS ตอบ"}
  r -->|"รับ"| ok["synced · เลข reservation"]
  r -->|"409 ไม่ว่าง"| other{"มีคันอื่นรุ่นเดียวกัน?"}
  other -->|"มี"| ok
  other -->|"ไม่มี"| cf["conflict · อีเมลถึงร้าน<br>กำหนด = 2 ชม. หรือ 3 ชม. ก่อนรับรถ"]
  cf --> sh{"ร้านทำก่อนกำหนด"}
  sh -->|"จัดรถทดแทน"| res["resolved"]
  sh -->|"ยกเลิกและแจ้งลูกค้า"| can["cancelled โดยร้าน<br>ไม่มีค่าธรรมเนียม"]
  sh -->|"เลยกำหนด"| esc["แจ้งลูกค้า + ทีมงาน"]
  esc --> cu{"ลูกค้าเลือก"}
  cu -->|"ยกเลิกฟรี"| can2["cancelled · 0 บาท"]
  cu -->|"ย้ายร้าน"| mv["จองร้านอื่นในเมือง<br>moved_to_booking_id"]
  cu -->|"รอร้าน"| res''')
D['review'] = ('วงจรตรวจของทีมงาน: คำขอแก้ข้อมูล ทริป แพ็กเกจ เคล็ดลับ', r'''flowchart TD
  e["ร้านส่ง"] --> p["pending"]
  p --> t{"ทีมงานตรวจ"}
  t -->|"ผ่าน"| pub["approved / published"]
  t -->|"ไม่ผ่าน + เหตุผล ≥ 5 ตัว"| rej["rejected · แจ้งร้าน"]
  p -->|"ร้านถอน"| w["withdrawn"]
  pub -->|"ร้านแก้เนื้อหาทริป/แพ็กเกจ"| p
  rej -->|"แก้แล้วส่งใหม่"| p''')
D['team'] = ('เชิญเข้าทีม (T-01, T-02)', r'''flowchart TD
  i["เจ้าของ/ผู้จัดการ<br>ใส่อีเมล + บทบาท"] --> chk{"ทีมรวมคำเชิญ < 30<br>และยังไม่เป็นสมาชิก"}
  chk -->|"ไม่ผ่าน"| er["team_full / already_member"]
  chk -->|"ผ่าน"| m["อีเมลคำเชิญ<br>หมดอายุ 7 วัน"]
  m --> lg["ผู้ได้รับเชิญเข้าสู่ระบบ<br>ด้วยอีเมลนั้น"]
  lg --> a{"รับคำเชิญ?"}
  a -->|"รับ"| mem["เป็นสมาชิก · เห็นร้าน"]
  a -->|"ไม่รับ"| dec["declined"]
  m -->|"เกิน 7 วัน"| exp["invite_expired · ส่งใหม่ได้"]
  m -->|"ยกเลิกคำเชิญ"| rv["revoked"]''')
D['tour'] = ('ทริป: ขาย รอบ และปิดรอบ (X-01, X-02)', r'''flowchart TD
  t["ร้านเพิ่มทริป"] --> p["pending"]
  p --> rv{"ทีมงานตรวจ"}
  rv -->|"เผยแพร่"| pub["published · ลูกค้าจองได้"]
  rv -->|"ไม่ผ่าน"| rej["rejected"]
  pub --> bk["ลูกค้าจองรอบ<br>ตัดที่นั่ง"]
  bk --> day{"วันเดินทาง"}
  day -->|"มาแล้ว (PIN)"| att["attended"]
  day -->|"ไม่มา หลังเวลาเริ่ม"| ns["no_show"]
  day -->|"ร้านปิดรอบ + เหตุผล"| cl["ทุกการจองรอบนั้นยกเลิก<br>อีเมล + กระดิ่ง · ไม่มีค่าใช้จ่าย"]''')
D['reqflow'] = ('เส้นทางคำขอจากเว็บร้านถึงฐานข้อมูล', r'''sequenceDiagram
  participant B as เว็บร้าน
  participant A as API (Hono)
  participant D as PostgreSQL
  B->>A: คำขอ + cookie session + X-Shop-Id
  A->>A: ตรวจ session (Better Auth) · ตรวจข้อมูล (Zod)
  A->>D: BEGIN · set_config(app.user_id, app.shop_id)
  A->>D: app.is_member()
  alt ไม่ใช่สมาชิก
    A-->>B: 403 not_a_member
  else เป็นสมาชิก
    A->>A: เช็กบทบาท manager() ถ้าเป็นงานเจ้าของ/ผู้จัดการ
    A->>D: SQL (RLS กรอง shop_id + สิทธิ์คอลัมน์)
    A->>D: insert sys.audit_log
    D-->>A: ผล · COMMIT
    A-->>B: JSON
  end''')
D['webhook'] = ('PMS ส่งเหตุการณ์เข้ามา (webhook)', r'''sequenceDiagram
  participant P as PMS ของร้าน
  participant A as API
  participant D as PostgreSQL
  participant W as worker
  P->>A: POST /api/webhooks/pms/:id + X-ChouNgang-Signature
  A->>D: อ่าน webhook secret (enc:v1)
  A->>A: ถอด AES-256-GCM · HMAC-SHA256 · timingSafeEqual
  alt ลายเซ็นไม่ตรง
    A-->>P: bad_signature
  else ตรง
    A->>D: insert inbound_events (ซ้ำ = ข้าม)
    A-->>P: 200
    W->>D: ประมวลผล · ล้มเหลวลองใหม่ 1/5/15/60 นาที (5 ครั้ง)
  end''')
D['upload'] = ('ส่งเอกสารใบสมัคร', r'''flowchart LR
  u["ผู้สมัครเลือกไฟล์"] --> s{"≤ 10 MB?"}
  s -->|"ไม่"| e1["file_too_large"]
  s -->|"ใช่"| m{"ไบต์แรกเป็น<br>PDF / JPEG / PNG?"}
  m -->|"ไม่"| e2["not_a_document"]
  m -->|"รูป"| img["sharp เขียนใหม่<br>≤ 3000 px ไม่มี GPS"]
  m -->|"PDF"| pdf["ต้องมี %%EOF<br>เก็บตามที่ส่ง"]
  img --> st["private/applications/…<br>ไม่มีลิงก์สาธารณะ"]
  pdf --> st
  st --> v["ทีมงานเปิดดู<br>บันทึก audit ทุกครั้ง"]
  st --> pg["ลบเมื่อครบ 90 วัน<br>หลังตัดสิน"]''')

E = {}
E['er_shop'] = ('ร้าน ทีม และการสมัคร', r'''erDiagram
  USERS["core.users"] ||--o{ APPS["shop.applications"] : "สมัคร"
  APPS ||--o{ DOCS["shop.application_documents"] : "แนบ"
  APPS |o--o| SHOPS["shop.shops"] : "อนุมัติแล้วสร้าง"
  CITIES["catalog.cities"] ||--o{ SHOPS : "อยู่ใน"
  SHOPS ||--o{ MEMBERS["shop.shop_members"] : "มี"
  USERS ||--o{ MEMBERS : "เป็น"
  SHOPS ||--o{ INVITES["shop.shop_invites"] : "เชิญ"
  SHOPS ||--o{ CHANGES["shop.change_requests"] : "ขอแก้"
  SHOPS ||--o{ PHOTOS["shop.shop_photos"] : "รูป"
  MEDIA["content.media"] ||--o{ PHOTOS : "ไฟล์"
  SHOPS ||--o{ FAC["shop.shop_facilities"] : "บริการ"
  SHOPS {
    uuid id PK
    text slug UK
    text status "pending active suspended closed"
    numeric commission_rate
    bigint deposit_per_bike "สตางค์"
    text cancel_policy
    text language "th en"
    timestamptz open_requested_at
  }
  APPS {
    uuid id PK
    uuid user_id FK
    text shop_name
    text status "new contacted approved rejected"
    uuid shop_id FK
  }
  DOCS {
    uuid id PK
    uuid application_id FK
    text kind "id business insurance"
    text storage_key "private"
    timestamptz purged_at
  }
  MEMBERS {
    uuid shop_id FK
    uuid user_id FK
    text role "owner manager staff"
  }
  INVITES {
    uuid id PK
    citext email
    text role "manager staff"
    timestamptz expires_at
    timestamptz accepted_at
  }
  CHANGES {
    uuid id PK
    jsonb changes
    text status "pending approved rejected withdrawn"
  }''')
E['er_booking'] = ('รถ ราคา และการจอง', r'''erDiagram
  SHOPS["shop.shops"] ||--o{ FLEET["shop.fleet_lines"] : "ขาย"
  MODELS["catalog.bike_models"] ||--o{ FLEET : "รุ่น"
  FLEET ||--o{ INV["shop.inventory_days"] : "รายวัน"
  SHOPS ||--o{ RATES["shop.rate_plans"] : "แพ็กเกจราคา"
  SHOPS ||--o{ LSD["shop.long_stay_discounts"] : "ส่วนลด"
  SHOPS ||--o{ ADDONS["shop.addons"] : "บริการเสริม"
  SHOPS ||--o{ BK["booking.bookings"] : "รับจอง"
  USERS["core.users"] ||--o{ BK : "จอง"
  BK ||--|{ ITEMS["booking.booking_items"] : "รายการ"
  FLEET ||--o{ ITEMS : "รุ่นที่จอง"
  RATES ||--o{ ITEMS : "เงื่อนไข"
  BK ||--o{ BADD["booking.booking_addons"] : "เสริม"
  ADDONS ||--o{ BADD : "ชนิด"
  BK ||--o{ EVENTS["booking.booking_events"] : "ประวัติ"
  BK ||--o| REV["booking.reviews"] : "รีวิว"
  BK |o--o| BK : "moved_to"
  FLEET {
    uuid id PK
    int units
    bigint base_price_per_day "สตางค์"
    bool is_on_sale
    text source "manual pms"
  }
  INV {
    date day
    int units_total
    int units_sold
    int units_blocked
    bigint price_per_day
    bool stop_sell
    smallint min_rental_days
  }
  RATES {
    text payment_timing "at_shop at_booking"
    smallint free_cancel_hours
    smallint late_cancel_fee_days
  }
  BK {
    uuid id PK
    text ref_no UK
    text pin_hash
    text status "confirmed picked_up returned cancelled no_show"
    bigint total_amount "สตางค์"
    bigint commission_amount
    text pms_status
    timestamptz overbooking_deadline
  }
  ITEMS {
    int quantity
    smallint free_cancel_hours "สำเนาตอนจอง"
    smallint late_cancel_fee_days
  }''')
E['er_pms'] = ('การเชื่อมต่อ PMS', r'''erDiagram
  SHOPS["shop.shops"] ||--o| CONN["pms.connections"] : "เชื่อม"
  CONN ||--o{ UNITS["pms.units"] : "รถรายคัน"
  FLEET["shop.fleet_lines"] ||--o{ UNITS : "จับคู่รุ่น"
  UNITS ||--o{ BLOCKS["pms.unit_blocks"] : "วันที่ไม่ว่าง"
  UNITS ||--o{ PRES["pms.reservations"] : "จองในPMS"
  ITEMS["booking.booking_items"] ||--o{ PRES : "หนึ่งคันต่อแถว"
  CONN ||--o{ INB["pms.inbound_events"] : "เหตุการณ์เข้า"
  CONN ||--o{ LOGS["pms.sync_logs"] : "บันทึก"
  CONN {
    uuid id PK
    text kind "mock rest"
    text base_url "https only"
    text api_key_ref "enc:v1"
    text api_key_hint "4 ตัวท้าย"
    text price_source "pms chounngang"
    text status "connected error disconnected"
  }
  UNITS {
    text external_id
    text mapping_mode "auto manual ignore"
  }
  INB {
    text external_event_id "กันซ้ำ"
    int attempts
    timestamptz retry_at
  }''')
E['er_talk'] = ('ข้อความ คำถาม โปรโมต และคู่มือ', r'''erDiagram
  SHOPS["shop.shops"] ||--o{ TH["msg.threads"] : "บทสนทนา"
  USERS["core.users"] ||--o{ TH : "ลูกค้า"
  TH ||--o{ MSG["msg.messages"] : "ข้อความ"
  SHOPS ||--o{ QR["msg.quick_replies"] : "คำตอบสำเร็จรูป"
  SHOPS ||--o{ Q["shop.questions"] : "คำถาม"
  SHOPS ||--o| PROMO["ads.shop_promotions"] : "โปรโมต"
  SHOPS ||--o{ ADEV["ads.ad_events"] : "สถิติ"
  SHOPS ||--o{ TIPS["content.area_tips"] : "เคล็ดลับ"
  CITIES["catalog.cities"] ||--o{ TIPS : "เมือง"
  MSG {
    text sender_type "guest shop auto_reply system"
    text body "สูงสุด 4000"
  }
  Q {
    text body
    text status "open answered hidden"
    text answer
  }
  PROMO {
    bool preferred_enabled
    bool ads_enabled
    bigint bid_per_click "สตางค์"
  }
  TIPS {
    text section_code
    text status "pending published rejected withdrawn"
    text source_url "ลิงก์ราชการ"
  }''')
E['er_tour'] = ('ทริปและแพ็กเกจ', r'''erDiagram
  SHOPS["shop.shops"] ||--o{ TRIPS["tour.trips"] : "ขาย"
  TRIPS ||--o{ DEP["tour.departures"] : "รอบ"
  DEP ||--o{ DD["tour.departure_days"] : "รายวัน"
  TRIPS ||--o{ TB["tour.bookings"] : "จอง"
  DEP ||--o{ TB : "รอบที่จอง"
  BK["booking.bookings"] |o--o{ TB : "จองพร้อมรถ"
  TRIPS ||--o{ PKG["tour.packages"] : "แพ็กเกจ"
  MODELS["catalog.bike_models"] ||--o{ PKG : "รุ่นรถ"
  PKG |o--o{ BK : "ใช้แพ็กเกจ"
  TRIPS {
    text status "pending published rejected paused withdrawn"
    bigint adult_price "สตางค์"
  }
  DD {
    date day
    int seats_sold
    timestamptz closed_at
  }
  TB {
    text ref_no
    text status "confirmed attended cancelled no_show"
  }
  PKG {
    smallint min_days
    text discount_type "baht percent"
  }''')
E['er_sys'] = ('ระบบกลาง', r'''erDiagram
  SHOPS["shop.shops"] |o--o{ AUD["sys.audit_log"] : "ของร้าน"
  USERS["core.users"] |o--o{ AUD : "ผู้ทำ"
  USERS ||--o{ NOTI["core.notifications"] : "กระดิ่ง"
  USERS ||--o| STAFF["core.platform_staff"] : "ทีมงาน"
  OUT["sys.outbox"]
  SET["sys.settings"]
  AUD {
    text action
    text risk "normal risky"
    jsonb before
    jsonb after
    inet ip "ยังไม่ได้เติม"
  }
  STAFF {
    text role "support admin"
  }
  OUT {
    text event_type "email pms"
    timestamptz published_at
  }''')
