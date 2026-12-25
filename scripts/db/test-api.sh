#!/usr/bin/env bash
# เทสต์ API บนฐานข้อมูลของเทสต์ (chounngang_test) ที่สร้างใหม่จาก migration + seed ทุกครั้ง ไม่ใช่ฐานข้อมูลที่เปิดดูหน้าเว็บ:
# ข้อมูลที่เทสต์สร้าง (การจอง ร้าน ผู้ใช้ ผู้สนับสนุน) จึงไม่ค้างใน dev และเทสต์เริ่มจากข้อมูลเดิมทุกครั้ง (docs/SYSTEM-CHECK.md ข้อ 4)
#   scripts/db/test-api.sh                           ทุกไฟล์ (npm run test:api)
#   scripts/db/test-api.sh server/test/x.test.js     ไฟล์เดียว
# ต้องเปิดฐานข้อมูลในเครื่องไว้ก่อน (scripts/db/local-db.sh start) · ค่าอื่นใน .env (เช่น BETTER_AUTH_SECRET) ยังใช้ตามเดิม
set -euo pipefail
cd "$(dirname "$0")/../.."
while IFS= read -r line; do export "$line"; done < <(scripts/db/local-db.sh test | grep '^DATABASE_')
# the tests book for many guest addresses with the demo account: the per-day limit on other addresses (QA L16) is
# raised for the suite; security.test.js checks the real limit with its own app
export BOOKING_OTHER_EMAILS_PER_DAY=100000
# and they keep many bookings open with one account at once: the open-booking limits (0072, FIX-06) are raised the same
# way; security.test.js checks the real ones with its own app
export BOOKING_MAX_OPEN=100000 BOOKING_MAX_OPEN_BIKES=100000 BOOKING_MAX_OPEN_BIKES_PER_SHOP=100000
# a booking waits for its booking fee (0088): the tests pretend to pay it (server/test/pay.js), as a test machine does
export FEE_PAYMENTS=simulate
[ $# -eq 0 ] && set -- 'server/test/*.test.js'
# variables already set win over .env, so the tests reach chounngang_test
PAYMENTS=off exec node --env-file-if-exists=.env --test --test-concurrency=1 "$@"
