#!/bin/sh
# ถอยระบบ "กันรถระหว่างรอจ่ายค่าจอง" (migration 0088, 0089) กลับไปใช้โค้ดรุ่นก่อนหน้า
#   cd deploy
#   docker compose stop api admin          หยุดเซิร์ฟเวอร์ก่อน ไม่ให้มีการจองใหม่ระหว่างทำ
#   ./rollback-holds.sh                    ซ้อม: พิมพ์การจองที่จะเปลี่ยน แล้วย้อนทั้งหมด ไม่บันทึกอะไร
#   ./rollback-holds.sh --apply            ทำจริง ในธุรกรรมเดียว สั่งซ้ำได้
#   แล้วเปิดเซิร์ฟเวอร์ด้วยโค้ดรุ่นก่อนหน้า
# ทำอะไร: การจองที่รอจ่ายถูกยกเลิกและปล่อยรถ · การจองที่หมดเวลาจ่ายเปลี่ยนเป็น "ยกเลิก" เพราะโค้ดเดิมไม่รู้จักสถานะนั้น
# ไม่แตะ: การจองที่ยืนยันแล้วทุกรายการ และตารางกับคอลัมน์ที่เพิ่ม (โค้ดเดิมทำงานกับฐานนี้ได้ จึงไม่ต้องลบ)
# ที่หาย: แยกไม่ออกในสถานะว่าใครไม่จ่ายกับใครยกเลิก (ยังดูได้จาก cancel_reason และ sys.audit_log) · ไม่ส่งอีเมลถึงลูกค้า
# ผลข้างเคียง: โค้ดเดิมนับการจองที่ไม่เคยจ่ายบางจุดในหลังบ้าน (ตารางใน deploy/README.md)
# ฐานข้อมูล: ใน docker ของ deploy/ · ตั้ง DATABASE_OWNER_URL เพื่อใช้ฐานอื่น เช่นเครื่องทดลอง (role เจ้าของตาราง)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
apply=off
for a in "$@"; do
  case "$a" in
    --apply) apply=on ;;
    *) echo "usage: ./rollback-holds.sh [--apply]" >&2; exit 2 ;;
  esac
done
run() {
  if [ -n "${DATABASE_OWNER_URL:-}" ]; then psql "$DATABASE_OWNER_URL" "$@"
  else (cd "$here" && docker compose exec -T db psql -U postgres -d chounngang "$@"); fi
}
run -X -q -v ON_ERROR_STOP=1 -v apply="$apply" < "$here/rollback-holds.sql"
