-- 0112 ชื่อที่ร้านเห็นก่อนลูกค้าจ่าย: ข้ามคำนำหน้า "นาย สมชาย ใจดีมาก" ร้านเห็น "สมชาย" ไม่ใช่ "นาย" (ผู้ตรวจรอบ 1)
--   เหมือน 0108 นอกนั้น · เหลือแต่คำนำหน้า (คำถัดไปเป็นนามสกุลที่รู้จัก) = แสดงคำนำหน้าเหมือนเดิม
--   คำนำหน้าภาษาอังกฤษที่มีคำตามหลังคำเดียว ("Mr. Smith") คำนั้นมักเป็นนามสกุล จึงยังแสดงแค่คำนำหน้าเหมือนเดิม
CREATE OR REPLACE FUNCTION msg.chat_name(p_shop uuid, p_customer uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH u AS (SELECT id, display_name, last_name FROM core.users
              WHERE id = p_customer AND (p_customer = app.user_id() OR (p_shop = app.shop_id() AND app.is_member()))),
  l AS (SELECT DISTINCT lower(btrim(x.n)) AS n FROM (
          SELECT last_name AS n FROM u
          UNION ALL SELECT g.last_name FROM booking.booking_guests g JOIN booking.bookings b ON b.id = g.booking_id
                     WHERE b.customer_id = p_customer AND b.shop_id = p_shop) x WHERE length(btrim(x.n)) >= 2),
  w AS (SELECT s.t, s.i, lower(s.t) ~ '^(mr|mrs|ms|miss|dr)\.?$' AS en, lower(s.t) ~ '^(นาย|นาง|นางสาว|น\.?ส|ด\.?ช|ด\.?ญ|คุณ)\.?$' AS th, s.t ~ '^[[:punct:]]+$' AS mark
          FROM u, regexp_split_to_table(btrim(u.display_name), '\s+') WITH ORDINALITY s(t, i) WHERE s.t <> ''),
  k AS (SELECT w.t, w.i, w.en OR w.th OR w.mark OR (bool_or(w.en) OVER () AND count(*) FILTER (WHERE NOT (w.en OR w.th OR w.mark)) OVER () = 1) AS last_resort FROM w)
  SELECT CASE WHEN msg.shop_open(p_shop, p_customer) THEN u.display_name ELSE (
    SELECT nullif(coalesce((SELECT left(k.t, length(k.t) - length(l.n)) FROM l WHERE length(k.t) > length(l.n) AND right(lower(k.t), length(l.n)) = l.n LIMIT 1), k.t), '')
      FROM k WHERE lower(k.t) NOT IN (SELECT n FROM l) ORDER BY k.last_resort, k.i LIMIT 1) END
  FROM u
$$;
COMMENT ON FUNCTION msg.chat_name(uuid, uuid) IS 'ชื่อลูกค้าที่ร้านเห็น (0096) · ชื่อเต็มเมื่อร้านยังเห็นช่องทางติดต่อได้ (msg.shop_open 0108) นอกนั้นเฉพาะชื่อแรก ข้ามคำนำหน้า (0112) · Null = ไม่มีชื่อที่บอกได้';
