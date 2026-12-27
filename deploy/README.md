# ขึ้นระบบจริงบน VPS เครื่องเดียว

รอบแรกรันทุกอย่างบน VPS เครื่องเดียวด้วย Docker Compose แผนระยะยาว (k3s 3 เครื่อง) ยังอยู่ใน `docs/deployment.html` ย้ายไปได้ทีหลังด้วย image เดียวกัน

```
ผู้ใช้ ─HTTPS→ Cloudflare ─Tunnel→ cloudflared ─→ Caddy (web) ─┬→ dist/        หน้าเว็บสามตัว (คนละโดเมน)
                                                            ├→ api :8787    API ลูกค้าและร้าน หน้า SEO ส่งอีเมล
                                                            └→ admin :8789  API หลังบ้าน (เฉพาะโดเมน admin.)
                     api, admin ─→ db (PostgreSQL 18 + PostGIS) ─→ backup ทุกวัน ─→ R2
api, admin ─→ R2   รูปและเอกสาร (bucket เดียวกัน คนละคีย์)
```

- ไม่มี port ไหนเปิดสู่อินเทอร์เน็ต: cloudflared เป็นฝ่ายต่อออกไปหา Cloudflare เอง ไม่ต้องเปิด 80/443 และ IP ของ VPS ไม่ปรากฏต่อผู้ใช้
- HTTPS อยู่ที่ Cloudflare ส่วนใน VPS ทุกบริการคุยกันด้วย HTTP ในเครือข่ายของ Docker
- ไฟล์ทั้งหมดอยู่ในโฟลเดอร์ `deploy/` และ `Dockerfile`

| บริการ | ทำอะไร |
|---|---|
| `db` | PostgreSQL 18 + PostGIS ข้อมูลอยู่ใน volume `db-data` |
| `migrate` | รันทุกครั้งที่เริ่ม แล้วจบ: migration ที่ยังไม่เคยรัน, role ที่ API ใช้เข้าฐานข้อมูล, ข้อมูลตั้งต้น (`deploy/migrate.sh`) |
| `api` | `server/index.js` เว็บลูกค้า เว็บร้าน (เข้าสู่ระบบแยกกัน) การเข้าสู่ระบบ หน้าที่ Google อ่าน ส่งอีเมล |
| `admin` | `server/admin/index.js` API หลังบ้าน แยก process และ role ฐานข้อมูล |
| `web` | Caddy เสิร์ฟหน้าเว็บที่ build แล้ว และแยกเส้นทางตามโดเมน (`deploy/Caddyfile`) · ที่อยู่ที่ไม่มีในเว็บตอบ 404 เพิ่มหน้าหรือไฟล์ที่มีที่อยู่ของตัวเองต้องให้ไฟล์นี้รู้จักด้วย · ลองกับ Caddy จริง: `CADDY=/ที่อยู่/caddy node --test server/test/site-addresses.test.js` |
| `tunnel` | cloudflared ทางเข้าทางเดียวจากอินเทอร์เน็ต |
| `backup`, `backup-upload` | สำรองฐานข้อมูลทุกวัน เก็บในเครื่อง 14 วัน และส่งขึ้น R2 ทุกชั่วโมง |

## สิ่งที่ต้องมีก่อน

| สิ่งที่ต้องมี | ใช้ทำอะไร | ค่าใช้จ่ายโดยประมาณ |
|---|---|---|
| VPS 2 vCPU · RAM 4 GB · ดิสก์ 40 GB ขึ้นไป · Ubuntu 24.04 · ศูนย์ข้อมูลสิงคโปร์ | รันทุกบริการ | 500–1,000 บาท/เดือน |
| โดเมน เช่น `chaongai.com` | เว็บหลัก `partner.` สำหรับร้าน และ `admin.` สำหรับหลังบ้าน | 400–1,000 บาท/ปี |
| บัญชี Cloudflare (ฟรี) | DNS, Tunnel, R2 เก็บรูปและไฟล์สำรอง | R2 ฟรี 10 GB แรก |
| บัญชี Resend | ส่งอีเมล (รหัสเข้าสู่ระบบ การจอง) | ฟรี 3,000 ฉบับ/เดือน |
| Google / LINE Login (ไม่บังคับ) | ปุ่มเข้าสู่ระบบ | ฟรี |

ทุกบัญชีให้เจ้าของธุรกิจสมัครเอง และเก็บรหัสผ่านไว้ในที่ปลอดภัย

## ขั้นตอน

### 1. โดเมนเข้า Cloudflare
ซื้อโดเมนจากที่ไหนก็ได้ แล้วเพิ่มใน Cloudflare (Add a site) จากนั้นเปลี่ยน nameserver ที่ผู้ขายโดเมนเป็นของ Cloudflare รอจนสถานะเป็น Active

### 2. เตรียม VPS
```bash
# บน VPS (Ubuntu 24.04) ในฐานะผู้ใช้ที่ sudo ได้
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # ออกจากระบบแล้วเข้าใหม่
sudo ufw default deny incoming && sudo ufw allow OpenSSH && sudo ufw enable
git clone https://github.com/WoraphonDev/Choa-Ngai.git chounngang && cd chounngang/deploy
cp .env.example .env
```
ถ้า repo เป็น private: สร้าง SSH key บน VPS (`ssh-keygen -t ed25519`) แล้วเพิ่มเป็น Deploy key แบบอ่านอย่างเดียวที่ GitHub › Settings › Deploy keys จากนั้น clone ด้วย `git@github.com:WoraphonDev/Choa-Ngai.git`

ไม่ต้องเปิด port 80/443 · ถ้าทำได้ ให้เข้า SSH ผ่าน Tailscale แล้วปิด OpenSSH จากภายนอกด้วย

### 3. Cloudflare: Tunnel, Access และ www
ทำตามลำดับ **ห้ามเพิ่ม `admin` ใน Tunnel (3.3) ก่อนตั้ง Access (3.2) เสร็จ** ไม่อย่างนั้นใครก็เปิดหน้าเข้าสู่ระบบหลังบ้านได้

**3.1 สร้าง Tunnel และเอา token**
1. Cloudflare › Networking › Tunnels › **Create Tunnel** › ตั้งชื่อ › **Create Tunnel**
2. หน้าถัดไปให้เลือกระบบปฏิบัติการและคำสั่งติดตั้ง: **ไม่ต้องรันคำสั่งนั้น** เพราะ cloudflared อยู่ใน Docker ของเราแล้ว ให้ออกจากหน้านี้ได้เลย
3. กลับไปที่ Networking › Tunnels › กดชื่อ tunnel › แท็บ **Overview** › การ์ด **Tunnel token** คัดลอก token (ขึ้นต้นด้วย `eyJ`) ไปใส่ `TUNNEL_TOKEN` ใน `.env`

ใครได้ token นี้ไปก็รัน tunnel แทนเราได้ ให้เก็บเหมือนรหัสผ่าน · สถานะ tunnel จะยังไม่เป็น Healthy จนกว่าจะเริ่มระบบในข้อ 7

**3.2 Cloudflare Access: ด่านหน้าหลังบ้าน**
ให้เฉพาะอีเมลทีมงานเปิด `admin.` ได้ เป็นด่านเพิ่ม ทีมงานยังต้องเข้าสู่ระบบหลังบ้านตามเดิม
1. Cloudflare › **Zero Trust** ครั้งแรกให้ตั้งชื่อทีมและเลือกแผน Free (ไม่เกิน 50 คน) ต้องกรอกข้อมูลจ่ายเงิน แต่แผนนี้ไม่เก็บเงิน
2. Zero Trust › Integrations › Identity providers › **Add new identity provider** › **One-time PIN** บัญชีใหม่ไม่มีให้ ถ้าไม่เพิ่ม ทีมงานต้องเข้าด้วยบัญชี Cloudflare
3. Zero Trust › Access controls › Policies › **Add a policy** › ตั้งชื่อ › Action เป็น **Allow** › Rules: Include › **Emails** › ใส่อีเมลทีมงานทีละคน › **Save**
4. Zero Trust › Access controls › Applications › **Create new application** › **Self-hosted and private** › **Add public hostname** › Subdomain `admin` · Domain โดเมนของคุณ · ช่อง path ปล่อยว่าง
5. ในหน้าเดียวกัน: Access policies เลือก policy ที่เพิ่งสร้าง · วิธีเข้าสู่ระบบเลือก One-time PIN › **Create**

มีทีมงานคนใหม่ ให้เพิ่มอีเมลใน policy นี้ด้วย ไม่อย่างนั้นคนนั้นเปิดหลังบ้านไม่ได้ และรหัสจะไม่ถูกส่งไป (หน้าเว็บขึ้นว่าส่งแล้วเสมอ)

เฉพาะเมื่อใช้ webhook ใบแจ้งหนี้ของ Stripe (ใส่ `STRIPE_INVOICE_WEBHOOK_SECRET`): Stripe ผ่าน Access ไม่ได้ ต้องเปิด path เดียวนี้เป็นสาธารณะ ระบบตรวจลายเซ็นของ Stripe เองอยู่แล้ว
Applications › เมนูของ application นี้ › **Edit** › Destinations › Public path overrides › **Manage public paths** › ใส่ `/api/admin/webhooks/stripe-invoices` › **Add path pattern** › **Apply** › **Save** ห้ามใส่ `*`

**3.3 เพิ่มโดเมนใน Tunnel**
Networking › Tunnels › กดชื่อ tunnel › แท็บ **Routes** › **Add route** › **Published application** ทำ 3 รอบ (Service URL ต้องเป็น `http://web:80` ทั้งหมด):

| Subdomain | Domain | Service URL |
|---|---|---|
| (ว่าง) | โดเมนของคุณ | `http://web:80` |
| `partner` | โดเมนของคุณ | `http://web:80` |
| `admin` (หลังทำ 3.2 แล้ว) | โดเมนของคุณ | `http://web:80` |

Cloudflare สร้าง DNS record ให้เองเมื่อเพิ่มรายการที่นี่ ถ้าขึ้นว่ามี record ชื่อนั้นอยู่แล้ว ให้ลบของเดิมที่ DNS › Records ก่อน
· ช่อง HTTP Host Header ปล่อยว่าง: ระบบแยกเว็บตามชื่อโดเมนที่ผู้ใช้เปิด

