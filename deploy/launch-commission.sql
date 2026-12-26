-- เรียกจาก deploy/launch-commission.sh เท่านั้น (ตั้ง :undo และ :apply) · ซ้อมกับทำจริงรันคำสั่งชุดเดียวกัน ต่างกันที่ ROLLBACK หรือ COMMIT
-- ค่าเดิมทุกค่าเก็บในแถวเดียวของ sys.audit_log (action shop.commission_launch, after = { shops, deals, settings }) ใช้ตอนย้อน
\set QUIET on
\pset footer off
BEGIN;
SET LOCAL timezone = 'Asia/Bangkok';
SELECT pg_advisory_xact_lock(hashtextextended('launch-commission', 0)) \g /dev/null
-- ไม่ให้หลังบ้านหรือร้านแก้อัตราระหว่างทำ (การจองใหม่ยังทำได้ ได้อัตราก่อนหรือหลังคำสั่งนี้อย่างใดอย่างหนึ่ง)
LOCK TABLE shop.shops, shop.commission_deals, ads.shop_promotions, sys.settings IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE changes (what text, name text, before text, after text) ON COMMIT DROP;
CREATE TEMP TABLE run (id uuid, saved jsonb) ON COMMIT DROP;

\if :undo
-- ครั้งล่าสุดที่ทำจริงและยังไม่ได้ย้อน
INSERT INTO run SELECT a.entity_id::uuid, a.after FROM sys.audit_log a
 WHERE a.action = 'shop.commission_launch'
   AND NOT EXISTS (SELECT 1 FROM sys.audit_log u WHERE u.action = 'shop.commission_launch_undo' AND u.entity_id = a.entity_id)
 ORDER BY a.created_at DESC, a.id DESC LIMIT 1;

-- ร้าน: คืนเฉพาะค่าที่ยังเป็นค่าที่คำสั่งนี้ตั้งไว้
CREATE TEMP TABLE old_shops ON COMMIT DROP AS
  SELECT x.* FROM run, jsonb_to_recordset(run.saved->'shops') AS x(id uuid, rate numeric, preferred boolean, promo_on boolean, promo_since timestamptz);
INSERT INTO changes SELECT 'ข้าม: มีคนแก้อัตราหลังจากนั้น', s.name_th, s.commission_rate * 100 || '%', 'คงไว้'
  FROM old_shops o JOIN shop.shops s ON s.id = o.id WHERE s.commission_rate <> 0;
INSERT INTO changes SELECT 'ข้าม: ร้านเข้าโปรแกรมใหม่หลังจากนั้น', s.name_th, 'ร้านแนะนำ', 'คงไว้'
  FROM old_shops o JOIN shop.shops s ON s.id = o.id WHERE s.is_preferred AND NOT o.preferred;
WITH u AS (UPDATE shop.shops s SET commission_rate = o.rate FROM old_shops o WHERE s.id = o.id AND s.commission_rate = 0 AND o.rate <> 0 RETURNING s.id, s.name_th, o.rate),
  log AS (INSERT INTO sys.audit_log (shop_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
    SELECT id, 'shop.commission', 'shop.shops', id::text, 'risky', jsonb_build_object('rate', 0), jsonb_build_object('rate', rate * 100), 'ย้อนการปรับค่าคอม 0% ของวันเปิดใช้จริง', 'deploy:launch-commission' FROM u)
INSERT INTO changes SELECT 'อัตราของร้าน', name_th, '0%', trim_scale(rate * 100) || '%' FROM u;
WITH u AS (UPDATE shop.shops s SET is_preferred = true FROM old_shops o WHERE s.id = o.id AND o.preferred AND NOT s.is_preferred RETURNING s.name_th)
INSERT INTO changes SELECT 'โปรแกรมร้านแนะนำเดิม', name_th, 'ออก', 'กลับเข้า' FROM u;
UPDATE ads.shop_promotions p SET preferred_enabled = true, preferred_since = o.promo_since FROM old_shops o WHERE p.shop_id = o.id AND o.promo_on AND NOT p.preferred_enabled;

-- โปร: คืนเมื่อยังเป็นค่าที่คำสั่งนี้ตั้งไว้ และไม่ทับโปรที่ตั้งใหม่หลังจากนั้น
CREATE TEMP TABLE old_deals ON COMMIT DROP AS
  SELECT d.id, d.shop_id, d.rate, x.ends_on, (d.ends_on = x.set_ends_on AND d.archived_at IS NOT DISTINCT FROM x.set_archived_at)
         AND NOT EXISTS (SELECT 1 FROM shop.commission_deals n WHERE n.shop_id = d.shop_id AND n.id <> d.id AND n.archived_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(run.saved->'deals') m WHERE (m->>'id')::uuid = n.id)
           AND daterange(n.starts_on, n.ends_on, '[]') && daterange(d.starts_on, x.ends_on, '[]')) AS ok
    FROM run, jsonb_to_recordset(run.saved->'deals') AS x(id uuid, ends_on date, set_ends_on date, set_archived_at timestamptz) JOIN shop.commission_deals d ON d.id = x.id;
