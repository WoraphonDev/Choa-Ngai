-- เรียกจาก deploy/launch-pms.sh เท่านั้น (ตั้ง :undo :apply :free) · ซ้อมกับทำจริงรันคำสั่งชุดเดียวกัน ต่างกันที่ ROLLBACK หรือ COMMIT
-- ค่าเดิมทุกค่าเก็บในแถวเดียวของ sys.audit_log (action pms.launch_close, after = { connections, lines, bookings, outbox, blocked }) ใช้ตอนย้อน
\set QUIET on
\pset footer off
BEGIN;
SET LOCAL timezone = 'Asia/Bangkok';
SELECT pg_advisory_xact_lock(hashtextextended('launch-pms', 0)) \g /dev/null
LOCK TABLE pms.connections, shop.fleet_lines IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE changes (what text, name text, before text, after text) ON COMMIT DROP;
CREATE TEMP TABLE run (id uuid, saved jsonb) ON COMMIT DROP;
-- รถว่างของรุ่นที่จะเปลี่ยนมือ ตั้งแต่วันนี้ ก่อนแตะอะไร (เทียบอีกครั้งตอนจบ)
CREATE TEMP TABLE free_before ON COMMIT DROP AS SELECT fleet_line_id, day, units_total, units_sold, units_blocked, stop_sell FROM shop.inventory_days WHERE false;

\if :undo
INSERT INTO run SELECT a.entity_id::uuid, a.after FROM sys.audit_log a
 WHERE a.action = 'pms.launch_close' AND NOT EXISTS (SELECT 1 FROM sys.audit_log u WHERE u.action = 'pms.launch_close_undo' AND u.entity_id = a.entity_id)
 ORDER BY a.created_at DESC, a.id DESC LIMIT 1;

-- การเชื่อมต่อ: คืนเมื่อยังเป็นแบบที่คำสั่งนี้ตั้งไว้
CREATE TEMP TABLE old_conns ON COMMIT DROP AS
  SELECT x.*, c.shop_id, c.status = 'disconnected' AND c.archived_at IS NOT DISTINCT FROM x.set_archived_at AS ok
    FROM run, jsonb_to_recordset(run.saved->'connections') AS x(id uuid, status text, set_archived_at timestamptz) JOIN pms.connections c ON c.id = x.id;
UPDATE pms.connections c SET status = o.status, archived_at = NULL FROM old_conns o WHERE c.id = o.id AND o.ok;
INSERT INTO changes SELECT CASE WHEN o.ok THEN '1 การเชื่อมต่อ PMS' ELSE '1 ข้าม: การเชื่อมต่อถูกแก้หลังจากนั้น' END, s.name_th, 'ตัดแล้ว', CASE WHEN o.ok THEN 'เชื่อมต่อ' ELSE 'คงไว้' END
  FROM old_conns o JOIN shop.shops s ON s.id = o.shop_id;

-- รถ: คืนให้ PMS เมื่อร้านยังไม่ได้แก้จำนวนเอง (ซิงก์ครั้งแรกจะทับจำนวนที่ร้านแก้)
CREATE TEMP TABLE old_lines ON COMMIT DROP AS
  SELECT x.id, f.shop_id, f.bike_model_id, f.units, x.units AS had, f.source = 'manual' AND f.units = x.units AS ok
    FROM run, jsonb_to_recordset(run.saved->'lines') AS x(id uuid, units int) JOIN shop.fleet_lines f ON f.id = x.id;
UPDATE shop.fleet_lines f SET source = 'pms' FROM old_lines o WHERE f.id = o.id AND o.ok;
INSERT INTO changes SELECT CASE WHEN o.ok THEN '2 รถกลับไปใช้จำนวนจาก PMS' ELSE '2 ข้าม: ร้านแก้จำนวนรถหลังจากนั้น' END, s.name_th || ' · ' || m.name || ' ' || o.units || ' คัน', 'ร้านดูแลเอง', CASE WHEN o.ok THEN 'PMS' ELSE 'คงไว้' END
  FROM old_lines o JOIN shop.shops s ON s.id = o.shop_id JOIN catalog.bike_models m ON m.id = o.bike_model_id;

-- วันที่เปิดด้วย --free-blocked: ปิดกลับเท่าที่รถยังว่างพอ ไม่ให้วันใดขายเกิน
WITH b AS (SELECT x.* FROM run, jsonb_to_recordset(run.saved->'blocked') AS x(line uuid, day date, n int)),
  u AS (UPDATE shop.inventory_days d SET units_blocked = least(b.n, greatest(0, d.units_total - d.units_sold)) FROM b
         WHERE d.fleet_line_id = b.line AND d.day = b.day AND d.day >= current_date AND d.units_blocked = 0 RETURNING d.fleet_line_id, b.n, d.units_blocked)