**3.4 ตั้งค่าโดเมน**
Cloudflare › เลือกโดเมนของคุณ:
- SSL/TLS เป็น Full
- เปิด Always Use HTTPS
- **อย่าเปิด Bot Fight Mode** (Security › Settings › กรอง Bot traffic) อาจขวางคำขอจากเครื่อง เช่น webhook ของผู้ให้บริการชำระเงิน (การจองจะไม่ยืนยัน) webhook ของ PMS และตัวตรวจ `/api/health` จากภายนอก และตั้งข้อยกเว้นด้วย WAF custom rules ไม่ได้

**3.5 ให้ `www` พาไปโดเมนหลัก**
ถ้าไม่ตั้ง `www.โดเมนของคุณ` จะเปิดไม่ได้ เพราะระบบไม่มีเว็บที่ชื่อนี้ และไม่ต้องเพิ่ม `www` ใน Tunnel
1. เลือกโดเมนของคุณ › DNS › Records › **Add record**: Type `A` · Name `www` · IPv4 `192.0.2.1` · Proxy status เป็น **Proxied** (เป็นที่อยู่สมมติ ไม่มีเครื่องจริง Cloudflare พาไปโดเมนหลักก่อนถึง) › **Save** ถ้ามี record `www` เดิมอยู่ ให้ลบก่อน
2. เลือกโดเมนของคุณ › Rules › Overview › **Create rule** › **Redirect Rule** › ตั้งชื่อ แล้วเลือก **Wildcard pattern**:

| ช่อง | ใส่ |
|---|---|
| Request URL | `https://www.*` |
| Target URL | `https://${1}` |
| Status code | `301` |
| Preserve query string | เปิด |

3. กด **Deploy** · คนที่เปิด `http://www.` จะไปถึงได้เพราะเปิด Always Use HTTPS ไว้ใน 3.4

### 4. R2: รูป เอกสารของร้าน และไฟล์สำรอง
Cloudflare › R2 › สร้าง 3 bucket:

| bucket | เปิดสาธารณะ | ใส่ใน `.env` |
|---|---|---|
| `chounngang-photos` | เปิด: Settings › Custom Domains › `img.โดเมนของคุณ` | `S3_BUCKET`, `UPLOAD_PUBLIC_URL=https://img.โดเมนของคุณ` |
| `chounngang-private` | **ปิด** (เอกสารบัตรประชาชน ทะเบียนการค้าของร้านที่สมัคร) | `S3_PRIVATE_BUCKET` |
| `chounngang-backups` | **ปิด** · ไฟล์ถูกเข้ารหัสก่อนส่งขึ้น และของเก่าเกิน `BACKUP_R2_KEEP_DAYS` (35 วัน) ถูกลบเอง · ตั้ง lifecycle rule 40 วันไว้กันพลาดอีกชั้นได้ | `BACKUP_BUCKET` |

สร้างคีย์ที่ R2 › Overview › Account Details › API Tokens › **Manage** 3 ชุด แยกกัน:
- **ชุดแรก (api)** สิทธิ์ Object Read & Write เฉพาะ `chounngang-photos` และ `chounngang-private` ใส่ใน `S3_ACCESS_KEY_ID` และ `S3_SECRET_ACCESS_KEY`
- **ชุดที่สอง (หลังบ้าน)** สิทธิ์และ bucket เหมือนชุดแรก แต่เป็นคนละ token ใส่ใน `ADMIN_S3_ACCESS_KEY_ID` และ `ADMIN_S3_SECRET_ACCESS_KEY` ถ้าคีย์ชุดใดหลุด ยกเลิกเฉพาะชุดนั้นได้โดยอีกฝั่งไม่สะดุด
- **ชุดที่สาม** สิทธิ์เฉพาะ `chounngang-backups` ใส่ใน `BACKUP_S3_ACCESS_KEY_ID` และ `BACKUP_S3_SECRET_ACCESS_KEY`
- **ที่อยู่ S3 API** ของทุกชุดอยู่ที่ R2 › Overview ใส่ใน `S3_ENDPOINT` และ `BACKUP_S3_ENDPOINT`

หลังบ้านใช้ bucket เดียวกับ `api`: ทีมงานเปิดเอกสารที่ร้านส่งมา และรูปที่ทีมงานอัปโหลด (จุดหมาย รุ่นรถ ผู้สนับสนุน) ขึ้นเว็บลูกค้า
ถ้า `STORAGE` ว่าง หรือเป็น `s3` แต่ไม่มีคีย์ `ADMIN_S3_*` หลังบ้านจะไม่เริ่ม และบอกว่าขาดอะไรใน `docker compose logs admin`
ถ้าตั้งใจเก็บไฟล์ในเครื่อง VPS ให้ใส่ `STORAGE=disk` (ตัวตรวจในข้อ 7 จะยังไม่ผ่าน เพราะระบบจริงควรใช้ `s3`)

**เคยเปิดระบบมาก่อนที่หลังบ้านจะใช้ R2** (หรือเคยใช้ `STORAGE=disk`): รูปที่ทีมงานเคยอัปโหลดค้างอยู่ใน volume `uploads` และไม่ขึ้นเว็บ ให้ย้ายขึ้น R2 หนึ่งครั้งหลังอัปเดต:
```bash
docker compose run --rm --no-deps api node scripts/storage/copy-to-bucket.mjs --dry-run   # ดูก่อนว่ามีไฟล์อะไรบ้าง
docker compose run --rm --no-deps api node scripts/storage/copy-to-bucket.mjs             # ย้ายจริง รันซ้ำได้ ไม่ลบไฟล์ในเครื่อง
```
ถ้าขึ้น `0 files` แปลว่าไม่มีอะไรต้องย้าย · เครื่องใหม่ข้ามขั้นนี้ได้

### 5. Resend: ส่งอีเมล
resend.com › Domains › Add domain (ใช้ subdomain เช่น `mail.โดเมนของคุณ` ก็ได้) แล้วเพิ่ม DNS record ตามที่ Resend บอกใน Cloudflare รอจนสถานะเป็น Verified

จากนั้นไปที่ API Keys สร้างคีย์แบบ Sending access แล้วใส่ใน `.env`:
- `RESEND_API_KEY` = คีย์ที่สร้าง
- `MAIL_FROM` = เช่น `KickRent <no-reply@mail.โดเมนของคุณ>`

### 6. ใส่ค่าใน `deploy/.env`
```bash
# รหัสผ่านฐานข้อมูล 4 ตัว (ไม่ซ้ำกัน)
for k in DB_OWNER_PASSWORD DB_API_PASSWORD DB_WORKER_PASSWORD DB_ADMIN_PASSWORD; do sed -i "s|^$k=.*|$k=$(openssl rand -hex 24)|" .env; done
# กุญแจของระบบ (ห้ามเปลี่ยนหลังเปิดใช้)
for k in BETTER_AUTH_SECRET PMS_SECRET_KEY PIN_HASH_KEY PAYOUT_SECRET_KEY; do sed -i "s|^$k=.*|$k=$(openssl rand -base64 32)|" .env; done
```
แทน `example.com` ทุกที่ด้วยโดเมนจริง:
- `SITE_HOST`, `ADMIN_HOST`, `PARTNER_HOST`, `PUBLIC_URL`, `BETTER_AUTH_URL`, `ADMIN_URL`, `PARTNER_URL`, `TRUSTED_ORIGINS`
- `ADMIN_URL` = ที่อยู่หลังบ้าน เช่น `https://admin.โดเมนของคุณ` (ชื่อเดียวกับ `ADMIN_HOST`) ถ้าไม่ใส่ `docker compose` API และหลังบ้านจะไม่เริ่ม เพราะหลังบ้านจะรับการเข้าสู่ระบบของเว็บลูกค้าแทน
- `PARTNER_URL` = ที่อยู่เว็บร้าน เช่น `https://partner.โดเมนของคุณ` (ชื่อเดียวกับ `PARTNER_HOST` ไม่มี `/` ต่อท้าย) ถ้าไม่ใส่ `docker compose` และ API จะไม่เริ่ม
- `PASSKEY_RP_ID` = โดเมนหลัก ไม่มี `admin.` นำหน้า passkey เดียวจึงใช้ได้ทั้งเว็บหลักและหลังบ้าน
  เว็บร้านไม่ใช้ค่านี้: passkey ของร้านต้องตั้งที่เว็บร้าน และผูกกับโดเมนใน `PARTNER_URL` **ห้ามเปลี่ยนโดเมนเว็บร้านหลังมีร้านใช้จริง** passkey ของร้านทุกอันจะใช้ไม่ได้ (คนที่ตั้งแอปยืนยันไว้ยังเข้าได้)
- ถ้าเปิดปุ่ม Google หรือ LINE ให้เพิ่ม callback ที่ผู้ให้บริการทั้งสองที่อยู่: `https://โดเมนของคุณ/api/auth/callback/google` และ `https://partner.โดเมนของคุณ/api/auth/callback/google` (LINE ลงท้ายด้วย `/line`)
- `TRUST_PROXY=2` คือจำนวน proxy หน้า API (Cloudflare กับ Caddy) มีมาใน `.env.example` แล้ว **ห้ามลบ** ถ้าไม่ตั้งหรือไม่ใช่เลข 1–5
  API จะไม่เริ่มใน production และบอกวิธีตั้งใน `docker compose logs api` เพราะถ้าไม่รู้ที่อยู่จริงของผู้เข้าชม
  ตัวจำกัดการเดา PIN การส่งรหัส และคลิกโฆษณา จะนับทุกคนรวมเป็นคนเดียว
  หลังบ้าน (`admin`) ใช้ค่าเดียวกันและไม่เริ่มเหมือนกันถ้าไม่ตั้ง เพราะประวัติทีมงานจะบันทึก IP ของ proxy แทนของคนทำ

- `FEE_PAYMENTS` = ผู้รับค่าจอง ต้องมีก่อน API จึงเริ่ม ตอนนี้ยังไม่มีค่าที่ใช้ได้ ดูหัวข้อ "ผู้รับค่าจอง" ก่อนทำข้อ 7

**สำรอง `.env` ไว้นอก VPS** เช่น ในตัวจัดการรหัสผ่าน ถ้า `.env` หาย กุญแจของระบบที่สุ่มไว้จะหายไปด้วย

