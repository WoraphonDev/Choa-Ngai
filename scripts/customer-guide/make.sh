#!/usr/bin/env bash
# ถ่ายภาพคู่มือลูกค้าใหม่ทั้งชุดแล้วสร้างหน้าใหม่ ด้วยคำสั่งเดียว:
#   bash scripts/customer-guide/make.sh                  ถ่ายทุกชุด → public/guide/img/*.webp → public/guide/index.html
#   bash scripts/customer-guide/make.sh --try [ชุด,ชุด]    ลองถ่ายและสร้างหน้าลงโฟลเดอร์ชั่วคราว ไม่แตะ public/guide (ระบุชุด = ถ่ายภาพดิบอย่างเดียว)
# ใช้ฐานข้อมูล API และเว็บของตัวเอง (พอร์ต 55411 8711 5111 เปลี่ยนได้ด้วย GUIDE_DB_PORT GUIDE_API_PORT GUIDE_WEB_PORT) จากข้อมูลตัวอย่าง สร้างใหม่ทุกครั้งและปิดให้เมื่อเสร็จ
# ไม่ใช้ .env และไม่มีเงินจริง (FEE_PAYMENTS=beam-mock ผู้ให้บริการชำระเงินจำลอง) · ต้องมี PostgreSQL และ Google Chrome ในเครื่อง
set -euo pipefail
cd "$(dirname "$0")/../.."
TRY=0; if [ "${1:-}" = --try ]; then TRY=1; shift; fi
DB_PORT="${GUIDE_DB_PORT:-55411}" API="${GUIDE_API_PORT:-8711}" WEB="${GUIDE_WEB_PORT:-5111}"
for port in $DB_PORT $API $WEB; do
  if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; then echo "พอร์ต $port มีคนใช้อยู่ ปิดก่อนแล้วลองใหม่"; exit 1; fi
done
WORK=$(mktemp -d /tmp/cn-guide.XXXXXX)   # a new folder each time, so nothing older is ever deleted
export CN_DB_DIR="$WORK/db" CN_DB_PORT=$DB_PORT OUT="${OUT:-$WORK/raw}"
PIDS=()
finish() {
  for pid in ${PIDS[@]+"${PIDS[@]}"}; do kill "$pid" 2>/dev/null || true; done
  scripts/db/local-db.sh stop >/dev/null 2>&1 || true
  rm -rf "$WORK/db"
  echo "ภาพดิบอยู่ใน $OUT"
}
trap finish EXIT
echo "สร้างฐานข้อมูลตัวอย่าง…"
scripts/db/local-db.sh start > "$WORK/db.log" 2>&1 || { tail -5 "$WORK/db.log"; exit 1; }
export DATABASE_URL="postgres://chounngang_api:dev@localhost:$DB_PORT/chounngang" DATABASE_WORKER_URL="postgres://chounngang_worker:dev@localhost:$DB_PORT/chounngang"
# taking the booking fee and giving it back start off: on here, at the pretend provider (as scripts/try.sh)
psql -X -q -v ON_ERROR_STOP=1 -h localhost -p "$DB_PORT" -U postgres -d chounngang -c "update sys.settings set value = 'true' where key in ('money.collect_on', 'money.send_on')"
PORT=$API DEV_LOGIN=1 FEE_PAYMENTS=beam-mock PAYMENTS=off BETTER_AUTH_URL="http://localhost:$WEB" BETTER_AUTH_SECRET=customer-guide-pictures-0123456789abcdef \
  UPLOAD_DIR="$WORK/uploads" node server/index.js > "$WORK/api.log" 2>&1 & PIDS+=($!)
API_URL="http://127.0.0.1:$API" node node_modules/vite/bin/vite.js --port $WEB --strictPort > "$WORK/web.log" 2>&1 & PIDS+=($!)
for _ in $(seq 60); do curl -sf "http://localhost:$WEB/api/shops" >/dev/null && break; sleep 0.5; done
curl -sf "http://localhost:$WEB/api/shops" >/dev/null || { tail -5 "$WORK/api.log" "$WORK/web.log"; exit 1; }
GUIDE_DB="postgres://postgres@localhost:$DB_PORT/chounngang" GUIDE_SITE="http://localhost:$WEB" node scripts/customer-guide/shoot.mjs "$@"
if [ $# -gt 0 ]; then echo "ถ่ายเฉพาะบางชุด จึงไม่สร้างหน้าใหม่"; exit 0; fi   # the page needs every picture
if [ $TRY = 1 ]; then export GUIDE_DIR="$WORK/guide"; mkdir -p "$GUIDE_DIR"; cp public/guide/guide.js "$GUIDE_DIR/"; echo "หน้าตัวอย่าง: $GUIDE_DIR/index.html"; fi
node scripts/customer-guide/make-images.mjs
node scripts/customer-guide/build-guide.mjs
