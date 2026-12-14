-- 0028 — เหตุการณ์จาก PMS ที่ประมวลผลไม่สำเร็จ ลองใหม่เองตามรอบของงานเบื้องหลัง (server/pms/engine.js tick)
-- เดิมถ้าใช้เหตุการณ์ไม่ได้ (เช่น reservation.cancelled ล้ม) แค่เขียน error ไว้แล้วเลิก การจองจึงยังยืนยันอยู่ในเช่าง่าย
-- ทั้งที่ PMS ยกเลิกไปแล้ว และไม่มีใครรู้ · ตอนนี้ลองใหม่สูงสุด 5 ครั้ง เว้นช่วงห่างขึ้นเรื่อย ๆ (1, 5, 15, 60 นาที)
-- ครบแล้วยังไม่ได้ = เลิกลอง (retry_at เป็น null) และลงบันทึกการซิงก์ระดับ warn ให้ร้านเห็นในหน้า PMS
BEGIN;

ALTER TABLE pms.inbound_events
  ADD COLUMN attempts smallint NOT NULL DEFAULT 0,
  ADD COLUMN retry_at timestamptz,
  ADD CONSTRAINT inbound_events_attempts_check CHECK (attempts >= 0);

-- งานที่รอลองใหม่: หาได้เร็วโดยไม่ต้องอ่านเหตุการณ์ที่ใช้แล้วทั้งหมด
CREATE INDEX inbound_events_retry_idx ON pms.inbound_events (retry_at) WHERE processed_at IS NULL AND retry_at IS NOT NULL;

-- ที่ล้มไปก่อนมีการลองใหม่ (นับเป็นครั้งที่ 1) ได้ลองใหม่ในรอบถัดไปด้วย
UPDATE pms.inbound_events SET attempts = 1, retry_at = now() WHERE processed_at IS NULL AND error IS NOT NULL;

COMMENT ON COLUMN pms.inbound_events.attempts IS 'ประมวลผลไปแล้วกี่ครั้ง (ครั้งแรก + ที่ลองใหม่) · สูงสุด 5 · Default: 0';
COMMENT ON COLUMN pms.inbound_events.retry_at IS 'ลองใหม่ได้ตั้งแต่เมื่อ (Null = ไม่ต้องลอง: ใช้แล้ว หรือครบจำนวนครั้งแล้ว เลิกลอง)';

COMMIT;