### 7. เริ่มระบบ
```bash
docker compose build
docker compose run --rm --no-deps api node scripts/check-production-config.mjs --service=api       # ต้องขึ้น "Configuration checks passed"
docker compose run --rm --no-deps admin node scripts/check-production-config.mjs --service=admin   # หลังบ้าน: ตรวจแยกกัน แต่ละตัวได้เฉพาะค่าของตัวเอง
docker compose up -d
docker compose ps          # ทุกบริการ running/healthy ส่วน migrate เป็น exited (0)
docker compose logs migrate   # migration ที่รัน · role · ข้อมูลตั้งต้น 8 จุดหมาย
```
ลองเปิดที่อยู่เหล่านี้:
- `https://โดเมนของคุณ/api/health` ต้องได้ `{"ok":true}`
- `https://partner.โดเมนของคุณ/` ต้องเปิดหน้าลงทะเบียนร้านเช่า และขอให้เข้าสู่ระบบ แม้เข้าสู่ระบบที่เว็บหลักไว้แล้ว
- `https://โดเมนของคุณ/partner/#/join` ต้องพาไปที่ `https://partner.โดเมนของคุณ/#/join`
- `https://admin.โดเมนของคุณ/` (เปิดในหน้าต่างส่วนตัว) ต้องเจอหน้า Cloudflare Access ก่อน ใส่อีเมลทีมงานและรหัสแล้วจึงเจอหน้าเข้าสู่ระบบหลังบ้าน ถ้าเจอหน้าหลังบ้านทันที แปลว่า Access ยังไม่ทำงาน ให้ลบ route `admin` ใน Tunnel ก่อน แล้วทำ 3.2 ใหม่
- `https://www.โดเมนของคุณ/?a=1` ต้องพาไปที่ `https://โดเมนของคุณ/?a=1`

ตรวจว่าหลังบ้านออกใบแจ้งหนี้ PDF ได้ และ sandbox ของ Chromium เปิดอยู่ (รันครั้งเดียวต่อ VPS ใหม่ และหลังอัปเดต Docker):
```bash
docker compose exec admin node scripts/check-invoice-sandbox.mjs   # ต้องขึ้น "PASS"
```
Chromium วาดใบแจ้งหนี้ใน sandbox ของมันเอง ซึ่งต้องสร้าง namespace และ Docker ปกติไม่อนุญาต container `admin` จึงใช้
`seccomp-chromium.json`: เป็น seccomp profile ตั้งต้นของ Docker (moby `docker-v29.5.2`) เพิ่มกฎเดียวที่ท้ายไฟล์ คืออนุญาต
`clone` และ `unshare` container อื่นใช้ค่าตั้งต้นของ Docker ตามเดิม
- ถ้าขึ้น FAIL ว่า "No usable sandbox" แปลว่า VPS ไม่ให้ผู้ใช้ทั่วไปสร้าง user namespace: ดูค่า `sysctl kernel.unprivileged_userns_clone`
  (ต้องเป็น 1 ถ้ามีค่านี้) และบน Ubuntu 23.10 ขึ้นไปดู `kernel.apparmor_restrict_unprivileged_userns` **ห้ามแก้ด้วยการใส่ `--no-sandbox`**
- เมื่ออัปเดต Docker ข้ามรุ่นใหญ่ ให้เอา profile ตั้งต้นของรุ่นนั้น (`vendor/github.com/moby/profiles/seccomp/default.json` ใน repo `moby/moby` ที่ tag ของรุ่นนั้น) มาแทน
  แล้วเพิ่มกฎเดิมที่ท้ายไฟล์ จากนั้นรันตัวตรวจข้างบนอีกครั้ง

### 8. admin คนแรก
1. สมัครสมาชิกที่เว็บหลักด้วยอีเมลของคุณ (รับรหัสทางอีเมล ข้อนี้จึงต้องตั้ง Resend ให้เสร็จก่อน)
2. บน VPS รัน `./make-admin.sh อีเมลของคุณ` จะพิมพ์**รหัสตั้งค่า** 12 ตัว แสดงครั้งเดียว ใช้ได้ครั้งเดียวใน 24 ชั่วโมง
3. เปิด `https://admin.โดเมนของคุณ` เข้าด้วยรหัสทางอีเมล ใส่รหัสตั้งค่า แล้วกด **เพิ่ม passkey** (หรือตั้งแอปยืนยัน) หลังบ้านเปิดทันที
4. เพิ่มทีมงานคนอื่นที่ หลังบ้าน › ทีมงาน แล้วกด **สร้างรหัสตั้งค่า** บอกรหัสทางโทรศัพท์หรือต่อหน้า ห้ามส่งทางอีเมลหรือแชต · ควรมี admin อย่างน้อย 2 คนตั้งแต่เนิ่น ๆ จะได้ช่วยกันเมื่อมือถือหาย
5. ตั้งเจ้าของ: `./make-owner.sh อีเมลของเจ้าของ` (ต้องเป็น admin แล้ว มีได้บัญชีเดียว ตั้งหรือเปลี่ยนได้จากคำสั่งนี้เท่านั้น) · การคืนเงินที่เกินเพดานและที่ทีมงานสั่ง: เจ้าของอนุมัติคนเดียวได้ admin อื่นต้องครบ 2 คน และเป็น admin มาครบ 7 วัน · วิธีเข้าของเจ้าของถูกล้าง หรือเพิ่ม passkey หรือตั้งแอปใหม่ อนุมัติคนเดียวไม่ได้ 24 ชั่วโมง นับจากวิธีเข้าที่ใหม่ที่สุด รวมที่ตั้งก่อนเป็นเจ้าของ **จึงต้องตั้ง passkey และตั้งเจ้าของล่วงหน้าอย่างน้อย 1 วันก่อนเปิดรับเงิน** · admin อื่นใช้กติกาเดียวกัน ยังไม่นับเป็น 1 ใน 2 คนจนกว่าวิธีเข้าที่ใหม่ที่สุดครบ 24 ชั่วโมง จึงให้ตั้งวิธีเข้าล่วงหน้าอย่างน้อย 1 วันเช่นกัน · รหัสสำรองของแอปใช้เข้าหลังบ้านได้ แต่อนุมัติเงินออกไม่ได้

passkey และแอปที่บัญชีนั้นมีอยู่ก่อนใช้เข้าหลังบ้านไม่ได้ และถูกลบเมื่อใส่รหัสตั้งค่าถูก

**เข้าไม่ได้แล้ว (มือถือหาย)**
- ยังมี admin คนอื่น: ให้คนนั้นโทรยืนยันกับเจ้าตัว แล้วกด **ล้างวิธีเข้าและสร้างรหัสใหม่** ที่หน้าทีมงาน
- ไม่เหลือ admin ที่เข้าได้: บน VPS รัน `./make-admin.sh --reset อีเมลของ admin` ลบวิธีเข้าเดิมและออกจากระบบทุกเครื่อง แล้วพิมพ์รหัสใหม่

ทุกครั้งที่สร้าง ใช้ ล้าง หรือใส่รหัสผิดครบ 5 ครั้ง admin ทุกคนได้อีเมล และมีในประวัติ · เพิ่ม admin ในหลังบ้าน หรือจากคำสั่งนี้ admin ทุกคนได้อีเมลอีกฉบับ

**ระบบที่ใช้อยู่ก่อน migration 0130:** ทีมงานที่มี passkey หรือแอปแล้วเข้าได้เหมือนเดิม คนที่ยังไม่มีต้องใช้รหัสตั้งค่า และ Google ใช้เข้าหลังบ้านไม่ได้

### 9. ก่อนเปิดให้คนทั่วไปใช้
ทำตามหน้า **หลังบ้าน › ก่อนเปิดใช้จริง** จนข้อที่ต้องทำครบ:
- ข้อมูลบริษัท
- ทนายตรวจนโยบายและข้อกำหนด
- อีเมลส่งได้ (ลองสมัครหรือจองแล้วดูว่าอีเมลมาถึง)
- ไม่มีบัญชีทดลอง: ระบบจริงไม่ใส่ข้อมูลตัวอย่าง จึงควรเป็น 0 อยู่แล้ว

จากนั้นค่อยรับร้านแรก ร้านสมัครได้ที่ `https://partner.โดเมนของคุณ/#/join`

## ย้ายเว็บร้านไปโดเมนของตัวเอง (เฉพาะระบบที่เปิดก่อนมี `PARTNER_URL`)
ทำตามลำดับนี้ก่อน `docker compose up`:
1. Cloudflare › Networking › Tunnels › tunnel เดิม › Routes › Add route › Published application เพิ่ม `partner` ตามตารางในข้อ 3.3
2. ใส่ `PARTNER_HOST` และ `PARTNER_URL` ใน `deploy/.env` ส่วน `PASSKEY_RP_ID` ใช้ค่าเดิม ห้ามเปลี่ยน
3. อัปเดตตามหัวข้อถัดไป แล้วลองเปิดที่อยู่ในข้อ 7

หลังอัปเดต ร้านทุกร้านต้องเข้าสู่ระบบใหม่หนึ่งครั้งที่โดเมนร้าน ด้วยบัญชีเดิม ลิงก์และบุ๊กมาร์กเดิม (`/partner/#/…`) พาไปหน้าเดิมที่โดเมนใหม่ · webhook ของ PMS และผู้ให้บริการชำระเงินอยู่ที่โดเมนหลักเหมือนเดิม ไม่ต้องแก้

## ร้านเข้าเว็บร้านครั้งแรก และเมื่อร้านเข้าไม่ได้
- ทุกคนในร้านเข้าครั้งแรกด้วยรหัสทางอีเมล แล้วต้องตั้ง passkey หรือ Google Authenticator ก่อนจึงเห็นข้อมูลร้าน passkey ที่เคยเพิ่มที่เว็บหลักใช้ที่เว็บร้านไม่ได้ · อีเมลต้องส่งได้จริงก่อน (Resend ข้อ 5) ไม่อย่างนั้นร้านเข้าไม่ได้
- มือถือหายแต่ยังมีรหัสสำรอง: เข้าด้วยรหัสทางอีเมล แล้วใส่รหัสสำรอง จากนั้นย้ายแอปหรือเพิ่ม passkey ใหม่ที่หน้า การเข้าสู่ระบบ
- ไม่เหลืออะไรเลย: admin ตรวจให้แน่ใจว่าเป็นเจ้าของบัญชี (เช่น โทรกลับเบอร์ร้านที่มีอยู่เดิม และตรวจบัตร ไม่ใช่เชื่ออีเมลอย่างเดียว) แล้วกด **ล้างให้ตั้งใหม่** ที่ หลังบ้าน › ลูกค้า › ชื่อคนนั้น › การเข้าเว็บร้าน