UPDATE shop.commission_deals d SET ends_on = o.ends_on, archived_at = NULL FROM old_deals o WHERE d.id = o.id AND o.ok;
INSERT INTO changes SELECT CASE WHEN o.ok THEN 'โปรค่าคอม' ELSE 'ข้าม: โปรถูกแก้หรือมีโปรใหม่ทับ' END, s.name_th || ' ' || trim_scale(o.rate * 100) || '%', 'จบแล้ว',
    CASE WHEN o.ok THEN 'ถึง ' || o.ends_on ELSE 'คงไว้' END FROM old_deals o JOIN shop.shops s ON s.id = o.shop_id;

CREATE TEMP TABLE old_settings ON COMMIT DROP AS SELECT x.key, x.value FROM run, jsonb_each(run.saved->'settings') AS x(key, value);
INSERT INTO changes SELECT CASE WHEN s.value = '0' THEN 'ค่ากลาง' ELSE 'ข้าม: มีคนแก้ค่ากลางหลังจากนั้น' END, s.key, s.value::text, CASE WHEN s.value = '0' THEN o.value::text ELSE 'คงไว้' END
  FROM old_settings o JOIN sys.settings s USING (key);
UPDATE sys.settings s SET value = o.value FROM old_settings o WHERE s.key = o.key AND s.value = '0';
INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
  SELECT 'shop.commission_launch_undo', 'launch', id::text, 'risky', jsonb_build_object('changes', (SELECT count(*) FROM changes)), 'ย้อนการปรับค่าคอม 0% ของวันเปิดใช้จริง', 'deploy:launch-commission' FROM run;

\else
-- เคยทำจริงแล้วและยังไม่ได้ย้อน: หยุด ไม่อย่างนั้นอัตราที่ทีมงานตั้งให้ร้านหลังวันเปิดจะกลายเป็น 0% อีกครั้ง
DO $$ DECLARE d timestamptz; BEGIN
  SELECT a.created_at INTO d FROM sys.audit_log a WHERE a.action = 'shop.commission_launch'
     AND NOT EXISTS (SELECT 1 FROM sys.audit_log u WHERE u.action = 'shop.commission_launch_undo' AND u.entity_id = a.entity_id) ORDER BY a.created_at DESC LIMIT 1;
  IF d IS NOT NULL THEN
    RAISE EXCEPTION 'หยุด: ทำจริงไปแล้วเมื่อ % ไม่ได้เปลี่ยนอะไร · สั่งอีกครั้งจะทับอัตราที่ทีมงานตั้งหลังจากนั้น · ถ้าต้องทำใหม่ ย้อนก่อนด้วย --undo --apply', to_char(d, 'YYYY-MM-DD HH24:MI');
  END IF;
END $$;
-- ค่าเดิมของทุกอย่างที่จะเปลี่ยน ก่อนแตะอะไร
CREATE TEMP TABLE old_shops ON COMMIT DROP AS
  SELECT s.id, s.name_th, s.commission_rate AS rate, s.is_preferred AS preferred, coalesce(p.preferred_enabled, false) AS promo_on, p.preferred_since AS promo_since
    FROM shop.shops s LEFT JOIN ads.shop_promotions p ON p.shop_id = s.id WHERE s.commission_rate <> 0 OR s.is_preferred OR p.preferred_enabled;
