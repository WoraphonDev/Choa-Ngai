#!/usr/bin/env bash
# เปิดเว็บทั้งสามฝั่งไว้ลองเล่นบนเครื่องนี้ ด้วยคำสั่งเดียว:  npm run try   (หรือ bash scripts/try.sh)
#   bash scripts/try.sh            เปิดต่อจากข้อมูลที่ลองไว้ครั้งก่อน (ครั้งแรกสร้างจากข้อมูลตัวอย่าง)
#   bash scripts/try.sh --fresh    ลบข้อมูลที่ลองไว้ แล้วเริ่มใหม่จากข้อมูลตัวอย่าง (npm run try -- --fresh)
#   TRY_OPEN=0                     ไม่ต้องเปิดเบราว์เซอร์ให้
# ทุกอย่างของสคริปต์นี้อยู่ใน .try/ ของโฟลเดอร์นี้ (ฐานข้อมูล รูปที่อัปโหลด บันทึก) และใช้พอร์ตของตัวเอง จึงไม่แตะฐานข้อมูล 55440
# หรือเซิร์ฟเวอร์ที่ใช้พัฒนา · ไม่อ่าน .env และไม่รับค่าจากเครื่อง: ไม่มีกุญแจจริง ไม่มีเงินจริง ไม่ส่งอีเมล
# เปิดได้ด้วย bash 3.2 ที่มากับ macOS
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD" HOME_DIR="$PWD/.try"
DB_PORT="${TRY_DB_PORT:-55461}" API="${TRY_API_PORT:-8861}" ADMIN="${TRY_ADMIN_PORT:-8862}" WEB="${TRY_WEB_PORT:-5180}"
# opened by a double click, the PATH may lack what Homebrew installed
for d in /opt/homebrew/bin /usr/local/bin /opt/homebrew/opt/postgresql@18/bin /usr/local/opt/postgresql@18/bin /opt/homebrew/opt/node@22/bin /usr/local/opt/node@22/bin; do
  case ":$PATH:" in *":$d:"*) ;; *) [ -d "$d" ] && PATH="$PATH:$d" ;; esac
done
export PATH
CUSTOMER="http://localhost:$WEB/?lang=th" SHOP="http://127.0.0.1:$WEB/partner/" BACK="http://admin.localhost:$WEB/admin/"

say() { printf '%s\n' "$*"; }
stop_with() { printf '\n%s\n\n' "$*" >&2; exit 1; }
show() { [ "${TRY_OPEN:-1}" = 0 ] || { command -v open >/dev/null && open "$CUSTOMER"; } || true; }
card() {
  cat <<MSG

────────────────────────────────────────────────────────────
  $1

  ลูกค้า     $CUSTOMER
             เข้าด้วยบัญชี  reviewer1@example.com  (Leon M.)

  ร้าน       $SHOP
             เข้าด้วยบัญชี  demo@example.com  (เจ้าของร้าน นิมมาน วีลส์)

  หลังบ้าน    $BACK
             เข้าด้วยบัญชี  admin@example.com  (ทีมงาน)

  วิธีเข้าสู่ระบบ: กด "เข้าสู่ระบบ" แล้วกด "บัญชีตัวอย่าง (เฉพาะเครื่องทดลอง)"
  ที่อยู่ใต้ช่องกรอก แล้วเลือกชื่อ
  อยากเป็นลูกค้าใหม่ พิมพ์อีเมลสมมติ เช่น me@example.com แล้วใส่รหัสที่ขึ้นบนหน้าจอ
  เปิดสามฝั่งพร้อมกันคนละแท็บได้ แต่ละฝั่งจำบัญชีของตัวเอง
  ลิงก์หลังบ้านใช้กับ Chrome, Edge หรือ Firefox

  จ่ายค่าจอง: กดจ่ายแล้วจะไปหน้าจ่ายเงินจำลอง เลือกได้ว่าจ่ายผ่าน ไม่ผ่าน หรือจ่ายช้า
  ยกเลิกแล้วคืนเงิน: คืนจำลองเสร็จเองในไม่กี่วินาที ดูได้ที่หลังบ้าน › เงินที่ต้องคืน
  ไม่มีเงินจริง ไม่มีอีเมลส่งออก · ข้อมูลที่ลองไว้ยังอยู่เมื่อเปิดครั้งหน้า
────────────────────────────────────────────────────────────
MSG
}