## อัปเดตเป็นเวอร์ชันใหม่
```bash
cd ~/chounngang && git rev-parse --short HEAD        # จดเลขนี้ไว้ก่อน: คือ <เวอร์ชันก่อน> ถ้าต้องถอยกลับ
git pull && cd deploy
docker compose build             # สร้าง image ให้เสร็จก่อน เว็บเดิมยังรับผู้ใช้อยู่ ถ้าสร้างไม่สำเร็จ หยุดตรงนี้ได้เลย
docker compose stop api admin    # เว็บหยุดตั้งแต่ตรงนี้
docker compose up -d             # migrate รัน migration ใหม่ให้เอง แล้ว api กับ admin จึงเริ่ม
docker compose logs -f --tail=50 migrate api
```
- **ก่อนอัปเดตเครื่องที่ใช้อยู่** ต้องมี admin ที่ตั้ง passkey หรือแอปยืนยันไว้แล้วอย่างน้อย 1 คน ลองเข้าหลังบ้านให้ได้ก่อน เพราะคนที่ไม่มีวิธีใดเลยเข้าหลังบ้านรุ่นใหม่ไม่ได้ ถ้าไม่มี หลังอัปเดตให้รัน `./make-admin.sh อีเมลของ admin` แล้วทำตามข้อ 8
- เลข migration เว้นได้ และไฟล์เลขต่ำกว่าที่มาทีหลังรันให้เองในครั้งถัดไป เพราะดูจากรายการที่รันแล้วใน `sys.schema_migrations` ไม่ใช่เลขสูงสุด
- migration เดินหน้าอย่างเดียว ถ้าเวอร์ชันใหม่มีปัญหา: `git checkout <เวอร์ชันก่อน>` แล้ว `docker compose up -d --build`
- **ถอยไปรุ่นก่อน 0155** หลังบ้านรุ่นเดิมจะเข้าสู่ระบบไม่ได้ และอนุมัติเงินออกไม่ได้ คืนสิทธิ์ให้เข้าได้ด้วย `docker compose exec -T db psql -U postgres -d chounngang -c 'GRANT SELECT (token) ON auth.session TO chounngang_admin'` · กลับมาใช้รุ่นใหม่แล้วให้รันคำสั่งเดิมโดยเปลี่ยน `GRANT` เป็น `REVOKE` และ `TO` เป็น `FROM` เพราะ migration ไม่รันซ้ำ
- **ถอยจากรอบ 1 ห้ามทำแค่นี้** ทำตามหัวข้อ "ถอยรอบ 1 กลับไปใช้รุ่นก่อนหน้า" ก่อน ไม่อย่างนั้นรถจะถูกกันค้าง
- ถ้า migration ใหม่เปลี่ยนข้อมูลไปแล้ว ให้กู้ไฟล์สำรองก่อนอัปเดต
- เว็บหยุดเฉพาะช่วงที่ migration รันและบริการเริ่ม ไม่ใช่ตลอดเวลาที่สร้าง image · ต้องหยุด `api` กับ `admin` ก่อน เพราะ migration กับคนที่ใช้เว็บอยู่อาจรอกันเอง ถ้ายังเกิด `deadlock detected` `migrate.sh` จะรันไฟล์นั้นใหม่เอง รวมไม่เกิน 5 ครั้ง

### ถ้า `migrate.sh` หยุดกลางทาง

`migrate.sh` รันไฟล์ แล้วค่อยจดใน `sys.schema_migrations` เป็นคนละขั้น ถ้าเครื่องดับระหว่างสองขั้นนี้ ครั้งต่อไปจะรันไฟล์เดิมซ้ำแล้วหยุด และ api ไม่เริ่ม ข้อมูลไม่เสีย เพราะแต่ละไฟล์ลงครบทั้งไฟล์หรือไม่ลงเลย

```bash
cd deploy
docker compose logs --tail=20 migrate     # บรรทัด "stopped at migration <ไฟล์>" และรหัส 5 ตัวของ ERROR เหนือบรรทัดนั้น
docker compose exec -T db psql -U postgres -d chounngang -c "select version, file_name, created_at from sys.schema_migrations order by version desc limit 3"
```

1. **ไฟล์นั้นลงครบแล้วหรือยัง** ถ้ารหัสเป็น `42P07`, `42710`, `42701`, `42723` หรือ `23505` (บรรทัดถัดมาบอกว่า `is there already`) แปลว่าของที่ไฟล์นี้สร้างมีอยู่แล้ว น่าจะลงครบแล้ว ตรวจให้แน่ด้วยการเปิดไฟล์ ดูของชิ้นสุดท้ายที่ไฟล์สร้าง แล้วถามฐานข้อมูล ต้องไม่ว่าง เช่น 0110

   ```bash
   docker compose exec -T db psql -U postgres -d chounngang -c "select to_regclass('booking.plus_terms') as a_table, to_regprocedure('booking.find_booking_added(text, text)') as a_function"
   ```

   `migrate.sh` พิมพ์แค่ชื่อไฟล์ เลขบรรทัด และรหัส ไม่มีข้อความของฐานข้อมูล ดูสาเหตุเต็มได้ที่ log ของฐานข้อมูล

   ```bash
   docker compose logs --tail=20 db
   ```

   **log นี้อาจมีข้อมูลลูกค้า** ดูบนเครื่องนั้นได้ แต่ห้ามคัดลอกไปวางที่อื่น เช่น แชต อีเมล หรือ GitHub

   รหัสเป็น `40P01` (`deadlock detected`) แปลว่าไฟล์นั้นยังไม่ลง และลองครบ 5 ครั้งแล้ว ตรวจว่า `api` กับ `admin` หยุดอยู่ แล้ว `docker compose up -d` ใหม่

   รหัสอื่น หรือของชิ้นสุดท้ายไม่มี แปลว่าไฟล์นั้นยังไม่ลง **ห้ามใส่แถวเอง** แก้สาเหตุแล้วรันใหม่
2. **ใส่แถวของไฟล์นั้น** (ตัวอย่างคือ 0110 เปลี่ยนทั้งเลขและชื่อไฟล์)

   ```bash
   docker compose exec -T db psql -U postgres -d chounngang -c "insert into sys.schema_migrations (version, file_name) values ('0110', '0110_part_limits.sql')"
   ```
3. **รันต่อ** ไฟล์ที่เหลือจะรันตามลำดับ

   ```bash
   docker compose up -d
   docker compose logs --tail=20 migrate
   ```

## สำรองและกู้ข้อมูลคืน
- `backup` สำรองฐานข้อมูลทั้งก้อนทุก 24 ชั่วโมง ไฟล์ `chounngang-<เวลา UTC>.dump` เก็บในเครื่อง 14 วัน
- `backup-upload` เข้ารหัสไฟล์ด้วย `BACKUP_PASSPHRASE` แล้วส่งขึ้น R2 (`chounngang-backups/db-encrypted/`) ทุกชั่วโมง ชื่อไฟล์ก็ถูกเข้ารหัส คนที่ได้คีย์ R2 ไปจึงเปิดไม่ได้ · ไม่ใส่ `BACKUP_PASSPHRASE` = ไม่ส่งขึ้นเลย
- สำเนาบน R2 เก่ากว่า `BACKUP_R2_KEEP_DAYS` (35 วัน) ถูกลบ ข้อมูลของบัญชีที่ปิดไปแล้วจึงไม่ค้างตลอดไป
- **เก็บ `BACKUP_PASSPHRASE` ไว้นอก VPS ด้วย** (เช่น ตัวจัดการรหัสผ่าน): VPS หายพร้อมรหัสนี้ = เปิดสำเนาบน R2 ไม่ได้
- รูปและเอกสารอยู่ใน R2 อยู่แล้ว ไม่ต้องสำรองแยก

```bash
docker compose exec backup ls -lh /backups                   # ไฟล์สำรองในเครื่อง
docker compose exec backup sh -c 'pg_dump -Fc -f /backups/chounngang-manual-$(date -u +%Y%m%d-%H%M%S).dump'   # สำรองตอนนี้เลย (เช่น ก่อนอัปเดต)
```

**กู้คืน** (ข้อมูลหลังเวลาของไฟล์สำรองจะหายไป):
```bash
docker compose stop api admin web
docker compose exec backup sh -c 'pg_restore --clean --if-exists --no-owner -d chounngang /backups/<ไฟล์>.dump'
docker compose up -d
```
ถ้าไฟล์อยู่บน R2 เท่านั้น ให้ดึงลงมาผ่าน `backup-upload` (ถอดรหัสระหว่างทางให้เอง) ใส่ไว้ใน `/backups` ก่อน:
```bash
docker compose run --rm --entrypoint sh -v chounngang_backups:/restore backup-upload -c \
  'export RCLONE_CONFIG_SAFE_TYPE=crypt RCLONE_CONFIG_SAFE_REMOTE="r2:$BACKUP_BUCKET/db-encrypted"; \
   export RCLONE_CONFIG_SAFE_PASSWORD="$(rclone obscure "$BACKUP_PASSPHRASE")"; rclone ls safe: && rclone copy safe:<ไฟล์>.dump /restore/'
```

ควรลองกู้ลงฐานข้อมูลทดลองทุก 3 เดือน เพื่อให้แน่ใจว่าไฟล์สำรองใช้ได้จริง

## ดูแลประจำ
- **ดูสถานะ:** `docker compose ps` · `docker compose logs --tail=100 api`
- **ตรวจจากภายนอก:** ตั้ง UptimeRobot หรือ Better Stack (ฟรี) ให้เรียก `https://โดเมนของคุณ/api/health` ทุก 5 นาที แล้วแจ้งเตือนทางอีเมลหรือ LINE
- **ดิสก์:** `df -h` และ `docker system df` ล้าง image เก่าด้วย `docker image prune -f` หลังอัปเดต
- **อัปเดตระบบปฏิบัติการ:** `sudo apt update && sudo apt upgrade` เดือนละครั้ง
- **อัปเดต image ภายนอก** (PostgreSQL, Caddy, cloudflared): `docker compose pull && docker compose up -d`