CREATE TEMP TABLE old_deals ON COMMIT DROP AS
  SELECT d.id, d.shop_id, d.rate, d.starts_on, d.ends_on, current_date AS today FROM shop.commission_deals d WHERE d.archived_at IS NULL AND d.ends_on >= current_date;
CREATE TEMP TABLE old_settings ON COMMIT DROP AS
  SELECT key, value FROM sys.settings WHERE key IN ('commission.rate', 'commission.preferred_rate') AND value <> '0';

INSERT INTO changes SELECT 'อัตราของร้าน', name_th, trim_scale(rate * 100) || '%', '0%' FROM old_shops WHERE rate <> 0;
INSERT INTO changes SELECT 'โปรแกรมร้านแนะนำเดิม', name_th, 'อยู่', 'ออก' FROM old_shops WHERE preferred OR promo_on;
INSERT INTO changes SELECT 'โปรค่าคอม', s.name_th || ' ' || trim_scale(d.rate * 100) || '%', d.starts_on || ' ถึง ' || d.ends_on, CASE WHEN d.starts_on < d.today THEN 'จบเมื่อวาน' ELSE 'ยกเลิก' END
  FROM old_deals d JOIN shop.shops s ON s.id = d.shop_id;
INSERT INTO changes SELECT 'ค่ากลาง', key, value::text, '0' FROM old_settings;

UPDATE shop.shops SET commission_rate = 0, is_preferred = false WHERE id IN (SELECT id FROM old_shops);
UPDATE ads.shop_promotions SET preferred_enabled = false, preferred_since = NULL WHERE preferred_enabled;
-- เหมือนปุ่มยกเลิกโปรในหลังบ้าน (server/admin/shop-page.js): เริ่มไปแล้ว = จบเมื่อวาน · ยังไม่เริ่มหรือเริ่มวันนี้ = ยกเลิก
UPDATE shop.commission_deals d SET ends_on = CASE WHEN o.starts_on < o.today THEN o.today - 1 ELSE d.ends_on END,
    archived_at = CASE WHEN o.starts_on < o.today THEN NULL ELSE now() END FROM old_deals o WHERE d.id = o.id;
UPDATE sys.settings SET value = '0' WHERE key IN (SELECT key FROM old_settings);

INSERT INTO run SELECT uuidv7(), jsonb_build_object(
    'shops', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'rate', rate, 'preferred', preferred, 'promo_on', promo_on, 'promo_since', promo_since)), '[]') FROM old_shops),
    'deals', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'ends_on', o.ends_on, 'set_ends_on', d.ends_on, 'set_archived_at', d.archived_at)), '[]') FROM old_deals o JOIN shop.commission_deals d ON d.id = o.id),
    'settings', (SELECT coalesce(jsonb_object_agg(key, value), '{}') FROM old_settings))
  WHERE EXISTS (SELECT 1 FROM changes);
INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
  SELECT 'shop.commission_launch', 'launch', id::text, 'risky', saved, 'วันเปิดใช้จริง: ค่าคอม 0% ทุกร้าน', 'deploy:launch-commission' FROM run;
-- และในประวัติของแต่ละร้าน แบบเดียวกับที่ทีมงานเปลี่ยนเอง
INSERT INTO sys.audit_log (shop_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
  SELECT id, 'shop.commission', 'shop.shops', id::text, 'risky', jsonb_build_object('rate', trim_scale(rate * 100)), jsonb_build_object('rate', 0), 'วันเปิดใช้จริง: ค่าคอม 0% ทุกร้าน', 'deploy:launch-commission'
    FROM old_shops WHERE rate <> 0;
\endif

SELECT what AS "เรื่อง", name AS "ชื่อ", before AS "ตอนนี้", after AS "จะเป็น" FROM changes ORDER BY 1, 2;
SELECT count(*) AS n FROM changes \gset
\if :apply
COMMIT;
\echo ทำจริงแล้ว: :n รายการ
\else
ROLLBACK;
\echo ซ้อม: :n รายการ ยังไม่ได้บันทึกอะไร (ใส่ --apply เพื่อทำจริง)
\endif
