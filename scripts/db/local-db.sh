#!/usr/bin/env bash
# ฐานข้อมูล PostgreSQL 18 สำหรับพัฒนาและทดสอบ API บนเครื่องนี้ (ใช้ postgres ที่ติดตั้งไว้ เช่น Homebrew postgresql@18)
#   scripts/db/local-db.sh start   สร้าง (ครั้งแรก) แล้วเปิด · รัน migration + seed ให้ครั้งแรก · ครั้งต่อไปเตือนถ้าฐานข้อมูลขาด migration
#   scripts/db/local-db.sh migrate รันเฉพาะ migration ที่ฐานข้อมูลนี้ยังไม่มี (หลังดึงโค้ดใหม่) ไม่ลบข้อมูล ไม่ใส่ข้อมูลตัวอย่างซ้ำ
#                                  ทำเฉพาะเมื่อเซิร์ฟเวอร์ที่พอร์ตนั้นเป็นของโฟลเดอร์นี้ แม้ตั้ง CN_DB_PORT ไว้
#   scripts/db/local-db.sh stop    ปิด
#   scripts/db/local-db.sh reset   ปิดและลบทิ้งทั้งหมด (ครั้งต่อไปสร้างใหม่จาก migration + seed)
#   scripts/db/local-db.sh env     พิมพ์ค่า DATABASE_URL ที่ API ใช้
#   scripts/db/local-db.sh test    สร้างฐานข้อมูล chounngang_test ใหม่จาก migration + seed (ราว 2 วินาที) ให้เทสต์ใช้
#                                  แทนฐานข้อมูลที่เปิดดูหน้าเว็บ: เทสต์จึงไม่ทิ้งข้อมูลไว้ใน dev (scripts/db/test-api.sh เรียกให้)
#                                  ไม่ได้ตั้ง CN_DB_PORT = ทำเฉพาะเมื่อเซิร์ฟเวอร์ที่พอร์ตเริ่มต้นเป็นของโฟลเดอร์นี้
# หลายโฟลเดอร์ (worktree) บนเครื่องเดียวกัน: ให้แต่ละโฟลเดอร์ตั้ง CN_DB_PORT ของตัวเอง ทั้งตอน start และตอนรันเทสต์
# ถ้าเครื่องไม่มี PostGIS จะใช้ตัวแทนชั่วคราว (db/dev/postgis-shim.sql): พิกัดเก็บเป็นข้อความ "POINT(lng lat)"
# และ st_x / st_y / st_distance คำนวณเอง พอสำหรับพัฒนา แต่ production ต้องใช้ PostGIS จริง
set -euo pipefail
cd "$(dirname "$0")/../.."
DIR="${CN_DB_DIR:-$PWD/.local-db}"
PORT="${CN_DB_PORT:-55440}"
DB=chounngang
export LC_ALL=C LANG=C   # postgres refuses to start on macOS without a valid locale
PSQL=(psql -h localhost -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)

envs() {
  local db="${1:-$DB}"
  echo "DATABASE_URL=postgres://chounngang_api:dev@localhost:$PORT/$db"
  echo "DATABASE_WORKER_URL=postgres://chounngang_worker:dev@localhost:$PORT/$db"
  echo "DATABASE_ADMIN_URL=postgres://chounngang_admin:dev@localhost:$PORT/$db"
}

# before `test` drops or `migrate` changes anything: the server at the port may be another folder's. It is asked where
# its data is, and only this folder's own will do (-ef: the same directory, through symlinks too). `test` takes a CN_DB_PORT
# someone set as their word for it; `migrate`, which changes the data people look at, always asks
only_ours() {
  [ "$1" = test ] && [ -n "${CN_DB_PORT:-}" ] && return 0
  local at
  if ! at=$("${PSQL[@]}" -d postgres -tA -c 'show data_directory' 2>/dev/null) || [ -z "$at" ]; then
    echo "หยุด: ยังไม่มีฐานข้อมูลเปิดที่พอร์ต $PORT ไม่ได้เปลี่ยนอะไร · เปิดก่อนด้วย scripts/db/local-db.sh start" >&2
    return 1
  fi
  [ "$at" -ef "$DIR/data" ] && return 0
  cat >&2 <<MSG
หยุด: พอร์ต $PORT เป็นฐานข้อมูลของโฟลเดอร์อื่น ไม่ได้เปลี่ยนอะไร
  ของพอร์ตนี้:     $at
  ของโฟลเดอร์นี้:   $DIR/data
ใช้พอร์ตของตัวเอง เปิดก่อนแล้วค่อยสั่งใหม่ (เปลี่ยน 55499 เป็นพอร์ตที่ว่าง):
  export CN_DB_PORT=55499
  scripts/db/local-db.sh start
  $2
MSG
  return 1
}

