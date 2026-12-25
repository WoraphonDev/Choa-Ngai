-- เรียกจาก deploy/rollback-holds.sh เท่านั้น (ตั้ง :apply) · ซ้อมกับทำจริงรันคำสั่งชุดเดียวกัน ต่างกันที่ ROLLBACK หรือ COMMIT
\set QUIET on
\pset footer off
BEGIN;
SET LOCAL timezone = 'Asia/Bangkok';

-- ตรวจก่อนเปลี่ยนอะไร: เหลือสองอย่างนี้แล้วเปิดรุ่นก่อนหน้า ลูกค้าเสียเงินหรือวันที่กันไว้ค้าง · ทำจริงจึงหยุดตรงนี้ ซ้อมแค่เตือนแล้วไปต่อ
-- 1) การจองซ้อนที่มีค่าจองจ่ายแล้ว รวมที่ร้านแจ้งว่าจัดรถให้ไม่ได้: รุ่นก่อนหน้าให้ลูกค้าย้ายร้านเอง ค่าจองไม่ตามไปและไม่มียอดคืน
--    เงื่อนไขเดียวกับ lateOverbooking ของรุ่นนั้น (ยืนยันแล้ว conflict ไม่ใช่จ่ายออนไลน์ เลยเวลาของร้าน) รวมที่ยังไม่เลยเวลาด้วย เพราะงานเบื้องหลังของรุ่นนั้นเปิดปุ่มให้เองเมื่อถึงเวลา
--    ไม่มีค่าจองที่จ่ายแล้ว = ไม่มีเงินให้หาย ไม่ขวาง · ส่วนที่เกินวันต่อฟรีย้ายไม่ได้อยู่แล้ว (bookings_guard_part)
CREATE TEMP TABLE stuck_moves ON COMMIT DROP AS
SELECT b.ref_no, b.pick_at, f.paid_amount, b.cannot_supply_at IS NOT NULL AS told, b.overbooking_escalated_at IS NOT NULL AS late, b.overbooking_deadline
  FROM booking.bookings b JOIN booking.booking_fees f ON f.booking_id = b.id
 WHERE b.status = 'confirmed' AND b.pms_status = 'conflict' AND b.payment_mode <> 'pay_now' AND b.rental_id IS NULL AND f.paid_at IS NOT NULL AND f.paid_amount > 0;
-- 2) คำขอเปลี่ยนวันที่ยังรอจ่ายส่วนต่าง: รุ่นก่อนหน้าไม่รู้จัก วันที่กันไว้จะค้าง
CREATE TEMP TABLE stuck_dates ON COMMIT DROP AS
SELECT b.ref_no, d.due_amount, d.expires_at FROM booking.date_changes d JOIN booking.bookings b ON b.id = d.booking_id WHERE d.status = 'awaiting_payment';
SELECT EXISTS (SELECT 1 FROM stuck_moves) AS has_moves, EXISTS (SELECT 1 FROM stuck_dates) AS has_dates,
       EXISTS (SELECT 1 FROM stuck_moves) OR EXISTS (SELECT 1 FROM stuck_dates) AS stuck \gset
\if :has_moves
\pset title 'ยังทำจริงไม่ได้: ร้านจัดรถให้ไม่ได้ และลูกค้าจ่ายค่าจองแล้ว'
SELECT ref_no AS "การจอง", to_char(pick_at, 'YYYY-MM-DD HH24:MI') AS "รับรถ", to_char(paid_amount / 100.0, 'FM999999990.00') AS "ค่าจองที่จ่าย (บาท)",
       CASE WHEN told THEN 'ร้านแจ้งว่าจัดรถให้ไม่ได้' WHEN late THEN 'จองซ้อน เลยเวลาของร้านแล้ว' ELSE 'จองซ้อน ร้านมีเวลาถึง ' || coalesce(to_char(overbooking_deadline, 'YYYY-MM-DD HH24:MI'), '-') END AS "เพราะ" FROM stuck_moves ORDER BY pick_at, ref_no;
\echo 'ลูกค้าที่ย้ายร้านเองในรุ่นก่อนหน้าจะเสียค่าจองนี้ · เปิดหลังบ้านของรอบ 1 (docker compose start admin) ย้ายร้านหรือยกเลิกให้ครบทุกรายการ แล้ว docker compose stop admin และสั่งใหม่'
\echo 'รายการที่ร้านยังมีเวลา หรือถึงเวลารับรถแล้ว ทีมงานย้ายร้านให้ไม่ได้ ให้ยกเลิก'
\echo ''
\endif
\if :has_dates
\pset title 'ยังทำจริงไม่ได้: คำขอเปลี่ยนวันที่ยังรอจ่ายส่วนต่าง'
SELECT ref_no AS "การจอง", to_char(due_amount / 100.0, 'FM999999990.00') AS "ส่วนต่าง (บาท)", to_char(expires_at, 'YYYY-MM-DD HH24:MI') AS "หมดเวลาจ่าย" FROM stuck_dates ORDER BY expires_at, ref_no;
\echo 'รอให้ถึงเวลาหมดเวลาจ่าย แล้วสั่ง select booking.expire_due() ตามขั้น 5 ใน deploy/README.md จนเหลือ 0 แล้วสั่งใหม่'
\echo ''
\endif
\pset title
\if :stuck
\if :apply
\set VERBOSITY terse
DO $$ BEGIN RAISE EXCEPTION 'หยุดก่อนเปลี่ยนอะไร: ร้านจัดรถให้ไม่ได้ % รายการ รอจ่ายส่วนต่าง % รายการ (รายชื่ออยู่ด้านบน) · ยังไม่มีอะไรเปลี่ยน อย่าเพิ่งเปิดรุ่นก่อนหน้า',
  (SELECT count(*) FROM stuck_moves), (SELECT count(*) FROM stuck_dates); END $$;
