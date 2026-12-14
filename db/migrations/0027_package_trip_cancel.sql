-- 0027 — แพ็กเกจรถ + ทริป: ยกเลิกการจองรถแล้ว ทริปของแพ็กเกจถูกยกเลิกตามไปด้วย
-- ทุกทางที่การจองรถถูกยกเลิก (ลูกค้ายกเลิก ลูกค้าย้ายร้านเพราะร้านจัดรถไม่ได้ ระบบหลังร้านยกเลิก ร้านเลือกยกเลิกตอนรถชนกัน)
-- เรียก tour.cancel_package_trip(การจองรถ, ใครยกเลิก, เหตุผล) ในธุรกรรมเดียวกัน: เฉพาะทริปของแพ็กเกจที่ยังยืนยันอยู่
-- (ทริปอื่นที่จองพร้อมรถแต่ไม่อยู่ในแพ็กเกจยังอยู่) · ไม่สนเวลายกเลิกฟรีของทริป เพราะลูกค้าไม่ได้ยกเลิกทริปเอง
-- และไม่มีการเก็บเงินทริปตอนจอง · ที่นั่งคืนให้รอบนั้น · ร้านหรือระบบยกเลิก = ลงกระดิ่งแจ้งเตือนลูกค้าในฟังก์ชันนี้เลย
-- (ระบบหลังร้านเรียกด้วยสิทธิ์ worker ซึ่งไม่ใช่พนักงานร้าน) · คืนรายการที่ยกเลิก ให้ API ส่งอีเมล
BEGIN;

CREATE OR REPLACE FUNCTION tour.cancel_package_trip(p_bike uuid, p_by text, p_reason text) RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r record;
BEGIN
  IF p_by NOT IN ('guest', 'shop', 'platform') THEN RAISE EXCEPTION 'bad_by' USING ERRCODE = '22023'; END IF;
  -- the caller must be allowed to cancel that bike booking (its traveller, its shop's staff, or a back-office job);
  -- session_user, not current_user: inside SECURITY DEFINER current_user is this function's owner
  IF session_user NOT IN ('chounngang_worker', 'chounngang_admin', 'postgres') AND NOT EXISTS (
       SELECT 1 FROM booking.bookings bb WHERE bb.id = p_bike
          AND (bb.customer_id = app.user_id() OR (bb.shop_id = app.shop_id() AND app.is_member()))) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  FOR r IN
    SELECT tb.id, tb.departure_id, tb.day, tb.units, tb.customer_id, tb.ref_no, t.title_th
      FROM tour.bookings tb
      JOIN tour.trips t ON t.id = tb.trip_id
      JOIN booking.bookings bb ON bb.id = tb.bike_booking_id
      JOIN tour.packages p ON p.id = bb.package_id
     WHERE bb.id = p_bike AND tb.trip_id = p.trip_id AND tb.status = 'confirmed'
       FOR UPDATE OF tb
  LOOP
    UPDATE tour.bookings SET status = 'cancelled', cancelled_at = now(), cancelled_by = p_by, cancel_reason = left(p_reason, 500)
     WHERE id = r.id;
    UPDATE tour.departure_days SET seats_sold = greatest(0, seats_sold - r.units) WHERE departure_id = r.departure_id AND day = r.day;
    IF p_by <> 'guest' THEN   -- the traveller did not do it: their bell says so
      INSERT INTO core.notifications (user_id, kind, title, body, link, created_by)
      VALUES (r.customer_id, 'booking', left('ทริป ' || r.title_th || ' ถูกยกเลิกพร้อมการจองรถ', 200),
              'ทริปนี้อยู่ในแพ็กเกจรถ + ทริป การจองรถถูกยกเลิก ทริปจึงถูกยกเลิกด้วย ไม่มีค่าใช้จ่าย', '#/tours/booking/' || r.ref_no, nullif(current_setting('app.user_id', true), '')::uuid);
    END IF;
    RETURN NEXT r.id;
  END LOOP;
END $$;
COMMENT ON FUNCTION tour.cancel_package_trip(uuid, text, text) IS 'ยกเลิกทริปของแพ็กเกจเมื่อการจองรถของมันถูกยกเลิก (0027) คืนที่นั่ง คืน id ของการจองทริปที่ยกเลิก';

REVOKE ALL ON FUNCTION tour.cancel_package_trip(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tour.cancel_package_trip(uuid, text, text) TO chounngang_app, chounngang_worker;
-- the shop's system (server/pms/engine.js, chounngang_worker) cancels bike bookings too: it emails the trip's people the same way
GRANT EXECUTE ON FUNCTION tour.queue_shop_mail(uuid, text, jsonb), tour.customer_language(uuid) TO chounngang_worker;
REVOKE EXECUTE ON FUNCTION tour.notify_customer(uuid, text, text) FROM chounngang_worker;   -- an earlier draft of 0027 granted it; the bell is above now

COMMIT;