FRESH=0
case "${1:-}" in
  '') ;;
  --fresh) FRESH=1 ;;
  *) stop_with "ใช้: bash scripts/try.sh [--fresh]" ;;
esac

# ---------- ของที่ต้องมีก่อน ----------
command -v node >/dev/null || stop_with "ยังไม่มี Node.js ในเครื่อง · ติดตั้งด้วยคำสั่ง:  brew install node@22  แล้วเปิดใหม่"
for x in psql pg_ctl pg_isready initdb createdb; do
  command -v "$x" >/dev/null || stop_with "ยังไม่มี PostgreSQL ในเครื่อง · ติดตั้งด้วยคำสั่ง:  brew install postgresql@18  แล้วเปิดใหม่"
done
[ -f node_modules/vite/bin/vite.js ] && [ -d node_modules/hono ] && [ -d node_modules/postgres ] || stop_with "ยังไม่ได้ลงส่วนประกอบของเว็บ (node_modules) · เปิด Terminal แล้วสั่ง:
  cd \"$ROOT\"
  npm install
แล้วเปิดใหม่"
[ -L "$HOME_DIR" ] && stop_with "หยุด: $HOME_DIR เป็นทางลัดไปโฟลเดอร์อื่น ไม่ใช่โฟลเดอร์ของสคริปต์นี้"

# ---------- เปิดอยู่แล้วหรือไม่ · เปิดค้างจากครั้งก่อนหรือไม่ ----------
mkdir -p "$HOME_DIR"
RUN="$HOME_DIR/run" DB_DIR="$HOME_DIR/db" LOGS="$HOME_DIR/logs"
# a number alone could be another program's by now, a server of yours in this folder too: it must still be this script, or the very server it started
alive() { [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null; }
is_try() { alive "$1" && case "$(ps -o command= -p "$1" 2>/dev/null)" in *try.sh*) true ;; *) false ;; esac; }
# when a process began, and what each server of this script is started as (at "เซิร์ฟเวอร์" below)
began() { LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null; }
is_ours() {   # <api|admin|web>: the one written down in $RUN, still the same process: from this folder, begun at the same second, with this script's own command
  local p want; p=$(cat "$RUN/$1.pid" 2>/dev/null)
  alive "$p" && [ -s "$RUN/$1.began" ] && [ "$(cat "$RUN/$1.began")" = "$(began "$p")" ] || return 1
  case "$1" in api) want="node server/index.js" ;; admin) want="node server/admin/index.js" ;; web) want="node node_modules/vite/bin/vite.js --host 127.0.0.1 --port "*" --strictPort" ;; *) return 1 ;; esac
  case "$(ps -ww -o command= -p "$p" 2>/dev/null)" in $want) ;; *) return 1 ;; esac
  [ "$(lsof -a -p "$p" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')" = "$(pwd -P)" ]
}
if ! mkdir "$RUN" 2>/dev/null; then
  old=$(cat "$RUN/pid" 2>/dev/null); [ -n "$old" ] || { sleep 1; old=$(cat "$RUN/pid" 2>/dev/null); }
  if [ "$old" != "$$" ] && is_try "$old"; then
    if [ $FRESH = 1 ]; then stop_with "เว็บนี้เปิดอยู่ในอีกหน้าต่างหนึ่ง · ปิดหน้าต่างนั้นก่อน แล้วค่อยเริ่มใหม่จากข้อมูลตัวอย่าง (ยังไม่ได้ลบอะไร)"; fi
    if [ -f "$RUN/ready" ]; then card "เว็บเปิดอยู่แล้วในอีกหน้าต่างหนึ่ง ใช้ลิงก์เดิมได้เลย"; show; else say "เว็บกำลังเปิดอยู่ในอีกหน้าต่างหนึ่ง รอสักครู่"; fi
    exit 0
  fi
  for n in api admin web; do is_ours $n && kill "$(cat "$RUN/$n.pid")" 2>/dev/null; done   # left behind when the computer or the window was forced off
  rm -rf "$RUN"; mkdir "$RUN" || stop_with "เปิดไม่ได้: สร้าง $RUN ไม่ได้"
fi
echo $$ > "$RUN/pid"