## ทดลองทั้งชุดในเครื่องก่อนมีโดเมน
```bash
cd deploy && cp .env.example .env.local   # ใส่รหัสผ่านและกุญแจตามข้อ 6 · SITE_HOST=localhost · ADMIN_HOST=admin.localhost · PARTNER_HOST=partner.localhost · ADMIN_URL=http://admin.localhost:8080 · PARTNER_URL=http://partner.localhost:8080 · STORAGE=disk · NODE_ENV=development · FEE_PAYMENTS=simulate
docker compose --env-file .env.local -f docker-compose.yml -f docker-compose.local.yml up -d --build db migrate api admin web
```
เปิด `http://localhost:8080` (เว็บหลัก) `http://partner.localhost:8080` (เว็บร้าน) และ `http://admin.localhost:8080` (หลังบ้าน) · ไม่มี tunnel · `docker-compose.local.yml` บอกค่าที่ต่างจากระบบจริง

## ตั้งเครื่องทดลอง

เครื่องที่ตั้งเหมือนเครื่องจริงทุกอย่าง (Docker, Caddy, Cloudflare, R2) แต่ใช้ระบบทดลองของ Beam (Playground) และข้อมูลสมมติ ไม่มีเงินจริงและไม่มีการเช่าจริง

เครื่องนี้ต่างจากเครื่องจริงเองเมื่อใส่ `SITE_KIND=trial`:
- ทุกหน้าของทั้งสามเว็บมีแถบสีเหลืองบนสุดว่าเป็นเว็บทดลอง ปิดไม่ได้
- ทุกคำตอบบอก Google ไม่ให้เก็บ `robots.txt` ห้ามทั้งเว็บ และไม่มี sitemap
- อีเมลส่งเฉพาะที่อยู่ใน `TRIAL_MAIL_TO` ไม่ใส่ = ไม่ส่งเลยสักฉบับ รหัสเข้าสู่ระบบก็ไม่ส่ง
- รับค่าจองด้วย Beam ทดลองเท่านั้น ใส่ `BEAM_MODE=live` แล้วไม่เริ่ม

**ทำตามลำดับ และห้ามเพิ่มโดเมนใน Tunnel (ข้อ 5) ก่อนตั้ง Access (ข้อ 3) เสร็จ** ไม่อย่างนั้นคนนอกจะเปิดเว็บทดลองได้

ต้องมีก่อน: VPS อีกเครื่องหนึ่ง (ห้ามใช้เครื่องเดียวกับเว็บจริง), โดเมนใน Cloudflare, บัญชี Resend และบัญชี Beam ของระบบทดลอง

**1. ตั้งชื่อโดเมนย่อย 3 ชื่อ ชั้นเดียว**

| เว็บ | ใช้ได้ | ใช้ไม่ได้ |
|---|---|---|
| ลูกค้า | `test.โดเมนของคุณ` | |
| ร้าน | `test-partner.โดเมนของคุณ` | `partner.test.โดเมนของคุณ` |
| หลังบ้าน | `test-admin.โดเมนของคุณ` | `admin.test.โดเมนของคุณ` |

ใบรับรอง HTTPS แบบฟรีของ Cloudflare ครอบแค่ชั้นเดียว ชื่อสองชั้นจะเปิดไม่ได้ · รูปใช้อีกชื่อหนึ่ง เช่น `test-img.โดเมนของคุณ`

**2. เตรียม VPS** ตามขั้นตอนข้อ 2 ด้านบน

**3. สร้าง Tunnel และตั้ง Cloudflare Access ให้คลุมทั้งสามเว็บ**
1. สร้าง tunnel ใหม่ตามข้อ 3.1 ตั้งชื่อให้รู้ว่าเป็นเครื่องทดลอง **ห้ามใช้ tunnel หรือ token ของเครื่องจริง** ใส่ token ใน `deploy/.env` ของเครื่องทดลอง ยังไม่ต้องเพิ่มโดเมน
2. Zero Trust › Access controls › Policies สร้าง policy ใหม่แบบ **Allow** ใส่อีเมลของคนที่จะเข้ามาลอง (วิธีเดียวกับข้อ 3.2)
   - **ถ้ายังไม่เคยตั้ง Zero Trust ให้ทำข้อ 3.2 ข้อย่อย 1 และ 2 ก่อน** (ชื่อทีม แผน Free และ One-time PIN) ไม่มี One-time PIN แล้วคนที่ถูกเชิญต้องมีบัญชี Cloudflare จึงเข้าได้
3. สร้าง application ตัวที่ 1 (**Self-hosted and private**): **Add public hostname** ใส่ `test` · ช่อง path ปล่อยว่าง · เลือก policy จากข้อ 2 · **Create**
4. สร้าง application ตัวที่ 2 แบบเดียวกัน ใส่ 2 ชื่อ คือ `test-partner` และ `test-admin` ตัวนี้ไม่มีข้อยกเว้น
5. กลับไปที่ application ตัวที่ 1 › **Edit** › Destinations › Public path overrides › **Manage public paths** เพิ่ม 2 ที่อยู่นี้เท่านั้น แล้ว **Apply** › **Save** **ห้ามใส่ `*`**
   - `/api/webhooks/payments` ให้ Beam แจ้งผลการจ่าย (Beam ผ่าน Access ไม่ได้ ระบบตรวจลายเซ็นของ Beam เอง)
   - `/api/health` ให้ตัวตรวจจากภายนอกดูว่าเว็บยังเปิดอยู่
6. ตั้ง Session Duration ของทั้งสอง application เป็น 24 ชั่วโมงขึ้นไป ถ้าหมดเวลาระหว่างใช้ หน้าเว็บจะบอกว่าต่อระบบไม่ได้ ให้โหลดหน้าใหม่แล้วใส่รหัสอีกครั้ง

**4. R2 และ Resend**
- สร้าง bucket ใหม่ 3 ถังตามข้อ 4 ใช้ชื่อของเครื่องทดลอง เช่น `kickrent-test-photos`, `kickrent-test-private`, `kickrent-test-backups` และคีย์ใหม่ 3 ชุดที่เห็นเฉพาะถังเหล่านี้ **ห้ามใช้ถังหรือคีย์ของเครื่องจริง**
- ถังรูปเปิดสาธารณะที่ `test-img.` ตามปกติ Access ไม่ได้คลุมชื่อนี้ จึงอัปโหลดเฉพาะรูปสมมติ
- Resend: สร้างคีย์ใหม่แบบ Sending access สำหรับเครื่องนี้

**5. ใส่ค่าใน `deploy/.env`** ของเครื่องทดลอง

สุ่มรหัสผ่านและกุญแจของระบบด้วยคำสั่งในข้อ 6 ด้านบน (ห้ามคัดลอกจากเครื่องจริง) แล้วใส่ค่าเหล่านี้เอง:

| ค่า | ใส่อะไร | เอามาจากไหน |
|---|---|---|
| `SITE_KIND` | `trial` | พิมพ์เอง |
| `SITE_HOST`, `PARTNER_HOST`, `ADMIN_HOST` | ชื่อ 3 ชื่อจากข้อ 1 ไม่มี `https://` | ข้อ 1 |
| `PUBLIC_URL`, `BETTER_AUTH_URL` | `https://test.โดเมนของคุณ` | ข้อ 1 |
| `PARTNER_URL` | `https://test-partner.โดเมนของคุณ` | ข้อ 1 |
| `ADMIN_URL` | `https://test-admin.โดเมนของคุณ` | ข้อ 1 |
| `TRUSTED_ORIGINS` | ที่อยู่เว็บลูกค้าและหลังบ้าน คั่นด้วยจุลภาค | ข้อ 1 |
| `PASSKEY_RP_ID` | `โดเมนของคุณ` ไม่มีอะไรนำหน้า | passkey ของเครื่องทดลองจะขึ้นในรายการเดียวกับของเว็บจริง ตั้งชื่อให้รู้ว่าเป็นของทดลอง |
| `TUNNEL_TOKEN` | token ของ tunnel ใหม่ | ข้อ 3 |
| `S3_*`, `ADMIN_S3_*`, `BACKUP_*` | ถังและคีย์ใหม่ | ข้อ 4 |
| `UPLOAD_PUBLIC_URL` | `https://test-img.โดเมนของคุณ` | ข้อ 4 |
| `RESEND_API_KEY`, `MAIL_FROM` | คีย์ใหม่ และชื่อผู้ส่งที่บอกว่าเป็นของทดลอง เช่น `KickRent ทดลอง <...>` | Resend |
| `TRIAL_MAIL_TO` | อีเมลของคนที่จะลอง คั่นด้วยจุลภาค หรือทั้งโดเมนแบบ `@โดเมน` | คุณเลือกเอง |
| `FEE_PAYMENTS` | `beam` | พิมพ์เอง |
| `BEAM_MODE` | `playground` | พิมพ์เอง |
| `BEAM_MERCHANT_ID`, `BEAM_API_KEY` | ของระบบทดลอง | Lighthouse ของระบบทดลองของ Beam |
| `BEAM_WEBHOOK_KEY` | กุญแจของ webhook | Lighthouse ของระบบทดลอง ตอนเพิ่ม webhook ที่อยู่ `https://test.โดเมนของคุณ/api/webhooks/payments` |
| `PAYOUT_SECRET_KEY` | สุ่มแล้วจากคำสั่งข้อ 6 | ขาดไม่ได้: ไม่มีแล้ว `api` และ `admin` ไม่เริ่ม เพราะเงินที่จ่ายเกิน 60 วันจะคืนไม่ได้ |

**กุญแจทุกตัวอยู่ในไฟล์นี้บนเครื่องทดลองเท่านั้น** ห้ามใส่ใน repo ส่งทางแชต หรือให้ใครพิมพ์แทน

จากนั้นตั้งค่าโดเมนตามข้อ 3.4 ถ้าโดเมนนี้ยังไม่เคยตั้ง โดยเฉพาะ**อย่าเปิด Bot Fight Mode** เพราะการแจ้งผลจ่ายเงินของ Beam จะเข้าไม่ได้

แล้วเพิ่มโดเมนใน Tunnel ตามข้อ 3.3 ทั้ง 3 ชื่อ (Service URL เป็น `http://web:80`)

**6. เริ่มระบบ**
```bash
cd ~/chounngang/deploy
docker compose build        # เปลี่ยน SITE_KIND หรือที่อยู่เมื่อไร ต้อง build ใหม่ทุกครั้ง
docker compose run --rm --no-deps api node scripts/check-production-config.mjs --service=api       # ต้องขึ้น "Configuration checks passed"
docker compose run --rm --no-deps admin node scripts/check-production-config.mjs --service=admin
docker compose up -d
./trial-data.sh             # ใส่ร้าน รถ ทริป และการจองสมมติ ทำได้ครั้งเดียวตอนยังไม่มีร้าน
./launch-commission.sh            # ซ้อม: ดูว่าร้านตัวอย่างจะเปลี่ยนจากค่าคอม 12% และ 15% เป็น 0% อย่างไร ยังไม่บันทึก
./launch-commission.sh --apply    # ทำจริง เหมือนที่จะสั่งในวันเปิดใช้จริง
```
ถ้า `api` เริ่มแล้วหยุดซ้ำ ดูว่าขาดอะไรที่ `docker compose logs --tail=20 api`

