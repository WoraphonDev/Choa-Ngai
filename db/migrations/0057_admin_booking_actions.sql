-- 0057 หลังบ้าน › การจอง: ทีมงานจัดการการจองแทนลูกค้าหรือร้าน (docs/CONTENT-AUDIT.md A4, mockup B ใน output/design/daily-prices-admin-bookings)
--   ยกเลิกแทน (ใครขอ เหตุผล ค่ายกเลิกตามเงื่อนไขหรือยกเว้น แจ้งใครบ้าง) · ตั้งเป็นไม่มารับรถหลังเวลารับรถ (ใครแจ้ง เหตุผล)
--   บันทึกทีมงานของการจอง และการเปิดดูแชตระหว่างลูกค้ากับร้าน (ต้องใส่เหตุผล อ่านอย่างเดียว เก็บชื่อทีมงานและเหตุผลทุกครั้ง)
--   เงินไม่ขยับที่นี่: ถ้าต้องคืนเงินทำที่หน้า "คืนเงินและโอนให้ร้าน" ตามขั้นตอนการเงินเดิม (booking-money.js)
--   ทุกการเปลี่ยนแปลงลง booking.booking_events (actor_type = platform) และ sys.audit_log ในธุรกรรมเดียวกัน (server/admin/booking-actions.js)

-- ---------- บันทึกทีมงานของการจอง ----------
CREATE TABLE booking.staff_notes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  kind text NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'chat_view')),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 1000),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE booking.staff_notes IS 'บันทึกของทีมงานเกี่ยวกับการจองหนึ่งรายการ (0057) · ลูกค้าและร้านไม่เห็น · รวมการเปิดดูแชต (ใคร เมื่อไร เหตุผล)';
COMMENT ON COLUMN booking.staff_notes.booking_id IS 'การจองที่บันทึกถึง';
COMMENT ON COLUMN booking.staff_notes.kind IS 'ชนิด · ค่า: note (บันทึก), chat_view (เปิดดูแชตระหว่างลูกค้ากับร้าน body = เหตุผล)';
COMMENT ON COLUMN booking.staff_notes.body IS 'ข้อความ หรือเหตุผลที่เปิดดูแชต เช่น ร้องเรียน C-1042 ขอดูว่าร้านแจ้งค่าส่งไว้อย่างไร';
COMMENT ON COLUMN booking.staff_notes.archived_at IS 'เวลาที่เก็บออก (ไม่ลบจริง)';
COMMENT ON COLUMN booking.staff_notes.created_by IS 'ทีมงานที่บันทึก';
COMMENT ON COLUMN booking.staff_notes.created_at IS 'เวลาที่บันทึก';
COMMENT ON COLUMN booking.staff_notes.updated_by IS 'ผู้แก้ล่าสุด';
COMMENT ON COLUMN booking.staff_notes.updated_at IS 'เวลาที่แก้ล่าสุด';
COMMENT ON COLUMN booking.staff_notes.row_version IS 'เลขรุ่นของแถว กันการแก้ทับกัน';
CREATE INDEX staff_notes_by_booking ON booking.staff_notes (booking_id, created_at) WHERE archived_at IS NULL;
CREATE TRIGGER staff_notes_touch BEFORE UPDATE ON booking.staff_notes FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.staff_notes ENABLE ROW LEVEL SECURITY;   -- ไม่มี policy ให้ chounngang_app: ลูกค้าและร้านไม่เห็น
GRANT SELECT, INSERT ON booking.staff_notes TO chounngang_admin;

-- ---------- สิทธิ์ของหลังบ้านที่ต้องใช้ ----------
-- ยกเลิกและตั้งเป็นไม่มา: เฉพาะคอลัมน์สถานะและการยกเลิก ยอดเงินอื่นแก้ไม่ได้
GRANT UPDATE (status, cancelled_at, cancelled_by, cancel_reason, cancel_fee, no_show_at, updated_by, updated_at, row_version) ON booking.bookings TO chounngang_admin;
GRANT INSERT ON booking.booking_events TO chounngang_admin;
-- คืนรถเข้าสต็อกเมื่อทีมงานยกเลิกหรือตั้งเป็นไม่มา: ฟังก์ชันเดิม (0002) ให้เฉพาะลูกค้าหรือร้านของการจองนั้น
-- เพิ่ม role ของหลังบ้าน (session_user แบบเดียวกับ tour.cancel_package_trip ใน 0027) ที่เหลือเหมือนเดิมทุกอย่าง
CREATE OR REPLACE FUNCTION booking.release_inventory(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  b record; it record;
BEGIN
  SELECT id, shop_id, customer_id, pick_at, rental_days, status, (xmin = pg_current_xact_id()::xid) AS fresh
    INTO b FROM booking.bookings WHERE id = p_booking;
  IF b.id IS NULL OR NOT b.fresh OR b.status NOT IN ('cancelled', 'no_show')
     OR NOT (session_user = 'chounngang_admin' OR b.customer_id = app.user_id() OR (b.shop_id = app.shop_id() AND app.is_member())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  FOR it IN SELECT fleet_line_id, quantity FROM booking.booking_items WHERE booking_id = p_booking LOOP
    UPDATE shop.inventory_days d SET units_sold = greatest(0, d.units_sold - it.quantity)
     WHERE d.fleet_line_id = it.fleet_line_id
       AND d.day IN (SELECT booking.rental_dates(b.pick_at, b.rental_days));
  END LOOP;
END $$;
-- คืนรถเข้าสต็อก ยกเลิกทริปของแพ็กเกจ และกระดิ่งของร้าน (ฟังก์ชันเดิม ไม่ตรวจว่าผู้เรียกเป็นลูกค้าหรือร้าน)
GRANT EXECUTE ON FUNCTION booking.release_inventory(uuid) TO chounngang_admin;
GRANT EXECUTE ON FUNCTION tour.cancel_package_trip(uuid, text, text) TO chounngang_admin;
GRANT EXECUTE ON FUNCTION shop.notify_team(uuid, text, text, text, text, boolean) TO chounngang_admin;
-- เปิดดูแชต: อ่านอย่างเดียว
GRANT USAGE ON SCHEMA msg TO chounngang_admin;
GRANT SELECT ON msg.threads, msg.messages TO chounngang_admin;