# the migrations this database has not had yet, one a line; fails when it is from before 0070 and keeps no list
missing() {
  local applied f v
  [ "$("${PSQL[@]}" -X -d "$DB" -tA -c "select to_regclass('sys.schema_migrations') is not null")" = t ] || return 1
  applied=$("${PSQL[@]}" -X -d "$DB" -tA -c "select version from sys.schema_migrations")
  for f in db/migrations/0*.sql; do
    v=$(basename "$f"); v=${v:0:4}
    case $'\n'"$applied"$'\n' in *$'\n'"$v"$'\n'*) ;; *) echo "$f" ;; esac
  done
}

# after `start`: newer code on an older database answers 500 in some pages and 200 in /api/health, so it is said here. Only said
warn_missing() {
  local todo
  if ! todo=$(missing); then echo "ฐานข้อมูลนี้เก่ากว่า 0070 ใช้กับโค้ดนี้ไม่ได้ · สร้างใหม่ด้วย npm run db reset แล้ว npm run db start (ข้อมูลเดิมหาย)" >&2; return 0; fi
  [ -z "$todo" ] && return 0
  cat >&2 <<MSG

*** ฐานข้อมูลขาด migration $(printf '%s\n' "$todo" | wc -l | tr -d ' ') ไฟล์ หน้าเว็บบางหน้าจะเปิดไม่ได้จนกว่าจะรัน:
      npm run db migrate
    ข้อมูลเดิมไม่หาย

MSG
}

# the files this database has not had yet, in order, each in one transaction with its own line in sys.schema_migrations (0070),
# the way deploy/migrate.sh does it. Nothing is dropped and the demo data is not loaded again
migrate() {
  local q=("${PSQL[@]}" -X -d "$DB") todo f v ran=0
  export PGOPTIONS='-c client_min_messages=error'   # some files open a transaction of their own inside this one: only a warning
  if ! todo=$(missing); then
    echo "หยุด: ฐานข้อมูลนี้เก่ากว่า 0070 จึงไม่มีรายการว่ารันไฟล์ไหนไปแล้ว ไม่ได้เปลี่ยนอะไร · สร้างใหม่ด้วย scripts/db/local-db.sh reset แล้ว start (ข้อมูลเดิมหาย)" >&2
    return 1
  fi
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    v=$(basename "$f"); v=${v:0:4}
    echo "  รัน $(basename "$f")"
    if ! "${q[@]}" -1 -o /dev/null -f "$f" -c "insert into sys.schema_migrations (version, file_name) values ('$v', '$(basename "$f")') on conflict (version) do nothing" < /dev/null; then
      echo "หยุดที่ $(basename "$f"): ไฟล์นี้ไม่มีผล ไฟล์ก่อนหน้ารันไปแล้ว ข้อมูลเดิมยังอยู่" >&2
      return 1
    fi
    ran=$((ran + 1))
  done <<< "$todo"
  echo "ฐานข้อมูลอยู่ที่ $("${q[@]}" -tA -c "select max(version) from sys.schema_migrations") · รันเพิ่ม $ran ไฟล์"
}