ข้อมูลสมมติไม่มีบัญชีทีมงาน ชื่อร้านและทริปลงท้ายว่า "(ทดลอง)" และเบอร์โทรเป็นเบอร์ที่โทรไม่ได้ ไม่มีใครเข้าสู่ระบบเป็นบัญชีสมมติได้ เพราะอีเมลของบัญชีเหล่านั้นไม่มีจริง

**7. ตรวจว่าคนนอกเปิดได้แค่ 2 ทาง** รันจากเครื่องของคุณเอง ไม่ใช่บน VPS เปลี่ยนบรรทัดแรกเป็นโดเมนของคุณ
```bash
D=โดเมนของคุณ
for u in test.$D/ test.$D/robots.txt test.$D/api/config test.$D/api/webhooks/pms/x test.$D/api/webhooks/payments/x test.$D/api/health/x test-partner.$D/ test-partner.$D/api/health test-admin.$D/admin/ test-admin.$D/api/health test-admin.$D/api/webhooks/payments; do
  echo "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' https://$u | cut -c1-60)  $u"
done                                                     # ทุกบรรทัดต้องเป็น 302 ไปที่ ....cloudflareaccess.com
curl -s https://test.$D/api/health                       # ต้องได้ {"ok":true}
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://test.$D/api/webhooks/payments   # ต้องไม่ใช่ 302: ถึงระบบแล้ว และถูกปฏิเสธเพราะไม่มีลายเซ็น
```
ถ้ามีบรรทัดไหนในกลุ่มแรกไม่ใช่ 302 ให้ลบโดเมนนั้นออกจาก Tunnel ทันที แล้วแก้ Access ก่อน

**8. เปิดใช้**
1. เปิดเว็บลูกค้า ต้องเห็นแถบสีเหลืองบนสุด สมัครด้วยอีเมลที่อยู่ใน `TRIAL_MAIL_TO` แล้วตั้ง admin คนแรกตามข้อ 8 ด้านบน
2. หลังบ้าน › ค่าตั้งค่ากลาง › กลุ่มเงิน เปิดปุ่มรับเงินและปุ่มเงินออก (ปิดมาแต่แรกทั้งคู่)
3. ลองจองแล้วจ่ายด้วยบัตรทดลองของ Beam การจองต้องยืนยันเอง
4. อยากลองฝั่งร้าน: สมัครร้านใหม่ที่ `https://test-partner.โดเมนของคุณ/#/join` ใช้ชื่อสมมติ แล้วอนุมัติจากหลังบ้าน

**ห้ามใส่ข้อมูลลูกค้าหรือร้านจริง และห้ามกู้ไฟล์สำรองของเครื่องจริงลงเครื่องนี้**

## วันเปิดใช้จริง: ค่าคอมทุกร้านเป็น 0%

สั่งเองครั้งเดียวในวันเปิดใช้จริง ไม่ได้อยู่ใน migration (การ deploy จึงไม่เปลี่ยนค่าคอมของร้านเดิม) สำรองฐานข้อมูลก่อน แล้ว

```bash
cd deploy
./launch-commission.sh            # ซ้อม: พิมพ์ทุกร้าน โปร และค่ากลางที่จะเปลี่ยน แล้วย้อนทั้งหมด ไม่บันทึกอะไร
./launch-commission.sh --apply    # ทำจริง ในธุรกรรมเดียว
./launch-commission.sh --undo            # ซ้อมการย้อน
./launch-commission.sh --undo --apply    # ย้อนจริง กลับเป็นค่าก่อนสั่ง
```

- เปลี่ยน: อัตราของทุกร้าน โปรค่าคอมที่ค้างอยู่หรือตั้งไว้ล่วงหน้า ค่ากลาง `commission.rate` และ `commission.preferred_rate` และเอาร้านออกจากโปรแกรมร้านแนะนำเดิม
- ไม่เปลี่ยน: การจองที่ทำไปแล้ว (คงอัตราตอนจอง) · ไม่ส่งอีเมลถึงร้าน
- สั่งได้ครั้งเดียว ครั้งที่สองหยุดและบอกว่าทำไปเมื่อไร จนกว่าจะย้อน เพื่อไม่ให้ทับอัตราที่ทีมงานตั้งหลังวันเปิด · ค่าเดิมอยู่ใน `sys.audit_log` (`shop.commission_launch`) · ย้อนแล้วค่าที่มีคนแก้หลังจากนั้นคงไว้และพิมพ์บอก
- เครื่องทดลองที่ไม่ใช้ docker: ตั้ง `DATABASE_OWNER_URL` เป็นที่อยู่ฐานข้อมูลของ role เจ้าของตาราง

## ผู้รับค่าจอง: api ไม่เริ่มถ้ายังไม่มี

การจองยืนยันเมื่อจ่ายค่าจองแล้วเท่านั้น (0088, `server/lib/holds.js`) เครื่องจริงที่ไม่มีผู้รับเงินจึงเปิดไม่ได้ ตอนนี้ยังไม่มีค่า `FEE_PAYMENTS` ที่ใช้บนเครื่องจริงได้ จนกว่างาน Beam จะเสร็จ **ห้าม deploy รอบ 1 ก่อนหน้านั้น**

- สิ่งที่จะเห็น: container `api` เริ่มแล้วหยุดซ้ำ (`docker compose ps` ขึ้น Restarting) และ `docker compose logs api` ขึ้น `No payment provider for the booking fee: the API does not start on a real site without one` · `check-production-config` ขึ้น `FEE_PAYMENTS names no payment provider that is ready` · หลังบ้าน (`admin`) เปิดได้ตามปกติ
- ถ้าเผลอ deploy: ทำตามหัวข้อถัดไปเพื่อกลับไปใช้ image รุ่นก่อนหน้า ฐานข้อมูลที่รันรอบ 1 แล้วใช้กับโค้ดเดิมได้
- `FEE_PAYMENTS=simulate` ใช้ได้เฉพาะเครื่องของนักพัฒนา บนเครื่องจริงและเครื่องทดลองไม่มีเส้นทางจำลองการจ่าย (404) ไม่ว่าจะตั้งอะไร
- `SITE_KIND=trial` บอกว่าเป็นเครื่องทดลองที่ตั้งเหมือนเครื่องจริง (`server/lib/site-kind.js`) ใช้ `FEE_PAYMENTS=beam` กับ `BEAM_MODE=playground` ได้ ดูหัวข้อ "ตั้งเครื่องทดลอง" · ใช้กับ kickrent.com, www, partner หรือ admin ไม่ได้ · ค่าอื่นหรือสะกดผิด ทั้ง `api` และ `admin` ไม่เริ่ม · การจำลองการจ่ายใช้บนเครื่องนี้ไม่ได้เหมือนเครื่องจริง
- กุญแจ `BEAM_*` ส่งให้ `api` เท่านั้น เครื่องจริงใช้ `BEAM_MODE=live` เครื่องทดลองใช้ `playground` ใช้สลับกันไม่ได้ · ตั้งผู้ให้บริการผิดบนเครื่องจริงหรือเครื่องทดลอง `api` ไม่เริ่ม และขึ้น `The payment provider is set wrong` พร้อมชื่อค่าที่ผิด
- `FEE_PAYMENTS=beam` ต้องมี `PAYOUT_SECRET_KEY` ด้วย ไม่มีแล้วทั้ง `api` และ `admin` ไม่เริ่ม เพราะ Beam ไม่รับคืนเงินที่จ่ายเกิน 60 วัน ทีมงานต้องโอนเอง

## ถอยเฉพาะการปัดค่าจองเป็นหลักสิบ (0115)

ทางแรกคือตั้ง "ปัดค่าจองเป็นหลัก (บาท)" เป็น 1 ในหลังบ้าน › ค่าตั้งค่ากลาง การจองใหม่ปัดเป็นบาทเต็มเหมือนเดิม ไม่ต้องถอยโค้ด

ถ้าต้องถอยโค้ดไปรุ่นก่อน 0115 ในรอบ 1 เปิดรุ่นนั้นได้ทันที ไม่ต้องลบหรือแก้อะไรในฐานข้อมูล: การจองใหม่ปัดเป็นบาทเต็ม ส่วนการจองที่ทำเป็นหลักสิบแล้ว ฐานข้อมูลเก็บยอดเป็นหลักสิบให้เองเมื่อเลื่อนวัน จ่ายส่วนต่าง หรือย้ายร้าน

## ถอยชื่อที่ร้านเห็นและข้อมูลบัญชี (0116 และ 0117)

ถอยโค้ดไปรุ่นก่อน 0116 ได้ทันที ไม่ต้องลบหรือแก้อะไรในฐานข้อมูล ทั้งสองไฟล์อยู่ต่อได้: ร้านเห็นชื่อลูกค้าก่อนจ่ายแบบเดิม ส่วนบัญชีที่ไม่มีทั้งอีเมลและเบอร์ใช้กับรุ่นนั้นได้ตามปกติ

## ถอยรอบ 1 กลับไปใช้รุ่นก่อนหน้า (0085 ถึง 0115)

ทำตามเลข 1 ถึง 7 **อย่าเปิดรุ่นก่อนหน้าก่อนจบขั้น 6** ใช้เวลาปิดเว็บราว 20 นาที · เหตุผลของแต่ละขั้นอยู่ท้ายบท

- ปัญหาอยู่ที่การเช่าต่ออย่างเดียว: ทำแค่ขั้น 1 ก็พอ
- ก่อนเริ่ม: สำรองฐานข้อมูล (หัวข้อ "สำรองและกู้ข้อมูลคืน") และจดเลขรุ่นที่ใช้อยู่ด้วย `git rev-parse --short HEAD` ไว้กลับมา
- ทำทุกขั้นจากโฟลเดอร์ `deploy` ของรอบ 1 · **ห้ามลบตาราง คอลัมน์ หรือแถวไหน**