INSERT INTO changes SELECT '3 วันที่ PMS เคยปิดไว้', s.name_th || ' · ' || m.name, 'เปิด', 'ปิดกลับ ' || sum(u.units_blocked) || ' จาก ' || sum(u.n) || ' คัน-วัน'
  FROM u JOIN shop.fleet_lines f ON f.id = u.fleet_line_id JOIN shop.shops s ON s.id = f.shop_id JOIN catalog.bike_models m ON m.id = f.bike_model_id GROUP BY s.name_th, m.name;

WITH u AS (UPDATE booking.bookings b SET pms_status = 'pending' FROM run, jsonb_array_elements_text(run.saved->'bookings') x WHERE b.id = x::uuid AND b.pms_status = 'not_required' AND b.status IN ('confirmed', 'picked_up') RETURNING b.ref_no)
INSERT INTO changes SELECT '4 การจองที่รอส่งเข้า PMS', ref_no, 'ไม่ต้องส่ง', 'รอส่ง' FROM u;
WITH u AS (UPDATE sys.outbox o SET attempts = x.attempts, last_error = x.last_error, next_attempt_at = now() FROM run, jsonb_to_recordset(run.saved->'outbox') AS x(id bigint, attempts int, last_error text)
            WHERE o.id = x.id AND o.published_at IS NULL AND o.last_error = 'PMS links closed (deploy/launch-pms.sh)' RETURNING o.id)
INSERT INTO changes SELECT '5 งานที่ค้างส่งไป PMS', count(*) || ' งาน', 'เลิกส่ง', 'รอส่ง' FROM u HAVING count(*) > 0;
INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
  SELECT 'pms.launch_close_undo', 'launch', id::text, 'risky', jsonb_build_object('changes', (SELECT count(*) FROM changes)), 'ย้อนการตัดการเชื่อมต่อ PMS ก่อนเปิดใช้จริง', 'deploy:launch-pms' FROM run;

\else
CREATE TEMP TABLE old_conns ON COMMIT DROP AS SELECT id, shop_id, status, kind FROM pms.connections WHERE archived_at IS NULL OR status <> 'disconnected';
CREATE TEMP TABLE old_lines ON COMMIT DROP AS SELECT id, shop_id, bike_model_id, units FROM shop.fleet_lines WHERE source = 'pms';
INSERT INTO free_before SELECT d.fleet_line_id, d.day, d.units_total, d.units_sold, d.units_blocked, d.stop_sell FROM shop.inventory_days d WHERE d.fleet_line_id IN (SELECT id FROM old_lines) AND d.day >= current_date;
CREATE TEMP TABLE old_bookings ON COMMIT DROP AS SELECT id, ref_no FROM booking.bookings WHERE pms_status = 'pending';
CREATE TEMP TABLE old_outbox ON COMMIT DROP AS SELECT id, attempts, last_error FROM sys.outbox WHERE event_type LIKE 'pms.%' AND published_at IS NULL AND attempts < 8;   -- 8: เลิกส่งแล้ว (server/outbox.js MAX_ATTEMPTS)

INSERT INTO changes SELECT '1 การเชื่อมต่อ PMS', s.name_th || CASE c.kind WHEN 'mock' THEN ' (PMS จำลอง)' ELSE '' END, 'เชื่อมต่อ', 'ตัด (เก็บกุญแจไว้)' FROM old_conns c JOIN shop.shops s ON s.id = c.shop_id;
INSERT INTO changes SELECT '2 รถที่เปลี่ยนมือ', s.name_th || ' · ' || m.name || ' ' || o.units || ' คัน', 'จำนวนจาก PMS', 'ร้านดูแลเอง'
  FROM old_lines o JOIN shop.shops s ON s.id = o.shop_id JOIN catalog.bike_models m ON m.id = o.bike_model_id;
INSERT INTO changes SELECT '3 วันที่ PMS ปิดไว้', s.name_th || ' · ' || m.name || ' ถึง ' || max(d.day), sum(d.units_blocked) || ' คัน-วัน', CASE WHEN :'free' = 'on' THEN 'เปิดให้จองได้' ELSE 'ยังปิดอยู่' END
  FROM free_before d JOIN old_lines o ON o.id = d.fleet_line_id JOIN shop.shops s ON s.id = o.shop_id JOIN catalog.bike_models m ON m.id = o.bike_model_id WHERE d.units_blocked > 0 GROUP BY s.name_th, m.name;