\endif
\endif

CREATE TEMP TABLE changes (ref text, was text, bikes int) ON COMMIT DROP;
CREATE TEMP TABLE sold_before ON COMMIT DROP AS SELECT coalesce(sum(units_sold), 0)::bigint AS n FROM shop.inventory_days;

-- รายการที่ยังรอจ่าย: ปล่อยรถและที่นั่งทริปด้วยฟังก์ชันเดียวกับระบบ แล้วเป็นยกเลิกโดยแพลตฟอร์ม
INSERT INTO changes SELECT ref_no, status, bike_count FROM booking.bookings WHERE unconfirmed AND status IN ('awaiting_payment', 'payment_expired') ORDER BY created_at;
SELECT booking.end_hold(id, 'cancelled', 'ยังไม่ได้จ่ายค่าจอง (ถอยระบบกลับ)') FROM booking.bookings WHERE unconfirmed AND status = 'awaiting_payment' ORDER BY id \g /dev/null
UPDATE booking.bookings SET cancelled_by = 'platform' WHERE unconfirmed AND status = 'cancelled' AND cancel_reason = 'ยังไม่ได้จ่ายค่าจอง (ถอยระบบกลับ)';
UPDATE tour.bookings SET cancelled_by = 'platform' WHERE unconfirmed AND status = 'cancelled' AND cancel_reason = 'ยังไม่ได้จ่ายค่าจอง (ถอยระบบกลับ)';

-- รายการที่หมดเวลาจ่ายแล้ว: รถคืนไปแล้ว เปลี่ยนแค่สถานะ เพราะโค้ดก่อน 0088 ไม่รู้จัก payment_expired
UPDATE booking.bookings SET status = 'cancelled', cancelled_at = coalesce(updated_at, now()), cancelled_by = 'platform', cancel_fee = 0, cancel_reason = 'หมดเวลาจ่ายค่าจอง (ถอยระบบกลับ)' WHERE status = 'payment_expired' AND rental_id IS NULL;
-- ส่วนที่เกินวันต่อฟรี (0100): bookings_guard_part ไม่ยอมให้สถานะนี้เปลี่ยน จึงปิดตัวเดียวเฉพาะคำสั่งนี้ · อยู่ในธุรกรรม ล้มหรือซ้อมแล้วเปิดเหมือนเดิม
-- แตะเฉพาะที่ไม่เคยจ่ายและหมดเวลาแล้ว ส่วนที่จ่ายแล้วหรือกำลังเช่าไม่เข้าเงื่อนไข
ALTER TABLE booking.bookings DISABLE TRIGGER bookings_guard_part;
UPDATE booking.bookings SET status = 'cancelled', cancelled_at = coalesce(updated_at, now()), cancelled_by = 'platform', cancel_fee = 0, cancel_reason = 'หมดเวลาจ่ายค่าจอง (ถอยระบบกลับ)' WHERE status = 'payment_expired' AND unconfirmed AND rental_id IS NOT NULL;
ALTER TABLE booking.bookings ENABLE TRIGGER bookings_guard_part;
UPDATE tour.bookings SET status = 'cancelled', cancelled_at = coalesce(updated_at, now()), cancelled_by = 'platform', cancel_reason = 'หมดเวลาจ่ายค่าจอง (ถอยระบบกลับ)' WHERE status = 'payment_expired';

\pset title 'การจองที่ยังไม่ยืนยัน เปลี่ยนเป็น "ยกเลิก"'
SELECT ref AS "การจอง", CASE was WHEN 'awaiting_payment' THEN 'รอจ่าย (ปล่อยรถ)' ELSE 'หมดเวลาจ่าย' END AS "เดิม", bikes AS "คัน" FROM changes ORDER BY was, ref;
\pset title 'สรุป'
SELECT count(*) AS "การจองที่เปลี่ยน", (SELECT n FROM sold_before) - (SELECT coalesce(sum(units_sold), 0) FROM shop.inventory_days) AS "คัน-วันที่ปล่อย",
       (SELECT count(*) FROM booking.bookings WHERE NOT unconfirmed) AS "ไม่แตะ" FROM changes;
\pset title
\if :apply
INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
SELECT 'booking.holds_rollback', 'booking.bookings', 'all', 'risky', jsonb_build_object('bookings', coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'was', was)), '[]')), 'ถอยระบบกันรถระหว่างรอจ่ายกลับ', 'deploy/rollback-holds.sh' FROM changes;
COMMIT;
\echo 'บันทึกแล้ว · เปิดเซิร์ฟเวอร์รุ่นก่อนหน้าได้'
\else
ROLLBACK;
\if :stuck
\echo 'ซ้อมเท่านั้น ยังไม่มีอะไรเปลี่ยน · ทำจริงยังไม่ได้ จัดการรายการค้างด้านบนให้เหลือ 0 ก่อน'
\else
\echo 'ซ้อมเท่านั้น ยังไม่มีอะไรเปลี่ยน · ทำจริงใส่ --apply'
\endif
\endif