**1) ปิดรับคำขอเช่าต่อ** หลังบ้าน › ค่าตั้งค่ากลาง › การจองและ PMS › "เปิดให้ขอเช่าต่อ" แล้วโทรให้ร้านในรายการนี้ตอบคำขอที่ค้าง ตอบไม่ทันก็ไปต่อได้ แต่ให้โทรบอกลูกค้า

```bash
cd deploy
docker compose exec -T db psql -U postgres -d chounngang -c "select b.ref_no, s.name_th, s.phone, e.return_at from booking.extensions e join booking.bookings b on b.id = e.booking_id join shop.shops s on s.id = e.shop_id where e.status = 'waiting' order by e.from_at"
```

**2) ย้ายร้านหรือยกเลิกการจองที่ร้านจัดรถให้ไม่ได้** ในหลังบ้าน จนได้ 0 รายการ รายการที่ปุ่มย้ายร้านใช้ไม่ได้ให้ยกเลิก ถ้าเหลือค้าง ลูกค้าที่ย้ายร้านเองในรุ่นก่อนหน้าจะเสียค่าจอง

```bash
docker compose exec -T db psql -U postgres -d chounngang -c "select b.ref_no, b.pick_at, b.cannot_supply_at, b.overbooking_escalated_at is not null as late from booking.bookings b join booking.booking_fees f on f.booking_id = b.id where b.status = 'confirmed' and b.pms_status = 'conflict' and b.payment_mode <> 'pay_now' and b.rental_id is null and f.paid_at is not null and f.paid_amount > 0 order by b.pick_at"
```

**3) รออีเมลชนิดใหม่ส่งให้หมด** จนได้ 0 รายการ

```bash
docker compose exec -T db psql -U postgres -d chounngang -c "select event_type, count(*) from sys.outbox where published_at is null and attempts < 8 and event_type in ('email.account_two_factor', 'email.booking_extension', 'email.booking_no_show', 'email.booking_payment_expired', 'email.booking_restored', 'email.booking_returned_by_team', 'email.booking_supplied', 'email.shop_badge_ended', 'email.shop_badge_given', 'email.shop_badge_removed', 'email.shop_badge_warned', 'email.shop_booking_no_show', 'email.shop_booking_restored', 'email.shop_contact_text', 'email.shop_extended', 'email.shop_extension_asked', 'email.shop_new_device', 'email.shop_return_overdue', 'email.shop_returned_by_team', 'email.shop_warned') group by 1"
```

**4) หยุด api และ admin**

```bash
docker compose stop api admin
```

**5) ปิดคำขอเปลี่ยนวันที่รอจ่าย** สั่งซ้ำจนทั้งสองบรรทัดเป็น 0 นานสุด 15 นาทีนับจากขั้น 4 (เท่า "เวลากันรถรอจ่าย")

```bash
docker compose exec -T db psql -U postgres -d chounngang -c "select booking.expire_due()" -c "select count(*) as date_changes_waiting from booking.date_changes where status = 'awaiting_payment'"
```

**6) ยกเลิกการจองที่ยังไม่จ่าย และปล่อยรถ**

```bash
./rollback-holds.sh               # ซ้อม: พิมพ์การจองที่จะเปลี่ยน ไม่บันทึกอะไร
./rollback-holds.sh --apply       # ทำจริง ในธุรกรรมเดียว สั่งซ้ำได้
```

ต้องเห็น "บันทึกแล้ว · เปิดเซิร์ฟเวอร์รุ่นก่อนหน้าได้" ถ้าเห็น **"ยังทำจริงไม่ได้"** แปลว่ายังมีรายการค้าง และยังไม่มีอะไรเปลี่ยน:
- **ร้านจัดรถให้ไม่ได้:** `docker compose start admin` ย้ายร้านหรือยกเลิกตามรายชื่อจนเหลือ 0 แล้ว `docker compose stop admin` และสั่งขั้น 6 ใหม่
- **รอจ่ายส่วนต่าง:** ทำขั้น 5 ซ้ำจนเหลือ 0 แล้วสั่งขั้น 6 ใหม่

**ถ้าย้ายร้านหรือยกเลิกให้ลูกค้าหลังขั้น 4 ให้ทีมงานโทรหรือเขียนบอกลูกค้าทุกคนเอง** ว่าย้ายไปร้านไหนหรือยกเลิกแล้ว และค่าจองเป็นอย่างไร อีเมลของรายการนั้นรุ่นก่อนหน้าเป็นคนส่ง ซึ่งไม่บอกเรื่องย้ายร้านและค่าจอง

แล้วดูว่ามีอีเมลชนิดใหม่ที่เกิดหลังหยุดระบบไหม รายชื่อที่ได้จะไม่ได้รับอีเมล ให้ติดต่อเอง

```bash
docker compose exec -T db psql -U postgres -d chounngang -c "select event_type, payload->>'ref' as ref, payload->>'to' as sent_to from sys.outbox where published_at is null and attempts < 8 and event_type in ('email.account_two_factor', 'email.booking_extension', 'email.booking_no_show', 'email.booking_payment_expired', 'email.booking_restored', 'email.booking_returned_by_team', 'email.booking_supplied', 'email.shop_badge_ended', 'email.shop_badge_given', 'email.shop_badge_removed', 'email.shop_badge_warned', 'email.shop_booking_no_show', 'email.shop_booking_restored', 'email.shop_contact_text', 'email.shop_extended', 'email.shop_extension_asked', 'email.shop_new_device', 'email.shop_return_overdue', 'email.shop_returned_by_team', 'email.shop_warned')"
```

**7) เปิดรุ่นก่อนหน้า** `<เวอร์ชันก่อน>` คือเลขที่จดไว้ก่อนอัปเดต ไม่ได้จดไว้ให้ดู `git reflog -10` เลขของบรรทัดที่อยู่ใต้บรรทัด `pull` คือรุ่นก่อนอัปเดตครั้งนั้น

```bash
cd ~/chounngang && git checkout <เวอร์ชันก่อน> && cd deploy
docker compose up -d --build
```

**ถ้าเปิดรุ่นก่อนหน้าไปแล้วโดยข้ามขั้น 5 หรือ 6:** `git checkout <เวอร์ชันของรอบ 1>` โดยยังไม่ต้อง `up` แล้วทำขั้น 4 ถึง 7

### ระหว่างใช้รุ่นก่อนหน้า

- **อย่าออกใบแจ้งหนี้ให้ร้านจนกว่าจะกลับมารอบ 1** สร้างร่างได้ เพราะรุ่นก่อนหน้าออกใบโดยไม่บวกค่าร้านพลัส และร่างหนึ่งออกใบได้ครั้งเดียว กลับมาแล้วจึงแก้ยอดไม่ได้
- **หน้า "เลยเวลารับรถ" ในหลังบ้าน:** รายการที่เป็นส่วนที่เกินวันต่อฟรี (เช่าต่อ) ไม่ต้องตาม รถอยู่กับลูกค้าแล้ว
- **คืนรถของการเช่าที่มีส่วนที่เกิน:** ให้ร้านกดที่**เลขการจองแรก** ทุกส่วนปิดพร้อมกัน
- **อย่าอยู่รุ่นก่อนหน้านาน** ลูกค้าเลื่อนวันหลังพ้นช่วงยกเลิกฟรี แล้วยกเลิกเพื่อเอาค่าจองคืนได้
- **ทุกวัน และก่อนกลับมารอบ 1** สั่งคำสั่งนี้ หาลูกค้าที่ย้ายร้านแล้วค่าจองไม่ตามไป `baht` คือยอดที่ต้องคืน `booking_now` คือการจองล่าสุดของลูกค้า

```bash
docker compose exec -T db psql -U postgres -d chounngang -c "
with recursive lost as (
  select o.id as old_id, o.ref_no as old_ref, o.cancelled_at as moved_at, f.paid_amount, o.moved_to_booking_id as now_id
    from booking.bookings o join booking.booking_fees f on f.booking_id = o.id and f.paid_at is not null and f.paid_amount > 0
   where o.moved_to_booking_id is not null
     and not exists (select 1 from booking.booking_fees n where n.booking_id = o.moved_to_booking_id)
     and not exists (select 1 from booking.fee_refunds r where r.booking_id = o.id)
), chain as (
  select l.*, 1 as n from lost l
  union all select c.old_id, c.old_ref, c.moved_at, c.paid_amount, b.moved_to_booking_id, c.n + 1 from chain c join booking.bookings b on b.id = c.now_id where b.moved_to_booking_id is not null
)
select distinct on (c.old_id) c.old_ref as paid_booking, c.moved_at, round(c.paid_amount / 100.0, 2) as baht, b.ref_no as booking_now, b.status as status_now, b.free_cancel_until, b.cancelled_at, b.cancelled_by, g.phone, g.email
  from chain c join booking.bookings b on b.id = c.now_id left join booking.booking_guests g on g.booking_id = c.old_id order by c.old_id, c.n desc"
```

### กลับมาใช้รอบ 1

1. `git checkout <เวอร์ชันของรอบ 1>` แล้ว `docker compose up -d --build` ไม่มี migration ให้รันซ้ำ ข้อมูลและตัวเลขถูกตามเดิม
2. เปิดสวิตช์ "เปิดให้ขอเช่าต่อ" กลับ
3. บันทึกยอดคืนของคนที่ค่าจองไม่ตามไป คำสั่งพิมพ์รายการที่บันทึก เก็บไว้แล้วติดต่อลูกค้าเอง สั่งซ้ำได้ (ครั้งที่สองได้ 0 รายการ)

```bash
docker compose exec -T db psql -U postgres -d chounngang -c "with back as (insert into booking.fee_refunds (booking_id, amount, reason) select o.id, f.paid_amount, 'shop' from booking.bookings o join booking.booking_fees f on f.booking_id = o.id where o.moved_to_booking_id is not null and f.paid_at is not null and f.paid_amount > 0 and not exists (select 1 from booking.booking_fees x where x.booking_id = o.moved_to_booking_id) and not exists (select 1 from booking.fee_refunds r where r.booking_id = o.id) on conflict (booking_id) do nothing returning booking_id, amount), noted as (insert into sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name) select 'booking.fee_refund_recorded', 'booking.bookings', booking_id::text, 'risky', jsonb_build_object('amount', amount), 'ย้ายร้านในรุ่นก่อนหน้า ค่าจองไม่ตามไป', 'deploy/README.md' from back) select b.ref_no, round(back.amount / 100.0, 2) as refund_baht from back join booking.bookings b on b.id = back.booking_id order by b.ref_no"
```