INSERT INTO changes SELECT '4 การจองที่รอส่งเข้า PMS', ref_no, 'รอส่ง', 'ไม่ต้องส่ง' FROM old_bookings;
INSERT INTO changes SELECT '5 งานที่ค้างส่งไป PMS', count(*) || ' งาน', 'รอส่ง', 'เลิกส่ง' FROM old_outbox HAVING count(*) > 0;

UPDATE pms.connections SET status = 'disconnected', archived_at = now() WHERE id IN (SELECT id FROM old_conns);
UPDATE shop.fleet_lines SET source = 'manual' WHERE id IN (SELECT id FROM old_lines);
UPDATE booking.bookings SET pms_status = 'not_required' WHERE id IN (SELECT id FROM old_bookings);
UPDATE sys.outbox SET attempts = 8, last_error = 'PMS links closed (deploy/launch-pms.sh)' WHERE id IN (SELECT id FROM old_outbox);
UPDATE shop.inventory_days d SET units_blocked = 0 FROM free_before b WHERE :'free' = 'on' AND d.fleet_line_id = b.fleet_line_id AND d.day = b.day AND b.units_blocked > 0;

-- รถว่างต้องเท่าเดิมทุกวัน (เว้นวันที่ปิดไว้ เมื่อสั่ง --free-blocked) ไม่อย่างนั้นยกเลิกทั้งหมด
SELECT count(*) AS moved FROM free_before b LEFT JOIN shop.inventory_days d ON d.fleet_line_id = b.fleet_line_id AND d.day = b.day
 WHERE (d.units_total, d.units_sold, d.stop_sell) IS DISTINCT FROM (b.units_total, b.units_sold, b.stop_sell) OR d.units_blocked IS DISTINCT FROM CASE WHEN :'free' = 'on' THEN 0 ELSE b.units_blocked END \gset
SELECT :moved > 0 AS bad \gset
\if :bad
  \warn รถว่างเปลี่ยนโดยไม่ได้สั่ง ยกเลิกทั้งหมด
  DO $$ BEGIN RAISE EXCEPTION 'availability changed'; END $$;
\endif

INSERT INTO run SELECT uuidv7(), jsonb_build_object(
    'connections', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'set_archived_at', c.archived_at)), '[]') FROM old_conns o JOIN pms.connections c ON c.id = o.id),
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'units', units)), '[]') FROM old_lines),
    'bookings', (SELECT coalesce(jsonb_agg(id), '[]') FROM old_bookings),
    'outbox', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'attempts', attempts, 'last_error', last_error)), '[]') FROM old_outbox),
    'blocked', (SELECT coalesce(jsonb_agg(jsonb_build_object('line', fleet_line_id, 'day', day, 'n', units_blocked)), '[]') FROM free_before WHERE units_blocked > 0 AND :'free' = 'on'))
  WHERE EXISTS (SELECT 1 FROM old_conns) OR EXISTS (SELECT 1 FROM old_lines) OR EXISTS (SELECT 1 FROM old_bookings) OR EXISTS (SELECT 1 FROM old_outbox);
INSERT INTO sys.audit_log (action, entity_type, entity_id, risk, after, reason, program_name)
  SELECT 'pms.launch_close', 'launch', id::text, 'risky', saved, 'ก่อนเปิดใช้จริง: ตัดการเชื่อมต่อ PMS ทุกร้าน', 'deploy:launch-pms' FROM run;
-- และในประวัติของแต่ละร้าน แบบเดียวกับที่ร้านกดเลิกเชื่อมต่อเอง
INSERT INTO sys.audit_log (shop_id, action, entity_type, entity_id, risk, before, reason, program_name)
  SELECT shop_id, 'pms.disconnect', 'pms.connections', id::text, 'normal', jsonb_build_object('kind', kind), 'ก่อนเปิดใช้จริง: ยังไม่เปิดให้ร้านเชื่อม PMS', 'deploy:launch-pms' FROM old_conns;
\endif

SELECT substr(what, 3) AS "เรื่อง", name AS "ชื่อ", before AS "ตอนนี้", after AS "จะเป็น" FROM changes ORDER BY what, name;
SELECT count(*) AS n FROM changes \gset
\if :apply
COMMIT;
\echo ทำจริงแล้ว: :n รายการ
\else
ROLLBACK;
\echo ซ้อม: :n รายการ ยังไม่ได้บันทึกอะไร (ใส่ --apply เพื่อทำจริง)
\endif
