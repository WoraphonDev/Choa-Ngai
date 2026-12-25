-- เรียกจาก deploy/rollback-holds.sh เท่านั้น (ตั้ง :apply) · ซ้อมกับทำจริงรันคำสั่งชุดเดียวกัน ต่างกันที่ ROLLBACK หรือ COMMIT
\set QUIET on
\pset footer off
BEGIN;
SET LOCAL timezone = 'Asia/Bangkok';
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
\echo 'ซ้อมเท่านั้น ยังไม่มีอะไรเปลี่ยน · ทำจริงใส่ --apply'
\endif
