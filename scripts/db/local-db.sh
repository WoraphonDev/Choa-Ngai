#!/usr/bin/env bash
# ฐานข้อมูล PostgreSQL 18 สำหรับพัฒนาและทดสอบ API บนเครื่องนี้ (ใช้ postgres ที่ติดตั้งไว้ เช่น Homebrew postgresql@18)
#   scripts/db/local-db.sh start   สร้าง (ครั้งแรก) แล้วเปิด · รัน migration + seed ให้ครั้งแรก
#   scripts/db/local-db.sh stop    ปิด
#   scripts/db/local-db.sh reset   ปิดและลบทิ้งทั้งหมด (ครั้งต่อไปสร้างใหม่จาก migration + seed)
#   scripts/db/local-db.sh env     พิมพ์ค่า DATABASE_URL ที่ API ใช้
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
  echo "DATABASE_URL=postgres://chounngang_api:dev@localhost:$PORT/$DB"
  echo "DATABASE_WORKER_URL=postgres://chounngang_worker:dev@localhost:$PORT/$DB"
  echo "DATABASE_ADMIN_URL=postgres://chounngang_admin:dev@localhost:$PORT/$DB"
}

case "${1:-start}" in
  start)
    fresh=0
    if [ ! -d "$DIR/data" ]; then
      mkdir -p "$DIR"
      initdb -D "$DIR/data" -U postgres --auth=trust -E UTF8 --locale=C >/dev/null
      fresh=1
    fi
    pg_ctl -D "$DIR/data" -o "-p $PORT -k '$DIR' -c listen_addresses=localhost" -l "$DIR/log" -w start >/dev/null
    if [ "$fresh" = 1 ]; then
      createdb -h localhost -p "$PORT" -U postgres "$DB"
      has_postgis=$("${PSQL[@]}" -d "$DB" -tA -c "select count(*) from pg_available_extensions where name = 'postgis'")
      for f in db/migrations/0*.sql; do
        if [ "$has_postgis" = 0 ] && [ "$f" = db/migrations/0000_init.sql ]; then
          echo "ไม่พบ PostGIS: ใช้ตัวแทนชั่วคราวใน db/dev/postgis-shim.sql"
          "${PSQL[@]}" -d "$DB" -f db/dev/postgis-shim.sql
          sed -e '/CREATE EXTENSION IF NOT EXISTS postgis;/d' -e 's/geography(Point,4326)/geography/g' "$f" | "${PSQL[@]}" -d "$DB" -1 -f -
        else
          "${PSQL[@]}" -d "$DB" -1 -f "$f"
        fi
      done
      # login roles for local use only: the API under RLS, background jobs past it (BYPASSRLS is not inherited, so the worker logs in itself)
      "${PSQL[@]}" -d "$DB" -c "CREATE ROLE chounngang_api LOGIN PASSWORD 'dev' IN ROLE chounngang_app; ALTER ROLE chounngang_worker LOGIN PASSWORD 'dev'; ALTER ROLE chounngang_admin LOGIN PASSWORD 'dev';"
      "${PSQL[@]}" -d "$DB" -f db/seed/demo.sql
      echo "สร้างฐานข้อมูลใหม่และใส่ข้อมูลตัวอย่างแล้ว"
    fi
    echo "PostgreSQL เปิดที่ localhost:$PORT (ข้อมูลอยู่ใน $DIR)"
    envs
    ;;
  stop) pg_ctl -D "$DIR/data" -m fast stop >/dev/null && echo "ปิดแล้ว" ;;
  reset) pg_ctl -D "$DIR/data" -m fast stop >/dev/null 2>&1 || true; rm -rf "$DIR"; echo "ลบแล้ว" ;;
  env) envs ;;
  *) echo "ใช้: $0 start|stop|reset|env" >&2; exit 1 ;;
esac
