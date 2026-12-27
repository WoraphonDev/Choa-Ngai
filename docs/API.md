# API ของเช่าง่าย (Easy Rent)

Backend ที่ต่อกับฐานข้อมูล PostgreSQL ใน `db/` · Node.js + [Hono](https://hono.dev) + [postgres.js](https://github.com/porsager/postgres) + Zod · โค้ดอยู่ใน `server/`

```bash
npm run db start        # PostgreSQL ในเครื่อง: migration + ข้อมูลตัวอย่าง (ครั้งแรก) · stop / reset / env
cp .env.example .env    # ครั้งแรก
npm run api             # http://localhost:8787/api (รีสตาร์ตเองเมื่อแก้โค้ด)
npm run test:api        # เทสต์ราคา + เทสต์ API กับฐานข้อมูลจริง (ข้ามถ้าไม่มี DATABASE_URL)
```

`npm run dev` (Vite) ส่งต่อ `/api` ไปที่ `:8787` ให้ หน้าเว็บจึงเรียก `/api/...` ได้จาก origin เดียวกัน และ cookie ของ session ใช้ได้ทันที

## กติกา

- **เงินเป็นสตางค์ (จำนวนเต็ม) ทุกช่อง** เช่น `totalAmount: 198000` = ฿1,980 · วันที่ `YYYY-MM-DD` · เวลา `HH:MM` (เวลาไทย)
- ชื่อ field ใน JSON เป็น camelCase (คอลัมน์ในฐานข้อมูลเป็น snake_case)
- error เป็น `{ "error": "code" }` ภาษาอังกฤษ หน้าเว็บแปลเอง เช่น `sold_out`, `not_cancellable`, `invalid` (มี `issues`), `unauthenticated`, `not_a_member`
- ราคาคำนวณที่ server เสมอ (`server/lib/pricing.js` กฎเดียวกับเดโม) หน้าเว็บส่งแค่รุ่น แพ็กเกจ และจำนวน
- ทุกคำขอทำงานในธุรกรรมที่บอกฐานข้อมูลว่าใครถาม (`app.user_id`) และร้านไหน (`app.shop_id`) Row Level Security จึงกันข้อมูลให้เองแม้โค้ดจะพลาด
- ฝั่งร้านส่ง header `X-Shop-Id: <uuid ของร้าน>` (ได้จาก `GET /api/me` หรือ `/api/partner/shops`) ผู้ที่ไม่ใช่พนักงานร้านนั้นได้ 403
- รอแถวที่คนอื่นถืออยู่ไม่เกิน 4 วินาที และรอคำตอบของฐานข้อมูลไม่เกิน 20 วินาที (หลังบ้าน 60) เกินแล้วตอบ 503 `busy` พร้อม `Retry-After: 3` ธุรกรรมนั้นถูกย้อนทั้งหมด ลองใหม่ด้วย `Idempotency-Key` เดิมได้ (`LIMITS` ใน `server/db.js`) · หน้าเว็บที่เซิร์ฟเวอร์สร้างตอบเป็นหน้า 503 ในภาษาของที่อยู่ (`server/lib/trouble.js`) · `/api/auth/*` ตอบเหมือนกัน มี `code: "busy"` ด้วย และผู้ที่กลับมาจาก Google หรือ LINE ได้หน้าที่บอกให้ลองใหม่

## การล็อกอิน

ใช้ [Better Auth](https://better-auth.com) (`server/better-auth.js`) ไม่มีรหัสผ่าน เข้าสู่ระบบได้ 5 ทาง:

- **รหัส 6 หลักทาง SMS** (เบอร์โทร E.164 เช่น `+66812345678` หน้าเว็บแปลง `081-234-5678` ให้เอง) ใช้ได้ 5 นาที ผิดได้ 5 ครั้ง ขอรหัสได้นาทีละครั้งต่อเบอร์ (ขอซ้ำเร็วไปได้ `429 WAIT_BEFORE_RESEND` และรหัสเดิมยังใช้ได้) ผู้ใช้ที่มีแต่เบอร์ไม่มีอีเมลใน `core.users` (ตารางของ Better Auth เก็บ `<ตัวเลข>@phone.invalid` แทน เพราะต้องมีอีเมล)
- **รหัส 6 หลักทางอีเมล** (email OTP) ใช้ได้ 10 นาที ผิดได้ 5 ครั้ง เก็บแบบ hash
- **Google** และ **LINE** ปุ่มขึ้นเองเมื่อใส่ `GOOGLE_CLIENT_ID/SECRET` หรือ `LINE_CHANNEL_ID/SECRET` ใน `.env` (ตั้ง redirect URL ที่ Google/LINE เป็น `<BETTER_AUTH_URL>/api/auth/callback/google` หรือ `/line`)
- **passkey** (ลายนิ้วมือ ใบหน้า รหัสเครื่อง) เพิ่มได้หลังเข้าสู่ระบบ จากเมนูบัญชี › เพิ่ม passkey ผูกกับโดเมนใน `BETTER_AUTH_URL`
- **ยืนยัน 2 ขั้นตอน** (แอป Authenticator, 0043) แต่ละคนเปิดเองที่บัญชีของฉัน › ความปลอดภัย: `POST /api/auth/two-factor/enable {}` → `{ totpURI, backupCodes[10] }` แล้ว `POST /api/auth/two-factor/verify-totp { code }` (เลขแรกจากแอป) จึงเปิดจริง · เปิดแล้ว `POST /api/auth/sign-in/email-otp` และ `/api/auth/phone-number/verify` ตอบ `{ twoFactorRedirect: true, twoFactorMethods: ['totp'] }` แทน session (เก็บ cookie ที่ลงชื่อไว้ 10 นาที) แล้วต่อด้วย `POST /api/auth/two-factor/verify-totp { code, trustDevice? }` ได้ session ที่ `signInMethod = 'totp'` หรือ `/verify-backup-code { code, trustDevice? }` ได้ `'backup_code'` · `trustDevice` จำเครื่องนี้ 30 วัน (ไม่ใช้กับทีมงานหลังบ้าน: ถามเลขจากแอปทุกครั้ง) · รหัสลับของแอปแสดงครั้งเดียวในคำตอบของ `enable` · ปิด `POST /api/auth/two-factor/disable {}` · รหัสสำรองชุดใหม่ `POST /api/auth/two-factor/generate-backup-codes {}` · passkey, Google และ LINE ไม่ถามเลขจากแอป · `auth.session."signInMethod"`: passkey, email, phone, totp, google, line, dev

session อยู่ใน cookie `chounngang.session_token` (httpOnly, SameSite=Lax, 30 วัน) หรือส่ง `Authorization: Bearer <token>` (token มาใน header `set-auth-token` ของคำตอบตอนเข้าสู่ระบบ)

**เว็บร้านเข้าสู่ระบบแยก** (`PARTNER_URL`, 0083, `server/lib/partner-site.js`): `/api/partner/*`, `/api/shop-applications`, `/api/me/shop-applications/*` และ `/api/me/invites/*` ตอบที่ที่อยู่เว็บร้านเท่านั้น และรับเฉพาะ session ที่เข้าสู่ระบบที่นั่น ที่เว็บหลักได้ 403 `partner_sign_in_required` · session ของเว็บร้านเปิดข้อมูลฝั่งลูกค้าไม่ได้ (401) ยกเว้น `/api/me` และ `/api/me/profile` · ใช้ session ของเว็บหนึ่งกับ `/api/auth/*` ของอีกเว็บได้ 401 `OTHER_SITE_SESSION` · ไม่ตั้ง `PARTNER_URL` (เครื่องพัฒนา) = เว็บเดียว session เดียวเหมือนเดิม

**เว็บร้านรับเฉพาะการเข้าสู่ระบบแบบเข้ม** (0084, `server/lib/shop-sign-in.js`) ใช้กับเจ้าของ ผู้จัดการ และพนักงาน:
- `/api/partner/*` รับเฉพาะ session ที่ `signInMethod` เป็น `passkey` (ตั้งที่เว็บร้าน) หรือ `totp` (รหัสทางอีเมล แล้วเลขจากแอปหรือรหัสสำรอง) อย่างอื่นได้ 403 `shop_sign_in_setup_required` (ยังไม่ได้ตั้ง) หรือ `shop_strong_sign_in_required` (ตั้งแล้ว ต้องเข้าใหม่) · Google, LINE และ SMS นับเป็นขั้นแรกเหมือนรหัสทางอีเมล
- `GET /api/me` ที่เว็บร้านมี `signIn: { strong, set, passkeys, app, hasShop? }` · session ที่ยังไม่เข้ม: `shops` ว่างเสมอ · คนที่ยังไม่มีร้านสมัครเปิดร้านและตอบคำเชิญได้ก่อนตั้ง
- passkey และแอปของเว็บร้านอยู่ในตารางของตัวเอง (`auth."shopPasskey"`, `auth."shopTwoFactor"`) RP ID คือโดเมนเว็บร้าน · ที่ตั้งไว้ที่เว็บลูกค้าใช้ที่นี่ไม่ได้ และปิดแอปที่เว็บลูกค้าไม่กระทบที่นี่
- ตั้งหรือเปลี่ยนแอป: `POST /api/auth/shop-sign-in/app/start {}` → `{ totpURI }` (ใช้ได้ 10 นาที แอปเดิมยังใช้ได้) แล้ว `POST …/app/confirm { code }` → `{ backupCodes[10] }` · เลิกใช้ `POST …/app/remove {}` · passkey ใช้ `/api/auth/passkey/*` เดิม อันแรกได้ `backupCodes` มาด้วย · รหัสสำรองชุดใหม่ `POST /api/auth/two-factor/generate-backup-codes {}` · `/two-factor/enable`, `disable`, `get-totp-uri` ตอบ 404 ที่เว็บร้าน
- ทั้งหมดนี้ต้องเข้าสู่ระบบภายใน 10 นาที (`REAUTH_REQUIRED`) และเมื่อตั้งแล้วต้องเป็น session แบบเข้ม (403 `SHOP_STRONG_SIGN_IN_REQUIRED`) · วิธีสุดท้ายลบไม่ได้ (409 `LAST_SHOP_METHOD`) · ทุกการเปลี่ยนส่ง `email.shop_sign_in` ถึงเจ้าของบัญชี
- เข้าสำเร็จจากเครื่องที่บัญชีนั้นไม่เคยใช้ (0091, `server/lib/shop-devices.js`): `email.shop_new_device` ถึงเจ้าของทุกคนของร้านที่คนนั้นอยู่ · จำเครื่องด้วยค่าสุ่มใน cookie `__Host-cn-shop-device` (httpOnly, 400 วัน) เก็บเป็น SHA-256 ใน `auth."shopDevice"` · ไม่มีผลกับสิทธิ์เข้าระบบ
- เลขหรือรหัสสำรองผิดได้ 5 ครั้งต่อการเข้าหนึ่งครั้ง และ 10 ครั้งติดกันล็อก 15 นาที · เว็บร้านไม่มี "จำเครื่องนี้"

ผู้ใช้ของ Better Auth คือแถวเดียวกับ `core.users` (id เดียวกัน): อีเมลหรือเบอร์ที่มีใน `core.users` อยู่แล้วเข้าสู่ระบบครั้งแรกได้ id เดิม การจองเดิมจึงยังเป็นของคนนั้น และเข้าทางอีเมลหรือเบอร์ของคนเดียวกันก็ได้บัญชีเดียวกัน อีเมลหรือเบอร์ใหม่ได้ผู้ใช้ใหม่ ตารางของ Better Auth อยู่ใน schema `auth` (`db/migrations/0004_better_auth.sql` และคอลัมน์เบอร์โทรใน `0005_phone_sign_in.sql`) และเข้าถึงด้วย role worker เท่านั้น

**อีเมลและ SMS** ทุกข้อความถูกเขียนลง `sys.outbox` ก่อน แล้ว `server/outbox.js` ที่รันอยู่ใน API ส่งออกทันที:

| event | ส่งเมื่อ | ถึงใคร |
|---|---|---|
| `email.sign_in_code` | ขอรหัสเข้าสู่ระบบทางอีเมล | อีเมลนั้น |
| `sms.sign_in_code` | ขอรหัสทาง SMS | เบอร์นั้น (ยังไม่ส่ง รอเลือกผู้ให้บริการ) |
| `email.account_two_factor` | ลูกค้าเปิดหรือปิดยืนยัน 2 ขั้นตอน (ทีมงานได้ `email.staff_two_factor`) | เจ้าของบัญชี |
| `email.staff_new_admin` | มีคนได้เป็น admin: เพิ่มใหม่ เลื่อนจาก support หรือเพิ่มกลับ (0122) | admin ทุกคน |
| `email.staff_team_change` | เพิ่มทีมงานเป็น support หรือเปลี่ยน admin เป็น support (0140) · ใครทำ กับใคร บทบาทอะไร | admin ทุกคน และกระดิ่ง (กระดิ่งมีทุกบทบาท รวมคนที่ได้เป็น admin) |
| `email.staff_wrong_codes` | บัญชีทีมงานถูกใส่รหัสเข้าสู่ระบบผิดครบ 5 ครั้งใน 15 นาที (0140) · 1 ครั้งต่อช่วง ลองต่อเนื่องไม่หยุดเตือนอีกวันละครั้ง · บอกบัญชี ไม่บอกรหัสที่ใส่ | admin ทุกคน และกระดิ่ง |
| `email.booking_fee_checking` | เงินเข้าแล้ว รอคนตรวจ ไม่ต้องจ่ายซ้ำ ครั้งเดียวต่อก้อน (0128) | ลูกค้า |
| `email.staff_new_owner` | ตั้งหรือเปลี่ยนเจ้าของจากเครื่องเซิร์ฟเวอร์ (0123) | admin ทุกคน |
| `email.staff_admin_way` | บัญชี admin ไหน (รวมเจ้าของ) มีวิธีเข้าเพิ่มหรือถูกลบ มีคนเข้าด้วยรหัสสำรอง หรือสร้างรหัสสำรองชุดใหม่ (0146) | admin ทุกคน |
| `email.staff_approved_alone` | เจ้าของอนุมัติเงินออกคนเดียว ฉบับเดียวต่อการกด 1 ครั้ง (0123) | admin ทุกคน |
| `email.staff_money_setting` | แก้ค่าตั้งของเงิน หรือยกเลิกค่าที่รอ (0123) | admin ทุกคน |
| `email.staff_money_alert` | เรื่องเงินที่ทีมงานต้องรู้ รวมตามชนิด (0125) | admin ทุกคน |
| `email.shop_new_device` | คนในร้านเข้าเว็บร้านจากเครื่องใหม่ (0091) | เจ้าของร้านทุกคน คนละฉบับ เฉพาะร้านของตัวเอง · ชื่อบัญชี เวลา อุปกรณ์แบบคร่าวๆ ไม่มี IP |
| `email.booking_confirmed` | จองสำเร็จ: เขียนใน transaction เดียวกับการจอง จองไม่สำเร็จจึงไม่มีอีเมล | อีเมลผู้ติดต่อที่กรอกตอนจอง · มีหมายเลขการจอง PIN วันเวลา ร้าน (โทร แผนที่) ราคา ยกเลิกฟรีถึงเมื่อไร และลิงก์กลับหน้าการจอง (`PUBLIC_URL`) |
| `email.booking_dates_changed` | เปลี่ยนวันสำเร็จ | อีเมลผู้ติดต่อ · วันเดิมกับวันใหม่ ราคาเดิมกับราคาใหม่ และรายละเอียดเหมือนอีเมลยืนยัน (ไม่มี PIN เพราะระบบเก็บแค่ hash จึงบอกว่าใช้ชุดเดิม) |
| `email.booking_refund_sent` | ผู้ให้บริการแจ้งว่าส่งเงินคืนแล้ว ครบทุกก้อนของการจอง ครั้งเดียว (0122) | อีเมลผู้ติดต่อ และกระดิ่ง · ยอดที่คืน ช่องทางเดิม และธนาคารกำลังดำเนินการ |
| `email.booking_cancelled` | ยกเลิกสำเร็จ | อีเมลผู้ติดต่อ · ค่ายกเลิก (หรือฟรี) การจองที่ยกเลิก และปุ่มจองใหม่ |
| `email.shop_booking_new` | จองสำเร็จ | ร้าน: อีเมลของร้าน (`shop.shops.email`) และอีเมลของเจ้าของและผู้จัดการ ไม่ซ้ำกัน หนึ่งแถวต่อคน · ชื่อ เบอร์ อีเมล ใบขับขี่ของลูกค้า วันเวลา รถ บริการเสริม ที่ส่งรถ คำขอพิเศษ เงินที่ต้องเก็บ มัดจำ ค่าคอมมิชชัน และปุ่มไปหน้าการจองนั้นในเว็บสำหรับร้าน `/partner/#/bookings/<ref>` (ไม่มี PIN) |
| `email.shop_booking_dates_changed` | เปลี่ยนวันสำเร็จ | ร้าน · วันเดิมกับวันใหม่ ยอดเดิมกับยอดใหม่ |
| `email.shop_booking_addons_added` | ลูกค้าเพิ่มบริการเสริมหลังจอง (0025) | ร้าน · รายการที่เพิ่ม ยอดที่เก็บเพิ่มที่ร้าน ที่ส่งรถและเที่ยวบิน/เรือ |
| `email.shop_booking_cancelled` | ยกเลิกสำเร็จ | ร้าน · เหตุผลที่ลูกค้าให้ ค่ายกเลิก และบอกว่ารถกลับมาว่างในปฏิทินแล้ว |
| `email.shop_extension_asked` · `email.shop_extended` | ลูกค้าขอเช่าต่อ · วันคืนรถเปลี่ยนแล้ว (0099) ไม่มียอดค่าจอง |
| `email.booking_extension` | ผลคำขอเช่าต่อถึงลูกค้า `result`: accepted, declined, sold_out, expired (0099) |
| `email.shop_tax_invoice` | ลูกค้าขอใบกำกับภาษีหลังจอง หรือส่งข้อมูลที่แก้แล้ว (0082) ยกเลิกแล้วขอใหม่ได้อีเมลไม่เกิน 3 ครั้งต่อการจองใน 1 วัน ขอพร้อมการจอง: บอกในอีเมล `email.shop_booking_new` แทน | ร้าน · บอกว่าออกได้เลยหรือรอรับเงิน พร้อมปุ่มไปหน้า `#/tax-invoices` (ไม่มีข้อมูลผู้ซื้อในอีเมล) |
| `email.tax_invoice_issued` | ร้านออกใบกำกับภาษีแล้ว (0082) | อีเมลที่ลูกค้าให้ไว้ในคำขอ (อาจเป็นฝ่ายบัญชี) · เลขที่ วันที่ ยอด และปุ่มเปิดเอกสารที่ไม่ต้องเข้าสู่ระบบ |
| `email.tax_invoice_fix` | ร้านขอให้แก้ข้อมูลผู้ซื้อ (0082) | อีเมลผู้ติดต่อของการจอง · แก้อะไร และปุ่มเปิดฟอร์ม (`#/trips/<ref>?tax=1`) |
| `email.shop_invite` | ร้านเชิญเข้าทีม (0030) | อีเมลที่ได้รับเชิญ · ชื่อร้าน บทบาท ผู้เชิญ วันหมดอายุ และปุ่มไปเว็บสำหรับร้าน · ภาษาตามภาษาอีเมลของร้าน |

**ภาษาของอีเมล** อีเมลถึงลูกค้าเป็นภาษาไทยหรืออังกฤษตาม `core.users.language` ซึ่งตั้งตอนสมัครจากภาษาที่เว็บใช้อยู่ (cookie `cn-lang` ที่เว็บตั้ง ถ้าไม่มีใช้ `Accept-Language`: ไทยหรือไม่ระบุ = ไทย อย่างอื่น = อังกฤษ) และเปลี่ยนได้ที่บัญชีของฉันหรือปุ่มภาษาบนเว็บ · รหัสเข้าสู่ระบบใช้ภาษาของเว็บตอนขอรหัส (`langFrom()` ใน `server/better-auth.js`) · อีเมลการจองภาษาอังกฤษใช้ชื่อร้าน แพ็กเกจ และบริการเสริมภาษาอังกฤษ · อีเมลถึงร้านเป็นภาษาที่ร้านเลือก (`shop.shops.language` th/en ตั้งใน `PUT /api/partner/details { language }` หรือ `PUT /api/partner/language { language }` ทั้งคู่บันทึก audit) · ข้อความทั้งหมดอยู่ใน `server/messages.js`

การจองทำในชื่อลูกค้าใต้ Row Level Security ซึ่งไม่เห็นอีเมลของเจ้าของร้าน อีเมลของร้านจึงเขียนผ่าน `booking.queue_shop_mail()` (`0006_shop_mail.sql`, SECURITY DEFINER) ที่ตอบแค่จำนวนผู้รับ ไม่ส่งที่อยู่กลับ และรับเฉพาะลูกค้าของการจองนั้นหรือพนักงานร้าน


- **อีเมล** ส่งผ่าน [Resend](https://resend.com) เมื่อใส่ `RESEND_API_KEY` และ `MAIL_FROM` ใน `.env` (ต้องยืนยันโดเมนใน Resend ก่อน) แพ็กเกจฟรีส่งได้วันละ 100 ฉบับ เดือนละ 3,000 ฉบับ ข้อความและหน้าตาอีเมลอยู่ใน `server/messages.js`
- **SMS** ยังไม่ได้เลือกผู้ให้บริการ รหัส SMS จึงรออยู่ใน outbox (เครื่องทดลองแสดงให้ในหน้าเข้าสู่ระบบ)
- ส่งไม่สำเร็จจะลองใหม่ ห่างขึ้นเรื่อย ๆ (10 วินาที ถึง 12 ชั่วโมง สูงสุด 8 ครั้ง) ถ้าผู้ให้บริการปฏิเสธ (เช่น อีเมลผิด) หรือรหัสหมดอายุแล้ว จะเลิกส่งทันที ดูได้จาก `published_at is null and attempts >= 8` และ `last_error`
- รัน API หลายตัวพร้อมกันได้ แต่ละแถวถูกจองด้วย `FOR UPDATE SKIP LOCKED` และส่ง idempotency key ไปที่ Resend อีเมลจึงไม่ซ้ำ · `OUTBOX=off` ให้ API ตัวนั้นไม่ส่ง
- ส่งแล้วลบรหัสเข้าสู่ระบบและ PIN ออกจากแถว (ยกเว้นเครื่องทดลอง) ตารางจึงไม่เก็บรหัสที่ยังใช้ได้
- **ดูอีเมลในเครื่องทดลอง** (`DEV_LOGIN=1`) โดยไม่ต้องส่งจริง: เปิด `/api/dev/emails` แล้วกดดูแต่ละฉบับ (`?text=1` ดูแบบข้อความล้วน)

**ของทดลอง** (`DEV_LOGIN=1` เท่านั้น server ไม่ยอมเปิดถ้า `NODE_ENV=production`): รหัสพิมพ์ใน log ของ API และหน้าเข้าสู่ระบบแสดงให้ · `GET /api/dev/last-code?email=` หรือ `?phone=+66...` · `POST /api/auth/dev/sign-in { email }` เข้าเป็นผู้ใช้ที่มีอยู่ทันที (ตอบ `token`)

ผู้ใช้ในข้อมูลตัวอย่าง: `demo@example.com` (ผู้ใช้ทดลอง และเจ้าของร้านนิมมาน วีลส์) · `reviewer1@example.com` ถึง `reviewer10@example.com`

## Endpoint

### ทุกคน

| Method | Path | ทำอะไร |
|---|---|---|
| GET | `/api/health` | ตรวจว่า API และฐานข้อมูลทำงาน |
| GET | `/api/settings` | ค่าตั้งค่ากลางของแพลตฟอร์ม `{ settings: { 'commission.rate': 0.12, 'insurance.small_per_day': 8000, 'review.days': 30, ... } }` (ตาราง `sys.settings`, ทีมงานแก้ในหลังบ้าน) · เงินเป็นสตางค์ percent เป็น 0–1 · เก็บในแคช 1 นาที ทั้งเบราว์เซอร์และเซิร์ฟเวอร์ (`server/lib/settings.js`) · เว็บโหลดตอนเปิด แล้วส่งให้ `applySettings` ใน `src/config.js` (ค่าในไฟล์นั้นเป็นค่าเริ่มต้นสำหรับเดโมที่ไม่ต่อเซิร์ฟเวอร์) · **ไม่ส่ง `booking_fee.*`** ลูกค้าเห็นค่าจองเป็นบาทเท่านั้น (0085) · ไม่ส่ง `money.*` การรับและคืนเงิน (0120) |
| GET | `/api/cities` | จุดหมาย จำนวนร้าน ราคาเริ่มต้น รูป |
| GET | `/api/models` | ประเภทรถ รุ่น บริการ |
| GET | `/api/search?city=cnx&from=&to=&pick=10:00&drop=10:00&sort=rec\|price\|score\|near&type=scooter,maxi&facilities=delivery&maxPerDay=30000` | ร้านในจุดหมายพร้อมรุ่นที่ว่างทุกวันและราคาทุกแพ็กเกจ ร้านที่รถเต็มอยู่ท้าย · `sponsored` = ร้านที่ซื้อโฆษณา เรียงตามราคาประมูล |
| GET | `/api/shops/:slug?from=&to=&pick=&drop=` | `vatRegistered` (มีในผลค้นหา รายชื่อร้าน และร้านที่บันทึกด้วย) ทีมงานตรวจ ภ.พ.20 ของร้านผ่านแล้ว: ข้างราคาเขียน "รวม VAT แล้ว" ถ้าไม่ใช่เขียน "ราคาสุทธิ" (0081) · หน้าร้าน: รูปพร้อมเครดิต บริการ บริการเสริม คะแนนย่อย รีวิวล่าสุด และตารางรถว่าง (เมื่อใส่วันที่) · `bookedLast24h` จำนวนการจองของร้านใน 24 ชม. ที่ผ่านมา (`booking.shop_recent_bookings`, 0017) · `reviewTopics` จำนวนรีวิวของแต่ละหัวข้อ `{ bike: n, … }` (`REVIEW_TOPICS` ใน `src/config.js`) |
| GET | `/api/rates` | อัตราแลกเปลี่ยนสำหรับแสดงราคาในสกุลอื่น (แสดงเท่านั้น ร้านคิดเงินเป็นบาท): `{ base: 'THB', date, source: 'ECB', rates: { USD: 0.0295, … } }` ต่อ 1 บาท จากอัตราอ้างอิงรายวันของธนาคารกลางยุโรป เก็บในหน่วยความจำ 6 ชั่วโมง ถ้ายังดึงไม่ได้สักครั้งตอบ 503 `rates_unavailable` (หน้าเว็บจะแสดงเป็นบาท) · `RATES_URL=off` ปิดการดึง (`server/rates.js`) |
| POST | `/api/ads/events` `{ shop, kind: view\|click, placement: search_top\|search_inline, session }` | การ์ดโฆษณาของร้านในผลการค้นหาถูกเห็น (ครึ่งการ์ดบนจอ 1 วินาที) หรือถูกกด ไม่ต้องเข้าสู่ระบบ ไม่เก็บข้อมูลส่วนตัว: `session` เป็นค่าสุ่มของแท็บ (16–64 ตัว) เก็บแค่ hash · นับการแสดงผล 1 ครั้งต่อชั่วโมง และคลิกที่คิดเงิน 1 ครั้งต่อวัน ต่อแท็บต่อร้าน (คลิกซ้ำบันทึก 0 บาท) ราคาคลิกคือราคาของร้านตอนนั้น ร้านที่ปิดโฆษณาไม่นับ → `{ ok }` · 120 ครั้งต่อนาทีต่อ IP (0029) |
| POST | `/api/ad-requests` `{ brand, name, email, phone?, message? }` | ขอเรทการ์ดโฆษณา (0119): เก็บและส่งอีเมลถึงทีมงาน · อีเมลเดิมภายใน 1 ชั่วโมง = คำขอเดิม `{ already: true }` · เครือข่ายละ 5 คำขอต่อชั่วโมง และรวมทุกคน 60 คำขอต่อชั่วโมง เกินตอบ 429 `too_many_requests` (นับในฐานข้อมูล `sys.rate_counters` ไม่เก็บ IP, 0136) · 503 `team_unreachable` |
| POST | `/api/bookings/find` `{ ref, pin }` | หาการจองโดยไม่ต้องเข้าสู่ระบบ (หน้า "หาการจองของฉัน"): หมายเลขการจอง (มีหรือไม่มีจุดก็ได้) และ PIN ตรงกัน → สรุปการจองสำหรับอ่าน และบัญชีที่ใช้จองแบบปิดบางส่วน (`r•••@example.com`) ไม่มีชื่อ เบอร์ หรืออีเมลเต็ม · หมายเลขผิดและ PIN ผิดตอบเหมือนกัน (404 `not_found`) · ลองผิดได้ 5 ครั้งใน 15 นาที และ 10 ครั้งต่อวันต่อหมายเลข 30 ครั้งใน 15 นาทีต่อ IP แล้วตอบ 429 `too_many_tries` (นับในฐานข้อมูล ทุกเครื่อง API ใช้ตัวนับเดียวกัน: 0034_rate_counters) |
| GET | `/api/shops/:slug/reviews?limit=&offset=&sort=new\|high\|low&band=great\|good\|okay\|poor&lang=th\|en&topic=` | รีวิวทั้งหมด (หน้าละไม่เกิน 50) เรียงใหม่สุด คะแนนสูงไปต่ำ หรือต่ำไปสูง กรองช่วงคะแนน (`REVIEW_BANDS` ใน `src/config.js`: 9+, 7–8.9, 5–6.9, ต่ำกว่า 5) ภาษา และหัวข้อ (`topic` = คีย์ของ `REVIEW_TOPICS`: รีวิวที่ข้อความมีคำของหัวข้อนั้น) · ตอบ `{ reviews, total, counts: { band, lang } }` (`total` = จำนวนที่ตรงตัวกรอง, `counts` = จำนวนในแต่ละช่วงและภาษา ใช้แสดงบนปุ่มกรอง) · แต่ละรีวิวมี `shopReply` |
| GET | `/api/shops/:slug/questions?limit=&offset=` | คำถามจากนักเดินทางที่ร้านตอบแล้ว ใหม่สุดก่อน (หน้าละไม่เกิน 50) `{ questions: [{ id, body, language, answer, askedAt, answeredAt }], total }` ไม่มีชื่อคนถาม |
| GET | `/api/tours?city=&shop=&category=` | ทริปที่ขายอยู่ของร้านที่เปิด (0024) ต้องมี `city` (รหัสหรือ slug) หรือ `shop` (slug) (`422 city_or_shop`) · `category`: `snorkel\|dive\|island\|fishing\|land` · ราคา `adultPrice`, `childPrice` เป็นสตางค์ `pricing: person\|group` · `bookedWeek`: จำนวนการจองที่ไม่ยกเลิกใน 7 วันที่ผ่านมา (หน้ากิจกรรม "ยอดนิยมช่วงนี้") |
| GET | `/api/tours/:city/:slug` | ทริปเดียว พร้อมรอบ (`departures: [{ id, start, end, days (0 = อาทิตย์), label, seats }]`) |
| GET | `/api/tours/:city/:slug/days?from=&to=` | ที่ว่างแต่ละวัน (ไม่เกิน 62 วัน) `{ from, to, days: { 'YYYY-MM-DD': [{ departureId, start, left, closed }] } }` · รอบที่ใกล้ออกเกินไปไม่แสดง |
| GET | `/api/packages?city=&shop=` | แพ็กเกจรถ + ทริปที่ขายอยู่ (0026) ของร้านที่เปิด และทริปที่ขึ้นเว็บแล้ว `{ packages: [{ id, uuid, shopId, shop, city, model, modelName, perDay, minDays, off: { type: baht\|percent, value (สตางค์ หรือ %) }, title, trip }] }` · `perDay` เป็นสตางค์ (ราคาฐานต่ำสุดของรุ่นในร้าน) |
| GET | `/api/guides/:city` | คู่มือของจุดหมาย (`catalog.cities.slug`, 0020): `{ city, districts: [{ slug, nameTh, nameEn, nameZh, lat, lng, shops }], places: [{ slug, kind: airport\|pier\|bus\|train, code, ... , shops }], tips }` · `shops: [{ shop, m }]` เฉพาะร้านที่หน้านั้นแสดง (ย่าน: ในรัศมี 3 กม. · สถานที่: 6 ร้านแรก, `nearShops` ใน `src/data/guides.js`) ใกล้สุดก่อน ระยะเส้นตรงเป็นเมตรจากฐานข้อมูล (ตัวเลขเดียวกับหน้าใน `server/seo.js`) · `tips` เฉพาะที่เผยแพร่ของร้านที่เปิดอยู่ (`section, scope: city\|district\|place, area, language, body, sourceUrl, reviewedAt, shopSlug, shopNameTh, shopNameEn`) · cache 60 วินาที |

### ผู้ใช้ที่ล็อกอิน

| Method | Path | ทำอะไร |
|---|---|---|
| GET | `/api/sign-in-methods` | วิธีเข้าสู่ระบบที่เปิดอยู่ `{ email, phone, passkey, google, line, dev, twoFactor }` (ไม่ต้องล็อกอิน) |
| GET | `/api/config` | สิ่งที่เว็บควรเปิดให้ใช้ `{ payments, partnerUrl?, siteUrl? }` (ไม่ต้องล็อกอิน) · `payments` เป็น false จนกว่าจะตั้ง `PAYMENTS=on` เมื่อต่อระบบชำระเงินแล้ว: ระหว่างนั้นไม่มีแพ็กเกจที่ต้องจ่ายตอนจองในผลค้นหาและหน้าร้าน และ `POST /api/bookings` ที่ส่ง `paymentMode: 'pay_now'` ได้ 422 `payments_not_ready` · `partnerUrl` และ `siteUrl` มีเมื่อเว็บร้านอยู่ที่อยู่ของตัวเอง |
| POST | `/api/auth/phone-number/send-otp` `{ phoneNumber }` | ส่งรหัสทาง SMS (Better Auth) |
| POST | `/api/auth/phone-number/verify` `{ phoneNumber, code }` | เข้าสู่ระบบด้วยรหัส SMS ครั้งแรกสร้างผู้ใช้ให้ (Better Auth) |
| POST | `/api/auth/email-otp/send-verification-otp` `{ email, type: "sign-in" }` | ส่งรหัสทางอีเมล (Better Auth) |
| POST | `/api/auth/sign-in/email-otp` `{ email, otp }` | เข้าสู่ระบบด้วยรหัส (Better Auth) |
| POST | `/api/auth/sign-in/social` `{ provider: "google"\|"line", callbackURL }` | ได้ `url` ไปหน้า Google/LINE (Better Auth) |
| GET / POST | `/api/auth/passkey/` `generate-register-options`, `verify-registration`, `generate-authenticate-options`, `verify-authentication`, `list-user-passkeys`, `delete-passkey` | ลงทะเบียนและใช้ passkey (Better Auth ผ่าน `@better-auth/passkey/client`) · ทางอื่นของปลั๊กอินตอบ 404 |
| GET | `/api/auth/staff-setup/status` | ทีมงานหลังบ้าน: `{ open }` เบราว์เซอร์นี้ใส่รหัสตั้งค่าถูกแล้วและยังตั้งวิธีเข้าได้ไหม (0130) |
| POST | `/api/auth/staff-setup/code` `{ code }` | ใส่รหัสตั้งค่า ต้องเข้าด้วยรหัสทางอีเมลไม่เกิน 10 นาที · ถูก: ลบ passkey และแอปเดิม ออกจากระบบทุกเครื่อง ได้ session ใหม่และตั๋ว 30 นาทีในคุกกี้ แล้วเพิ่ม passkey หรือแอปตามปกติ วิธีแรกเสร็จ = เข้าหลังบ้านได้ · `400 SETUP_CODE_WRONG { left }` / `400 SETUP_CODE_SHAPE` (ไม่ครบ 12 ตัว ไม่นับ) / `409 SETUP_CODE_LOCKED` (ผิดครบ 5) / `409 SETUP_CODE_EXPIRED` / `409 SETUP_CODE_NONE` / `403 EMAIL_SIGN_IN_REQUIRED` |
| — | วิธีเข้าของบัญชีทีมงาน | เพิ่มหรือลบ passkey และแอปที่เว็บไหนก็ใช้กติกาเดียวกัน: ยังไม่ได้ตั้ง `403 STAFF_SETUP_CODE_REQUIRED` · ตั้งแล้วแต่ไม่ได้เข้าด้วย passkey หรือรหัสคู่กับแอป `403 PASSKEY_SESSION_REQUIRED` · วิธีสุดท้าย `409 LAST_SIGN_IN_METHOD` (เว็บร้าน `LAST_SHOP_METHOD`) |
| — | เลขจากแอป (0131) | 1 เลขใช้ได้ครั้งเดียวต่อบัญชี ทุกเว็บ ใช้ซ้ำได้ `409 APP_NUMBER_USED` ไม่นับเป็นการใส่ผิด ให้รอเลขถัดไป |
| POST | `/api/auth/sign-out` `{}` | ออกจากระบบ |
| GET | `/api/me` | ข้อมูลผู้ใช้ ร้านที่เป็นพนักงาน และคำเชิญร่วมทีมที่ส่งถึงอีเมลนี้ `invites: [{ id, shopId, slug, nameTh, role, invitedBy, expiresAt }]` (`{ user: null }` เมื่อยังไม่ได้เข้าสู่ระบบ) |
| POST | `/api/me/invites/{id}/accept` · `/decline` | รับหรือไม่รับคำเชิญร่วมทีมของร้าน (ต้องเข้าสู่ระบบด้วยอีเมลที่ได้รับเชิญ) · ตอบ `{ shops, invites }` · `unknown_invite`, `invite_expired` (0030) |
| POST | `/api/bookings` | จอง (ดูตัวอย่างด้านล่าง) · ตัดรถว่างทุกวันในธุรกรรมเดียว ถ้าไม่พอได้ `409 sold_out` · ตอบ PIN ครั้งเดียว |
| GET | `/api/me/bookings?tab=upcoming\|past\|cancelled` | การจองของฉัน |
| GET | `/api/bookings/:ref` | รายละเอียดการจอง พร้อม `cancelFeeNow` (ถ้ายกเลิกตอนนี้เสียเท่าไร) · ชื่อภาษาอังกฤษ `shopNameEn`, `planNameEn`, `addons[].nameEn` และ `customerLanguage` (ภาษาของอีเมลถึงลูกค้า) |
| GET | `/api/bookings/:ref/payment` | สถานะการจ่ายค่าจอง (0088) `{ refNo, status, feePayment, payTotal, payAtShopAmount, items, trips, simulate, payHere, feeMoney, ... }` · `payHere` = ตอนนี้กดจ่ายได้ไหม · `feePayment: { status: awaiting\|paid\|expired\|unpaid, amount, paidAmount, paidAt, expiresAt, leftSeconds, linked? }` (`linked` = เคยได้ลิงก์จ่ายเงิน จึงบอกว่า "ยังไม่มีการเก็บเงิน" ไม่ได้) · นับถอยหลังจาก `leftSeconds` ไม่ใช่นาฬิกาเครื่องลูกค้า |
| POST | `/api/bookings/:ref/simulate-payment` | **เครื่องทดลองเท่านั้น** (`FEE_PAYMENTS=simulate`) จำลองว่าจ่ายค่าจองแล้ว → การจองที่ยืนยันแล้วพร้อม `pin` และ `tourBookings: [{ ref, pin }]` · 409 `payment_expired`, `payment_not_needed` · เครื่องจริงไม่มีเส้นทางนี้ (404) |
| POST | `/api/bookings/:ref/pay` `{ change? }` | ขอหน้าจ่ายเงินของผู้ให้บริการ (0121 · มีเมื่อเปิดผู้ให้บริการแล้ว) · ส่วนที่เกินวันต่อฟรีใช้เลขการจองของส่วนนั้น · ส่วนต่างเลื่อนวันส่ง `change` = `dateChange.id` · `200 { state: 'open', url, expiresAt, leftSeconds }` · `202 { state: 'preparing' }` = กำลังเตรียม ขอใหม่ใน 2-3 วินาที กดซ้ำได้ลิงก์เดิมเสมอ · `409 payment_expired \| change_expired \| payment_not_needed \| payment_checking` (มีเงินเข้าแล้วและรอคนตรวจ) · `503 fee_payments_off \| payment_unavailable` · `url` มีในคำตอบนี้ที่เดียว |
| POST | `/api/bookings/:ref/pay/check` `{ change? }` | ลูกค้ากลับมาจากหน้าจ่ายเงิน: ให้ถามผู้ให้บริการเร็วขึ้น ไม่เกิน 1 ครั้งต่อ 5 วินาทีต่อลิงก์ · `202 { state: 'asking', linked, answered, used, late, review }` การกลับมาไม่ใช่หลักฐานว่าจ่ายแล้ว |
| GET | `/api/bookings/:ref/pay` `?dates=1` | ข้อเท็จจริงของลิงก์ล่าสุด ไม่ถามใคร: `linked` เคยได้ลิงก์ · `answered` ผู้ให้บริการตอบล่าสุดกี่วินาทีก่อน (null = ยังไม่ตอบ) · `used` เงินเข้าและใช้แล้ว · `late` มาช้าแล้วยืนยันได้ · `review` รอคนตรวจ · `dates=1` = ของคำขอเลื่อนวันล่าสุด |
| GET | `/pay/back/:ref` · `/pay/back/:ref/dates` | ที่ที่หน้าของผู้ให้บริการพาลูกค้ากลับมา ทั้งจ่ายแล้วและไม่จ่าย → 302 ไปหน้าการจองของเว็บนี้เท่านั้น ไม่บอกผลการจ่าย |
| POST | `/api/bookings/:ref/cancel` `{ reason?, expected?: { refund, fee } }` | ยกเลิกแล้วคืนรถเข้าระบบ · `expected` = เงื่อนไขที่หน้าเว็บแสดง (จาก `cancelNow`, สตางค์) ไม่ตรงกับตอนนี้ หรือไม่ส่งมาทั้งที่ลูกค้าจะเสียเงิน = `409 terms_changed` `{ terms: { paid, refund, fee } }` และยังไม่ยกเลิก |
| POST | `/api/bookings/:ref/addons` `{ addons: [code], deliveryAddress?, arrivalNote? }` | เพิ่มบริการเสริมในการจองที่ยืนยันแล้ว ถึง 2 ชม. ก่อนรับรถ (0025) จ่ายที่ร้าน: ยอดเข้า `totalAmount` และ `payAtShopAmount` · `200 { booking, added, amount }` · `409 too_late \| not_changeable \| addon_already_booked` · `422 unknown_addon \| delivery_address_required` |
| GET | `/api/bookings/:ref/change-dates?from=&to=&pick=&drop=` | ถ้าเปลี่ยนเป็นวันนี้: ว่างไหม (`available`, `short` = รุ่นที่ไม่พอ) ยอดใหม่ (`totalAmount`, `difference`) · รถของการจองนี้เองนับเป็นว่างให้ตัวเอง · ไม่เปลี่ยนอะไร · ร้านที่กำลังปิดถาวร วันคืนใหม่เกินวันปิด (หรือวันคืนเดิม ถ้าช้ากว่า): 409 `shop_closes` พร้อม `last` ทั้ง GET และ POST |
| POST | `/api/bookings/:ref/change-dates` `{ from, to, pick?, drop? }` | เปลี่ยนวัน: รถรุ่นเดิม แพ็กเกจเดิม ราคาของวันใหม่ (รวมส่วนลดเช่ายาว) คืนรถวันเดิมและตัดรถวันใหม่ในธุรกรรมเดียว ไม่พอได้ `409 sold_out` และการจองยังเป็นวันเดิม · เฉพาะการจองที่ยืนยันแล้วและไม่มีแพ็กเกจไม่คืนเงิน (`409 not_changeable`) |
| GET | `/api/bookings/:ref/alternatives` | จองซ้อนที่ร้านจัดการไม่ทันกำหนด: ร้านอื่นในเมืองเดียวกันที่มีรถว่างวันเดียวกัน เรียงตามระยะทาง (`awayKm`, `sameBikes`, รุ่นพร้อมแพ็กเกจและราคา) |
| POST | `/api/bookings/:ref/move` `{ shop, lines: [{ model, plan, qty }] }` | ย้ายไปร้านนั้น: สร้างการจองใหม่ การจองเดิมยกเลิกโดยไม่มีค่าธรรมเนียม (`moved_to_booking_id`) ได้อีเมลทั้งสองร้านและลูกค้า · ใช้ได้เมื่อเลยกำหนดแล้วเท่านั้น |
| POST | `/api/bookings/:ref/review` `{ score?, aspects?: { bike, clean, staff, value, handover }, body?, language? }` | รีวิวการจองที่คืนรถแล้ว (ครั้งเดียว) · รีวิวได้ภายใน `review.days` วันหลังคืนรถ (ค่าตั้งค่ากลาง ค่าเริ่มต้น 30 นับจากเวลาที่ร้านรับรถคืนจริง) หลังจากนั้นตอบ 409 `review_closed` · การจองของฉัน (`/api/me/bookings?detail=1`) มี `review.status`, `review.shopReply`, `review.shopRepliedAt` ให้หน้า "รีวิวของฉัน" |
| GET | `/api/bookings/:ref/tax-invoice` | ใบกำกับภาษีเต็มรูปของการจองนี้ (0082) `{ request: { status: requested\|fix\|issued, state, fixReason, requestedAt, docNo, issuedOn, buyer }, doc }` · `state` คิดจากการจอง: `later` ยังไม่ได้รับเงิน · `todo` ร้านออกได้แล้ว · `fix` รอลูกค้าแก้ · `done` ออกแล้ว · `credit` ยกเลิกหลังออก · `gone` ยกเลิกก่อนออก · `unable` ร้านออกให้ยอดนี้ไม่ได้ (วันที่รับเงินไม่อยู่ในช่วงที่จด VAT) · ไม่เคยขอ = `request: null` |
| PUT | `/api/bookings/:ref/tax-invoice` `{ type: person\|company, name, taxId?, branchCode?, address: { houseNo, moo?, building?, soi?, road?, province, district, subdistrict, postcode }, email }` | ขอหรือแก้ข้อมูลผู้ซื้อ ได้จนถึงวันคืนรถและก่อนร้านออก · เฉพาะร้านที่ ภ.พ.20 ผ่านการตรวจ (`409 tax_invoice_unavailable`) และวันที่จ่ายเงินอยู่ในช่วงที่จด (`409 tax_invoice_unable`) · `409 tax_invoice_issued` · `409 tax_invoice_closed` · ขอพร้อมการจองได้: ใส่ `taxInvoice` แบบเดียวกันใน `POST /api/bookings` |
| DELETE | `/api/bookings/:ref/tax-invoice` | ไม่รับใบกำกับภาษีแล้ว ลบข้อมูลผู้ซื้อออกจากฐานข้อมูล (ออกแล้วลบไม่ได้) |
| GET | `/api/bookings/:ref/tax-invoice/file` | PDF ที่ร้านแนบ (เจ้าของการจอง) |
| POST | `/api/tax-invoice/open` · `/api/tax-invoice/file` `{ token }` | เปิดเอกสารที่ออกแล้วจากลิงก์ในอีเมล ไม่ต้องเข้าสู่ระบบ (`unknown_link`) · ฐานข้อมูลเก็บเฉพาะ hash ของรหัส |
| GET | `/api/me/questions?shop=slug` | คำถามที่ฉันถาม (ทุกสถานะ open/answered/hidden) ร้านเดียวหรือทุกร้าน |
| POST | `/api/shops/:slug/questions` `{ body, language? }` | ถามร้าน 5–500 ตัวอักษร ขึ้นเป็น open ยังไม่แสดงในหน้าร้าน · 429 `too_many_questions` เมื่อมีคำถามรอตอบที่ร้านนี้ 3 ข้อ หรือถามเกิน 10 ข้อใน 24 ชม. |
| GET / PUT / DELETE | `/api/me/saved`, `/api/me/saved/:slug` | ร้านที่บันทึก |
| GET | `/api/me/notifications?limit=30` | กระดิ่ง: `{ items: [{ id, kind, title, body, link, readAt, createdAt }], unread }` ใหม่สุดก่อน · เป็นภาษาของบัญชีตอนที่เขียน (ยกเว้น 3 เรื่องจาก PMS ยังเป็นไทย) · เขียนเมื่อจอง เปลี่ยนวัน ยกเลิก (ตัวเอง) และเมื่อร้านส่งมอบรถ รับคืน บันทึกว่าไม่มารับ หรือตอบข้อความ (ร้านแจ้งผ่าน `core.notify_customer` ใน `0007_notifications.sql` ได้เฉพาะลูกค้าของร้านตัวเอง ข้อความจากร้านเดียวกันที่ยังไม่อ่านรวมเป็นแถวเดียว) |
| POST | `/api/me/notifications/read` | `{ ids: [...] }` ทำว่าอ่านแล้ว ไม่ส่ง ids = ทั้งหมด → `{ marked }` |
| GET / PATCH | `/api/me/profile` | บัญชีของฉัน: ชื่อ ชื่อที่แสดง ประเทศ ใบขับขี่ ภาษา สกุลเงินที่แสดง (`currency` หนึ่งใน `src/currency-list.js`) และการรับอีเมล (`emailReminders`, `emailReviewRequests`, `emailTripIdeas` ทริปแนะนำในอีเมลเตือนวันรับรถ, `marketingOptIn`) · แก้อีเมลหรือเบอร์ที่นี่ไม่ได้ (422) |
| GET | `/api/me/export` | ดาวน์โหลดข้อมูลทั้งหมดของฉันเป็น JSON (PDPA สิทธิขอสำเนา) |
| POST | `/api/me/delete` | ปิดบัญชี `{ confirm: 'DELETE' }` · 409 `active_bookings` ถ้ายังมีการจองที่ยังไม่จบ, 409 `shop_member` ถ้ายังเป็นพนักงานร้าน, 409 `staff_member` ถ้ายังเป็นทีมงานหลังบ้าน, 409 `refund_waiting { amount }` ถ้ายังมีเงินคืนที่ทีมงานต้องโอน · ลบข้อมูลส่วนตัว passkey และ session ทั้งหมด การจองเดิมยังอยู่กับร้านแต่ไม่ผูกกับบัญชี |
| GET / POST | `/api/auth/list-sessions`, `/api/auth/revoke-session`, `/api/auth/revoke-other-sessions`, `/api/auth/passkey/list-user-passkeys`, `/api/auth/passkey/delete-passkey` | อุปกรณ์ที่เข้าสู่ระบบอยู่และ passkey (endpoint ของ Better Auth ใช้ในหน้า บัญชีของฉัน › ความปลอดภัย) |
| GET | `/api/me/threads`, `/api/me/threads/:id` | แชตกับร้าน (เปิดอ่านแล้วล้างจำนวนที่ยังไม่อ่าน) · `open` = เห็นช่องทางติดต่อและรูปของร้านได้ (มีการจองที่ยืนยันกับร้านนี้) · `sendOpen` = ร้านเห็นของลูกค้าได้ (ยังไม่พ้น `booking.contact_days` วันหลังคืนรถ) จึงส่งรูปได้ (`server/lib/chat.js`) |
| POST / GET | `/api/me/threads/images` (multipart `shop`, `file`) · `/api/me/threads/images/:message` | ส่งรูปได้เมื่อ `sendOpen` ไม่งั้น 409 `chat_images_closed` · ดูได้เมื่อ `open` ไม่งั้น 404 |
| — | ช่องทางติดต่อในแชต (0096) | ยังไม่มีการจองที่ยืนยัน: เบอร์ บัญชี อีเมล และลิงก์เป็น `[ช่องทางติดต่อจะแสดงเมื่อจ่ายค่าจองแล้ว]` · มีแล้ว: เฉพาะลิงก์ที่ไม่ใช่ Google Maps เป็น `[ซ่อนลิงก์เพื่อความปลอดภัย]` · บังตอนบันทึก ต้นฉบับอยู่ใน `msg.message_originals` อ่านได้เฉพาะหลังบ้าน · ส่ง `Idempotency-Key` เดิมซ้ำได้ข้อความเดิม |
| POST | `/api/me/threads` `{ shop, booking?, body }` | ส่งข้อความถึงร้าน (สร้างบทสนทนาให้ในข้อความแรก) → `{ threadId, message, autoReply }` · `autoReply` คือคำตอบอัตโนมัติของร้าน (`sender_type: auto_reply`) เมื่อร้านเปิดไว้ จากข้อมูลร้าน (`src/data/auto-reply.js`) ในภาษาที่ลูกค้าพิมพ์ เรื่องอื่นตอบว่าได้รับแล้วไม่เกิน 1 ครั้งใน 6 ชม. ต่อบทสนทนา ไม่มีคำตอบ = `null` |

```json
POST /api/bookings
{
  "shop": "nimman-wheels", "from": "2027-01-10", "to": "2027-01-13", "pick": "10:00", "drop": "10:00",
  "lines": [{ "model": "click125", "plan": "full", "qty": 2 }],
  "addons": ["helmet2"],
  "guest": { "firstName": "ผู้ใช้", "lastName": "ทดลอง", "email": "demo@example.com", "phone": "+66812345678", "countryCode": "TH", "licenceType": "th" },
  "rider": { "firstName": "Anna", "lastName": "Schmidt" },
  "paymentMode": "at_shop", "deliveryAddress": "Kata Palm Resort", "arrivalNote": "TG 225", "specialRequest": "หมวกไซซ์ L"
}
```

`rider` ใส่เมื่อจองให้คนอื่น (เหมือน "I'm booking for someone else" ของ Booking.com) ไม่ใส่ = ผู้จองขับเอง · `guest` คือผู้จอง ได้อีเมลยืนยันและ PIN และเป็นคนที่ร้านติดต่อ ส่วนผู้ขับขี่ต้องแสดงบัตรและใบขับขี่ของตัวเองที่ร้าน · รายละเอียดการจองตอบ `guest.riderFirstName`, `guest.riderLastName` (null เมื่อผู้จองขับเอง) และรายการการจองของร้านใช้ชื่อผู้ขับขี่เป็น `guest` (`0012_booking_rider.sql`)

**ปิดไว้สำหรับวันเปิดใช้จริง (`server/lib/switches.js`):** ค่าเริ่มต้นปิดทั้งสามอย่าง เปิดด้วยค่าติดตั้งเครื่องทดลองเท่านั้น
- `SELL_PLANS` ขายแค่แพ็กเกจ `flex` · `full` และ `nonref` ไม่อยู่ในคำตอบใด และตอบ 422 `unknown_plan` เมื่อขอราคา จอง หรือย้ายร้าน แม้เปิดรับเงินออนไลน์ · ร้านเปิดเองตอบ 409 `plan_closed` (`GET /partner/rules` มี `openPlans`) · การจองเดิมยังเปลี่ยนวันบนแพ็กเกจของตัวเองได้ (`nonref` เปลี่ยนไม่ได้เหมือนเดิม)
- `PMS_LINKS` ทุกคำขอ `/api/partner/pms*` ตอบ 409 `pms_closed` (เว้น `/pms/calendar` ที่ตอบรายการว่าง) · webhook ตอบ 404 · ไม่มีงานเข้าคิว และงานที่ค้างจบเองโดยไม่ส่งอะไรออก
- `SHOP_PAYOUTS` หน้าเว็บไม่แสดงบัญชีรับเงินของร้านและรายงานรอบจ่าย และหลังบ้านไม่นับบัญชีที่ส่งมาว่ารอตรวจ · เส้นทาง API และข้อมูลที่ร้านส่งไว้ยังอยู่ครบ
- `GET /api/config` มี `pms: true`, `payouts: true` และ `plans: [...]` เฉพาะเมื่อเปิด หน้าเว็บจึงซ่อนเมนูและตัวเลือกเมื่อไม่มีช่องเหล่านี้

**กันรถระหว่างรอจ่ายค่าจอง (0088, `server/lib/holds.js`):** `POST /api/bookings` ตอบการจองสถานะ `awaiting_payment` ไม่มี PIN และไม่ส่งอีเมล รถและที่นั่งทริปถูกกันไว้ `booking.hold_minutes` นาที (15)
- จ่ายก่อน `feePayment.expiresAt` = `confirmed` ได้ PIN อีเมล และร้านได้แจ้งเตือน · ถึงเวลานั้นพอดีหรือหลังจากนั้น = `payment_expired` (แยกจาก `cancelled`) รถว่างทันที ลูกค้าได้อีเมล `email.booking_payment_expired` 1 ฉบับ
- ทุกคำขอเรียก `booking.expire_due()` ก่อน (`server/db.js`) จึงไม่ต้องรองานเบื้องหลัง · ตัดสินด้วยเวลาฐานข้อมูล · ยืนยันได้ทาง `booking.confirm_paid` เท่านั้น
- `POST /api/tour-bookings` พร้อม `bikeRef` ของการจองที่รอจ่าย ตอบสถานะ `awaiting_payment` เหมือนกัน และยืนยันหรือปล่อยพร้อมรถ · วันทริปต้องอยู่ในวันเช่า (422 `trip_outside_rental`)
- ต้องจองก่อนรับรถ `booking.lead_hours` ชั่วโมง (1) พอดีได้ น้อยกว่าตอบ 422 `too_soon` `{ hours }` · ใช้กับการเลื่อนเวลารับรถให้เร็วขึ้นด้วย
- เพดาน `booking.max_open_*` นับการจองที่รอจ่ายและที่ยืนยันแล้ว
- ไม่มีผู้รับค่าจอง (`FEE_PAYMENTS`) ตอบ 503 `fee_payments_off` ไม่กันรถและไม่ยืนยันให้ฟรี

**กันจองซ้ำ (0089):** ส่ง header `Idempotency-Key: <uuid>` กับ `POST /api/bookings` และ `POST /api/tour-bookings` · ส่งซ้ำด้วยรหัสและเนื้อหาเดิมได้การจองเดิม (201) · รหัสเดิมเนื้อหาต่าง 409 `request_key_used` · รหัสผูกกับบัญชี และคำขอที่ถูกปฏิเสธไม่เก็บรหัส · `POST /api/bookings/:ref/move` ใช้ได้เหมือนกัน · ไม่ได้คำตอบ ให้ถาม `GET /api/me/requests/:key` ว่าคำขอนั้นได้การจองใบไหน: `{ booking, tourBooking }` เป็น `null` ทั้งคู่ = ยังไม่ได้จอง ตอบเฉพาะบัญชีที่ส่งคำขอ

**ค่าจอง (0085, `server/lib/booking-fee.js`):** ลูกค้าจ่ายให้แพลตฟอร์ม แยกจากค่าเช่าที่จ่ายที่ร้าน · รอบนี้คิดและบันทึก ยังไม่เก็บเงิน · เงินเป็นสตางค์
- ทุกราคาของรถมี `bookingFee: { amount, saved }`, `payTotal` (ค่าเช่า + ค่าจอง) และ `payPerDay` (`payTotal` หารจำนวนวัน ปัดเป็นบาทเต็ม) ข้างราคาเดิม: แต่ละแพ็กเกจใน `/api/search` (รวม `cheapest`) และ `/api/shops/:slug` เมื่อใส่วันที่ · `saved` = ส่วนลดเช่าซ้ำร้านเดิม (0 = ไม่มี) · จด VAT แล้วมี `vatAmount`, `netAmount` ด้วย · ไม่มีอัตราเป็น % ในคำตอบใด · ค่าจองปัดเป็นหลักที่ตั้งใน `booking_fee.round_to` (10 บาท) ครั้งเดียวจากยอดรวมทุกคัน (0115) จึงห้ามเอา `bookingFee` ของรถ 1 คันคูณจำนวนคัน ใช้ `POST /api/bookings/quote` · `payWas`: ราคาเต็มก่อนส่วนลดของร้าน รวมค่าจองของราคาเต็มนั้น (0 = ไม่มีส่วนลด) ใช้เป็นราคาขีดฆ่า · ใน `GET /api/packages` คือราคาเมื่อจองรถและทริปแยกกัน รวมค่าจองของค่าเช่าเต็ม
- ไม่ใส่วันที่ (`/api/shops`, `/api/shops/:slug`): แต่ละรุ่นมี `oneDay: { totalAmount, bookingFee, payTotal }` ของการเช่า 1 คัน 1 วันที่ราคาปกติ (มีใน `lines` ของผลค้นหาและหน้าร้านที่ใส่วันที่ด้วย) · `/api/shops` มี `weekPerDay` ด้วย = ราคารวมค่าจองต่อวันเมื่อเช่า 7 วัน · หน้าสำหรับ Google ใช้ราคา 1 วันเดียวกัน
- เป็นราคาต่อ 1 คัน **ห้ามบวกค่าจองของหลายคันเอง** เพราะขั้นต่ำคิดต่อการจอง ใช้ `POST /api/bookings/quote` `{ shop, from, to, pick, drop, lines, addons, package? }` (ไม่ต้องล็อกอิน ไม่จองและไม่กันรถ) → `{ quote: { days, rentAmount, addonsAmount, packageDiscount, totalAmount, payAtShopAmount, depositAmount, bookingFee, payTotal } }` · ผิดพลาดแบบเดียวกับการจอง
- `maxPerDay` ของ `/api/search` เทียบกับ `payPerDay` ให้ตรงกับราคาที่แสดง · `package` ใน `/api/bookings/quote` ไม่ต้องมี `departureId` และ `day` · `/api/packages` มี `bookingFee` ของราคาเริ่มต้น (ค่าเช่าขั้นต่ำ − ส่วนลด)
- `POST /api/bookings/find` มี `bookingFee: { amount }` และ `payTotal` เมื่อการจองมีค่าจอง (0098)
- `POST /api/bookings/find` มี `added: { days, amount, fees }` เมื่อมีส่วนที่เกินวันต่อฟรีที่จ่ายแล้ว (0110): วันและค่าเช่าไม่นับส่วนที่คืนรถก่อนเริ่ม · `fees` คือค่าจองที่จ่ายแล้วและไม่ต้องคืน ไม่รวมอยู่ใน `payTotal` และ `bookingFee`
- คำตอบการจองฝั่งร้านมี `customerPaid` (0104) = ลูกค้าจ่ายค่าจองแล้วหรือไม่ ไม่บอกยอด · การจองก่อนมีค่าจองได้ `false`
- `GET /api/admin/reports`: `totals`, `previous`, `months[]`, `byCity[]` มี `fees: { collected, refunds, net, pulled? }` (บาท · `refunds` รวมที่คืนนอกกติกานับวันที่คืนสำเร็จ และที่ธนาคารดึงกลับนับวันที่เรารู้ `pulled` = เฉพาะส่วนที่ธนาคารดึงกลับ มีเมื่อมากกว่า 0) แยกจาก `value` ซึ่งเป็นค่าเช่า · ค่าจองนับวันที่จ่าย ส่วนต่างจากการเปลี่ยนวันนับ `date_changes.paid_at` ต้องคืนนับ `fee_refunds.created_at` เดือนที่จบแล้วจึงไม่เปลี่ยน · การจองที่ย้ายร้านนับเงินครั้งเดียวที่เมืองของร้านตอนจ่าย
- `POST /api/bookings`: `deliveryAddress` และ `arrivalNote` ถูกเก็บเมื่อ `addons` มี `delivery` เท่านั้น · `GET /api/me/export` แสดงข้อความแชตตามที่ห้องแชตบังอยู่ตอนนั้น และมี `feeKept`: การเลื่อนวันที่ลูกค้าเลือกไม่รับส่วนต่างค่าจอง (`refNo`, `paidAmount`, `keptAmount` หน่วยสตางค์, `chosenAt`)
- หน้าเว็บไม่คิดค่าจองเอง: สูตรอยู่ที่ `src/data/booking-fee.js` เซิร์ฟเวอร์และโหมดตัวอย่างใช้ไฟล์เดียวกัน · อีเมลยืนยันถึงลูกค้าบอกค่าเช่า ค่าจองที่จ่ายแล้ว และยอดรวม อีเมลร้านไม่มี
- `POST /api/bookings` รับ `expected: { totalAmount, bookingFee }` (ไม่บังคับ) = ยอดที่ลูกค้าเห็น ถ้าไม่ตรงตอบ 409 `price_changed` พร้อมยอดใหม่ และยังไม่จอง
- การจองของลูกค้ามี `bookingFee` และ `payTotal` · ไม่มีสองช่องนี้ = การจองก่อนมีค่าจอง (ไม่มีแถวใน `booking.booking_fees`) · `totalAmount` ยังเป็นค่าเช่า + บริการเสริม − ส่วนลดแพ็กเกจเหมือนเดิม
- เปลี่ยนวัน (GET และ POST `change-dates`) คิดค่าจองใหม่ด้วยเงื่อนไขของวันที่จอง โดยไม่รวมบริการที่เพิ่มหลังจอง · เพิ่มบริการเสริมและยกเลิกทริปของแพ็กเกจไม่เปลี่ยนค่าจอง · ย้ายร้านพาค่าจองเดิมไป
- ร้านไม่เห็นค่าจองในคำตอบ อีเมล หรือประวัติใด (RLS: 0 แถวเมื่อเปิดร้านอยู่) · หลังบ้าน `GET /api/admin/bookings/:ref` มี `bookingFee` พร้อมเงื่อนไขทั้งหมด (null = ไม่มี)
- ราคาเป็นของคนที่ถาม: ล็อกอินแล้วคำตอบเป็น `no-store` และมี `Vary: Cookie, Authorization`

**แพ็กเกจรถ + ทริป (0026):** ใส่ `"package": { "id": "<uuid ของแพ็กเกจ>", "departureId", "day", "adults", "children", "pickupAddress"? }` ใน `POST /api/bookings` → จองรถและทริปใน transaction เดียว (ทริปเต็มหรือปิดรอบ = ไม่มีการจองใดเกิดขึ้น) · ตอบ `tourBooking: { ref, pin }` เพิ่ม · ส่วนลด `baht` = จำนวนบาท, `percent` = % ของ (ค่าเช่ารถหนึ่งคันตามวันที่จอง + ค่าทริป) ปัดเป็นบาท · ไม่เกินค่าเช่ารถหนึ่งคันของรุ่นนั้น · หักจากยอดจ่ายที่ร้านก่อน ค่าคอมมิชชันคิดจากยอดหลังหัก · เก็บใน `booking.bookings.package_id`, `package_discount` (`total_amount = rent + addons − package_discount`) · `422 package_too_short { min } | package_bike_missing | package_day_outside` · `404 unknown_package` · `409 package_trip_gone | sold_out | departure_closed` · การจองแพ็กเกจเปลี่ยนวันไม่ได้ (`409 not_changeable { reason: package }`) · ลูกค้ายกเลิกทริปของแพ็กเกจ = ส่วนลดหาย ค่าเช่ารถกลับเป็นราคาปกติ (event `package_dropped`) · ร้านปิดรอบ = ส่วนลดยังอยู่ · การจองทริปมี `inPackage` (เฉพาะทริปของแพ็กเกจ ไม่ใช่ทริปอื่นที่จองพร้อมรถ) · **ยกเลิกการจองรถ** (`POST /api/bookings/:ref/cancel`, ย้ายร้าน, ร้านหรือระบบหลังร้านยกเลิก) ยกเลิกทริปของแพ็กเกจที่ยังยืนยันอยู่ด้วยใน transaction เดียว (0027) ไม่สนเวลายกเลิกฟรีของทริป อีเมล `email.tour_cancelled` มี `withBike: true` · payload อีเมลยกเลิกรถมี `tripsGone`

**ทริปและกิจกรรม (ผู้ใช้ที่ล็อกอิน, 0024):** `POST /api/tour-bookings { city, trip, departureId, day, adults, children, guest: { firstName, lastName, email, phone, countryCode }, pickupAddress?, note?, bikeRef? }` → `201 { booking }` พร้อม `pin` (ครั้งเดียว) · ราคาคิดที่เซิร์ฟเวอร์ ไม่เก็บเงิน · `409 sold_out | departure_closed` · `422 bad_day | no_departure | too_late | adult_needed | no_child_price | group_size { max } | no_pickup` · `bikeRef` ผูกกับการจองรถของตัวเอง · อีเมล `email.tour_booked` (ลูกค้า) และ `email.shop_tour_booked` (ร้าน) · `GET /api/me/tour-bookings` · `GET /api/tour-bookings/:ref` · `POST /api/tour-bookings/:ref/cancel { reason? }` ฟรีจนถึง `freeCancelUntil` (เลยแล้ว `409 too_late_to_cancel`, ไม่ใช่สถานะยืนยัน `409 not_cancellable`)

### ฝั่งร้าน (header `X-Shop-Id`)

| Method | Path | ทำอะไร |
|---|---|---|
| GET | `/api/partner/shops` | ร้านที่ผู้ใช้เป็นพนักงาน (ไม่ต้องส่ง X-Shop-Id) |
| POST | `/api/partner/invoices/:id/checkout` | สร้างหรือเปิด Stripe Checkout สำหรับยอดคงเหลือ · เจ้าของหรือผู้จัดการร้าน · คืน `{ url }` |
| GET | `/api/partner/weekly-booking-transfers?week=YYYY-MM-DD&offset=0` | เจ้าของหรือผู้จัดการ · สรุปยอดรายสัปดาห์และรายการจองของร้านตาม X-Shop-Id |
| GET | `/api/partner/invoices?offset=0` | เจ้าของหรือผู้จัดการของร้านตาม X-Shop-Id · รายการใบแจ้งหนี้ครั้งละ 50 รายการ มี `plusFee` แยกจาก `commission` และ `advertising` · `transfer: { bank, name, no }` บัญชีสำหรับโอน (ค่าตั้ง `billing.*`) หรือ null · `checkoutEnabled` เป็น false จนกว่าจะเปิด `INVOICE_CHECKOUT` |
| GET | `/api/partner/invoices/:id/receipts?offset=0` | รายการใบเสร็จของใบแจ้งหนี้ครั้งละ 50 รายการ · เจ้าของหรือผู้จัดการร้าน |
| GET | `/api/partner/invoices/:id/receipts/:receiptId/pdf` | ดาวน์โหลด PDF ใบเสร็จฉบับที่ออกไว้ของร้าน |
| GET | `/api/partner/invoices/:id/pdf` | ดาวน์โหลด PDF ฉบับที่ออกไว้ของร้านตาม X-Shop-Id |
| GET | `/api/partner/commission-report?month=YYYY-MM&offset=0` | รายงานค่าคอมมิชชันจากการจองคืนรถแล้วของร้าน ใช้เดือนที่คืนจริงเวลาไทย ผล `{ month, rows, total }` ไม่ใช่ใบแจ้งหนี้ |
| GET | `/api/partner/overview` | ยอดจองและรายได้ 30 วัน รับรถวันนี้ คืนรถที่ถึงกำหนด รถที่ออกวันนี้ การจองซ้อน · `extensionsWaiting: [{ refNo, guest, days, returnAt, answerBy }]` คำขอเช่าต่อที่รอร้านตอบ เรียงตามเวลาที่ต้องตอบก่อน |
| GET | `/api/partner/bookings?status=&from=&to=&limit=&offset=` | รายการการจอง · `holds: [{ status, pickAt, returnAt, rentalDays, bikeCount, bikes, customer }]` = รถที่กันไว้ระหว่างลูกค้าจ่ายค่าจอง (และที่หมดเวลาใน 7 วัน) เห็นเท่านี้ ไม่มีเลขการจอง นามสกุล หรือเบอร์ (0088) |
| GET | `/api/partner/bookings/:ref` | รายละเอียดการจอง · ยังไม่จ่ายค่าจองตอบแค่ข้อมูลเดียวกับ `holds` พร้อม `limited: true` |
| GET | `/api/partner/holds` | `{ holds }` ชุดเดียวกับในรายการการจอง ให้ปฏิทินรถถามซ้ำได้เร็ว · เฉพาะเส้นนี้มี `expiresAt` = เวลาที่การกันรถจะหมด (0109) เฉพาะแถว `awaiting_payment` |
| GET | `/api/partner/bookings/:ref/thread` | `{ threadId, canWrite, closed, customer, open, sendOpen }` แชตที่มีอยู่แล้วกับลูกค้าของการจองนี้ (null = ยังไม่มี) และร้านส่งข้อความก่อนได้ไหม · `closed` = ลูกค้าปิดบัญชีแล้ว ส่งได้ `409 customer_gone` ทั้งจากการจองและในแชตเดิม (`closed` อยู่ใน `/partner/threads` ด้วย) · ร้านกับลูกค้ามีแชตเดียวไม่ว่าใครเริ่ม (0111) |
| POST | `/api/partner/bookings/:ref/messages` `{ body }` | ร้านส่งข้อความแรกจากการจองของตัวเอง → `{ threadId, message, open, sendOpen }` ใช้ห้องเดิมถ้ามี · ส่วนที่เกินใช้การจองแรก · ยกเลิกแล้ว ไม่มารับรถ หรือคืนรถเกิน `booking.contact_days` วัน 409 `chat_not_open` · ยังไม่จ่าย 404 · รับ Idempotency-Key |
| POST | `/api/partner/bookings/:ref/check-pin` | `{ pin }` → `{ ok }` ตรวจ PIN ที่ลูกค้าแจ้งตอนรับรถ (เก็บแค่ hash จึงตรวจที่เซิร์ฟเวอร์) |
| POST | `/api/partner/bookings/:ref/pickup` · `/return` · `/no-show` | ลูกค้ารับรถ คืนรถ ไม่มารับ (ไม่มารับ = คืนรถเข้าระบบ) · pickup รับ `{ pin }` ได้: PIN ผิดตอบ 422 `wrong_pin` ไม่มี PIN = ร้านตรวจบัตรแทน บันทึก `pinChecked` ใน booking_events |
| — | รถที่คืนช้า (0160, 0161) | เลยเวลาคืนแล้วร้านยังไม่กดรับคืน ทั้งเช่าหน้าร้านและการจองผ่านเว็บ กันรถวันนี้และพรุ่งนี้ตามเวลาไทย จนกว่าจะรับคืน (`shop.late_units` คิดสดทุกครั้ง) · `GET /api/partner/overview` → `returnsDue[].late` และ `clash: { days, bookings }` |
| GET | `/api/partner/walk-ins` | เช่าหน้าร้าน (0160, สเปก 3.16) ทั้งร้านใช้ได้ รวมพนักงาน · `{ walkIns: [{ id, model, quantity, fromDay, toDay, status, note, outAt, returnAt, open, late, bikes, clash, createdBy, outBy }] }` ที่จดไว้ ส่งรถแล้ว และที่คืนใน 7 วัน · `late` = เลยเวลาคืนแล้วยังไม่กดรับคืน `clash: { days, bookings }` = วันนี้หรือพรุ่งนี้รถไม่พอ และการจองที่จ่ายแล้วของวันนั้น |
| GET | `/api/partner/walk-ins/free?from&to` | จำนวนที่ว่างของทุกรุ่น รายวัน |
| POST | `/api/partner/walk-ins` `{ model, quantity, from, to, note?, key? }` | จดรายการ · วันนี้ถึงอีก 365 วัน ไม่เกิน 90 วัน · รถไม่พอ → 409 `walk_in_short` `{ days: [{ day, left }], bookings }` ไม่บันทึกอะไร · `key` (uuid) เดิมส่งซ้ำ → รายการเดิม · ค่าไม่ตรงกับที่จดไว้ → 409 `walk_in_saved_already` `{ walkIn }` |
| GET | `/api/partner/walk-ins/:id` | รายการเดียว พร้อมบันทึกส่งมอบ รูป การรับคืนแต่ละครั้ง และรถที่เลือกส่งได้ |
| PATCH | `/api/partner/walk-ins/:id` `{ from, to }` | แก้วันก่อนส่งรถ |
| POST | `/api/partner/walk-ins/:id/out` `{ handover }` | ส่งรถ ฟอร์มเดียวกับการจอง ไม่มี PIN ไม่มีเพดานมัดจำ · กำหนดคืน = วันคืน เวลาเดียวกับตอนส่งรถ |
| POST | `/api/partner/walk-ins/:id/extend` `{ to }` | เช่าต่อ · เลยกำหนดและชนกับการจองอยู่ → 409 `walk_in_short` |
| POST | `/api/partner/walk-ins/:id/return` `{ handover }` | รับคืนเฉพาะคันที่ส่งมา (`bikes: [{ slot, … }]`) คันที่คืนว่างทันที คืนครบแล้วรายการจบ |
| POST | `/api/partner/walk-ins/:id/cancel` | ยกเลิกได้จนกว่าจะส่งรถ |
| POST, GET | `/api/partner/walk-ins/:id/photos[/:photo]` | รูปสภาพรถ เหมือน `/bookings/:ref/photos` |
| GET | `/api/partner/bookings/:ref/handover` | `{ handover, photos, bikes, teamReturn }` บันทึกส่งมอบ · `teamReturn: { at, reason }` เมื่อทีมงานกดคืนรถแทน (0087) แล้ว `handover.closedAt` มีค่า และตัวเลขตอนรับคืนเป็น null = ไม่ได้บันทึก |
| — | ข้อความที่ร้านพิมพ์ให้ลูกค้าเห็น (`server/lib/shop-text.js`) | มีเบอร์ LINE อีเมล หรือลิงก์ = บันทึกไม่ได้ ตอบ 422 `contact_in_text` `{ field, kinds, found, useSpace? }` (`useSpace` = ชื่อร้านที่ถูกจับเพราะจุดหรือ @ หน้าเว็บบอกให้ใช้เว้นวรรคแทน) · ของเดิมถูกซ่อนในทุกคำตอบสาธารณะและหน้าสำหรับ Google เป็น `[ซ่อนช่องทางติดต่อ]` หรือ `[contact hidden]` ข้อมูลที่เก็บไม่เปลี่ยน · ชื่อร้านที่ลูกค้าเห็นเป็นแบบเดียวกันทุกคำตอบ ทุกอีเมล และกระดิ่ง ทั้งก่อนและหลังจ่าย (`shownName`, `shopNames`) เส้นทาง GET ใหม่ต้องเพิ่มใน `server/test/shop-name.test.js` · `GET /api/shops/:slug` ไม่มี `phone` แล้ว เบอร์อยู่ในการจองเท่านั้น · หลังบ้าน: `GET /api/admin/shop-text`, `POST /api/admin/shop-text/:id/tell` · คนที่อยู่หรือเคยอยู่ในทีมร้านรีวิวร้านนั้น: 403 `own_shop_review` (0092) |
| GET | `/api/partner/fleet` | `{ vatDeclared, lines }` รุ่นที่ขาย จำนวนคัน ราคาพื้นฐาน · `vatDeclared` ร้านแจ้งว่าจด VAT แล้ว (รวมที่รอตรวจ) หน้าตั้งราคาจึงหัก VAT ในยอดที่ร้านได้ (0081) |
| PATCH | `/api/partner/fleet/:model` `{ units?, basePricePerDay?, isOnSale?, rowVersion? }` | แก้รุ่น · ส่ง `rowVersion` ที่อ่านมา ถ้ามีคนแก้ไปก่อนได้ `409 changed_by_someone_else` |
| GET | `/api/partner/inventory?from=&to=` | ปฏิทินรถว่างและราคารายวัน (ไม่เกิน 92 วัน) |
| PUT | `/api/partner/inventory` `{ model, from, to, pricePerDay?, stopSell?, minRentalDays? }` | ตั้งราคาหรือปิดขายเป็นช่วง (`pricePerDay: null` = กลับไปใช้ราคาพื้นฐาน) |
| GET | `/api/partner/threads`, `/api/partner/threads/:id` | กล่องข้อความของร้าน พร้อมชื่อลูกค้า (ก่อนการจองยืนยัน และหลังคืนรถเกิน `booking.contact_days` วัน เฉพาะชื่อแรก ไม่มีเบอร์ ไม่มีรูปของลูกค้า) · `open` = ร้านเห็นช่องทางติดต่อของลูกค้าได้ · `sendOpen` = ลูกค้าเห็นของร้านได้ ร้านจึงส่งรูปได้ |
| POST | `/api/partner/threads/:id/messages` `{ body }` · `/api/partner/threads/:id/images` (multipart `file`) | ตอบลูกค้า · ดูรูปที่ `GET /api/partner/threads/images/:message` |
| GET | `/api/partner/reviews?filter=all\|unanswered&limit=&offset=` | รีวิวของร้าน ใหม่สุดก่อน พร้อมชื่อผู้รีวิว คะแนนแต่ละด้าน หมายเลขการจอง และคำตอบของร้าน · `{ reviews, total, unanswered, average, shop: { reviewScore, reviewCount } }` |
| PUT | `/api/partner/reviews/:id/reply` `{ body }` | ตอบรีวิว (ไม่เกิน 1,000 ตัวอักษร) แก้คำตอบ หรือส่งข้อความว่างเพื่อลบ · ตอบครั้งแรกแจ้งลูกค้าในกระดิ่ง แก้ไขไม่แจ้งซ้ำ · บันทึกใน `sys.audit_log` · รีวิวที่ถูกซ่อน 409 `review_hidden` |
| GET | `/api/partner/questions?filter=open\|all&limit=&offset=` | คำถามถึงร้าน รอตอบเก่าสุดก่อน (ทั้งหมด: ใหม่สุดก่อน) `{ questions, total, open }` ไม่มีชื่อหรืออีเมลคนถาม |
| PUT | `/api/partner/questions/:id/answer` `{ body?, hide? }` | ตอบ (ไม่เกิน 1,000 ตัวอักษร คำถามกับคำตอบขึ้นหน้าร้าน) แก้คำตอบ ส่งข้อความว่างเพื่อลบคำตอบ (กลับเป็นรอตอบ) หรือ `hide: true` ซ่อน · ผ่าน `shop.answer_question()` (`0011_shop_questions.sql`) ตอบครั้งแรกแจ้งคนถามในกระดิ่งครั้งเดียว ทุกครั้งเก็บ audit log |
| GET | `/api/partner/guides` | คู่มือจุดหมายของเมืองร้าน: `{ city, districts, places, tips, counts }` · `tips` ของร้านนี้ (ยกเว้นที่ถอนแล้ว) พร้อม `status: pending\|published\|rejected` และ `reviewNote` จากทีม |
| POST | `/api/partner/guides/tips` `{ section, scope: city\|district\|place, area?, language: th\|en, body, sourceUrl? }` | ส่งเคล็ดลับให้ทีมตรวจ (**เจ้าของหรือผู้จัดการ**, เมืองของร้านเท่านั้น, `body` 20–1,000 ตัวอักษร) → `201` สถานะ `pending` · `section: documents` ต้องมี `sourceUrl` (`422 source_required`) ที่เป็น https ของหน่วยงานราชการ .go.th / .or.th / gov (`422 source_not_official`) · ย่านหรือสถานที่ไม่อยู่ในเมือง `422 unknown_area` · รอตรวจเกิน 5 ข้อ `409 too_many_pending` · บันทึก `tip.create` ลง audit log |
| DELETE | `/api/partner/guides/tips/:id` | ถอนเคล็ดลับที่รอตรวจหรือเผยแพร่แล้ว (สถานะ `withdrawn`, ไม่ลบจริง) · ไม่ใช่ของร้าน `404` · บันทึก `tip.withdraw` |
| GET | `/api/partner/badge` | ป้ายร้านแนะนำจากผลงาน 90 วันของร้าน (0102): `{ on, has, shown, givenAt, warnedAt, endsOn, removedAt, removedReason, limits, numbers, failing: [score\|rentals\|cancels\|returns\|chat\|documents], late: [{ kind: return\|chat, ref?, threadId?, since, doneAt, byTeam? }] }` · คิดตอนเปิดดู ไม่มีค่าใช้จ่ายและไม่ต้องสมัคร |
| GET | `/api/partner/promote` | โปรโมตร้าน `{ preferred (โปรแกรมเดิม ไม่มีผลกับอันดับแล้ว), recommended (มีป้ายและแสดงอยู่), plus, plusRate (0103), ads, bid (สตางค์), dailyBudget (สตางค์หรือ null), spentToday (สตางค์), commissionRate (ที่ใช้กับการจองตอนนี้ รวมค่าคอมโปร 0058), baseRate (อัตราปกติของร้าน), score, overbookingOpen, stats: { days: 30, views, clicks, cost } }` |
| PUT | `/api/partner/promote` `{ preferred?: false, plus?, ads?, bid?, dailyBudget? } · งบต่อวัน 0–100,000,000 สตางค์ หรือ null ไม่จำกัด` | เปลี่ยน (เจ้าของ/ผู้จัดการ) · bid 100–2000 สตางค์ต่อคลิก · `plus` เข้าหรือออกจากร้านแนะนำพลัส (`shop.set_plus`) ไม่มีป้าย `409 no_badge` ปิดป้ายทั้งระบบ `409 badges_off` · โปรแกรมเดิม 15% ออกได้อย่างเดียว เข้า `409 programme_closed` · บันทึก audit `shop.promote` |
| GET · PUT | `/api/partner/auto-reply` `{ on }` | ตอบอัตโนมัติในแชต เปิด/ปิด (เปลี่ยนได้เฉพาะเจ้าของ/ผู้จัดการ) · บันทึก audit `shop.auto_reply` |
| GET | `/api/partner/team` | พนักงาน `{ role, members: [{ id, name, email, role, since, me }], invites: [{ id, email, role, expiresAt, sentAt, expired }] }` · พนักงาน (staff) ได้ `invites: []` (0030) |
| POST | `/api/partner/team/invites` `{ email, role: manager\|staff }` | เชิญ หรือส่งอีกครั้งถ้ามีคำเชิญค้างอยู่ (ต่ออายุ 7 วัน) · ส่ง `email.shop_invite` · เจ้าของเชิญได้ทั้งสองบทบาท ผู้จัดการเชิญได้เฉพาะ staff (`owner_only_role`) · `already_member`, `invite_just_sent` (ภายใน 2 นาที), `team_full` (30 คนรวมคำเชิญ) |
| DELETE | `/api/partner/team/invites/{id}` | ยกเลิกคำเชิญ · `unknown_invite` |
| PUT | `/api/partner/team/members/{id}` `{ role }` | เปลี่ยนบทบาทระหว่าง manager กับ staff (เจ้าของเท่านั้น) · `not_yourself` |
| DELETE | `/api/partner/team/members/{id}` | เอาออกจากทีม (ตั้ง `archived_at`) · เจ้าของเอาใครออกก็ได้ยกเว้นเจ้าของ ผู้จัดการเอาออกได้เฉพาะ staff · ทุกการเปลี่ยนเขียน `sys.audit_log` และฐานข้อมูลตรวจกติกาซ้ำในฟังก์ชัน `shop.*` (แอปเขียน `shop.shop_members` ตรงไม่ได้แล้ว) |
| GET | `/api/partner/policy` | เงื่อนไขการยกเลิกของร้าน `{ policy: free\|flex24\|mod48\|strict7\|custom, hours, feeDays }` (feeDays `null` = ค่าเช่าทั้งหมด) |
| PUT | `/api/partner/policy` `{ policy, hours? }` | เปลี่ยนเวลายกเลิกฟรี (เจ้าของ/ผู้จัดการ) แบบสำเร็จรูปไม่ต้องส่ง hours · `custom` ต้องมี hours 0–720 (0 = ฟรีถึงเวลารับรถ, `422 custom_needs_terms`) · ร้านไม่มีค่ายกเลิกตั้งแต่ 0093: คำตอบมี `feeDays: 0` เสมอ และไม่อ่าน `feeDays` ที่ส่งมา · ใช้กับแพ็กเกจที่จ่ายที่ร้าน และกับการจองใหม่เท่านั้น · บันทึก audit `shop.cancel_policy` |
| GET | `/api/partner/business` | ธุรกิจและบัญชีรับเงิน (0053, 0079) **เจ้าของเท่านั้น** `{ identity, vat, payout }` แต่ละส่วนมี `status: draft\|submitted\|approved\|rejected, submittedAt, reviewNote, verifiedAt, rowVersion` ของตัวเอง หรือ `null` เมื่อยังไม่กรอก (`vat: null` = ไม่ได้จด VAT) |
| PUT | `/api/partner/business/identity` `{ entityType: person\|company, legalName, taxId, branchCode, address: { houseNo, moo?, building?, soi?, road?, province, district, subdistrict, postcode } }` | ส่งผู้ประกอบการให้ทีมงานตรวจ · เปลี่ยนชื่อ เลขภาษี หรือประเภท: บัญชีและ VAT ที่ผ่านแล้วกลับไปรอตรวจ · มีใบ ภ.พ.20 ใหม่รอตรวจอยู่ = ตรวจใบใหม่ใบเดียว ใบใหม่ถูกส่งกลับไว้ = ปิดใบใหม่ ใบที่เคยผ่านกลับไปรอตรวจ (0080) |
| PUT | `/api/partner/business/vat` · `/payout` (multipart: `data` เป็น JSON, `file` ไม่เกิน 10 MB) | ส่งทะเบียน VAT `{ registeredOn }` + ใบ ภ.พ.20 หรือบัญชีรับเงิน `{ payoutMethod, promptpayId, bankCode, bankAccountNo, accountName }` + หน้าสมุดบัญชี · ไม่ส่งไฟล์ = ใช้ไฟล์เดิม ยังไม่เคยมีไฟล์ `422 incomplete` · ใบ ภ.พ.20 ที่ผ่านแล้วยังใช้ได้จนกว่าใบใหม่ผ่าน (`stillInForce`) |
| DELETE | `/api/partner/business/vat` | แจ้งว่าไม่ได้จด VAT แล้ว (ปิดแถว เก็บไฟล์ไว้) |
| GET | `/api/partner/business/payout/book` · `/vat/doc` | ไฟล์ของร้าน เจ้าของเท่านั้น |
| GET | `/api/partner/tax-invoices` | คำขอใบกำกับภาษีของร้าน (0082) **เจ้าของและผู้จัดการเท่านั้น** (`403 manager_only`) `{ vat: { registered, declared }, items }` · จำนวนที่ออกได้แล้วอยู่ใน `taxTodo` ของ `/api/partner/overview` |
| GET | `/api/partner/tax-invoices/{id}` · `/{id}/file` | คำขอหนึ่งรายการ: ผู้ซื้อ ยอดก่อน VAT และ VAT · ออกได้แล้วมี `suggestedNo` (ว่าง = ร้านกรอกเอง), `minOn`, `maxOn`, `mayIssue`, `sellerReady` ด้วย · PDF ที่ร้านแนบ |
| POST | `/api/partner/tax-invoices/{id}/issue` (multipart: `data` เป็น JSON `{ docNo, issuedOn, rowVersion }`, `file` PDF ไม่เกิน 5 MB ถ้าใช้เอกสารของร้านเอง) | ออกเอกสาร แล้วส่งอีเมลให้ผู้ซื้อ · ออกแล้วแก้ไม่ได้ · `doc_no_taken` · `before_payment` · `after_today` · `not_vat_registered` (วันรับเงินอยู่นอกช่วงที่จด VAT) · `seller_incomplete` (ใช้แบบฟอร์มของเราแต่ข้อมูลผู้ประกอบการยังไม่ครบ) · `changed` (ลูกค้าเพิ่งแก้ข้อมูล) |
| POST | `/api/partner/tax-invoices/{id}/fix` `{ reason: tax_id\|name\|address, rowVersion }` | ส่งกลับให้ลูกค้าแก้ข้อมูลผู้ซื้อ |
| GET | `/api/partner/pms` | การเชื่อม PMS ของร้าน (ไม่มี API key มีแค่ 4 ตัวท้าย) รถใน PMS กับรุ่นที่จับคู่ log ล่าสุด · ผู้จัดการเห็น `webhookSecret` |
| POST | `/api/partner/pms/test` · PUT `/api/partner/pms` `{ kind: mock\|rest, baseUrl?, apiKey?, pullIntervalMinutes: 0\|1\|5\|15, priceSource: pms\|chounngang }` · DELETE `/api/partner/pms` | ทดสอบ / เชื่อมต่อ (เข้ารหัส key แล้วซิงก์ทันที) / ยกเลิกการเชื่อม · URL ต้องเป็น https ไม่ชี้ที่อยู่ภายใน (`422 https_only`, `private_address`) |
| POST | `/api/partner/pms/sync` · PUT `/api/partner/pms/units/:id` `{ mode: auto\|manual\|ignore, model? }` | ซิงก์ทั้งร้าน · จับคู่รถใน PMS กับรุ่น |
| GET | `/api/partner/pms/calendar?from=&to=` | ปฏิทินรถทีละคันจาก PMS: `units`, `blocks` (วันที่ PMS ปิด), `reservations` (การจองผ่านเช่าง่ายบนคันนั้น) |
| POST | `/api/partner/bookings/:ref/cannot-supply` `{ reason }` (5–300 ตัวอักษร) | ร้านแจ้งว่าจัดรถให้ไม่ได้ (0093) เจ้าของ/ผู้จัดการที่เข้าสู่ระบบใน 10 นาที ก่อนรับรถ · ลูกค้าเลือกได้ทันที ไม่เลือกจนถึงเวลารับรถ = ระบบยกเลิกให้ · `409 wrong_status`, `already_told` |
| POST | `/api/partner/bookings/:ref/overbooking` `{ how: replaced\|cancel, note? }` | จัดการจองซ้อนจาก PMS: จัดรถทดแทนแล้ว หรือยกเลิกและแจ้งลูกค้า · `replaced` ใช้ถอน "จัดรถให้ไม่ได้" ด้วย (เจ้าของ/ผู้จัดการ ก่อนลูกค้าเลือกและก่อนเวลารับรถ) ส่วน `cancel` ใช้กับกรณีนั้นไม่ได้ (`409 traveller_chooses`) |

**คะแนนรวมของร้าน** `shops.review_score` และ `review_count` อัปเดตเองเมื่อมีรีวิวใหม่ ซ่อน แก้คะแนน หรือลบรีวิว (trigger ใน `0008_review_totals.sql`) = รีวิวที่มีมาก่อน (`review_base_count`, `review_base_sum`: ย้ายมาจากระบบเดิม หรือตัวเลขของเดโม) รวมกับรีวิวที่เผยแพร่ใน `booking.reviews` ปัดทศนิยม 1 ตำแหน่ง · ร้านใหม่ base เป็น 0 คะแนนจึงมาจากรีวิวจริงล้วน ๆ · หน้าเว็บ ผลค้นหา และหน้าที่ Google อ่าน ใช้ตัวเลขนี้

การเปลี่ยนแปลงสำคัญ (ยกเลิก รับ/คืนรถ แก้ราคา แก้จำนวนรถ) บันทึกใน `sys.audit_log` ในธุรกรรมเดียวกัน

**ทริปของร้าน (0024, `server/routes/tours.js`):** `GET /api/partner/tours` (ทุกสถานะยกเว้นถอนแล้ว พร้อม `status`, `reviewNote`, `upcoming`, `rowVersion`) · `POST /api/partner/tours` และ `PUT /api/partner/tours/:id` (เจ้าของหรือผู้จัดการ ราคาส่งเป็น**บาท** เก็บเป็นสตางค์ · ทริปใหม่และการแก้เนื้อหาทริปที่ขายอยู่ = `pending` รอทีมตรวจ · รอตรวจได้ไม่เกิน 10 ทริป `429 too_many_pending` · `rowVersion` ไม่ตรง `409 changed_elsewhere` · ทริปที่ถอนแล้ว `409 withdrawn`) · `POST /api/partner/tours/:id/status { status: paused\|published\|withdrawn }` (`409 bad_status`) · `POST /api/partner/tours/:id/photos` (multipart `file`, ไม่เกิน 6 รูป `422 too_many_photos`) · `DELETE /api/partner/tours/:id/photos/:n` · `GET /api/partner/tour-bookings?day=` รอบของวันพร้อมการจอง · `POST /api/partner/tour-bookings/:ref/check-pin { pin }` → `{ ok }` · `POST …/:ref/attended { pin? }` (`422 wrong_pin`) · `POST …/:ref/no-show` (หลังเวลาออก `409 not_started`) · สถานะไม่ใช่ยืนยัน `409 not_confirmed` · `POST /api/partner/tour-departures/:id/close { day, reason }` ยกเลิกการจองของรอบนั้น ลูกค้าได้อีเมล `email.tour_cancelled` และกระดิ่ง → `{ cancelled }` (`409 already_closed`) · `POST /api/partner/tour-departures/:id/open { day }`

**แพ็กเกจรถ + ทริปของร้าน (0026, `server/routes/packages.js`):** `GET /api/partner/packages` → `{ packages (พร้อม status, reviewNote, booked, given, rowVersion), bikes: [{ model, name, perDay }], trips, needsReview, maxDiscount }` · `POST /api/partner/packages` และ `PUT /api/partner/packages/:id` `{ trip (uuid), model, minDays 1–30, offType: baht\|percent, offValue (บาท 1–100,000 หรือ 1–90 %), titleTh?, titleEn?, rowVersion? }` (เจ้าของหรือผู้จัดการ · `422 unknown_trip | unknown_model | discount_too_big { max, full }` เมื่อเกิน `pricing.package_max_discount` ของราคาเต็มที่จำนวนวันขั้นต่ำ · `409 package_exists | changed_elsewhere`) · สถานะเริ่ม `pending` ถ้า ตั้งค่า › `review.packages` เปิด (ค่าเริ่มต้น) ไม่งั้น `published` · แก้เนื้อหาแพ็กเกจที่ขายอยู่ = กลับไปรอตรวจ (trigger `tour.guard_package`) · `POST /api/partner/packages/:id/status { status: paused\|published\|withdrawn }`

**PMS webhook** (นอก session): `POST /api/webhooks/pms/:connectionId` body เป็นเหตุการณ์หนึ่งรายการ หัว `X-ChouNgang-Signature` = HMAC-SHA256 hex ของ raw body ด้วย secret ของร้าน → `200 { ok, duplicate }` · ลายเซ็นผิด `401` · ไม่รู้จัก `404` · รายละเอียดใน [PMS-API.md](PMS-API.md)

**การแจ้งจากผู้ให้บริการรับเงิน** (นอก session, `server/pay/webhook.js`): `POST /api/webhooks/payments` มีเฉพาะเมื่อตั้งผู้ให้บริการถูกต้อง ไม่อย่างนั้น 404 · เปิดที่เว็บหลักเท่านั้น · ลายเซ็นผิด 401 ใหญ่เกิน 64 KB 413 ช้าเกิน 10 วินาที 408 ขาดกลางทาง 400 · จดลง `pay.provider_events` แล้วจึงตอบ `200 { ok }` จดไม่ได้ 503 ให้ส่งใหม่ · ซ้ำ = แถวเดียว · ลายเซ็นถูกแต่อ่านไม่ออก หรือเรื่องเดิมที่ข้อมูลต่าง = ลงประวัติการแก้ไขในหลังบ้าน และตอบ 200 · การตัดสินเงินอยู่ที่ตัวทำงานเบื้องหลัง

**เงินค่าจองที่เข้ามา (0121, `server/pay/runner.js`, `settle.js`):** ทำงานบน API ทุกเครื่องเสมอ แม้ `OUTBOX=off`
- รู้ได้ 2 ทางและได้ผลเหมือนกัน: จากการแจ้ง และจากการถามเอง (1 นาทีก่อนหมดเวลา ตอนหมดเวลา แล้วห่างออกไปจนครบ 7 วัน หรือ 30 วันถ้ามีรายการที่ยังค้าง)
- ทันเวลาและยอดตรง = ยืนยัน · เข้าหลังหมดเวลา = ยืนยันเมื่อไม่เกิน `money.late_minutes` ยังไม่ถึงเวลารับรถ รถและที่นั่งทริปว่างครบ อยู่ในเพดานของบัญชี ไม่ได้จองใหม่ในวันที่ทับกัน ร้านเปิดและลูกค้าไม่ถูกระงับ ไม่อย่างนั้นคืนเต็มจำนวน · การจองที่ยกเลิก เงินที่จ่ายซ้ำ และส่วนต่างเลื่อนวันที่มาช้า คืนเต็มจำนวนเสมอ · ยอดไม่ตรงหรือจับคู่ไม่ได้ รอคนตรวจ
- เงินที่ต้องคืนจดเป็น `planned` ใน `pay.fee_refund_sends` แล้วส่งตามหัวข้อถัดไป
- รายละเอียดการจองของลูกค้ามี `feeMoney: { checking, returning, returned, held }` (สตางค์) เฉพาะเมื่อมีเรื่องต้องบอก: `checking` = จบแล้วแต่ยังไม่รู้ว่ามีเงินเข้าไหม หรือรอคนตรวจ (รวมช่วงที่ผู้ให้บริการยังมีรายการจ่ายที่ไม่จบ) · `returning` = กำลังคืน · `held` = ส่วนของ `returning` ที่รอทีมงาน (ไม่บอกเหตุผล) · `returned` = คืนสำเร็จแล้ว · ไม่รวม `feeRefund` ของการจองที่ยกเลิกหลังจ่าย
- ปิด `money.collect_on`: `POST /api/bookings`, `.../parts` และ `.../change-dates` ที่มีส่วนต่าง ตอบ `503 fee_payments_off` ก่อนกันรถ ลิงก์ที่เปิดอยู่ถูกปิด เงินที่เข้ามาแล้วยังตัดสินตามปกติ

**ส่งเงินคืน (0122, `server/pay/refunds.js`):** ทำงานคู่กับตัวรับเงิน บน API ทุกเครื่อง
- คำตัดสินว่าต้องคืนแตกเป็นเงินแต่ละก้อนครั้งเดียว (`pay.plan_refund`) รวมที่เกิดก่อน 0122 · ก้อนที่จ่ายจำลองไม่มีอะไรให้ส่ง · ยอดที่เข้ารวมไม่เท่ากับที่ต้องคืน = ไม่ส่ง รอคนตรวจ
- ก่อนส่งทุกครั้งดูรายการบัญชีของก้อนนั้นที่ผู้ให้บริการ แล้วถาม `pay.begin_refund`: ปุ่ม `money.send_on` เพดาน `money.refund_day_cap` อายุของเงิน `money.refund_days` (ครบพอดียังส่งได้) และเวลา 11 ชั่วโมง · จดว่ากำลังส่งและ commit ก่อนเรียกเสมอ · คำตอบว่าส่งได้ใช้ได้ไม่เกิน 10 วินาทีตามนาฬิกาจริง เกินแล้วไม่ส่ง ถามใหม่
- ทุกครั้งที่ส่งมีเลขครั้งจากฐานข้อมูล คำตอบของครั้งหนึ่งสรุปว่าไม่ได้คืนแน่นอนได้เฉพาะเมื่อไม่มีครั้งอื่นที่ยังไม่รู้ผลหรือเริ่มหลังจากนั้น (`pay.refund_answered`, `pay.refund_again`) · คำตอบที่มาช้ากว่าแถวที่เปลี่ยนไปแล้วไม่ถูกทิ้ง: จดเลขการคืน หยุดรายการที่มาแทน และให้คนตรวจ
- ไม่รู้ผล = ส่งซ้ำด้วยกุญแจเดิมภายใน 11 ชั่วโมง หลังจากนั้นค้นหาอย่างเดียว ไม่พบ = `unknown` รอคน · ไม่ผ่านแน่นอน = แถวใหม่ กุญแจใหม่ รวมไม่เกิน 3 ครั้ง · 3 ก้อนติดกันไม่รับหรือไม่ตอบ = พักทั้งหมด 15 นาที แล้วนานขึ้น จนกว่าจะรับสักก้อน · ถูกปฏิเสธระหว่างนั้นไม่นับเข้า 3 ครั้งของก้อนนั้น
- เกินเพดานรอ admin 2 คน (`pay.approve_refund`) ที่เป็น admin ต่อเนื่องมาครบ 7 วัน คนที่ถูกถอดก่อนเงินออก คำอนุมัติไม่นับ
- `GET /api/admin/refunds` (admin เท่านั้น อ่านอย่างเดียว): `?show=waiting|going` (`waiting` = เฉพาะที่ตัดสินในหน้านี้ ไม่รวมที่รออนุมัติและที่ปิดเพราะเงินไม่เคยเข้า · ไม่ใส่ = ทุกรายการที่ค้างหรือปิดแล้ว) `?limit=` (200 ถ้าไม่ใส่ · `waiting` เรียงที่ต้องตัดสินก่อน · ที่ไม่ได้แสดงนับใน `more` และ `moreDisputes`) `?q=เลขการจองหรือบางส่วน` (ค้น = ได้ทุกรายการของการจองนั้น รวมที่คืนแล้ว) → `{ totals: { owed, done, going, stuck, pretend, closed }, sending, approvals: { count, total }, items: [{ id, state: stuck|pretend|going|closed|done, reason, because, amount, since, mode, ref, shop, can, step, method, paidAt, number, attempts, sentAt, why, asked, neverCame, booksLack, hand, decideFrom }], more, disputes }` (สตางค์) · `owed` = ผลรวมของ 5 ช่องที่เหลือเสมอ · `because` = คืนเพราะอะไร (`dates_lower` = ส่วนต่างจากการเปลี่ยนวัน) · `reason`: `stopped over_cap paused no_answer unknown failed_three over_days cannot disputed mismatch amount review late not_planned missing`

**อนุมัติเงินออก และค่าตั้งของเงิน (0123, `server/admin/approvals.js`, `master.js`):** ฐานข้อมูลเป็นคนตัดสินทุกข้อ
- ผ่านเมื่อ **เจ้าของคนเดียว** หรือ **admin ที่ไม่ใช่เจ้าของครบ 2 คน** · เจ้าของตั้งได้จาก `deploy/make-owner.sh` เท่านั้น ถอด ลดสิทธิ์ หรือปิดบัญชีจาก API ไม่ได้ (`409 owner_protected`) · ยังไม่ตั้ง = ใช้ 2 คน · ถามซ้ำก่อนส่งเงินจริงว่าคำอนุมัติยังนับได้ · วิธีเข้าของเจ้าของถูกล้าง (จากเครื่องเซิร์ฟเวอร์เท่านั้น 0132) = อนุมัติคนเดียวไม่ได้ 24 ชั่วโมง (`409 owner_waits`) และคำอนุมัติที่ยังไม่ได้ส่งไม่นับ · วิธีเข้าใหม่สุดของเจ้าของ (passkey หรือแอป) ยังไม่ครบ 24 ชั่วโมง = อนุมัติคนเดียวไม่ได้เช่นกัน แต่คำอนุมัติเดิมยังนับ (0146) · คำอนุมัติของ admin อื่นนับเมื่อ `ways_cleared_at` ที่จดไว้ยังตรงกับปัจจุบัน (0152) · admin อื่นนับเป็น 1 ใน 2 คนได้เมื่อวิธีเข้าใหม่สุดครบ 24 ชั่วโมงด้วย (`409 approver_waits`) ยังไม่ครบก็สั่งคืนเงินได้ แต่ไม่นับเป็นคนแรก · เข้าด้วยรหัสสำรองของแอป = `403 proof_sign_in_required` ทั้งเจ้าของและ admin อื่น และไม่นับเป็นคนแรกของรายการที่สั่ง
- `GET /api/admin/approvals` (admin) → `{ owner: { set, me }, from, need: 2, items: [{ id, amount, reason, needs, since, stopped, ref, shop, by: [{ name, at }], mine, asked: { by, reason }, mayPayTwice, canWithdraw }], more }` · `?limit=` (200 ถ้าไม่ใส่ เรียงที่รอนานสุดก่อน `more` = ที่ไม่ได้แสดง) · `from` = คนที่ดูอยู่อนุมัติได้ตั้งแต่เมื่อไร ทั้งเจ้าของและ admin อื่น (null = ได้เลย) · `needs` = ทำไมต้องมีคนอนุมัติ (null = เกินเพดานของวัน) · `asked` = ใครสั่งและเพราะอะไร · `mayPayTwice` = ตอนที่สั่ง ผู้ให้บริการยังแสดงการโต้แย้ง · `by` = คนที่นับได้แล้ว · `mine` = คนที่ดูอยู่อนุมัติไปแล้ว
- `POST /api/admin/approvals` `{ items: [{ id, amount }], reason }` admin ที่ไม่ใช่เจ้าของ เข้าสู่ระบบไม่เกิน 10 นาที → `{ items: [{ id, status: needs_approval|ready }] }` · `409 items_changed | already_approved | approver_too_new | approver_waits | not_waiting | owner_needs_proof` · ผิดข้อเดียวไม่อนุมัติเลย
- เจ้าของ: `POST /api/admin/approvals/ask` `{ items }` → `201 { ask, expiresAt, total, count }` แล้วเข้าสู่ระบบใหม่ด้วย passkey หรือรหัสคู่กับแอป แล้ว `POST /api/admin/approvals/alone` `{ ask, reason }` ด้วยการเข้าสู่ระบบใหม่นั้น → `{ count }` · ใช้ได้ครั้งเดียวใน 5 นาที · `409 not_owner | ask_over | fresh_sign_in_required | items_changed` · admin ทุกคนได้ `email.staff_approved_alone` ฉบับเดียว
- เพิ่ม `money.refund_day_cap`, `money.refund_days`, `money.late_minutes` มีผลหลัง 24 ชั่วโมง: `GET /settings` มี `value` = ค่าที่ใช้อยู่ และ `next: { value, at, by }` = ค่าที่รอ · ลดหรือปิดมีผลทันที และยกเลิกค่าที่รอ · support ปิด `money.collect_on` และ `money.send_on` ได้ เปิดไม่ได้ · แก้ `money.*` ทุกครั้ง admin ทุกคนได้ `email.staff_money_setting`

**เงินที่รอคนตัดสิน (0124, `server/admin/money.js`):** admin เท่านั้น เข้าสู่ระบบไม่เกิน 10 นาที ใส่ `reason` ทุกคำขอ · `can` ของแต่ละรายการใน `GET /refunds` บอกว่าทำอะไรได้ · ที่ทำให้เงินออกสร้างรายการใหม่ `needs_approval` รออนุมัติตามหัวข้อก่อน admin ที่สั่ง (ไม่ใช่เจ้าของ ครบ 7 วัน) นับเป็นคนแรก
| วิธี | ที่อยู่ | ทำอะไร |
|---|---|---|
| POST | `/money/reviews/:charge/refund` `{ amount, reason }` | เงินรอตรวจ คืนเต็มก้อน → `{ send, status }` |
| POST | `/money/bookings/:ref/refund` `{ amount, reason }` | คืนนอกกติกา การจองที่จบแล้วและไม่มีสิทธิ์ได้คืน → `{ sends }` · `409 booking_not_over, already_owed, no_real_money, more_than_paid, cannot_split, charge_disputed` |
| POST | `/money/sends/:id/withdraw` | ถอนคำขอคืนนอกกติกา admin คนไหนก็ได้ ก่อนเงินส่งออก → `status: cancelled` ขอใหม่ได้ · `409 being_transferred` = ทีมงานเปิดเลขบัญชีเพื่อโอนอยู่ |
| POST | `/money/sends/:id/retry` | ไม่ผ่านครบ 3 ครั้งหรือผู้ให้บริการไม่ให้คืน ลองใหม่ 1 ครั้ง |
| POST | `/money/sends/:id/cannot` แล้ว `/manual` | ยืนยันกับผู้ให้บริการแล้วว่าคืนไม่ได้จริง แล้วย้ายไปรอโอนเอง (`409 confirm_first` ถ้ายังไม่ยืนยัน) ย้ายแล้วส่งผ่านผู้ให้บริการไม่ได้อีก |
| POST | `/money/sends/:id/check` `{ reason, number? }` | ให้ระบบถามผู้ให้บริการ → `202 { check }` · `number` = เลขการคืนที่คนพบ เป็นของก้อนนี้ สำเร็จ และเต็มยอด = จดว่าคืนแล้วทันที |
| GET | `/money/checks/:id` | `{ status: waiting, done, no_answer · outcome, disputes, refunds, unread, seen, there, checkedAt }` · `there` = ถามด้วยเลขของเงินก้อนนั้นแล้วมี · `outcome` ของการใส่เลข: `found, part, not_this, not_done, amount, used, changed` · `part` = คืนไปแล้วบางส่วน มี `part: { back, left, send }` บอกยอดที่คืนไปแล้ว ยอดที่เหลือ และรายการของส่วนที่เหลือซึ่งรออนุมัติ (0163) · ใส่เลขตอนมีคนเปิดเลขบัญชีไปโอนและยังไม่บอกผล ได้ 409 `answer_first` |
| POST | `/money/sends/:id/not-refunded` `{ check, reason }` | ไม่รู้ผลหรือผลไม่ตรง ยืนยันว่ายังไม่ได้คืน · `409 check_first` (ไม่มีคำตอบใน 10 นาที), `check_unclear`, `refund_exists` |
| POST | `/money/sends/:id/close` `{ check, reason }` | ลูกค้าโต้แย้ง ปิดเรื่องโดยไม่คืน → `status: closed` เมื่อเห็นการโต้แย้งเต็มยอด ไม่อย่างนั้น `needs_approval` · `/reopen` เปิดกลับ |
| POST | `/money/sends/:id/refund-anyway` `{ check, reason }` | ลูกค้าโต้แย้ง คืนต่อ → `mayPayTwice: true` = ผู้ให้บริการยังแสดงการโต้แย้งอยู่ ต้องเตือนก่อนให้อนุมัติ · มีรายการโต้แย้งใหม่หลังจากนี้ = หยุดอีก |
| POST | `/money/sends/:id/never-came` `{ check, reason }` | การคืนที่หยุดเพราะ `not_received` ปิดเรื่องโดยไม่คืน (0152) → `status: closed` · ต้องครบทั้งสองข้อ: คำตอบไม่เกิน 10 นาทีที่ยืนยันว่าไม่มีเงินก้อนนี้ (`409 check_first`, `payment_there`, `check_unclear`) และรอบเทียบยอดล่าสุดที่อ่านครบก็ไม่มี (`409 books_first`) |
| GET | `/bookings/:ref/money` | ทุกคนที่เปิดการจองได้ · เงินทุกก้อนที่เข้าของการเช่านี้ รวมส่วนต่างเปลี่ยนวัน วันที่ต่อ และที่จ่ายซ้ำ → `{ payments: [{ id, amount, method, paidAt, for, partRef, movedFrom, used, why, pretend, disputed, refunds: [{ id, amount, state, step, reason, because, at }] }], offRule: { left, card } }` · `offRule` = คืนนอกกติกาได้อีกเท่าไร เฉพาะ admin (null = ไม่ได้) |

**ทีมงานโอนคืนเอง (0148, `server/routes/payout.js`, `server/admin/transfers.js`, `server/pay/hand.js`):**
- ใช้กับการคืนที่เป็น `manual` เท่านั้น (จ่ายมาเกิน `money.refund_days` หรือถูกปฏิเสธครบ 3 ครั้งและคนยืนยันแล้ว) · ขั้น (`pay.hand_state`): `account` รอบัญชี → `wait` ไม่ครบ 24 ชั่วโมง → `approve` → `transfer` → `done` · `held` = โต้แย้งหรือมีเงินขยับที่ผู้ให้บริการ · ไม่มีทางกลับไปส่งผ่านผู้ให้บริการ
- **ลูกค้า:** `POST /api/bookings/:ref/payout-account` ยืนยันตัวใหม่ใน 10 นาที `{ kind: 'thai', bank, number, name, accept: true }` หรือ `{ kind: 'foreign', bank, country, swift, number, address, name, accept: true }` → `{ payout }` · `422 name_mismatch` · `409 no_payout_waiting` · `409 account_in_use { until }` = ทีมงานเปิดเลขเต็มเพื่อโอนแล้ว เปลี่ยนไม่ได้ 1 ชั่วโมง · `503 payout_off` (ไม่มี `PAYOUT_SECRET_KEY`) · ใส่ซ้ำ = เปลี่ยน แถวเดิมยังเก็บไว้ และคำอนุมัติเดิมไม่นับ · ชื่อที่มีชื่อกลางเพิ่มหรือขาด หรือใช้ตัวย่อโดยนามสกุลตรงกัน รับไว้ด้วย `nameMatch: false`
- รายละเอียดการจองของลูกค้ามี `feeGiven: { amount, sent, going, held, hand, handed }` (สตางค์) = คืนนอกกติกา เฉพาะเมื่ออนุมัติครบแล้ว (0153) ไม่อยู่ใน `feeMoney` · ลูกค้ามีสิทธิ์ได้คืนเต็มทีหลัง ยอดนี้ย้ายไปรวมใน `feeRefund` และระบบคืนส่วนที่เหลือเอง
- รายละเอียดการจองของลูกค้ามี `payout: { amount, state: account|checking|transfer|done, failed, account: { kind, name, bank, bankCode, country, last4, since } | null, lockedUntil, done: [{ amount, at, bank, last4 }] }` · `cancelNow` มี `hand` และ `pretend` (ส่วนที่ทีมงานโอน และส่วนที่จ่ายจำลอง) · `feeRefund`, `feePartRefunds` และ `feeMoney` มี `hand`, `handed` (และ `feeRefund.pretend`) เมื่อมากกว่า 0 · `GET .../change-dates` มี `refundByHand`
- **หลังบ้าน (admin เท่านั้น):** `GET /api/admin/money/transfers[?done=1]` · `POST /api/admin/money/payout-accounts/:id/open` เลขเต็ม เปิดได้หลังอนุมัติครบเท่านั้น (`409 open_after_yes`) ลงประวัติทุกครั้ง · ถามผู้ให้บริการก่อนทุกครั้งในคำขอเดียวกัน รอไม่เกิน 12 วินาที (0165): `503 provider_no_answer` ยังไม่ตอบ ลองใหม่ได้ · `409 refund_stopped { items: [{ send, amount, why }] }` รายการหยุดรอคนตรวจแล้ว (`why`: `not_received, disputed, mismatch` หรือสถานะใหม่) · เปิดแล้วต้องบอกผล (0157): โอนแล้ว โอนไม่สำเร็จ หรือ `POST /api/admin/money/payout-accounts/:id/not-sent { reason }` ยังไม่ได้โอน · ยังไม่บอกผล: คนที่เปิดไว้ตอบเฉพาะของตัวเอง คนที่ไม่ได้เปิดตอบแทนทุกคนและต้องยืนยัน (0162): `not-sent`, `failed` และ `done` ได้ `409 answer_for { opened: [{ by, at }] }` ก่อน แล้วส่งซ้ำพร้อม `forOthers` = รายชื่อ `opened` ที่ได้มา รายชื่อเปลี่ยนไปต้องยืนยันใหม่ ทำแล้ว admin ทุกคนได้อีเมล · รายการมี `account.opened { by, at, mine, others: [{ by, at }] }` หรือ `before` (บัญชีเดิมของลูกค้าที่ต้องตอบก่อน) คนอื่นเปิดซ้ำได้ `409 being_transferred { by, at }` ส่ง `again: true` เมื่อยืนยัน บัญชีใหม่และคำสั่งที่จบรายการได้ `409 answer_first` · ครบ 1 ชั่วโมงเตือน admin ทุกคนครั้งเดียว · `GET /api/admin/money/transfers?opened=1` = การเปิดเลขใน 90 วันและที่ยังไม่บอกผลทั้งหมด ใช้ตอบหรือบันทึกได้แม้รายการจบไปแล้ว · `unanswered` = จำนวนที่ยังไม่บอกผล · อนุมัติด้วย `POST /api/admin/approvals` และ `/approvals/ask`, `/approvals/alone` เดิม โดยใส่ `account` ใน `items` · `POST /api/admin/money/transfers/done` (multipart: `data` = `{ items: [{ send, amount }], total, account, bankRef, at, reason, confirmed? }` และ `file`) โอนครั้งเดียวครอบได้หลายรายการของการจองเดียวกัน บันทึกครบทุกรายการหรือไม่บันทึกเลย · `409 confirm_needed { why }` = รายการเปลี่ยนไปจากตอนเปิดเลข (`account_changed, said_failed, approval_lapsed, disputed, refunded, transferred, cancelled`) ถ้าโอนไปแล้วจริงให้ส่ง `confirmed` เป็นรายการที่เห็น admin ทุกคนได้อีเมล ส่วนที่ลูกค้าได้เกินขึ้นใน `twice` (0157) · ไม่เคยเปิดเลขและรายการไม่ได้รอโอนตามปกติ ปฏิเสธ · `POST /api/admin/money/transfers/:send/failed { account, reason, transfer? }` ไม่ส่ง `transfer` = ครั้งที่กำลังโอนอยู่ไม่ผ่าน ไม่แตะการโอนที่บันทึกแล้ว · ส่ง `transfer` (คือ `transfer.batch` จาก `?done=1`) = เงินของครั้งนั้นเด้งกลับทุกรายการ · `POST /api/admin/money/transfers/:send/account { ...บัญชีแบบเดียวกับของลูกค้า, reason }` ใส่แทนลูกค้าได้เมื่อลูกค้าปิดบัญชีเว็บแล้วและยังมีเงินรอโอน (`canEnter`) คนที่ใส่นับเป็น 1 ใน 2 คนที่อนุมัติไม่ได้ · `GET /api/admin/money/transfers/slips/:transfer` · `twice` = โอนไปแล้วแต่ผู้ให้บริการแจ้งว่าคืนสำเร็จทีหลัง ลูกค้าอาจได้สองทาง ปิดเรื่องด้วย `POST /api/admin/money/transfers/twice/:transfer/done { reason }` (ถ้ายังไม่โอน ระบบปิดรายการเป็นคืนสำเร็จผ่านผู้ให้บริการเอง) · `GET /api/admin/refunds` มี `hand` ของรายการที่ทีมงานโอนเอง และ `can` ไม่มี `retry`, `cannot`, `manual` · รูปแบบคำตอบอยู่หัวไฟล์ `transfers.js`
- **เบื้องหลัง:** `planRefunds` เรียก `handWork` ทุกรอบ ทุกเครื่อง: ขอบัญชีทันที แล้ว 3, 7, 14, 30 วัน แจ้งเมื่อโอนแล้ว และลบเลขเต็มเมื่อครบ 180 วัน

**เทียบยอดกับผู้ให้บริการ และการเตือน (0125, `server/pay/books.js`, `alerts.js`):**
- วันละรอบตั้งแต่ 4:00 น. เวลาไทย ดึงรายการบัญชีทั้งหมดทีละหน้า จับคู่กับ `pay.fee_charges` และ `pay.fee_refund_sends` ไม่แก้เงินหรือการจองเอง · เงินที่เข้าแต่เราไม่เคยรู้ ไปทางตัดสินปกติ · การโต้แย้งจดที่ก้อนนั้นและหยุดการคืนที่ยังไม่ส่ง · ที่เพิ่งเกิดไม่ถึง 1 ชั่วโมงยังไม่นับว่าขาด
- `GET /api/admin/money/books` (admin) → `{ runs: [{ day, status, startedAt, finishedAt, unread, error, theirs: { payments, refunds, disputes, fees, vat }, ours: { payments, refunds } }], diffs: [{ id, kind, about, type, ours, theirs, ref, since }], more }` · `theirs` และ `ours` เป็นของวันก่อนวันของรอบ · `kind`: `not_here not_there amount state unread new_type`
- `GET /api/admin/money/alerts` (admin) → `{ alerts: [{ id, kind, what, times, amount, ref, at, sentAt }] }` 100 เรื่องล่าสุด
- admin ทุกคนได้ `email.staff_money_alert` และกระดิ่ง: เรื่องแรกของแต่ละชนิดส่งทันที ที่ตามมาใน 10 นาทีรวมเป็นฉบับเดียว (การแจ้งปลอม 1 ชั่วโมง) · `kind`: `review refund approval paused dispute books unread stuck decided false_message money_in no_result back came_late` · เรื่องเดียวกันแจ้งครั้งเดียว ยกเว้น `no_result` (0140): ส่งคืนแล้วไม่รู้ผลเกิน 1 วัน วันละฉบับ รวมทุกรายการที่ค้าง · `approval` ที่ชนเพดานบอกยอดที่ระบบคืนเองไปแล้ววันนี้และจำนวนที่รอ
- **ลูกค้าโต้แย้งกับธนาคาร (0127, `server/pay/disputes.js`):** รู้จากการแจ้ง จากการเทียบยอด หรือตอนตรวจก่อนส่งคืน เป็นเรื่องเดียวและแจ้งครั้งเดียว · `GET /refunds` มี `disputes: [{ id, amount, happenedAt, heardAt, heardBy, payment, refunded, going, refundWaits, sends, ref, shop, mode, can }]` ไม่อยู่ในยอดรวม · `refundWaits` = มีการคืนที่หยุดอยู่ ตัดสินที่รายการนั้น (`sends` = เลขของรายการ) · `POST /money/disputes/:id/done` `{ reason }` จบเรื่องที่ไม่มีการคืนค้าง ไม่มีเงินขยับ · `409 refund_waits | not_waiting`
- **โต้แย้งระหว่างที่ส่งคืนแล้วยังไม่รู้ผล (0154):** ระบบไม่ส่งซ้ำ แต่ถามผลต่อจนรู้ พบว่าคืนไปแล้วจดตามจริงและเตือน admin (`dispute`, `after_refund`) · รายการใน `GET /refunds` มี `decideFrom` = ปิดเรื่องหรือคืนต่อได้ตั้งแต่เมื่อไร (11 ชั่วโมงหลังส่ง) ก่อนนั้น `can` มีแค่ `check, number` และ `close`, `refund-anyway` ตอบ `409 answer_waits` · หลังนั้นต้องมีคำตอบที่ถามหลังครบเวลา อ่านครบ และไม่มีการคืนที่อาจเป็นของรายการนี้ (`409 check_first`, `check_unclear`, `refund_exists`)
- **ส่งซ้ำข้ามเที่ยงคืน (0154):** ยอดย้ายมานับในเพดานของวันที่ส่งซ้ำ เพดานเต็มให้รอ ไม่เกิน 11 ชั่วโมงจากครั้งแรก รายการที่คนอนุมัติไม่นับเพดาน
- **ระบบหยุดแล้วกลับมา (0156):** ความเงียบของงานเงินนับจากที่ระบบเปิดอยู่จริง ปิดเครื่องตามปกติไม่เตือนว่างานค้าง · หยุดนานเกิน 15 นาที แจ้งชนิด `back` ครั้งเดียวเมื่อกลับมาทำงานแล้ว พร้อมจำนวนนาที (`times`)
- **เงินเข้าแล้วแต่ตัดสินไม่สำเร็จ (0128):** เกิน 2 นาทีจากครั้งแรก แจ้งชนิด `money_in` ครั้งเดียว ระบบยังลองต่อ · เงินที่รอคนตรวจ เจ้าของการจองได้ `email.booking_fee_checking` และกระดิ่ง 1 ครั้ง
- **เงินที่ผู้ให้บริการไม่มี (0128):** ถามด้วยเลขของก้อนอีกครั้งก่อนสรุป · แจ้ง `not_there_used` หรือ `not_there_refund` ไม่ยกเลิกการจองเอง · การคืนหยุดที่ `not_received` และส่งต่อเองเมื่อพบ · admin ปิดเรื่องได้ (`never-came`) ไม่นับเป็นเงินที่ยังค้างคืน และไม่บอกลูกค้าว่าคืนแล้ว · พบภายหลังจากการเทียบยอดหรือการแจ้ง ระบบเปิดเรื่องเอง 1 ครั้ง เต็มยอดเดิม ตามเพดานหรือการอนุมัติ และแจ้ง `came_late` (0152)
- `booking_fee.min_amount` ต่ำกว่า 100 สตางค์ไม่ได้ (`422 out_of_range`, 0129)

**ยกเลิก ไม่มารับ และร้านจัดรถให้ไม่ได้ (0093, `server/lib/cancel.js`):**
- รายละเอียดการจองของลูกค้ามี `cancelNow: { paid, refund, fee }` (ถ้ายกเลิกตอนนี้: ค่าจองที่จ่าย ยอดที่ต้องคืน ค่ายกเลิกของร้านสำหรับการจองเดิม) และเมื่อจบแล้ว `feeRefund: { amount }` = ค่าจองที่**ต้องคืน** (0 = ไม่คืน) · มีเงินจริงให้คืน = มี `sent`, `going`, `held` ด้วย (0122 สตางค์): ส่งคืนแล้ว กำลังส่ง และรอทีมงาน
- ต้องคืนเต็ม: ลูกค้ายกเลิกไม่เกิน `freeCancelUntil` (ตรงเวลาพอดียังฟรี ตามนาฬิกาฐานข้อมูล) · ร้านจัดรถให้ไม่ได้ · ร้านหรือทีมงานยกเลิก (ลูกค้าขอให้ทีมงานยกเลิก = เหมือนยกเลิกเอง) · ไม่คืน: ยกเลิกช้า ไม่มารับ คืนรถก่อนกำหนด · ฐานข้อมูลบันทึกเองใน `booking.fee_refunds` ร้านอ่านไม่ได้
- เปลี่ยนวันได้ถึง `freeCancelUntil` เท่านั้น (`409 not_changeable` `reason: late`) และไม่ได้ระหว่างที่ร้านจัดรถให้ไม่ได้ (`reason: cannot_supply`)
- **เปลี่ยนวันและส่วนต่างค่าจอง (0094, 0095, `server/lib/date-change.js`):** `GET /api/bookings/:ref/change-dates?from&to&pick&drop` ตอบ `totalAmount`, `due` (ส่วนต่างที่ต้องจ่าย เทียบกับ `feePaid` ที่จ่ายจริง · `payTotal` = ค่าเช่า + ค่าจองที่จ่ายจริงรวมส่วนต่างนี้ ความหมายเดียวกับ `payTotal` ของการจอง · 0 = ไม่เก็บ), `feeLower`, `freeEnds` (วันใหม่พ้นช่วงฟรีทันที), `minDays` · `keep` (ค่าจองถูกลงโดยไม่ได้ลดจำนวนวัน: ส่วนต่างที่จะไม่คืนถ้าเลื่อนเลย · 0 = ไม่มีทางนี้), `again: { bookingFee, payTotal, laterAddons }` (ค่าจองลด: ถ้ายกเลิกแล้วจองใหม่จ่ายเท่าไร · `laterAddons` = ยอดนี้รวมบริการที่เพิ่มหลังจอง ซึ่งค่าจองเดิมไม่ได้คิด), `trips` (ทริปที่จองพร้อมรถ อยู่วันเดิม) · `POST` ส่ง `expected: { totalAmount, due, freeEnds, refund, keep }` และ `Idempotency-Key` · ไม่ตรง = `409 change_terms` พร้อมค่าใหม่ ยังไม่เปลี่ยน · `200` = เปลี่ยนแล้ว · `202` = รอจ่ายส่วนต่าง การจองเดิมไม่เปลี่ยน ดู `booking.dateChange: { id, pickAt, returnAt, rentalDays, totalAmount, due, expiresAt, leftSeconds }`
  - **คืนส่วนต่างเข้าบัตร (0143):** คำตอบของ `GET` มี `refund` (สตางค์) = ส่วนต่างที่คืนเข้าบัตรเมื่อค่าจองของวันใหม่น้อยกว่าที่จ่าย · `bookingFee` และ `payTotal` เป็นยอดหลังคืนแล้ว · มากกว่า 0 = ไม่มีทางให้เลือก `keep` เป็น 0 และไม่มี `again` · `POST` ต้องส่ง `expected.refund` ตรงกัน ไม่ส่งมา = `409 change_terms` · เปลี่ยนวัน ลดค่าจอง และจดการคืน (`booking.fee_part_refunds`, `pay.fee_refund_sends.part_refund_id`) ในธุรกรรมเดียว ฐานข้อมูลคิดยอดเองหลังล็อก · บัตรก้อนใหม่ก่อน ไม่นับก้อนที่โต้แย้งกับธนาคาร รอคนตรวจ หรือผู้ให้บริการไม่มีในบัญชี (`not_there` ที่ค้างอยู่) · บัตรไม่พอทั้งยอด หรือคืนครบ 3 ครั้งต่อการจองแล้ว (นับต่อหลังย้ายร้าน) = 0 และใช้กติกาข้อถัดไป · รายละเอียดการจองของลูกค้ามี `feePartRefunds: [{ amount, at, sent, going, held }]` แต่ละครั้งแยกกัน ยกเลิกทีหลังคืนเฉพาะยอดที่เหลือ · หลังบ้าน `GET /api/admin/bookings/:ref` มี `feePartRefunds: [{ id, paidAmount, feeAmount, amount, pickWas, returnWas, pickAt, returnAt, createdAt, parts: [{ state, reason, amount }] }]`
  - `409 fee_lower { paid, fee, keep, totalAmount }` ค่าจองลดลง และคืนเฉพาะส่วนต่างไม่ได้: ให้ยกเลิกแล้วจองใหม่ หรือถ้า `keep` มากกว่า 0 ส่งใหม่พร้อม `expected.keep` เท่านั้น = เลื่อนเลยโดยไม่รับส่วนต่าง (0114 · บันทึกใน `booking.fee_kept` ร้านอ่านไม่ได้ · หลังบ้านเห็นใน `feeKept`) · `422 rental_too_short { minDays }` · `409 change_waiting` มีคำขอค้างอยู่ (รวมตอนเพิ่มบริการเสริม)
  - เลิกขอ `POST .../change-dates/cancel` · จำลองจ่าย `POST .../change-dates/simulate-payment { id }` เฉพาะ `FEE_PAYMENTS=simulate` · หมดเวลา `409 change_expired`
- **เช่าต่อด้วยวันต่อฟรี (0099, `server/lib/extension.js`):** รายละเอียดการจองทั้งฝั่งลูกค้าและร้านมี `extension: { freeDays, usedDays, freeLeft, amount, returnWas, waiting, last, accepted }` · `returnAt` คือวันคืนล่าสุดเสมอ ส่วน `rentalDays`, `totalAmount`, ค่าคอม และค่าจองเป็นของที่จองไว้ ไม่เปลี่ยนเมื่อต่อ
  - ลูกค้า: `GET /api/bookings/:ref/extension?to&drop` ตอบว่าต่อได้สูงสุดกี่วัน (`maxDays`) และถ้าต่อถึงเวลานั้นเป็นกี่วัน จ่ายที่ร้านเท่าไร (`days`, `totalAmount`, `lines`, `bookingFee: 0`) ไม่เปลี่ยนอะไร · ราคาต่อวันของส่วนต่อปัดเป็นบาทเต็มก่อนคูณ ครึ่งบาทปัดขึ้น (0101) `perDay × qty × days = amount` ทุกบรรทัด · `POST` ส่ง `{ to, drop, expected: { days, totalAmount } }` พร้อม `Idempotency-Key` · ถอน `POST .../extension/withdraw { id }`
  - **เกินวันฟรี (0100, 0101, `server/lib/rental-parts.js`):** `GET .../extension?to&drop` ตอบ `maxAll` (รวมวันที่เกิน) และ `over: { days, from, returnAt, lines, totalAmount, bookingFee }` เมื่อเวลานั้นเกินวันฟรี ไม่มีอัตราค่าจองในคำตอบ · ยังมีวันฟรีเหลือ: `POST .../extension` ครั้งเดียวได้ทั้งสองส่วน ร้านยืนยันเฉพาะวันฟรี ส่วนที่เกินยังไม่กันรถ แล้วลูกค้าได้ `booking.partOffer: { returnAt, days }`
  - ใช้วันฟรีครบแล้ว: `POST /api/bookings/:ref/parts { to, drop, expected: { days, totalAmount, bookingFee } }` พร้อม `Idempotency-Key` ตอบ `201` พร้อมการจองใหม่ที่ผูกกับการเช่าเดิม กันรถ 15 นาที จ่ายที่หน้าเดียวกับการจองปกติ · ราคาเปลี่ยน = `409 price_changed` ยังไม่กันรถ
  - การจองแรกคือการเช่าทั้งหมด: `returnAt` ล่าสุด, `added: { days, … }`, `parts: [{ ref, status, … }]`, `partWaiting` และ `partFees` (ค่าจองของส่วนที่เกินที่จ่ายแล้วและไม่ต้องคืน เฉพาะลูกค้า) · รายการของร้าน ลูกค้า และทีมงานมีแถวเดียว · เลขของส่วนที่เกินเปิดหน้าการเช่าเดิม
  - `409` `part_fixed` (ยกเลิก เปลี่ยนวัน เพิ่มบริการเสริม ทริป ไม่มารับ จัดรถไม่ได้ ทำกับส่วนที่เกินไม่ได้) · `part_waiting { ref }` · `part_free_first { freeLeft }` · `part_has_next` (ทีมงานยกเลิกได้จากท้ายสายเท่านั้น และก่อนเริ่ม)
  - ร้าน (ทุกคนในทีม): `POST /api/partner/bookings/:ref/extension/accept` หรือ `/decline` `{ id }` รับแค่เลขคำขอ
  - `409` `extension_not_riding` · `extension_too_late` · `extension_waiting` · `extension_off` (ปิดที่ `booking.extend_open`) · `extension_over_free { freeLeft }` · `extension_terms` · `sold_out { maxDays }` · ฝั่งร้าน `extension_answered { status }` · `extension_expired` · `extension_sold_out` (คำขอจบแล้วและแจ้งลูกค้าแล้ว) · `422` `extension_not_later` · `shop_closed` · `outside_hours`
  - **ใครต่อได้ (0110, `booking.extend_stop`):** ส่วนที่เกินใช้กติกาเดียวกับการจองใหม่ · ร้านไม่ได้เปิดรับจอง `409 part_shop_off` · ทีมงานบล็อกบัญชี `403 customer_blocked` · ร้านกำลังปิดถาวร คืนรถเกินวันปิด (หรือวันคืนเดิมถ้าช้ากว่า) ไม่ได้ทั้งวันฟรีและส่วนที่เกิน `409 shop_closes { last }` · `GET .../extension` บอกก่อนกดด้วย `partStop`, `lastDay` และ `stopped: { code, last? }` ของวันที่ถาม · การจองของลูกค้ามี `extendStop: { part, last }` · ส่วนที่รอจ่ายอยู่แล้วยังจ่ายได้
  - ใบกำกับภาษีของส่วนที่เกิน (0110): ร้านออกได้เมื่อส่วนนั้นเริ่ม วันที่รับเงินคือวันนั้น · คืนรถก่อนเริ่ม: `state: gone` และ `unused: true` ไม่อยู่ใน `taxTodo` และกดออกได้ `409 tax_invoice_not_open`
  - ใบกำกับภาษี: ใบที่ยังไม่ออกรวมส่วนต่อให้เอง · ออกแล้วใช้ `GET PUT DELETE /api/bookings/:ref/tax-invoice/later` (`{ amount, papers: [{ id, request, doc }] }`) และ `GET .../later/:id/file` · ร้านออกจากรายการเดิม (`later: true`) และส่ง `total` ที่เห็นได้ ไม่ตรง = `409 changed`
- ไม่มารับ: ร้านและทีมงานกดได้เมื่อเลยเวลารับรถครบ `booking.no_show_hours` (`409 pickup_time_not_reached` `{ hours, from }`) · ทีมงานแก้กลับ `POST /api/admin/bookings/:ref/undo-no-show { reason }` ถ้ารถว่างครบทุกวัน
- **คืนรถก่อนกำหนด (0114):** วันที่คืนและวันที่เหลือกลับมาว่างทันทีทุกการเช่า (คืนในวันที่ตกลงไว้หรือช้ากว่า ปฏิทินไม่เปลี่ยน) เงินและวันคืนที่ตกลงไว้ไม่เปลี่ยน · `GET /api/partner/bookings/:ref/handover` มี `opens: [วัน]` ที่คนอื่นจะจองได้ถ้ากดตอนนี้
- **เวลายกเลิกฟรีหลังย้ายร้าน (0114):** ใช้ของร้านที่ให้ลูกค้ามากกว่า เก็บใน `booking_items.free_cancel_hours` และ `freeCancelUntil` ของการจองใหม่ · `/alternatives` มี `plans[].freeCancelUntil` และ `freeCancelOver` ซึ่งคิดแบบเดียวกันแล้ว · ย้ายแล้วไม่เหลือเวลายกเลิกฟรี: `POST .../move` ตอบ `409 move_terms { freeEnds, freeCancelUntil, paid }` และยังไม่ย้าย จนกว่าจะส่ง `expected: { freeEnds: true }` (ทีมงานเห็นคำเตือนในหน้าย้ายและใช้ `agreed: true` เดิม)
- ร้านจัดรถให้ไม่ได้: `overbooking: { late: true, cannotSupply: true }` และ `cannotSupplyReason` (ซ่อนช่องทางติดต่อ) · ลูกค้าใช้ `/alternatives`, `/move`, `/cancel` เดิม · ทีมงาน `GET /api/admin/bookings/:ref/alternatives`, `POST .../move { shop, lines, agreed: true, reason }` · ทุกทางเป็น `cancelledBy: shop`
- การจองที่ร้านไม่เคยบันทึกอะไรจนเลยเวลาคืน: `POST /api/admin/bookings/:ref/return` ใช้ได้ด้วย (รับและคืนรถแล้ว) หรือ `/no-show`
- ปล่อยให้หมดเวลาจ่ายครบ `booking.max_expired_holds` ครั้งใน 24 ชั่วโมง (การจองและคำขอเปลี่ยนวันที่ต้องจ่ายส่วนต่าง นับรวมกัน): `409 too_many_expired_holds` `{ max, until }`

**การจองแต่ละรายการเก็บเงื่อนไขการยกเลิกตอนจอง** (`items[].freeCancelHours`, `lateCancelFeeDays` null = ค่าเช่าทั้งหมด) ร้านเปลี่ยนเงื่อนไขภายหลังไม่กระทบ · `cancelFeeNow` เป็น 0 เมื่อจองซ้อนเลยกำหนด และรายละเอียดการจองมี `overbooking { since, deadline, late, short }`

**ทีมงานกดคืนรถแทนร้าน (0087, `server/lib/late-return.js`):** `POST /api/admin/bookings/:ref/return` `{ reason }` (5–300 ตัวอักษร) ได้เมื่อเลยเวลาคืนแล้ว และเข้าสู่ระบบไม่เกิน 10 นาที · ตอบ 409 `wrong_status` หรือ `return_time_not_reached`, 403 `reauth_required` · รายการที่เลย 3 วัน: `GET /api/admin/bookings?status=return_overdue` และ `counts.returnsOverdue` ใน `/api/admin/overview`

## อีเมลตามเวลา

`server/reminders.js` ทำงานคู่กับตัวส่งอีเมล (ปิดด้วย `OUTBOX=off` เหมือนกัน) ทุก 5 นาที เขียนอีเมลลง `sys.outbox` ครั้งเดียวต่อการจอง (คอลัมน์ `reminded_pickup_at`, `reminded_return_at`, `review_asked_at` บน `booking.bookings` บอกว่าส่งแล้ว) ·

| อีเมล | ส่งเมื่อ | ปิดได้ด้วย |
|---|---|---|
| `email.booking_reminder_pickup` | การจองยืนยันแล้ว อีก 2–26 ชั่วโมงถึงเวลารับรถ (ไม่ส่งถ้าเพิ่งจองไม่ถึง 2 ชั่วโมง) · ขึ้นในกระดิ่งด้วยเสมอ | `emailReminders` |
| `email.booking_reminder_return` | กำลังเช่า อีก 1–14 ชั่วโมงถึงเวลาคืนรถ | `emailReminders` |
| `email.review_request` | คืนรถแล้ว 20 ชั่วโมงถึง 7 วัน และยังไม่ได้รีวิว | `emailReviewRequests` |
| `email.shop_return_overdue` (ถึงร้าน, 0087) | เลยเวลาคืน 24 ชั่วโมงและร้านยังไม่กดคืนรถ · ครั้งเดียวต่อกำหนดคืน (`booking.return_reminders`) · ขึ้นในกระดิ่งของร้านด้วย · ที่เลยกำหนดก่อนรัน 0087 ไม่ส่ง | การแจ้งเตือนของร้าน เรื่อง `return_overdue` |
| `email.tour_reminder` | การจองทริปยืนยันแล้ว อีก 2–26 ชั่วโมงถึงเวลาออก (`tour.bookings.reminded_at`) · ขึ้นในกระดิ่งด้วยเสมอ | `emailReminders` |
| ทริปแนะนำท้าย `email.booking_reminder_pickup` | ไม่เกิน 3 ทริปในเมืองของร้าน ทริปของร้านเองก่อน ไม่ซ้ำกับที่จองแล้ว | `emailTripIdeas` |
| "ยังเพิ่มได้ก่อนรับรถ" ใน `email.booking_reminder_pickup` (0025) | บริการเสริมของร้านที่ยังไม่อยู่ในการจอง ไม่เกิน 3 รายการ (ที่มีราคาก่อน) ลิงก์ `#/trips/<ref>?add=1` เปิดแผงเพิ่มบริการเสริม | `emailTripIdeas` |

## หน้าที่ Google และ AI อ่าน (นอก `/api`)

API สร้างหน้าเหล่านี้จากฐานข้อมูล (`server/seo.js`): HTML ของเว็บ (`index.html` ตอนพัฒนา, `dist/index.html` เมื่อ `NODE_ENV=production` หรือไฟล์ใน `SITE_TEMPLATE`) ที่ใส่ title, description, canonical, hreflang, Open Graph, JSON-LD และเนื้อหาของหน้าไว้แล้ว แอปในเบราว์เซอร์เปิดหน้าเดียวกันต่อ (`src/seo-path.js`) · ลิงก์ใน canonical และ sitemap ใช้ `PUBLIC_URL`

| GET | ที่อยู่ | หน้า |
|---|---|---|
| GET | `/` | หน้าแรกสองภาษา: ลิงก์ไป `/th` `/en` และทุกจุดหมาย · JSON-LD `WebSite`, `Organization` (Google อ่านชื่อเว็บจากหน้านี้เท่านั้น) · API หรือฐานข้อมูลไม่ตอบ = Caddy ส่ง `dist/index.html` แทน · ตอนพัฒนา Vite ตอบเอง ไม่ผ่าน API |
| GET | `/th`, `/en`, `/zh` | หน้าแรกของแต่ละภาษา: ทุกจุดหมาย (มีร้านแล้วหรือยัง) พร้อมจำนวนร้านและราคาเริ่มต้น |
| GET | `/th\|en\|zh/rent/:city` | จุดหมาย (`catalog.cities.slug`): ร้านทั้งหมด ราคาตามประเภทรถ คำถามที่พบบ่อย · รถน้อยกว่า `INDEX_MIN` คัน = `noindex, follow` |
| GET | `/th\|en\|zh/rent/:city/:sub` | ย่าน (`catalog.districts`: ร้านในรัศมี 3 กม.) หรือสนามบิน ท่าเรือ สถานีรถ (`catalog.places`: ร้านที่ใกล้ที่สุด 6 ร้านตามระยะเส้นตรง และจำนวนร้านที่ส่งรถถึง) พร้อมเคล็ดลับที่เผยแพร่ คำถามที่พบบ่อย ย่านและสถานที่อื่นในเมือง · JSON-LD `BreadcrumbList`, `Place` / `Airport` (`iataCode`) / `BoatTerminal` / `BusStation` / `TrainStation`, `ItemList`, `FAQPage` · รถน้อยกว่า `INDEX_MIN` คัน = `noindex, follow` |
| GET | `/th\|en\|zh/shop/:slug` | ร้าน: รุ่นรถและราคา บริการ สิ่งที่ควรรู้ คะแนนแต่ละด้าน และรีวิวล่าสุด 4 รายการ · JSON-LD `AutoRental` |
| GET | `/th\|en\|zh/help` | คำถามที่พบบ่อยที่เผยแพร่ (`content.faqs`) ตามหมวด ชุดเดียวกับ `#/help` · JSON-LD `FAQPage` · ไม่มีคำถามในภาษานั้น = 404 และไม่มีลิงก์หรือบรรทัดใน sitemap |
| GET | `/sitemap.xml` | หน้าแรก คู่มือลูกค้า (`/guide/`) จุดหมาย ย่าน และสถานที่ที่ index ได้ และทุกร้าน ในภาษาไทยและอังกฤษ พร้อม `xhtml:link` hreflang (จีนเพิ่มเมื่อ `seo.zh_reviewed` เป็นจริง) |
| GET | `/robots.txt` | ห้าม `/api/`, `/partner/`, `/admin/` และบอกที่อยู่ sitemap |

**ภาษาจีน:** หน้า `/zh/...` (`<html lang="zh-Hans">`) เป็นร่างจาก AI ได้ `noindex, follow` ไม่อยู่ใน hreflang ของหน้าภาษาอื่น และไม่อยู่ใน sitemap จนกว่าตั้งค่า `seo.zh_reviewed` (sys.settings) เป็น `true` จากนั้น hreflang ใช้ `zh-Hans`

**เรื่องจ่ายและยกเลิก** ใช้ข้อความจาก `src/pay-words.js` ที่เดียว ทั้งหน้าเหล่านี้และหน้าเมือง ย่าน สถานที่ในแอป ชั่วโมงยกเลิกฟรีมาจาก `shops.cancel_notice_hours` ของร้านในหน้านั้น · ถ้าเปิดขายแพ็กเกจที่ยกเลิกฟรีไม่ได้ (`SELL_PLANS=nonref`) หน้าที่มีร้านขายแพ็กเกจนั้นจะไม่แสดงข้อความนี้ ต้องเขียนข้อความใหม่ก่อน

**ชื่อหน้าและ h1** อยู่ที่ `src/seo-titles.js` ที่เดียว ทั้งเซิร์ฟเวอร์และแอปใช้ร่วมกัน หลังโหลดเสร็จจึงไม่เปลี่ยน · ที่อยู่ที่มี `/` ท้าย ตอบ 301 ไปที่อยู่จริง

ที่อยู่อื่นที่ไม่มีในเว็บ Caddy ตอบ 404 พร้อม `404.html` · ร้านหรือจุดหมายที่ไม่มีหรือปิดไปแล้วตอบ 404 พร้อม `noindex` · host ของหน้าเว็บต้องส่งที่อยู่เหล่านี้มาที่ API (ตอนพัฒนา Vite ทำให้: `vite.config.js`)

## หน้าเว็บกับ API

หน้าเว็บ (`npm run dev`) ตรวจ `/api/health` ตอนเปิด ถ้า API ตอบ จะใช้ข้อมูลจากระบบ ถ้าไม่ตอบ (เช่น เปิดไฟล์ build บนโฮสต์ที่ไม่มี API) จะใช้ข้อมูลตัวอย่างใน localStorage แบบเดิม ท้ายหน้าบอกว่ากำลังใช้แบบไหน · ใส่ `?data=local` ในที่อยู่เพื่อบังคับใช้ข้อมูลตัวอย่าง

- โค้ด: `src/remote.js` (เรียก API และแปลงข้อมูล: สตางค์ → บาท, การจองของ API → รูปแบบที่หน้าเว็บใช้) · `src/store.js` (store ตัวเดิม ฟังก์ชันชื่อเดิม เมื่อใช้ API จะอ่านจากข้อมูลที่โหลดไว้และเขียนผ่าน API) · `src/login.js` (หน้าต่างเข้าสู่ระบบ)
- ใช้ API แล้ว: ค้นหาและรถว่าง (โหลดทุกร้านของวันที่นั้นในครั้งเดียว) · หน้าร้าน (ราคา รถว่าง รีวิว) · จอง (ต้องเข้าสู่ระบบ) · การจองของฉัน เปลี่ยนวัน ยกเลิก รีวิว · ร้านที่บันทึก · แชตฝั่งลูกค้า · ฝั่งร้าน: ภาพรวม ปฏิทินรถ (การจองจริง) รับ/คืนรถ ราคาและจำนวนรถ กล่องข้อความ · การตั้งค่าโปรโมต (`/partner/promote`) · การเชื่อมต่อ PMS (`/partner/pms*`, ส่งการจองเข้า PMS จากเซิร์ฟเวอร์ผ่าน outbox) · ตอบอัตโนมัติในแชต (`/partner/auto-reply`)
- ยังเป็นข้อมูลในเบราว์เซอร์: รายชื่อร้าน รุ่นรถ รูป และข้อมูลหน้าร้านที่ไม่เปลี่ยนตามวัน (`src/data/catalog.js` ชุดเดียวกับ seed)
- ข้อมูลที่คนอื่นเปลี่ยน (ร้านตอบแชต การจองใหม่ของร้าน) โหลดใหม่เมื่อเปลี่ยนหน้า (ไม่เกินทุก 15 วินาที) หรือเมื่อรีโหลด

## หลังบ้าน (`/api/admin`, เซิร์ฟเวอร์แยก `server/admin/`)

เซิร์ฟเวอร์อีกตัว (`npm run admin`, พอร์ต 8789) ใช้ role `chounngang_admin` ซึ่งอ่านได้ทุกร้าน แต่แก้ได้แค่คอลัมน์สถานะ และไม่มีสิทธิ์ schema `pay` `msg` `pms` `ads` เลย · API ของลูกค้าและร้านไม่มี `/api/admin`

- เข้าได้เมื่อ: มี session ของ Better Auth (cookie หรือ `Authorization: Bearer`) + อยู่ใน `core.platform_staff` + ตั้งวิธีเข้าด้วยรหัสตั้งค่าแล้ว (`core.platform_staff.sign_in_ready_at`, 0130) + เข้าระบบด้วย passkey หรือรหัสทางอีเมลคู่กับเลขจากแอป (`auth.session.signInMethod` เป็น `passkey`, `totp` หรือ `backup_code` ซึ่งอนุมัติเงินออกไม่ได้ 0146 · Google และ LINE ไม่นับ) · + เข้าสู่ระบบมาไม่เกิน `ADMIN_SESSION_HOURS` ชั่วโมง (ค่าเริ่มต้น 12 นับจาก `auth.session."createdAt"`) · ไม่ผ่าน → `401 not_signed_in` / `401 admin_session_expired { hours }` / `403 not_staff` / `403 staff_setup_required { method }` / `403 strong_sign_in_required { method }` (ข้ามข้อวิธีเข้าระบบเฉพาะเมื่อ `DEV_LOGIN=1`) · ทีมงานที่มี passkey หรือเปิดยืนยัน 2 ขั้นตอนแล้ว เพิ่มหรือลบ passkey (`/api/auth/passkey/generate-register-options`, `/verify-registration`, `/delete-passkey`) หรือเปิด ปิด ขอรหัสสำรองใหม่ (`/api/auth/two-factor/enable`, `/disable`, `/generate-backup-codes`) ได้เฉพาะจาก session ที่เข้าด้วย passkey, Google หรือรหัส + แอป ไม่งั้น `403 PASSKEY_SESSION_REQUIRED` · ทุกครั้งที่ passkey หรือยืนยัน 2 ขั้นตอนของทีมงานเปลี่ยน ระบบบันทึกลง `sys.audit_log` (`staff.passkey_add` / `staff.passkey_remove` / `staff.two_factor_on` / `staff.two_factor_off`) และส่งอีเมล `email.staff_passkey` / `email.staff_two_factor` ถึงเจ้าของบัญชี (0042, 0043) · Google ใช้เข้าหลังบ้านได้เฉพาะตอนไม่ได้ตั้ง `ADMIN_URL` (Google ส่งกลับมาที่เว็บหลัก ซึ่ง session ไม่นับเป็นของหลังบ้าน)
- ทุกการแก้บันทึกลง `sys.audit_log` (program_name `api:admin`) ใน transaction เดียวกัน และต้องมี `reason` 5–300 ตัวอักษร (ยกเว้นใบสมัครร้าน ใช้ `note`)

| Method | Path | |
|---|---|---|
| GET | `/me` | `{ user, role: support\|admin, signInMethod, sessionEndsAt }` · sessionEndsAt = เวลาที่ต้องเข้าสู่ระบบใหม่ |
| GET | `/weekly-booking-transfers?week=YYYY-MM-DD&offset=0` | admin · ยอดรายร้านและรายจองตามวันที่คืนรถ เริ่มวันจันทร์เวลาไทย |
| POST | `/booking-money/:id/reconcile` | admin · รับ `{ providerId }` ตรวจรายการเดิมผ่าน Stripe GET และบันทึกผลที่ตรวจสอบได้ |
| GET | `/booking-money?offset=0` | admin · รายการจองที่ชำระแล้วและยกเลิก คืนรถ หรือไม่มารับรถ รองรับตัวกรอง `reconcile` และ `no_show` |
| POST | `/booking-money/:bookingId` | admin · สร้างรายการจากยอดที่ระบบคำนวณ `{ reason }` |
| POST | `/booking-money/:id/approve` · `/booking-money/:id/send` | admin อีกบัญชีอนุมัติและส่งรายการเดิมไป Stripe |
| GET | `/invoices/outstanding?filter=all&offset=0` | เฉพาะ admin · ใบแจ้งหนี้ยอดคงเหลือมากกว่า 0 รองรับ `overdue` และแสดงสถานะรอผลออนไลน์ |
| POST | `/webhooks/stripe-invoices` | ตรวจลายเซ็น Stripe จาก raw body และโหมด ก่อนบันทึกรับชำระและออกใบเสร็จ |
| POST | `/invoices/:id/receipts` | เฉพาะ admin · `{ amount: "20.01", channel: "transfer" หรือ "cash", reference, paidOn }` · บันทึกรับชำระและออกใบเสร็จพร้อมกัน · เลขอ้างอิงในช่องทางเดิมและข้อมูลตรงกันคืนใบเสร็จเดิม |
| POST | `/charge-drafts/:id/invoice` | เฉพาะ admin · รับ `{ dueOn, reviewed: true }` ตรวจสถานะร่าง ออกเลข เก็บ PDF และลงประวัติ · ร่างที่ออกใบแจ้งหนี้แล้วออกซ้ำหรือยกเลิกผ่านหน้าร่างไม่ได้ |
| GET | `/charge-drafts/:id/bookings?offset=0` | เฉพาะ admin · รายการจองในร่าง ครั้งละ 100 แถว พร้อมฐานคำนวณและยอดเป็นสตางค์ อัตราค่าคอมมิชชันเป็นสัดส่วน เช่น 0.12 · `hasBookingSnapshot=false` หมายถึงร่างเก่าที่ไม่มีรายละเอียดรายจอง |
| GET | `/commission-report?month=YYYY-MM&offset=0` | รายงานค่าคอมมิชชันแยกร้านจากการจองคืนรถแล้ว ผล `{ month, rows, total }` ครั้งละ 100 แถว |
| GET | `/overview` | ตัวเลขที่รอทีม (ร้านสมัครใหม่ รับรถเลยเวลา 3 ชม. รีวิวต่ำกว่า 5 คำถามรอเกิน 2 วัน การจอง 7 วัน) + การแก้ล่าสุดของทีม |
| GET | `/applications?status=open\|new\|contacted\|approved\|rejected\|all` | ใบสมัครร้าน แต่ละใบมี `documents` (เอกสารที่ใช้อยู่: `id, kind, fileName, mime, byteSize, createdAt`), `documentsComplete`, `documentsMissing` |
| GET | `/applications/:id/documents` | `{ documents, complete, missing: [kind], status }` · `kind`: `id` บัตรประชาชน (จำเป็น) · `business` ทะเบียนพาณิชย์/หนังสือรับรองบริษัท (จำเป็น) · `insurance` ประกันภัยรถ (ถ้ามี) |
| GET | `/applications/:id/documents/:doc/file` | ไบต์ของไฟล์: `content-type` ตามชนิด, `content-disposition: inline`, `cache-control: no-store`, `x-content-type-options: nosniff`, `content-security-policy: default-src 'none'` · **ทุกครั้งบันทึกลง `sys.audit_log`** (`application.document.view`: ใคร เอกสารไหน ใบสมัครไหน) · ไฟล์ที่เอาออกหรือพ้นกำหนดเก็บ `404` |
| PUT | `/applications/:id` | `{ status, note? }` บันทึกผู้ดูแลและเวลา · อนุมัติโดยเอกสารที่จำเป็นยังไม่ครบได้ (หน้าเว็บถามยืนยันก่อน) ประวัติการแก้มี `reason` "อนุมัติโดยเอกสารยังไม่ครบ ขาด: …" และ `after.documents` |
| DELETE | `/applications/:id` | `{ reason }` เอาใบสมัครสแปมออก (เก็บไว้ ตั้ง archived_at) |
| | | อนุมัติ (`status: approved`) = สร้างร้าน `pending` + ผู้สมัครเป็นเจ้าของ + แผน "ยืดหยุ่น" และส่งอีเมล · อนุมัติแล้วเปลี่ยนสถานะไม่ได้ (`409 already_approved`) · ไม่อนุมัติ = ส่งอีเมลแจ้ง |
| GET | `/shops?status&q` | ทุกร้าน พร้อมคะแนน การจอง 30 วัน ร้านยกเลิก 30 วัน การจองที่รอรับรถ |
| GET | `/shops/:id/setup` | ร้านใหม่: ข้อมูลทั้งหมด รุ่นรถ เจ้าของ และ `steps` ที่ยังขาด |
| PUT | `/shops/:id/open` | `{ reason }` เปิดร้านใหม่ (ต้องครบทุกข้อ, `409 not_ready`) เจ้าของได้อีเมล |
| GET | `/shop-signals` · `/shop-signals/:id` | สัญญาณร้านที่ชวนนัดนอกระบบ 90 วัน (0097): `{ days, median, shops: [{ contacts, auto, booked, cancelled, share, step }] }` · รายร้านมีเลขการจองหรือเลขห้องแชต ไม่มีข้อความหรือเบอร์ · `share: null` = ไม่มีการจอง ไม่อยู่ในค่ากลาง |
| POST | `/shop-signals/:id/steps` | `{ step: talk\|warn\|badge, reason }` บันทึกขั้น · `badge` ถอดป้ายร้านแนะนำ (admin ยืนยันตัวใหม่) · `warn` ส่งเหตุผลถึงเจ้าของร้านทางอีเมลและกระดิ่ง · พักร้านใช้ `PUT /shops/:id/status` |
| GET | `/badges` · `/shops/:id/badge` | ป้ายร้านแนะนำ (0102): รายชื่อร้านที่มีป้าย ถูกเตือน และถูกทีมงานถอด พร้อมเกณฑ์สองชุด · รายร้านคือตัวเลขตอนนี้เทียบเกณฑ์ |
| POST | `/badges/preview` | `{ changes: { 'badge.stage': 'later' } }` → `{ shops }` ร้านที่มีป้ายและจะไม่ผ่านถ้าใช้ค่านี้ ยังไม่บันทึกอะไร · เปลี่ยนจริงที่ `PUT /settings/:key` ซึ่งเตือนร้านที่หลุดในครั้งเดียวกัน |
| POST | `/badges/check` · `/shops/:id/badge/check` | ตรวจทุกร้านหรือร้านเดียวตอนนี้ → `{ given, warned, cleared, ended }` ร้านที่ผ่านได้ป้าย ร้านที่หลุดได้คำเตือน ไม่ถอดทันที |
| POST | `/shops/:id/badge/remove` · `/allow` | `{ reason }` (admin ยืนยันตัวใหม่) ถอดทันทีและไม่คืนเอง · `allow` ยกเลิกการถอด · `409 badge_already_removed` `409 badge_not_removed` |
| PUT | `/shops/:id/return` | `{ note }` ส่งกลับให้ร้านแก้ ร้านเห็นข้อความในเว็บร้านและอีเมล |
| DELETE | `/shops/:id` | `{ reason }` **admin** ยกเลิกร้านที่ไม่มีการจองเลย (เก็บไว้ ตั้ง archived_at) |
| DELETE | `/shops/:id/photos/:photo` | `{ reason }` ซ่อนรูปร้านที่ไม่เหมาะสม (ไฟล์ยังเก็บไว้) · `/shops/:id/setup` ส่ง `photos` ด้วย |
| GET | `/changes` | คำขอแก้ข้อมูลร้านที่รอตรวจ พร้อมค่าเดิมของร้าน |
| PUT | `/changes/:id` | `{ decision: approved\|rejected, note }` อนุมัติ = แก้ร้านทันที (ลิงก์ร้านไม่เปลี่ยน) · ไม่อนุมัติต้องมี `note` (อย่างน้อย 5 ตัวอักษร, `422 note_required`) · เจ้าของได้อีเมลทั้งสองแบบ |
| PUT | `/shops/:id/status` | `{ status: active\|suspended, reason }` **เฉพาะ role admin** · ร้านที่ระงับหายจากค้นหาและหน้าร้าน รับจองใหม่ไม่ได้ ลูกค้าที่จองไว้ยังเปิดการจองของตัวเองได้ |
| GET | `/bookings?q&status&shop` | ค้นด้วยหมายเลขการจอง อีเมล เบอร์ (4 หลักขึ้นไป) ชื่อผู้จองหรือผู้ขับขี่ · status เพิ่ม `overdue` |
| GET | `/bookings/:ref` | การจองเต็ม + `events` + บัญชีที่จอง |
| GET / PUT | `/reviews?filter=low\|hidden\|all` · `/reviews/:id/status` | `{ status: published\|hidden, reason }` คะแนนร้านคำนวณใหม่เอง |
| GET / PUT | `/questions?filter=open\|hidden\|all` · `/questions/:id/status` | `{ hidden, reason }` แสดงคืนกลับเป็น answered/open ตามที่มีคำตอบ |
| GET | `/tips?status=pending\|published\|rejected\|all&limit=&offset=` | เคล็ดลับในคู่มือจุดหมายจากร้าน (0020) รอตรวจเก่าสุดก่อน: `{ tips, total, pending }` แต่ละข้อมีเมือง ย่านหรือสถานที่ ร้าน ผู้เขียน ผู้ตรวจ |
| PUT | `/tips/:id` | `{ decision: published\|rejected, note? }` เผยแพร่ (เฉพาะที่รอตรวจ) · ไม่ผ่านหรือเอาออกจากคู่มือ (รอตรวจหรือเผยแพร่แล้ว) ต้องมี `note` 5 ตัวอักษรขึ้นไป ร้านเห็นข้อความนี้ (`422 note_required`) · สถานะอื่น `409 not_pending` · หัวข้อ `documents` ที่ลิงก์ไม่ใช่หน่วยงานราชการเผยแพร่ไม่ได้ (`422 source_not_official`) · บันทึก `tip.publish` / `tip.reject` / `tip.unpublish` และแจ้งเจ้าของและผู้จัดการทางกระดิ่ง |
| GET | `/tours?status=pending\|published\|rejected\|paused\|all&limit=&offset=` | ทริปที่ร้านขาย (0024) รอตรวจเก่าสุดก่อน `{ tours, total, pending }` พร้อมราคา รอบ จุดนัดพบ สิ่งที่รวม/ไม่รวม รูป |
| GET | `/packages?status=pending\|published\|rejected\|paused\|all&limit=&offset=` | แพ็กเกจรถ + ทริป (0026) พร้อม `perDay`, `full`, `off` (สตางค์), `booked`, `tripStatus` → `{ packages, total, pending }` |
| PUT | `/packages/:id` | `{ decision: published\|rejected, note? }` ตรวจแพ็กเกจ (ไม่ผ่านต้องมี `note` 5 ตัวอักษรขึ้นไป `422 note_required`) · เผยแพร่ก่อนทริปไม่ได้ `409 trip_not_published` · `409 not_pending` · บันทึก `audit_log` และแจ้งกระดิ่งร้าน |
| PUT | `/tours/:id` | `{ decision: published\|rejected, note? }` เผยแพร่ (เฉพาะที่รอตรวจ) · ไม่ผ่านหรือเอาออกจากเว็บต้องมี `note` 5 ตัวอักษรขึ้นไป (`422 note_required`) · สถานะอื่น `409 not_pending` · บันทึก `tour.publish` / `tour.reject` / `tour.unpublish` และแจ้งเจ้าของและผู้จัดการทางกระดิ่ง |
| GET | `/audit?who=team\|shops\|all` | ประวัติการแก้ไข ใหม่สุดก่อน |
| GET | `/staff` | ทีมงานทุกคนอ่านได้: `{ staff: [{ userId, email, displayName, role, note, archivedAt, createdAt, addedBy, passkeys, twoFactor, ready, codeUntil, lastSignIn, rowVersion }], history: [{ action, userId, before, after, reason, actor, target, createdAt }] (200 รายการล่าสุด), me }` (0041) |
| POST | `/staff` | admin: `{ email, role: support\|admin, note?, reason }` เพิ่มบัญชีที่มีอยู่แล้ว หรือเพิ่มคนที่เคยเอาออกกลับเข้าทีม · `404 no_account` / `409 already_staff` |
| PUT | `/staff/:userId` | admin: `{ role, note, reason, rowVersion }` · `409 self` (ตัวเอง) / `409 changed` (มีคนแก้ก่อน) / `409 last_admin` / `422 unchanged` |
| POST | `/staff/:userId/setup-code` | admin ที่ยืนยันตัวไม่เกิน 10 นาที: `{ reason, clear? }` → `201 { code, expiresAt }` รหัสตั้งค่า มีในคำตอบนี้ครั้งเดียว ใช้ได้ครั้งเดียวใน 24 ชั่วโมง รหัสก่อนหน้าใช้ไม่ได้ · `clear: true` ลบ passkey และแอปเดิมและออกจากระบบทุกเครื่องก่อน · `409 self` / `409 already_set_up` (ตั้งแล้ว ต้อง `clear`) / `409 not_staff` · admin ทุกคนและเจ้าของบัญชีได้ `email.staff_setup` (ไม่มีรหัส) เมื่อสร้าง ล้าง ใช้ ใส่ผิดครบ และตั้งเสร็จ (0130) |
| DELETE | `/staff/:userId` | admin: `{ reason, rowVersion }` เอาออก = ตั้ง archived_at (เก็บไว้เป็นประวัติ) หลุดจากหลังบ้านทันที · `409 self` / `409 last_admin` · เพิ่ม เปลี่ยนบทบาท และเอาออก ส่งอีเมลถึงคนนั้นพร้อมเหตุผล (`email.staff_added` / `email.staff_role_changed` / `email.staff_removed`, ลิงก์หลังบ้านจาก `ADMIN_URL`) แก้เฉพาะหมายเหตุไม่ส่ง |
| GET | `/settings` | ค่าตั้งค่ากลางทั้งหมด (`sys.settings`) พร้อมชนิด ช่วงค่า ค่าเริ่มต้น ผู้แก้ล่าสุด และ `rowVersion` |
| PUT | `/settings/:key` | `{ value, reason, rowVersion }` **admin** · ค่าต้องตรงชนิด (`percent` 0–1, `money` สตางค์จำนวนเต็ม) และอยู่ในช่วง (`422 out_of_range`) · มีคนแก้ก่อน `409 changed` · บันทึกเป็นรายการเสี่ยง · API ของลูกค้าและร้านใช้ค่าใหม่ภายใน 1 นาที |
| POST | `/settings/:key/drop-next` | `{ reason }` **admin** ยกเลิกค่าที่รอมีผล (`money.*` เท่านั้น) → `{ setting }` · `409 nothing_waits` |
| GET | `/catalog/:kind` | `kind`: `cities` `bike-types` `bike-models` `facilities` ทุกแถวรวมที่ปิดใช้งาน พร้อม `used` (จำนวนร้าน รุ่น หรือรายการรถที่ใช้อยู่) · `bike-models` มี `powerKw` (กิโลวัตต์ ว่างได้ ทศนิยม 2 ตำแหน่ง) `needsBigBikeLicence` ฐานข้อมูลคิดเอง: 400 cc ขึ้นไป หรือ 35 กิโลวัตต์ขึ้นไป (0133) |
| POST | `/catalog/:kind` | `{ ...ฟิลด์, reason }` **admin** เพิ่มแถว (จุดหมายใส่ `lat`, `lng`) · รหัสซ้ำ `409 conflict` |
| PUT | `/catalog/:kind/:id` | `{ ...ฟิลด์, reason, rowVersion }` **admin** แก้ไข · `code` และ `slug` ของจุดหมายเปลี่ยนไม่ได้ (โค้ดและ URL อ้างอยู่) |
| PUT | `/catalog/:kind/:id/archived` | `{ archived, reason }` **admin** ปิดใช้งานหรือเปิดกลับ (ไม่ลบจริง) · ยังมีร้านใช้อยู่ `409 in_use { used }` |
| GET | `/shops/:id/business` | ธุรกิจและบัญชีของร้าน `{ identity, vat, payout, bankName, owners, history }` · `/shops?business=submitted` = ร้านที่มีส่วนใดส่วนหนึ่งรอตรวจ · `SHOP_PAYOUTS` ไม่ใช่ `on`: `payout` มีแค่สถานะ ไม่มีเลขและชื่อบัญชี หน้าสมุดบัญชีตอบ 404 และประวัติการแก้ไข (`/audit`) ตัดช่องเหล่านี้ออกและค้นด้วยเลขบัญชีไม่เจอ |
| GET | `/shops/:id/business/payout/book` · `/vat/doc` | เปิดหน้าสมุดบัญชีหรือใบ ภ.พ.20 (บันทึกใน audit ทุกครั้ง) |
| PUT | `/shops/:id/business/review` | `{ part: identity\|vat\|payout, decision: approve\|reject, note, version }` อนุมัติเป็นงานของ **admin** ส่งกลับได้ทุกคนในทีม · VAT และบัญชีอนุมัติได้หลังผู้ประกอบการผ่าน (`409 identity_first`) · ร้านเพิ่งแก้ `409 changed` · เจ้าของร้านได้อีเมลและกระดิ่ง |

ร้านใหม่ (ฝั่งร้าน `X-Shop-Id`, เจ้าของหรือผู้จัดการ, ร้านสถานะ `pending`):
`GET /api/partner/setup` (ข้อมูลร้าน รุ่นรถ และ `steps`: profile, location, bikes) · `PUT /api/partner/profile { nameTh, nameEn (อักษรอังกฤษ), areaName, address, lat, lng, phone, email?, openTime, closeTime, depositPerBike (สตางค์), descriptionTh?, descriptionEn?, establishedYear? }` ลิงก์ร้านตามชื่ออังกฤษจนกว่าจะเปิด · `POST /api/partner/fleet { model, units, basePricePerDay }` (ร้านไหนก็ได้ สร้างวันในปฏิทิน 1 ปี) · `DELETE /api/partner/fleet/:model` (ร้านที่ยังไม่เปิด) · `POST /api/partner/setup/submit` ส่งให้ทีมตรวจ

รูปร้าน (ฝั่งร้าน `X-Shop-Id`, เจ้าของหรือผู้จัดการ, ร้านใหม่หรือเปิดแล้ว):
`GET /api/partner/photos` · `POST /api/partner/photos` (multipart: `file`, `caption?`; JPEG/PNG/WebP ไม่เกิน 15 MB ด้านสั้นอย่างน้อย 400 px → `201 { photo: { id, src, width, height } }`; `422 not_an_image | image_too_small`, `413 file_too_large`, `409 duplicate_photo | too_many_photos` (30)) · `PATCH /api/partner/photos/:id { caption }` · `PUT /api/partner/photos/order { ids }` (ทุกรูปตามลำดับใหม่ รูปแรก = รูปปก; `422 photos_changed`) · `DELETE /api/partner/photos/:id` · ไฟล์อยู่ที่ `GET /uploads/shops/<shop>/<uuid>.jpg` (cache 1 ปี)

ข้อมูลร้านที่เปิดแล้ว: `GET /api/partner/details` (`shop`, `change` คำขอที่รอ, `lastChange`) · `PUT /api/partner/details { phone, email?, openTime, closeTime, depositPerBike, descriptionTh?, descriptionEn?, establishedYear?, line?, facebook?, instagram?, tiktok? }` (LINE และโซเชียลไม่บังคับ รับเฉพาะ line.me, facebook.com, instagram.com, tiktok.com ไม่ส่ง = คงเดิม) แก้ทันที · `POST /api/partner/details/change { nameTh?, nameEn?, areaName?, address?, lat?, lng? }` ส่งเฉพาะที่เปลี่ยนให้ทีมตรวจ (`422 no_change`, `409 change_pending` ร้านละ 1 คำขอ, `409 shop_pending`) · `DELETE /api/partner/details/change` ยกเลิกคำขอ

ฝั่งลูกค้า: `POST /api/shop-applications { shopName, city, bikes, phone }` (ต้องล็อกอิน, มีใบที่ยังเปิดอยู่ → `409 already_applied`) · `GET /api/me/shop-applications`

เอกสารของใบสมัคร (ผู้สมัครเท่านั้น `server/routes/applications.js`, 0021 · ใบของคนอื่นได้ `404 unknown_application`): `GET /api/me/shop-applications/:id/documents` → `{ documents: [{ id, kind, fileName, mime, byteSize, createdAt }], complete, missing: [kind], open }` · `POST /api/me/shop-applications/:id/documents` (multipart: `kind` = `id | business | insurance`, `file`; JPEG/PNG/PDF ตรวจจากไบต์แรก ไม่เกิน 10 MB; ชนิดที่ส่งแล้วถูกแทนที่และไฟล์เก่าลบทันที → `201 { document, documents, complete, missing, open }`; `422 not_a_document | empty_file | invalid`, `413 file_too_large`, `409 application_closed` (อนุมัติหรือไม่อนุมัติแล้ว), `429 too_many_uploads` (ใบละ 30 ครั้ง)) · `DELETE /api/me/shop-applications/:id/documents/:doc` (`409 application_closed`, `404 unknown_document`) · ไฟล์ไม่มีที่อยู่สาธารณะ (`private/applications/<id>/<uuid>.pdf|jpg|png`) และลบเมื่อพ้น 90 วันหลังทีมตัดสิน

## ยังไม่มี

- ส่ง SMS จริง (เลือกผู้ให้บริการก่อน รหัส SMS ตอนนี้รออยู่ใน `sys.outbox`) · การรับชำระเงิน (`paymentMode: pay_now` บันทึกยอดที่ต้องจ่าย แต่ยังไม่มีการเรียกเก็บ ตอนนี้ปิดไว้: `/api/config` ตอบ `payments: false`) · ข้อความ LINE ยืนยันการจอง
- การเรียกเก็บค่าโฆษณาและงบต่อวัน (ค่าคลิกบันทึกไว้แล้วใน `ads.ad_events`)
- PIN ของการจองแสดงได้ครั้งเดียวตอนจอง เพราะเก็บแค่ hash
- ราคาสรุปในหน้าจองคิดในเบราว์เซอร์จากราคาพื้นฐาน ยอดจริงมาจาก server หลังกดยืนยัน (ต่างกันได้ถ้าร้านตั้งราคารายวันไว้)

### การชำระค่าจองออนไลน์โดยลูกค้า

- `GET /api/booking-online/:shop` แสดงความพร้อมชำระของร้าน
- `POST /api/bookings` ด้วย `paymentMode: "pay_now"` สร้างการจองสถานะ `awaiting_payment` และกันรถ
- `POST /api/bookings/:ref/checkout` เปิด Checkout ของเจ้าของการจอง และ `GET /api/bookings/:ref/payment` ตรวจสถานะการรับและคืนเงิน
- `POST /api/webhooks/stripe-bookings` รับเหตุการณ์ Checkout ของการจอง ตรวจลายเซ็นจากเนื้อหาเดิม