# every migration, then the demo data, into an empty database
build() {
  local db="$1"
  has_postgis=$("${PSQL[@]}" -d "$db" -tA -c "select count(*) from pg_available_extensions where name = 'postgis'")
  for f in db/migrations/0*.sql; do
    if [ "$has_postgis" = 0 ] && [ "$f" = db/migrations/0000_init.sql ]; then
      "${PSQL[@]}" -d "$db" -f db/dev/postgis-shim.sql
      sed -e '/CREATE EXTENSION IF NOT EXISTS postgis;/d' -e 's/geography(Point,4326)/geography/g' "$f" | "${PSQL[@]}" -d "$db" -1 -f -
    else
      "${PSQL[@]}" -d "$db" -1 -f "$f"
    fi
  done
  # every file run above, in sys.schema_migrations (0070) the way deploy/migrate.sh keeps it: a later migrate run skips them
  local rows="" f
  for f in db/migrations/0*.sql; do f=$(basename "$f"); rows="$rows${rows:+,}('${f:0:4}', '$f')"; done
  "${PSQL[@]}" -d "$db" -q -c "insert into sys.schema_migrations (version, file_name) values $rows on conflict (version) do nothing"
  # login roles for local use only, made once for the whole server: the API under RLS, background jobs past it
  # (BYPASSRLS is not inherited, so the worker logs in itself)
  if [ "$("${PSQL[@]}" -d "$db" -tA -c "select count(*) from pg_roles where rolname = 'chounngang_api'")" = 0 ]; then
    "${PSQL[@]}" -d "$db" -c "CREATE ROLE chounngang_api LOGIN PASSWORD 'dev' IN ROLE chounngang_app; ALTER ROLE chounngang_worker LOGIN PASSWORD 'dev'; ALTER ROLE chounngang_admin LOGIN PASSWORD 'dev';"
  fi
  "${PSQL[@]}" -d "$db" -f db/seed/demo.sql
}

case "${1:-start}" in
  start)
    fresh=0
    if [ ! -d "$DIR/data" ]; then
      mkdir -p "$DIR"
      initdb -D "$DIR/data" -U postgres --auth=trust -E UTF8 --locale=C >/dev/null
      fresh=1
    fi
    # the socket file's whole path must stay under ~103 characters (a Unix limit): a project in a deep folder puts it
    # in /tmp instead (QA L52). Everything here connects over TCP, so its place changes nothing else
    SOCK="$DIR"; if [ $(( ${#DIR} + 16 )) -gt 100 ]; then SOCK="/tmp/cn-db-$PORT"; mkdir -p "$SOCK"; fi
    pg_ctl -D "$DIR/data" -o "-p $PORT -k '$SOCK' -c listen_addresses=localhost" -l "$DIR/log" -w start >/dev/null
    if [ "$fresh" = 1 ]; then
      createdb -h localhost -p "$PORT" -U postgres "$DB"
      build "$DB"
      echo "สร้างฐานข้อมูลใหม่และใส่ข้อมูลตัวอย่างแล้ว"
    fi
    echo "PostgreSQL เปิดที่ localhost:$PORT (ข้อมูลอยู่ใน $DIR)"
    envs
    warn_missing
    ;;
  migrate) only_ours migrate 'scripts/db/local-db.sh migrate' || exit 1; migrate ;;
  stop) pg_ctl -D "$DIR/data" -m fast stop >/dev/null && echo "ปิดแล้ว" ;;
  reset) pg_ctl -D "$DIR/data" -m fast stop >/dev/null 2>&1 || true; rm -rf "$DIR"; echo "ลบแล้ว" ;;
  env) envs ;;
  test)
    only_ours test scripts/db/test-api.sh || exit 1
    T="${DB}_test"
    "${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS $T WITH (FORCE)" 2>/dev/null
    createdb -h localhost -p "$PORT" -U postgres "$T"
    # a file that fails stops here, and with it whoever asked for the database: tests on half of one say nothing
    log=$(mktemp); set +e; (set -e; build "$T") > "$log" 2>&1; rc=$?; set -e
    grep -v -e NOTICE -e 'transaction in progress' -e '^$' -e 'shops_seeded' -e '^-*$' -e '^ *[0-9]* *$' -e '^([0-9]* rows\?)$' "$log" >&2 || true; rm -f "$log"
    if [ "$rc" != 0 ]; then echo "หยุด: สร้าง $T ไม่สำเร็จ ไฟล์ฐานข้อมูลข้างบนผิด" >&2; exit 1; fi
    envs "$T"
    ;;
  *) echo "ใช้: $0 start|migrate|stop|reset|env|test" >&2; exit 1 ;;
esac
