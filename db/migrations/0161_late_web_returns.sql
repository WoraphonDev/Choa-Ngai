-- 0161 การจองผ่านเว็บที่คืนช้าใช้กติกาเดียวกับเช่าหน้าร้าน (KickRent สเปกข้อ 3.16)
--   ร้านยังไม่กดรับคืน = รถยังไม่กลับ: เลยเวลาคืนแล้วกันวันนี้และพรุ่งนี้ตามเวลาไทย เลื่อนไปทุกวันจนกว่าจะกดรับคืน วันที่ไกลกว่านั้นยังขายได้
--   ใช้ตัวคำนวณเดียวกับ 0160 (shop.late_units) คิดสดทุกครั้ง ปฏิทินที่การจองตัดไว้ (units_sold) ไม่เปลี่ยน

BEGIN;

/* การจองที่รถออกอยู่มีไม่กี่แถวต่อร้าน แม้ร้านมีประวัติหลายพันการจอง · หน้าค้นหาถามเรื่องนี้ทุกครั้ง */
CREATE INDEX bookings_out_idx ON booking.bookings (shop_id, return_at) WHERE status = 'picked_up' AND rental_id IS NULL;

/* การเช่านับที่การจองแรก (rental_id IS NULL): return_at ของแถวนั้นคือวันคืนล่าสุดรวมที่ต่อแล้ว · วันที่การเช่ากันไว้เองอยู่แล้ว (รวมส่วนที่รอจ่าย) ไม่นับซ้ำ */
CREATE OR REPLACE FUNCTION shop.late_units(p_line uuid, p_day date) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_day - (now() AT TIME ZONE 'Asia/Bangkok')::date IN (0, 1) THEN
    coalesce((SELECT sum(shop.walk_in_open(w.id)) FROM shop.walk_ins w WHERE w.fleet_line_id = p_line AND w.status = 'out' AND w.return_at <= now()), 0)::int
    + coalesce((SELECT sum(i.quantity) FROM shop.fleet_lines f
                  JOIN booking.bookings b ON b.shop_id = f.shop_id AND b.status = 'picked_up' AND b.rental_id IS NULL AND b.return_at <= now()
                  JOIN booking.booking_items i ON i.booking_id = b.id AND i.fleet_line_id = f.id
                 WHERE f.id = p_line AND NOT EXISTS (SELECT 1 FROM booking.rental_held(b.id) h WHERE h = p_day)), 0)::int
  ELSE 0 END
$$;
COMMENT ON FUNCTION shop.late_units(uuid, date) IS 'รถรุ่นนี้ที่เลยเวลาคืนและยังไม่ได้กดรับคืน ทั้งเช่าหน้าร้านและการจองผ่านเว็บ กันไว้วันนี้และพรุ่งนี้ตามเวลาไทย คิดสดทุกครั้ง (0160, 0161)';

/* บอกร้านก่อนกดรับคืน: รวมวันนี้และพรุ่งนี้ที่กันไว้เพราะคืนช้า ซึ่งว่างทันทีที่กด */
DO $do$
DECLARE
  d text := pg_get_functiondef('booking.opens_on_return(uuid)'::regprocedure); n text;
BEGIN
  n := replace(d, 'SELECT booking.days_left(p_booking) UNION', 'SELECT booking.days_left(p_booking) UNION SELECT t.day + x.n FROM (SELECT (now() AT TIME ZONE ''Asia/Bangkok'')::date AS day) t, generate_series(0, 1) x (n)
        WHERE b.return_at <= now() AND NOT EXISTS (SELECT 1 FROM booking.rental_held(b.id) h WHERE h = t.day + x.n) UNION');
  IF n = d THEN RAISE EXCEPTION 'booking.opens_on_return is not as expected'; END IF;
  EXECUTE n;
END $do$;

-- ค่าคืนช้าคิดตามจำนวนวันที่ช้าจริง (src/data/rules.js lateCharge) ค่าที่เก็บเหมือนเดิม เปลี่ยนแค่คำอธิบาย
COMMENT ON COLUMN shop.shop_rules.late_fee_per_hour IS 'ค่าคืนช้าต่อชั่วโมงหลังหมดเวลาผ่อนผัน (สตางค์) · Null = คิดค่าเช่าตามจำนวนวันที่ช้า นับทุก 24 ชม.';
COMMENT ON COLUMN shop.shop_rules.late_full_day_hours IS 'เศษของวันเกินกี่ชั่วโมงคิดเป็น 1 วันตามราคารถ · ทุก 24 ชม. ที่ช้าคิด 1 วัน (ใช้เมื่อมีค่าต่อชั่วโมง) · Null = คิดรายชั่วโมงตลอด';

COMMIT;
