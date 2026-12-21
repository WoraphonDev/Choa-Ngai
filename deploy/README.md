# ขึ้นระบบจริงบน VPS เครื่องเดียว

รอบแรกรันทุกอย่างบน VPS เครื่องเดียวด้วย Docker Compose แผนระยะยาว (k3s 3 เครื่อง) ยังอยู่ใน `docs/deployment.html` ย้ายไปได้ทีหลังด้วย image เดียวกัน

```
ผู้ใช้ ─HTTPS→ Cloudflare ─Tunnel→ cloudflared ─→ Caddy (web) ─┬→ dist/        หน้าเว็บสามตัว
                                                            ├→ api :8787    API ลูกค้าและร้าน หน้า SEO ส่งอีเมล
                                                            └→ admin :8789  API หลังบ้าน (เฉพาะโดเมน admin.)
                     api, admin ─→ db (PostgreSQL 18 + PostGIS) ─→ backup ทุกวัน ─→ R2
รูปที่ร้านอัปโหลด ─→ R2
```

- ไม่มี port ไหนเปิดสู่อินเทอร์เน็ต: cloudflared เป็นฝ่ายต่อออกไปหา Cloudflare เอง ไม่ต้องเปิด 80/443 และ IP ของ VPS ไม่ปรากฏต่อผู้ใช้
- HTTPS อยู่ที่ Cloudflare ส่วนใน VPS ทุกบริการคุยกันด้วย HTTP ในเครือข่ายของ Docker
- ไฟล์ทั้งหมดอยู่ในโฟลเดอร์ `deploy/` และ `Dockerfile`

| บริการ | ทำอะไร |
|---|---|
| `db` | PostgreSQL 18 + PostGIS ข้อมูลอยู่ใน volume `db-data` |
| `migrate` | รันทุกครั้งที่เริ่ม แล้วจบ: migration ที่ยังไม่เคยรัน, role ที่ API ใช้เข้าฐานข้อมูล, ข้อมูลตั้งต้น (`deploy/migrate.sh`) |
| `api` | `server/index.js` เว็บลูกค้า เว็บร้าน การเข้าสู่ระบบ หน้าที่ Google อ่าน ส่งอีเมล |
| `admin` | `server/admin/index.js` API หลังบ้าน แยก process และ role ฐานข้อมูล |
| `web` | Caddy เสิร์ฟหน้าเว็บที่ build แล้ว และแยกเส้นทางตามโดเมน (`deploy/Caddyfile`) |
| `tunnel` | cloudflared ทางเข้าทางเดียวจากอินเทอร์เน็ต |
| `backup`, `backup-upload` | สำรองฐานข้อมูลทุกวัน เก็บในเครื่อง 14 วัน และส่งขึ้น R2 ทุกชั่วโมง |

## สิ่งที่ต้องมีก่อน

| สิ่งที่ต้องมี | ใช้ทำอะไร | ค่าใช้จ่ายโดยประมาณ |
|---|---|---|
| VPS 2 vCPU · RAM 4 GB · ดิสก์ 40 GB ขึ้นไป · Ubuntu 24.04 · ศูนย์ข้อมูลสิงคโปร์ | รันทุกบริการ | 500–1,000 บาท/เดือน |
| โดเมน เช่น `chaongai.com` | เว็บหลัก และ `admin.` สำหรับหลังบ้าน | 400–1,000 บาท/ปี |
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

### 3. Cloudflare Tunnel
Cloudflare › Zero Trust › Networks › Tunnels › **Create a tunnel** › Cloudflared › ตั้งชื่อ › เลือก Docker แล้วคัดลอก token ไปใส่ `TUNNEL_TOKEN` ใน `.env`

แท็บ **Public Hostname** เพิ่ม 2 รายการ (Service ต้องเป็น `http://web:80` ทั้งคู่):

| Subdomain | Domain | Service |
|---|---|---|
| (ว่าง) | โดเมนของคุณ | `HTTP` · `web:80` |
| `admin` | โดเมนของคุณ | `HTTP` · `web:80` |

แนะนำให้ตั้งเพิ่มใน Cloudflare:
- SSL/TLS เป็น Full
- เปิด Always Use HTTPS
- Security › Bots › Bot Fight Mode

### 4. R2: รูปที่ร้านอัปโหลด และไฟล์สำรอง
Cloudflare › R2 › สร้าง 3 bucket:

| bucket | เปิดสาธารณะ | ใส่ใน `.env` |
|---|---|---|
| `chounngang-photos` | เปิด: Settings › Custom Domains › `img.โดเมนของคุณ` | `S3_BUCKET`, `UPLOAD_PUBLIC_URL=https://img.โดเมนของคุณ` |
| `chounngang-private` | **ปิด** (เอกสารบัตรประชาชน ทะเบียนการค้าของร้านที่สมัคร) | `S3_PRIVATE_BUCKET` |
| `chounngang-backups` | **ปิด** · Settings › Object lifecycle rules ลบไฟล์อายุเกิน 30 วัน | `BACKUP_BUCKET` |

สร้างคีย์ที่ R2 › Manage R2 API Tokens 2 ชุด แยกกัน:
- **ชุดแรก** สิทธิ์ Object Read & Write เฉพาะ `chounngang-photos` และ `chounngang-private` ใส่ใน `S3_ACCESS_KEY_ID` และ `S3_SECRET_ACCESS_KEY`
- **ชุดที่สอง** สิทธิ์เฉพาะ `chounngang-backups` ใส่ใน `BACKUP_S3_ACCESS_KEY_ID` และ `BACKUP_S3_SECRET_ACCESS_KEY`
- **ที่อยู่ S3 API** ของทั้งสองชุดอยู่ที่ R2 › Overview ใส่ใน `S3_ENDPOINT` และ `BACKUP_S3_ENDPOINT`

### 5. Resend: ส่งอีเมล
resend.com › Domains › Add domain (ใช้ subdomain เช่น `mail.โดเมนของคุณ` ก็ได้) แล้วเพิ่ม DNS record ตามที่ Resend บอกใน Cloudflare รอจนสถานะเป็น Verified

จากนั้นไปที่ API Keys สร้างคีย์แบบ Sending access แล้วใส่ใน `.env`:
- `RESEND_API_KEY` = คีย์ที่สร้าง
- `MAIL_FROM` = เช่น `เช่าง่าย <no-reply@mail.โดเมนของคุณ>`

### 6. ใส่ค่าใน `deploy/.env`
```bash
# รหัสผ่านฐานข้อมูล 4 ตัว (ไม่ซ้ำกัน)
for k in DB_OWNER_PASSWORD DB_API_PASSWORD DB_WORKER_PASSWORD DB_ADMIN_PASSWORD; do sed -i "s|^$k=.*|$k=$(openssl rand -hex 24)|" .env; done
# กุญแจของระบบ (ห้ามเปลี่ยนหลังเปิดใช้)
for k in BETTER_AUTH_SECRET PMS_SECRET_KEY PIN_HASH_KEY; do sed -i "s|^$k=.*|$k=$(openssl rand -base64 32)|" .env; done
```
แทน `example.com` ทุกที่ด้วยโดเมนจริง:
- `SITE_HOST`, `ADMIN_HOST`, `PUBLIC_URL`, `BETTER_AUTH_URL`, `ADMIN_URL`, `TRUSTED_ORIGINS`
- `PASSKEY_RP_ID` = โดเมนหลัก ไม่มี `admin.` นำหน้า

**สำรอง `.env` ไว้นอก VPS** เช่น ในตัวจัดการรหัสผ่าน ถ้า `.env` หาย กุญแจของระบบที่สุ่มไว้จะหายไปด้วย

### 7. เริ่มระบบ
```bash
docker compose build
docker compose run --rm --no-deps api node scripts/check-production-config.mjs   # ต้องขึ้น "Configuration checks passed"
docker compose up -d
docker compose ps          # ทุกบริการ running/healthy ส่วน migrate เป็น exited (0)
docker compose logs migrate   # migration ที่รัน · role · ข้อมูลตั้งต้น 8 จุดหมาย
```
ลองเปิดสองที่อยู่นี้:
- `https://โดเมนของคุณ/api/health` ต้องได้ `{"ok":true}`
- `https://admin.โดเมนของคุณ/` ต้องเปิดหน้าเข้าสู่ระบบหลังบ้าน