export CN_DB_DIR="$DB_DIR" CN_DB_PORT="$DB_PORT"
CLOSED=0 DB_JOB=''
finish() {
  [ $CLOSED = 1 ] && return; CLOSED=1
  trap '' INT TERM HUP
  { echo; echo "กำลังปิด…"; } 2>/dev/null
  local f p
  # the database on its way up again (watch_db): let it get there, then it is closed below like any other time
  if [ -n "$DB_JOB" ]; then for _ in $(seq 60); do alive "$DB_JOB" || break; sleep 0.25; done; fi
  for f in "$RUN"/*.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null; done
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do
    p=0; for f in "$RUN"/*.pid; do [ -f "$f" ] && alive "$(cat "$f")" && p=1; done
    [ $p = 0 ] && break; sleep 0.25
  done
  for f in "$RUN"/*.pid; do [ -f "$f" ] && kill -9 "$(cat "$f")" 2>/dev/null; done
  [ -f "$DB_DIR/data/postmaster.pid" ] && scripts/db/local-db.sh stop >/dev/null 2>&1
  rm -rf "$RUN"
  echo "ปิดครบแล้ว ปิดหน้าต่างนี้ได้เลย" 2>/dev/null
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

db_up() { pg_ctl -D "$DB_DIR/data" status >/dev/null 2>&1; }
if [ $FRESH = 1 ]; then
  db_up && pg_ctl -D "$DB_DIR/data" -m fast -w stop >/dev/null 2>&1
  rm -f "$HOME_DIR/made"; rm -rf "$HOME_DIR/db" "$HOME_DIR/uploads"
  say "ลบข้อมูลที่ลองไว้แล้ว เริ่มใหม่จากข้อมูลตัวอย่าง"
elif [ -d "$DB_DIR" ] && [ ! -f "$HOME_DIR/made" ]; then   # the first run was cut short: nothing of anybody's is in it
  db_up && pg_ctl -D "$DB_DIR/data" -m fast -w stop >/dev/null 2>&1
  rm -rf "$HOME_DIR/db"
fi
db_up && pg_ctl -D "$DB_DIR/data" -m fast -w stop >/dev/null 2>&1   # left open by a forced end
for port in $DB_PORT $API $ADMIN $WEB; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    stop_with "เปิดไม่ได้: พอร์ต $port มีโปรแกรมอื่นใช้อยู่ ($(lsof -nP -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | awk 'NR==2 {print $1 " หมายเลข " $2}')) · ปิดโปรแกรมนั้น หรือปิดเครื่องแล้วเปิดใหม่"
  fi
done

# ---------- ฐานข้อมูล ----------
mkdir -p "$LOGS" "$HOME_DIR/uploads"
if [ -f "$HOME_DIR/made" ]; then say "เปิดฐานข้อมูล…"; else say "เปิดครั้งแรก กำลังสร้างข้อมูลตัวอย่าง (ไม่ถึงนาที)…"; fi
# a child of its own, waited for: a signal is then heard at once
quietly() { "$@" & wait $!; }
if ! quietly scripts/db/local-db.sh start > "$LOGS/db.log" 2>&1; then tail -5 "$LOGS/db.log" >&2; stop_with "เปิดฐานข้อมูลไม่ได้ · บันทึกอยู่ที่ $LOGS/db.log"; fi
# the sample shops as they will be on opening day: no commission (deploy/launch-commission.sh). Once, on data just made; its own
# record of having run stays in the database. The owner here is the postgres of this folder's own server
if [ ! -f "$HOME_DIR/made" ]; then
  if ! quietly env DATABASE_OWNER_URL="postgres://postgres@localhost:$DB_PORT/chounngang" sh deploy/launch-commission.sh --apply > "$LOGS/commission.log" 2>&1; then
    tail -5 "$LOGS/commission.log" >&2; stop_with "ตั้งค่าคอมมิชชันเป็น 0% ไม่ได้ · บันทึกอยู่ที่ $LOGS/commission.log"
  fi
fi
touch "$HOME_DIR/made"
if ! quietly scripts/db/local-db.sh migrate > "$LOGS/migrate.log" 2>&1; then
  tail -5 "$LOGS/migrate.log" >&2
  stop_with "ปรับฐานข้อมูลให้ตรงกับโค้ดใหม่ไม่ได้ ข้อมูลเดิมยังอยู่ · เริ่มใหม่จากข้อมูลตัวอย่างได้ด้วย:  bash \"$ROOT/scripts/try.sh\" --fresh"
fi
# the booking fee is paid on the pretend payment page (mock-beam/page.js): the back office's switches for taking and for giving back start off, and are put on here once, while nobody has
# ever changed them (updated_at is empty until then). Turned off there later, one stays off
if ! quietly psql -X -q -v ON_ERROR_STOP=1 -h localhost -p "$DB_PORT" -U postgres -d chounngang -c "update sys.settings set value = 'true' where key in ('money.collect_on', 'money.send_on') and updated_at is null" > "$LOGS/collect.log" 2>&1; then
  tail -5 "$LOGS/collect.log" >&2; stop_with "เปิดการรับและคืนค่าจองแบบจำลองไม่ได้ · บันทึกอยู่ที่ $LOGS/collect.log"
fi
# the sample admin is the owner here (0123), once, so that approving a refund alone can be tried; its sample sign-in counts as confirming who they are, which no real server has
quietly psql -X -q -v ON_ERROR_STOP=1 -h localhost -p "$DB_PORT" -U postgres -d chounngang -c "select core.set_platform_owner('admin@example.com', true) where not exists (select 1 from core.platform_owner)" > "$LOGS/owner.log" 2>&1 || { tail -5 "$LOGS/owner.log" >&2; stop_with "ตั้งเจ้าของของเว็บลองไม่ได้ · บันทึกอยู่ที่ $LOGS/owner.log"; }
grep -q '^  รัน' "$LOGS/migrate.log" && say "โค้ดใหม่กว่าข้อมูล ปรับฐานข้อมูลให้แล้ว ข้อมูลที่ลองไว้ยังอยู่"

# ---------- เซิร์ฟเวอร์ ----------
# env -i: nothing set on this computer reaches them, so no real key can. Only what is listed here
CLEAN=(env -i "PATH=$PATH" "HOME=$HOME" "TMPDIR=${TMPDIR:-/tmp}" LANG=en_US.UTF-8)
SHARED=(DEV_LOGIN=1 FEE_PAYMENTS=beam-mock PAYMENTS=off "BETTER_AUTH_URL=http://localhost:$WEB" BETTER_AUTH_SECRET=only-for-trying-the-site-on-this-computer-0000
  "TRUSTED_ORIGINS=http://127.0.0.1:$WEB,http://admin.localhost:$WEB" "UPLOAD_DIR=$HOME_DIR/uploads"
  "DATABASE_URL=postgres://chounngang_api:dev@localhost:$DB_PORT/chounngang" "DATABASE_WORKER_URL=postgres://chounngang_worker:dev@localhost:$DB_PORT/chounngang"
  "DATABASE_ADMIN_URL=postgres://chounngang_admin:dev@localhost:$DB_PORT/chounngang")
"${CLEAN[@]}" "${SHARED[@]}" "PORT=$API" node server/index.js > "$LOGS/api.log" 2>&1 < /dev/null & echo $! > "$RUN/api.pid"
"${CLEAN[@]}" "${SHARED[@]}" "ADMIN_PORT=$ADMIN" node server/admin/index.js > "$LOGS/admin.log" 2>&1 < /dev/null & echo $! > "$RUN/admin.pid"
# the VITE_ ones are set empty, so a .env in this folder does not fill them
"${CLEAN[@]}" VITE_SITE_URL= VITE_DATA= "API_URL=http://127.0.0.1:$API" "ADMIN_API_URL=http://127.0.0.1:$ADMIN" \
  node node_modules/vite/bin/vite.js --host 127.0.0.1 --port "$WEB" --strictPort > "$LOGS/web.log" 2>&1 < /dev/null & echo $! > "$RUN/web.pid"

NAMES="api admin web"
for n in $NAMES; do began "$(cat "$RUN/$n.pid")" > "$RUN/$n.began"; done   # for the next start, should this one be forced off
# the database can stop by itself (the computer slept): the pages then open with nothing in them, and the servers do not say so.
# Opened again on the same data; never made anew, never deleted. Three times without a round in which it is well: give up and say how to go on
DB_FAILS=0 DB_SILENT=0
db_answers() { pg_isready -q -h localhost -p "$DB_PORT" -t 2 >/dev/null 2>&1; [ $? != 2 ]; }   # 2 = nobody there; 1 = there, still getting ready
watch_db() {
  if db_up; then
    db_answers && { DB_FAILS=0 DB_SILENT=0; return 0; }
    DB_SILENT=$((DB_SILENT + 1)); [ $DB_SILENT -lt 3 ] && return 0   # just awake, or busy: give it a few rounds
  fi
  if [ -f "$DB_DIR/data/PG_VERSION" ]; then
    if [ $DB_FAILS -lt 3 ]; then
      # Ctrl-C reaches everything in this window: the start does not hear it, so it is never left half way (finish waits for it)
      ( trap '' INT TERM HUP; exec scripts/db/local-db.sh start ) >> "$LOGS/db.log" 2>&1 < /dev/null & DB_JOB=$!
      DB_FAILS=$((DB_FAILS + 1))
      if wait "$DB_JOB"; then DB_JOB=''; DB_SILENT=0; say "  ฐานข้อมูลหยุดไปเอง เปิดให้ใหม่แล้ว ข้อมูลที่ลองไว้ยังอยู่"; return 0; fi
      DB_JOB=''; [ $DB_FAILS -lt 3 ] && return 0
    fi
    tail -5 "$LOGS/db.log" >&2
    stop_with "ฐานข้อมูลหยุดไปเอง และเปิดใหม่ 3 ครั้งแล้วไม่สำเร็จ · ข้อมูลที่ลองไว้ยังอยู่ ไม่ได้ลบอะไร
  1. เปิดใหม่ด้วย:  bash \"$ROOT/scripts/try.sh\"
  2. ถ้ายังไม่ได้ ปิดเครื่องแล้วเปิดใหม่ แล้วทำข้อ 1 อีกครั้ง
  บันทึกอยู่ที่ $LOGS/db.log"
  fi
  stop_with "ไม่พบข้อมูลของฐานข้อมูลที่ $DB_DIR/data จึงเปิดต่อไม่ได้ · ถ้าย้ายหรือลบโฟลเดอร์นี้ไป ให้นำกลับมาแล้วเปิดใหม่ · หรือเริ่มใหม่จากข้อมูลตัวอย่างด้วย:  bash \"$ROOT/scripts/try.sh\" --fresh"
}
check() { watch_db; local n; for n in $NAMES; do alive "$(cat "$RUN/$n.pid")" || { tail -8 "$LOGS/$n.log" >&2; stop_with "เว็บหยุดทำงาน ($n) · บันทึกอยู่ที่ $LOGS/$n.log · ลองปิดแล้วเปิดใหม่"; }; done; }
ok() { curl -s -o /dev/null -m 5 -w '%{http_code}' "$1" 2>/dev/null; }
say "เปิดเว็บ…"
up=0
for _ in $(seq 120); do
  check
  if [ "$(ok "http://127.0.0.1:$WEB/api/health")" = 200 ] && [ "$(ok "http://127.0.0.1:$WEB/api/admin/me")" = 401 ] && [ "$(ok "http://127.0.0.1:$WEB/")" = 200 ]; then up=1; break; fi
  quietly sleep 0.5
done
[ $up = 1 ] || stop_with "เว็บยังไม่พร้อมภายใน 1 นาที · บันทึกอยู่ที่ $LOGS"
touch "$RUN/ready"
card "พร้อมลองแล้ว กำลังเปิดหน้าลูกค้าให้"
say "  ปิดเว็บ: กด Ctrl-C หรือปิดหน้าต่างนี้"
[ -t 0 ] && say "  เริ่มใหม่จากข้อมูลตัวอย่าง: พิมพ์ new แล้วกด Enter"
show

while :; do
  if [ -t 0 ]; then
    line=''; read -r -t 3 line || true
    if [ "$line" = new ]; then
      printf '  ลบทุกอย่างที่ลองไว้ แล้วเริ่มใหม่? พิมพ์ yes เพื่อยืนยัน: '; read -r line || line=''
      if [ "$line" = yes ]; then finish; trap - EXIT INT TERM HUP; exec bash "$ROOT/scripts/try.sh" --fresh; fi
      say "  ไม่ได้ลบอะไร"
    fi
  else quietly sleep 3; fi
  check
done
