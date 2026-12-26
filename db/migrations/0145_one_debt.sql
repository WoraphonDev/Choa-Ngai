-- 0145 รายการคืนทุกรายการรู้ว่าเป็นหนี้เรื่องไหน (KickRent รอบ 2 · สเปกข้อ 3.13 และ 3.15)
--   1) debt_id: ฐานข้อมูลเป็นคนใส่ ไม่ว่างเสมอ และแก้ไม่ได้
--        คืนเมื่อยกเลิก = คำตัดสินที่ต้องคืน · ส่วนต่างของการเปลี่ยนวัน = ส่วนต่างครั้งนั้น · เหตุอื่น = เลขของรายการแรกเอง
--        รายการที่ลองใหม่เป็นหนี้เดียวกับรายการเดิมเสมอ
--   2) ทุกที่ที่ถามว่า "รายการคืน 2 รายการเป็นหนี้เดียวกันไหม" เทียบช่องนี้ช่องเดียว
--   ลำดับการล็อก: 0126

BEGIN;

/* ล็อกตารางที่แก้ก่อน ไม่ได้ก็ปล่อยแล้วลองใหม่ คำขอที่วิ่งอยู่จึงไม่ถูกยกเลิก (0124) */
DO $lock$
DECLARE
  was text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '200ms', true);
  FOR i IN 1..200 LOOP
    BEGIN
      LOCK TABLE pay.fee_refund_sends IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', was, true);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'the table is in use: run this file again' USING ERRCODE = '55P03';
END $lock$;

-- ---------- 1) ----------
ALTER TABLE pay.fee_refund_sends ADD COLUMN debt_id uuid;

/* รายการที่มีอยู่แล้ว: ไล่จากรายการแรกไปรายการที่ลองใหม่ · ไม่ใช่การแก้รายการ จึงไม่นับเป็นการแก้ (row_version, updated_at) */
ALTER TABLE pay.fee_refund_sends DISABLE TRIGGER USER;
WITH RECURSIVE line AS (
  SELECT id, coalesce(fee_refund_id, part_refund_id, id) AS debt FROM pay.fee_refund_sends WHERE retry_of IS NULL
  UNION ALL
  SELECT s.id, line.debt FROM line JOIN pay.fee_refund_sends s ON s.retry_of = line.id)
UPDATE pay.fee_refund_sends s SET debt_id = line.debt FROM line WHERE line.id = s.id;
ALTER TABLE pay.fee_refund_sends ENABLE TRIGGER USER;

ALTER TABLE pay.fee_refund_sends ALTER COLUMN debt_id SET NOT NULL,
  ADD CONSTRAINT fee_refund_sends_debt CHECK (debt_id = coalesce(fee_refund_id, part_refund_id, debt_id));
COMMENT ON COLUMN pay.fee_refund_sends.debt_id IS 'หนี้เรื่องไหน ฐานข้อมูลใส่ให้: fee_refund_id หรือ part_refund_id หรือเลขของรายการแรก · รายการที่ลองใหม่ได้ค่าของรายการเดิม · 2 รายการเป็นหนี้เดียวกันเมื่อค่านี้เท่ากันเท่านั้น';

/* ใส่ให้ทุกแถวที่เพิ่ม ไม่ว่าใครเพิ่มและส่งค่าอะไรมา (ALWAYS) */
CREATE FUNCTION pay.set_debt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  NEW.debt_id := coalesce((SELECT o.debt_id FROM pay.fee_refund_sends o WHERE o.id = NEW.retry_of), NEW.fee_refund_id, NEW.part_refund_id, NEW.id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pay.set_debt() FROM PUBLIC;
COMMENT ON FUNCTION pay.set_debt() IS 'รายการคืนนี้เป็นหนี้เรื่องไหน (0145)';
CREATE TRIGGER fee_refund_sends_3_debt BEFORE INSERT ON pay.fee_refund_sends FOR EACH ROW EXECUTE FUNCTION pay.set_debt();
ALTER TABLE pay.fee_refund_sends ENABLE ALWAYS TRIGGER fee_refund_sends_3_debt;

-- ---------- 2) ----------
/* แก้เฉพาะข้อความที่เกี่ยวบนฉบับที่ใช้อยู่ ไม่ตรงกับที่คาดไว้ก็หยุด (0143) */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    (1, 'pay.refund_found(uuid)', $a$(x.fee_charge_id, x.amount, x.fee_refund_id, x.part_refund_id) IS DISTINCT FROM (s.fee_charge_id, s.amount, s.fee_refund_id, s.part_refund_id)$a$, $a$(x.fee_charge_id, x.amount, x.debt_id) IS DISTINCT FROM (s.fee_charge_id, s.amount, s.debt_id)$a$),
    (2, 'pay.not_refunded(uuid, uuid, text)', $a$(o.fee_refund_id, o.part_refund_id) IS DISTINCT FROM (s.fee_refund_id, s.part_refund_id)$a$, $a$o.debt_id <> s.debt_id$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