### 8. admin คนแรก
1. สมัครสมาชิกที่เว็บหลักด้วยอีเมลของคุณ (รับรหัสทางอีเมล ข้อนี้จึงต้องตั้ง Resend ให้เสร็จก่อน)
2. บน VPS รัน `./make-admin.sh อีเมลของคุณ`
3. ที่เว็บหลัก › บัญชีของฉัน › ความปลอดภัย กด **เพิ่ม passkey**
4. เข้า `https://admin.โดเมนของคุณ` ด้วย passkey แล้วเพิ่มทีมงานคนอื่นได้ที่หน้า หลังบ้าน › ทีมงาน

### 9. ก่อนเปิดให้คนทั่วไปใช้
ทำตามหน้า **หลังบ้าน › ก่อนเปิดใช้จริง** จนข้อที่ต้องทำครบ:
- ข้อมูลบริษัท
- ทนายตรวจนโยบายและข้อกำหนด
- อีเมลส่งได้ (ลองสมัครหรือจองแล้วดูว่าอีเมลมาถึง)
- ไม่มีบัญชีทดลอง: ระบบจริงไม่ใส่ข้อมูลตัวอย่าง จึงควรเป็น 0 อยู่แล้ว

จากนั้นค่อยรับร้านแรก ร้านสมัครได้ที่ `https://โดเมนของคุณ/partner/#/join`

## อัปเดตเป็นเวอร์ชันใหม่
```bash
cd ~/chounngang && git pull && cd deploy
docker compose up -d --build     # migrate รัน migration ใหม่ให้เองก่อน API เริ่ม
docker compose logs -f --tail=50 migrate api
```
- migration เดินหน้าอย่างเดียว ถ้าเวอร์ชันใหม่มีปัญหา: `git checkout <เวอร์ชันก่อน>` แล้ว `docker compose up -d --build`
- ถ้า migration ใหม่เปลี่ยนข้อมูลไปแล้ว ให้กู้ไฟล์สำรองก่อนอัปเดต
- ระหว่าง build ระบบเก่ายังรับผู้ใช้อยู่ ที่สะดุดจริงคือช่วงสลับบริการ ไม่กี่วินาที

## สำรองและกู้ข้อมูลคืน
- `backup` สำรองฐานข้อมูลทั้งก้อนทุก 24 ชั่วโมง ไฟล์ `chounngang-<เวลา UTC>.dump` เก็บในเครื่อง 14 วัน
- `backup-upload` ส่งไฟล์ขึ้น R2 (`chounngang-backups/db/`) ทุกชั่วโมง
- รูปที่ร้านอัปโหลดอยู่ใน R2 อยู่แล้ว ไม่ต้องสำรองแยก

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
ถ้าไฟล์อยู่บน R2 เท่านั้น ให้ดาวน์โหลดจาก Cloudflare › R2 › `chounngang-backups` แล้ว `docker compose cp <ไฟล์> backup:/backups/` ก่อน

ควรลองกู้ลงฐานข้อมูลทดลองทุก 3 เดือน เพื่อให้แน่ใจว่าไฟล์สำรองใช้ได้จริง

## ดูแลประจำ
- **ดูสถานะ:** `docker compose ps` · `docker compose logs --tail=100 api`
- **ตรวจจากภายนอก:** ตั้ง UptimeRobot หรือ Better Stack (ฟรี) ให้เรียก `https://โดเมนของคุณ/api/health` ทุก 5 นาที แล้วแจ้งเตือนทางอีเมลหรือ LINE
- **ดิสก์:** `df -h` และ `docker system df` ล้าง image เก่าด้วย `docker image prune -f` หลังอัปเดต
- **อัปเดตระบบปฏิบัติการ:** `sudo apt update && sudo apt upgrade` เดือนละครั้ง
- **อัปเดต image ภายนอก** (PostgreSQL, Caddy, cloudflared): `docker compose pull && docker compose up -d`

## ทดลองทั้งชุดในเครื่องก่อนมีโดเมน
```bash
cd deploy && cp .env.example .env.local   # ใส่รหัสผ่านและกุญแจตามข้อ 6 · SITE_HOST=localhost · ADMIN_HOST=admin.localhost
docker compose --env-file .env.local -f docker-compose.yml -f docker-compose.local.yml up -d --build db migrate api admin web
```
เปิด `http://localhost:8080` (เว็บหลัก) และ `http://admin.localhost:8080` (หลังบ้าน) · ไม่มี tunnel · `docker-compose.local.yml` บอกค่าที่ต่างจากระบบจริง