- บันทึกคืนเต็มทุกคนในรายการ รวมคนที่ยังใช้การจองใหม่อยู่ (ช่อง `status_now`) · **ยังไม่ได้โอนเงินให้ใคร** และไม่มีอีเมล
- ยอดคืนนับในหน้ารายงานของหลังบ้าน แต่หน้าการจองเดิมยังเขียนว่าค่าจอง "ไปกับการจองใหม่" และลูกค้าไม่เห็นยอดนี้ในเว็บ
- การจองใหม่ไม่มีค่าจอง ลูกค้าไม่ต้องจ่ายเพิ่ม และยกเลิกแล้วไม่มียอดคืนซ้ำ

### เหตุผลและรายละเอียด

**ขั้นตอนถอยกลับ**
- **ทำไมต้องจบขั้น 6 ก่อน:** รุ่นก่อนหน้าไม่เคยเรียก `booking.expire_due()` รถที่กันไว้รอจ่ายจะค้างตลอด และลูกค้ากดยกเลิกการจองนั้นไม่ได้ (`409 not_cancellable`)
- **ทำไมไม่ต้องลบอะไร:** โค้ดเดิมทำงานกับฐานนี้ได้ และแถวของส่วนที่เกินวันต่อฟรีเป็นการจองที่จ่ายเงินแล้ว
- **ขั้น 1:** คำขอที่ร้านตอบไม่ทันยังไม่ได้กันรถ วันคืนรถเหมือนเดิม และจบเองเมื่อกดคืนรถ แต่ร้านตอบในรุ่นก่อนหน้าไม่ได้
- **ขั้น 2:** รุ่นก่อนหน้าไม่ย้ายค่าจองตามไปและไม่บันทึกยอดคืน
  - นับทั้งที่ร้านกด "จัดรถให้ไม่ได้" และการจองซ้อนจาก PMS รวมที่ร้านยังมีเวลาหารถ (`late` เป็น `f`) เพราะรุ่นก่อนหน้าเปิดปุ่มย้ายร้านให้เองเมื่อเลยเวลา
  - ที่ร้านยังมีเวลา หรือถึงเวลารับรถแล้ว ทีมงานย้ายร้านให้ไม่ได้ ให้ยกเลิก หรือให้ร้านกดในเว็บร้านว่าหารถได้แล้ว (ก่อนขั้น 4)
  - การจองซ้อนที่ไม่มีค่าจองจ่ายแล้วไม่ต้องทำอะไร ไม่มีเงินให้หาย
  - ร้านกดเพิ่มได้จนถึงขั้น 4 สคริปต์ในขั้น 6 จึงตรวจซ้ำ แต่กันการจองซ้อนที่ PMS แจ้งระหว่างใช้รุ่นก่อนหน้าไม่ได้ จึงต้องสั่งคำสั่งหาทุกวัน
- **ขั้น 3:** รุ่นก่อนหน้าไม่มีแม่แบบของอีเมลเหล่านี้และเลิกส่งทันที · อีเมลชนิดเดิมที่ค้าง รุ่นก่อนหน้าส่งให้ แต่อีเมลยกเลิกจะไม่บอกเรื่องค่าจอง
- **ขั้น 5:** `expire_due` ได้ 0 อย่างเดียวไม่พอ แปลว่ายังไม่มีรายการไหนถึงเวลา ต้องดูบรรทัดที่สองด้วย
- **ขั้น 6:** ยกเลิกและปล่อยรถของการจองที่รอจ่าย รวมส่วนที่เกินวันต่อฟรี การจองที่หมดเวลาจ่ายเปลี่ยนเป็น "ยกเลิก" การจองที่ยืนยันแล้วไม่เปลี่ยน และไม่ส่งอีเมล · คนที่อีเมลค้างยังเห็นกระดิ่งในเว็บ

**ส่วนที่เกินวันต่อฟรีที่จ่ายแล้ว** วันคืนรถและรถที่กันไว้ยังถูก กดที่เลขของส่วนที่เกินไม่สำเร็จ:

| กด | ยังไม่เริ่ม | ถึงเวลาเริ่มระหว่างใช้รุ่นก่อนหน้า | เริ่มแล้วตั้งแต่รอบ 1 |
|---|---|---|---|
| ร้านกดคืนรถ | `409 wrong_status` | `409 wrong_status` | `409 part_fixed` |
| ลูกค้ายกเลิก | `409 part_fixed` | `409 part_fixed` | `409 not_cancellable` |

**หายหรือกลับไปเหมือนเดิม**
- **เบอร์ร้านกลับมาแสดงบนหน้าร้านสาธารณะ** และในการจองที่ยกเลิก · คำอธิบายร้านที่มีเบอร์ไม่ถูกบัง · ร้านเห็นเบอร์ลูกค้าที่ยกเลิกแล้ว
- **ไม่เก็บค่าจองจากการจองใหม่** การจองยืนยันทันที และไม่มีค่ายกเลิกของร้าน แม้หน้าร้านแสดงค่าที่เคยตั้งไว้
- **ค่าจองที่จ่ายแล้วและยอดที่ต้องคืนไม่แสดงบนหน้าไหน** แต่ยังอยู่ในฐานข้อมูลครบ และการยกเลิกใหม่ยังบันทึกยอดคืนให้เอง
- เปลี่ยนวันไม่เก็บส่วนต่าง และไม่ถามเรื่องไม่รับส่วนต่างเมื่อค่าจองถูกลง · รายการที่ลูกค้าเลือกไว้แล้วอยู่ใน `booking.fee_kept` ยกเลิกทันเวลายังบันทึกคืนเท่าที่จ่ายจริง
- **ยังได้ตามเดิม เพราะฐานข้อมูลทำเอง (0114):** คืนรถก่อนกำหนดแล้ววันที่เหลือกลับมาว่าง · เวลายกเลิกฟรีของการจองที่ย้ายร้านไปแล้ว
- ไม่มีปุ่ม "จัดรถให้ไม่ได้" แก้กลับไม่มารับ และย้ายร้านโดยทีมงาน · การจองไม่ถูกยกเลิกเองตอนถึงเวลารับรถ
- ขอเช่าต่อไม่ได้ · หน้าเว็บและอีเมลไม่แสดงค่าเช่าส่วนต่อ · ใบกำกับภาษีมีเฉพาะยอดเดิม
- ส่วนที่เกินวันต่อฟรีเป็นการจองอีกแถว และค้างที่ "ยืนยันแล้ว" แม้ถึงเวลาเริ่ม (กดคืนรถที่เลขแรกยังปิดถูก) · รายงานนับจำนวนการจองเพิ่ม และถ้าคืนรถก่อนวันที่เกินเริ่ม ยอดขายและค่าคอมในรายงาน**ยังรวมค่าเช่าส่วนนั้น จึงสูงกว่าจริง** กลับมารอบ 1 แล้วถูกตามเดิม
- อัตราค่าจองอยู่ในคำตอบสาธารณะของ `/api/settings`

ข้อความที่ถูกบังก่อนจ่ายยังบังอยู่ · โปรแกรมร้านแนะนำเดิม (15%) เข้าใหม่ไม่ได้ (`409 programme_closed`)

รุ่นก่อนหน้านับการจองที่ไม่เคยจ่ายบางจุดในหลังบ้าน เพราะไม่รู้จักช่อง `unconfirmed`

| หน้า | รายการที่ขั้น 6 เปลี่ยนเป็น "ยกเลิก" | รายการที่ลูกค้ายกเลิกเองก่อนจ่าย |
|---|---|---|
| รายงาน (จำนวนการจอง อัตรายกเลิก) | ไม่นับ | **นับ** เป็นการจองและลูกค้ายกเลิก |
| ภาพรวมหลังบ้าน (การจองและยกเลิกใน 7 วัน) | **นับ** | **นับ** |
| หน้าร้านในหลังบ้าน (การจองใน 30 วัน) | **นับ** อัตราที่ร้านยกเลิกเองจึงดูต่ำกว่าจริง · จำนวนครั้งที่ร้านยกเลิกและยอดขายไม่เปลี่ยน | เหมือนกัน |
| หน้าลูกค้า (จำนวนการจอง และยกเลิก) | **นับ** | **นับ** |
| เว็บร้าน | ร้านไม่เห็นและไม่นับ | ร้านไม่เห็นและไม่นับ |

## ก่อนเปิดใช้จริง: ตัดการเชื่อมต่อ PMS เดิม

การเชื่อม PMS และแพ็กเกจ "ไม่คืนเงิน" กับ "รวมประกัน" ปิดอยู่ด้วยสวิตช์ `PMS_LINKS` และ `SELL_PLANS` (`server/lib/switches.js`) ค่าเริ่มต้นคือปิด และ `check-production-config` ไม่ยอมให้ตั้งบนเครื่องจริง ตั้งแต่ปิดสวิตช์ ระบบไม่ส่งและไม่รับข้อมูลกับ PMS แล้ว คำสั่งนี้ปิดการเชื่อมต่อที่ค้างในฐานข้อมูล สำรองฐานข้อมูลก่อน แล้ว

```bash
cd deploy
./launch-pms.sh                    # ซ้อม: พิมพ์ร้าน รถที่จะเปลี่ยนมือ และวันที่ PMS ปิดไว้ แล้วย้อนทั้งหมด
./launch-pms.sh --apply            # ทำจริง ในธุรกรรมเดียว
./launch-pms.sh --undo [--apply]   # ย้อนครั้งล่าสุด (ไม่ใส่ --apply = ซ้อม)
```

- รถที่มาจาก PMS เป็นรถที่ร้านดูแลเอง จำนวนรถ ราคา และการจองเดิมไม่เปลี่ยน · กุญแจเชื่อมต่อยังเก็บไว้แบบเข้ารหัส · ไม่ส่งอีเมลถึงร้าน
- จำนวนรถว่างเท่าเดิมทุกวัน (คำสั่งตรวจเอง ถ้าไม่เท่าจะยกเลิกทั้งหมด) วันที่ PMS เคยปิดไว้จึงยังปิดอยู่ และร้านเปิดเองจากหน้าเว็บไม่ได้ ถ้าต้องการเปิดให้จองได้ ใส่ `--free-blocked` ตอนสั่ง
- ย้อนแล้ว รถรุ่นที่ร้านแก้จำนวนหลังจากนั้นคงเป็นของร้าน และพิมพ์บอก
