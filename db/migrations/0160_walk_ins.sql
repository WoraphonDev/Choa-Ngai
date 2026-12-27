-- 0160 เช่าหน้าร้าน (KickRent สเปกข้อ 3.16)
--   ร้านจดรถที่ปล่อยหน้าร้าน เว็บจึงไม่ขายคันเดียวกันซ้ำ: จดไว้ (booked) → ส่งรถแล้ว (out) → รับคืนแล้ว (returned) · ยกเลิกได้จนกว่าจะส่งรถ
--   1) shop.walk_ins รายการ · ไม่เก็บชื่อหรือเบอร์ลูกค้า ไม่เก็บค่าเช่า · เขียนผ่านฟังก์ชันในไฟล์นี้เท่านั้น
--   2) shop.inventory_days.units_walkin รถหน้าร้านของแต่ละวัน แยกจาก units_blocked ที่การซิงก์ PMS เขียนทับ
--      คิดใหม่จากรายการทุกครั้ง (shop.walk_in_sync) ไม่บวกลบสะสม จึงไม่เพี้ยนและไม่ติดลบ
--   3) shop.units_free ที่เดียวที่ตอบว่าวันนั้นว่างกี่คัน · คันที่เลยเวลาคืนแต่ร้านยังไม่กดรับคืน กันวันนี้และพรุ่งนี้ตามเวลาไทย
--      คิดสดทุกครั้งที่ถาม ไม่ได้เก็บไว้ จึงถูกแม้งานตั้งเวลาไม่ได้รันหรือรันซ้ำ
--   4) ส่งรถและรับคืนใช้ตารางเดียวกับการจองผ่านเว็บ (booking.booking_handovers, handover_bikes, handover_photos) รถคันหนึ่งจึงออกได้ครั้งละรายการเดียวทั้งสองทาง
--      รับคืนทีละคันได้: ยอดของแต่ละครั้งอยู่ที่ shop.walk_in_returns

BEGIN;

ALTER TABLE shop.inventory_days ADD COLUMN units_walkin integer NOT NULL DEFAULT 0, ADD CONSTRAINT inventory_days_units_walkin_check CHECK (units_walkin >= 0);
COMMENT ON COLUMN shop.inventory_days.units_walkin IS 'เช่าหน้าร้าน (0160) · คิดจาก shop.walk_ins ด้วย shop.walk_in_sync เท่านั้น · Default: 0';
COMMENT ON COLUMN shop.inventory_days.units_blocked IS 'ไม่ว่างจาก PMS · การซิงก์เขียนทับทั้งช่อง รถหน้าร้านจึงอยู่ที่ units_walkin (0160) · Default: 0';

-- ---------- 1) รายการ ----------
CREATE TABLE shop.walk_ins (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  fleet_line_id uuid NOT NULL REFERENCES shop.fleet_lines (id) ON DELETE RESTRICT,
  quantity smallint NOT NULL,
  from_day date NOT NULL,
  to_day date NOT NULL,
  status text NOT NULL DEFAULT 'booked',
  note text,
  out_at timestamptz,
  return_at timestamptz,
  returned_at timestamptz,
  cancelled_at timestamptz,
  reminded_on date,
  request_key uuid,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT walk_ins_quantity_check CHECK (quantity BETWEEN 1 AND 50),
  CONSTRAINT walk_ins_status_check CHECK (status IN ('booked', 'out', 'returned', 'cancelled')),
  CONSTRAINT walk_ins_note_check CHECK (length(btrim(note)) BETWEEN 1 AND 200),
  CONSTRAINT walk_ins_days_check CHECK (to_day > from_day),
  CONSTRAINT walk_ins_out_check CHECK ((status IN ('out', 'returned')) = (out_at IS NOT NULL) AND (out_at IS NULL) = (return_at IS NULL)),
  CONSTRAINT walk_ins_returned_check CHECK ((status = 'returned') = (returned_at IS NOT NULL)),
  CONSTRAINT walk_ins_cancelled_check CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
COMMENT ON TABLE shop.walk_ins IS 'เช่าหน้าร้าน (0160): ร้านจดรถที่ปล่อยหน้าร้านเพื่อไม่ให้เว็บขายซ้ำ · ไม่เก็บชื่อหรือเบอร์ลูกค้าและค่าเช่า · ไม่นับในรายได้ ใบแจ้งหนี้ รีวิว ป้ายร้าน และค่าตอบแทน';
COMMENT ON COLUMN shop.walk_ins.fleet_line_id IS 'รุ่นรถของร้าน';
COMMENT ON COLUMN shop.walk_ins.quantity IS 'จำนวนคัน';
COMMENT ON COLUMN shop.walk_ins.from_day IS 'วันรับ (วันไทย)';
COMMENT ON COLUMN shop.walk_ins.to_day IS 'วันคืน (วันไทย) · วันคืนไม่ได้กันรถไว้ เหมือนการจองผ่านเว็บ';
COMMENT ON COLUMN shop.walk_ins.status IS 'booked = จดไว้ ยังไม่ส่งรถ · out = ส่งรถแล้ว · returned = รับคืนครบทุกคัน · cancelled = ยกเลิกก่อนส่งรถ · Default: booked';
COMMENT ON COLUMN shop.walk_ins.note IS 'บันทึกย่อของร้าน เช่น ลูกค้าโทรมา (ไม่บังคับ) · หน้าจอบอกว่าไม่ต้องใส่ชื่อหรือเบอร์ลูกค้า';
COMMENT ON COLUMN shop.walk_ins.out_at IS 'ส่งรถเมื่อ';
COMMENT ON COLUMN shop.walk_ins.return_at IS 'กำหนดคืน: วันคืน เวลาเดียวกับตอนส่งรถ · Null = ยังไม่ส่งรถ';
COMMENT ON COLUMN shop.walk_ins.returned_at IS 'รับคืนครบเมื่อ';
COMMENT ON COLUMN shop.walk_ins.cancelled_at IS 'ยกเลิกเมื่อ';
COMMENT ON COLUMN shop.walk_ins.reminded_on IS 'วันที่เตือนร้านล่าสุด (วันไทย) · เตือนไม่เกินวันละครั้ง (server/lib/walk-ins.js)';
COMMENT ON COLUMN shop.walk_ins.request_key IS 'รหัสที่หน้าจอสร้างต่อการกดบันทึก 1 ครั้ง · ส่งซ้ำเพราะเน็ตหลุดได้รายการเดิม ไม่จดซ้ำ';
CREATE UNIQUE INDEX walk_ins_request_key ON shop.walk_ins (shop_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX walk_ins_shop_idx ON shop.walk_ins (shop_id, from_day DESC);
CREATE INDEX walk_ins_fleet_line_id_idx ON shop.walk_ins (fleet_line_id);
CREATE INDEX walk_ins_open_idx ON shop.walk_ins (fleet_line_id, status) WHERE status IN ('booked', 'out');
-- ไม่รวม reminded_on: การเตือนต้องไม่ทำให้หน้าที่ร้านเปิดค้างไว้บันทึกไม่ได้ (row_version)
CREATE TRIGGER walk_ins_touch BEFORE UPDATE OF quantity, from_day, to_day, status, note, return_at, archived_at ON shop.walk_ins FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE shop.walk_ins ENABLE ROW LEVEL SECURITY;
CREATE POLICY walk_ins_shop_member ON shop.walk_ins FOR SELECT TO chounngang_app USING (shop_id = app.shop_id() AND app.is_member());
GRANT SELECT ON shop.walk_ins TO chounngang_app, chounngang_worker, chounngang_admin;
GRANT UPDATE (reminded_on) ON shop.walk_ins TO chounngang_worker;

CREATE TABLE shop.walk_in_returns (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  walk_in_id uuid NOT NULL REFERENCES shop.walk_ins (id) ON DELETE RESTRICT,
  slots smallint[] NOT NULL,
  fuel_charge bigint NOT NULL DEFAULT 0,
  late_charge bigint NOT NULL DEFAULT 0,
  damage_charge bigint NOT NULL DEFAULT 0,
  deposit_returned bigint NOT NULL DEFAULT 0,
  note text,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT walk_in_returns_slots_check CHECK (cardinality(slots) BETWEEN 1 AND 50),
  CONSTRAINT walk_in_returns_fuel_charge_check CHECK (fuel_charge BETWEEN 0 AND 100000000),
  CONSTRAINT walk_in_returns_late_charge_check CHECK (late_charge BETWEEN 0 AND 100000000),
  CONSTRAINT walk_in_returns_damage_charge_check CHECK (damage_charge BETWEEN 0 AND 100000000),
  CONSTRAINT walk_in_returns_deposit_returned_check CHECK (deposit_returned BETWEEN 0 AND 100000000),
  CONSTRAINT walk_in_returns_note_check CHECK (length(btrim(note)) BETWEEN 1 AND 500)
);
COMMENT ON TABLE shop.walk_in_returns IS 'การรับคืนแต่ละครั้งของเช่าหน้าร้าน (0160) · รับคืนทีละคันได้ · เขียนครั้งเดียวไม่แก้ · ยอดรวมทั้งรายการอยู่ที่ booking.booking_handovers เมื่อคืนครบ';
COMMENT ON COLUMN shop.walk_in_returns.slots IS 'คันที่คืนครั้งนี้ (handover_bikes.slot)';
COMMENT ON COLUMN shop.walk_in_returns.fuel_charge IS 'ค่าน้ำมันที่ขาด (สตางค์)';
COMMENT ON COLUMN shop.walk_in_returns.late_charge IS 'ค่าคืนช้า (สตางค์)';
COMMENT ON COLUMN shop.walk_in_returns.damage_charge IS 'ค่าเสียหาย (สตางค์)';
COMMENT ON COLUMN shop.walk_in_returns.deposit_returned IS 'มัดจำที่คืนครั้งนี้ (สตางค์) · รวมทุกครั้งไม่เกินมัดจำที่เก็บ';
COMMENT ON COLUMN shop.walk_in_returns.note IS 'บันทึกของร้าน';
CREATE INDEX walk_in_returns_walk_in_id_idx ON shop.walk_in_returns (walk_in_id);
CREATE INDEX walk_in_returns_shop_id_idx ON shop.walk_in_returns (shop_id);
ALTER TABLE shop.walk_in_returns ENABLE ROW LEVEL SECURITY;
CREATE POLICY walk_in_returns_shop_member ON shop.walk_in_returns FOR SELECT TO chounngang_app USING (shop_id = app.shop_id() AND app.is_member());
GRANT SELECT ON shop.walk_in_returns TO chounngang_app, chounngang_admin;

-- ---------- 2) บันทึกส่งมอบใช้ร่วมกัน ----------
ALTER TABLE booking.booking_handovers ALTER COLUMN booking_id DROP NOT NULL,
  ADD COLUMN walk_in_id uuid REFERENCES shop.walk_ins (id) ON DELETE RESTRICT,
  ADD CONSTRAINT booking_handovers_owner CHECK (num_nonnulls(booking_id, walk_in_id) = 1);
ALTER TABLE booking.handover_photos ALTER COLUMN booking_id DROP NOT NULL,
  ADD COLUMN walk_in_id uuid REFERENCES shop.walk_ins (id) ON DELETE RESTRICT,
  ADD CONSTRAINT handover_photos_owner CHECK (num_nonnulls(booking_id, walk_in_id) = 1);
COMMENT ON COLUMN booking.booking_handovers.walk_in_id IS 'เช่าหน้าร้านที่ส่งมอบ (0160) · มีช่องนี้หรือ booking_id อย่างใดอย่างหนึ่ง';
COMMENT ON COLUMN booking.handover_photos.walk_in_id IS 'เช่าหน้าร้านที่ถ่ายรูป (0160) · มีช่องนี้หรือ booking_id อย่างใดอย่างหนึ่ง';
CREATE UNIQUE INDEX booking_handovers_one_per_walk_in ON booking.booking_handovers (walk_in_id) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX handover_photos_walk_in ON booking.handover_photos (walk_in_id, stage, slot, side) WHERE walk_in_id IS NOT NULL AND archived_at IS NULL;
ALTER POLICY booking_handovers_shop_member ON booking.booking_handovers
  WITH CHECK (shop_id = app.shop_id() AND app.is_member()
              AND (EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.shop_id = app.shop_id())
                   OR EXISTS (SELECT 1 FROM shop.walk_ins w WHERE w.id = walk_in_id AND w.shop_id = app.shop_id())));
ALTER POLICY handover_photos_shop_member ON booking.handover_photos
  WITH CHECK (shop_id = app.shop_id() AND app.is_member()
              AND (EXISTS (SELECT 1 FROM booking.bookings b WHERE b.id = booking_id AND b.shop_id = app.shop_id())
                   OR EXISTS (SELECT 1 FROM shop.walk_ins w WHERE w.id = walk_in_id AND w.shop_id = app.shop_id())));

-- ---------- 3) ว่างกี่คัน ----------
/* คันของรายการที่ยังอยู่กับลูกค้าหรือจดไว้ให้ลูกค้า */
CREATE FUNCTION shop.walk_in_open(p_id uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE w.status WHEN 'booked' THEN w.quantity::int
           WHEN 'out' THEN (SELECT count(*)::int FROM booking.booking_handovers h JOIN booking.handover_bikes hb ON hb.handover_id = h.id AND hb.archived_at IS NULL
                             WHERE h.walk_in_id = w.id AND h.archived_at IS NULL AND hb.in_fuel IS NULL AND hb.closed_at IS NULL)
           ELSE 0 END FROM shop.walk_ins w WHERE w.id = p_id
$$;
COMMENT ON FUNCTION shop.walk_in_open(uuid) IS 'เช่าหน้าร้านรายการนี้ยังใช้รถกี่คัน (0160)';

/* คันที่เลยเวลาคืนแล้วร้านยังไม่กดรับคืน: กันวันนี้และพรุ่งนี้ วันละเท่าจำนวนคันที่ยังไม่กลับ · ที่เดียวที่ตอบเรื่องนี้ */
CREATE FUNCTION shop.late_units(p_line uuid, p_day date) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_day - (now() AT TIME ZONE 'Asia/Bangkok')::date IN (0, 1) THEN
    coalesce((SELECT sum(shop.walk_in_open(w.id)) FROM shop.walk_ins w WHERE w.fleet_line_id = p_line AND w.status = 'out' AND w.return_at <= now()), 0)::int
  ELSE 0 END
$$;
COMMENT ON FUNCTION shop.late_units(uuid, date) IS 'รถรุ่นนี้ที่เลยเวลาคืนและยังไม่ได้กดรับคืน กันไว้วันนี้และพรุ่งนี้ตามเวลาไทย คิดสดทุกครั้ง (0160)';

/* ถามทุกวันของทุกรุ่นในหน้าค้นหา จึงต้องให้ Postgres ฝังสูตรลงในคิวรีได้ ไม่เรียกฟังก์ชันทีละแถว: ฟังก์ชันที่มี SET ฝังไม่ได้ · ตัวฟังก์ชันเป็นแบบ RETURN ซึ่งผูกชื่อไว้ตั้งแต่สร้าง search_path ของผู้เรียกจึงเปลี่ยนความหมายไม่ได้
   late_units ถูกเรียกเฉพาะแถวของวันนี้และพรุ่งนี้ */
CREATE FUNCTION shop.units_free(d shop.inventory_days) RETURNS int
LANGUAGE sql STABLE
RETURN d.units_total - d.units_sold - d.units_blocked - d.units_walkin
       - CASE WHEN d.day - (now() AT TIME ZONE 'Asia/Bangkok')::date IN (0, 1) THEN shop.late_units(d.fleet_line_id, d.day) ELSE 0 END;
COMMENT ON FUNCTION shop.units_free(shop.inventory_days) IS 'วันนั้นรุ่นนี้ว่างกี่คัน: ทุกที่ที่ค้นหา แสดง หรือจองต้องถามที่นี่ (0160) · ติดลบได้เมื่อจองซ้อน';
REVOKE ALL ON FUNCTION shop.walk_in_open(uuid), shop.late_units(uuid, date), shop.units_free(shop.inventory_days) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.late_units(uuid, date), shop.units_free(shop.inventory_days) TO chounngang_app, chounngang_worker, chounngang_admin;

/* ทุกฟังก์ชันที่ตัดรถใช้สูตรเดียวกัน · ถ้าข้อความเดิมไม่ตรงที่คาด หยุด ไม่เดา */
DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES ('booking.take_units(uuid)', 'd.units_total - d.units_sold - d.units_blocked'),
                                 ('booking.take_these(uuid,date[])', 'd.units_total - d.units_sold - d.units_blocked'),
                                 ('booking.extension_plan(uuid,timestamptz)', 'd.units_total - d.units_sold - d.units_blocked'),
                                 ('booking.opens_on_return(uuid)', 'd.units_total - d.units_blocked - d.units_sold')) x (fn, was) LOOP
    d := pg_get_functiondef(f.fn::regprocedure);
    n := replace(d, f.was, 'shop.units_free(d)');
    IF n = d THEN RAISE EXCEPTION '% is not as expected', f.fn; END IF;
    EXECUTE n;
  END LOOP;
  FOR f IN SELECT p.oid::regprocedure::text AS fn FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
            WHERE s.nspname IN ('booking', 'shop', 'tour', 'pay', 'pms') AND p.prosrc ~ 'units_total\s*-' AND p.oid <> 'shop.units_free(shop.inventory_days)'::regprocedure LOOP
    RAISE EXCEPTION '% still counts free bikes by itself', f.fn;
  END LOOP;
END $do$;

-- ---------- 4) งานของร้าน ----------
/* ลำดับการล็อก: รายการเช่าหน้าร้าน แล้วจึงปฏิทินรถตามลำดับเดียวกับการจอง (รุ่น วัน) · การจองไม่ล็อกรายการเช่าหน้าร้าน จึงไม่ไขว้กัน */
CREATE FUNCTION shop.walk_in_sync(p_line uuid, p_days date[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE shop.inventory_days d SET units_walkin = x.n
    FROM (SELECT g.day, coalesce((SELECT sum(shop.walk_in_open(w.id)) FROM shop.walk_ins w
                                   WHERE w.fleet_line_id = p_line AND w.status IN ('booked', 'out') AND g.day >= w.from_day AND g.day < w.to_day), 0)::int AS n
            FROM unnest(p_days) g (day)) x
   WHERE d.fleet_line_id = p_line AND d.day = x.day AND d.units_walkin <> x.n
$$;
CREATE FUNCTION shop.walk_in_lock_days(p_line uuid, p_days date[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT 1 FROM shop.inventory_days d WHERE d.fleet_line_id = p_line AND d.day = ANY (p_days) ORDER BY d.fleet_line_id, d.day FOR UPDATE
$$;
CREATE FUNCTION shop.days_between(p_from date, p_to date) RETURNS date[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$ SELECT ARRAY(SELECT p_from + n FROM generate_series(0, p_to - p_from - 1) n) $$;
/* หลังเขียนรายการแล้ว: วันที่เพิ่งกันเพิ่มต้องไม่มีวันไหนเกินรถที่มี ไม่อย่างนั้นถอยทั้งหมด · DETAIL = [{day, left}] วันที่ไม่พอ เหลือกี่คันถ้าไม่นับรายการนี้ */
CREATE FUNCTION shop.walk_in_fits(p_id uuid, p_days date[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_short jsonb; v_open int := shop.walk_in_open(p_id);
BEGIN
  SELECT jsonb_agg(jsonb_build_object('day', g.day, 'left', greatest(0, coalesce(shop.units_free(d), -v_open) + v_open)) ORDER BY g.day) INTO v_short
    FROM unnest(p_days) g (day) CROSS JOIN shop.walk_ins w LEFT JOIN shop.inventory_days d ON d.fleet_line_id = w.fleet_line_id AND d.day = g.day AND d.archived_at IS NULL
   WHERE w.id = p_id AND coalesce(shop.units_free(d), -1) < 0;
  IF v_short IS NOT NULL THEN RAISE EXCEPTION 'walk_in_short' USING ERRCODE = 'P0001', HINT = 'walk_in_short', DETAIL = v_short::text; END IF;
END $$;
/* รายการของร้านที่กำลังจัดการ ล็อกไว้จนจบ · ใครในร้านก็ทำได้ รวมพนักงาน */
CREATE FUNCTION shop.walk_in_mine(p_id uuid) RETURNS shop.walk_ins
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  w shop.walk_ins;
BEGIN
  SELECT * INTO w FROM shop.walk_ins WHERE id = p_id AND shop_id = app.shop_id() AND app.is_member() FOR UPDATE;
  IF w.id IS NULL THEN RAISE EXCEPTION 'unknown_walk_in' USING ERRCODE = 'P0001', HINT = 'unknown_walk_in'; END IF;
  RETURN w;
END $$;
CREATE FUNCTION shop.walk_in_days_ok(p_from date, p_to date) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  t date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
BEGIN
  IF p_from < t OR p_from > t + 365 OR p_to <= p_from OR p_to > p_from + 90 THEN RAISE EXCEPTION 'bad_period' USING ERRCODE = 'P0001', HINT = 'bad_period'; END IF;
END $$;

CREATE FUNCTION shop.walk_in_add(p_line uuid, p_quantity int, p_from date, p_to date, p_note text, p_key uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid; v_days date[];
BEGIN
  IF NOT app.is_member() OR NOT EXISTS (SELECT 1 FROM shop.fleet_lines f WHERE f.id = p_line AND f.shop_id = app.shop_id() AND f.archived_at IS NULL) THEN
    RAISE EXCEPTION 'unknown_model' USING ERRCODE = 'P0001', HINT = 'unknown_model';
  END IF;
  SELECT id INTO v_id FROM shop.walk_ins WHERE shop_id = app.shop_id() AND request_key = p_key;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;   -- ผู้เรียกเทียบเองว่าตรงกับที่ส่งมาไหม (server/routes/partner-walk-ins.js)
  PERFORM shop.walk_in_days_ok(p_from, p_to);
  v_days := shop.days_between(p_from, p_to);
  PERFORM shop.walk_in_lock_days(p_line, v_days);
  BEGIN
    INSERT INTO shop.walk_ins (shop_id, fleet_line_id, quantity, from_day, to_day, note, request_key) VALUES (app.shop_id(), p_line, p_quantity, p_from, p_to, nullif(btrim(p_note), ''), p_key) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN   -- กดซ้ำขณะครั้งแรกยังบันทึกไม่เสร็จ: รอจนเสร็จแล้วได้รายการนั้น
    SELECT id INTO v_id FROM shop.walk_ins WHERE shop_id = app.shop_id() AND request_key = p_key;
    IF v_id IS NULL THEN RAISE; END IF;
    RETURN v_id;
  END;
  PERFORM shop.walk_in_sync(p_line, v_days);
  PERFORM shop.walk_in_fits(v_id, v_days);
  RETURN v_id;
END $$;

/* แก้วันของรายการที่ยังไม่ส่งรถ */
CREATE FUNCTION shop.walk_in_dates(p_id uuid, p_from date, p_to date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  w shop.walk_ins := shop.walk_in_mine(p_id); v_old date[]; v_new date[];
BEGIN
  IF w.status <> 'booked' THEN RAISE EXCEPTION 'wrong_status' USING ERRCODE = 'P0001', HINT = 'wrong_status'; END IF;
  PERFORM shop.walk_in_days_ok(p_from, p_to);
  v_old := shop.days_between(w.from_day, w.to_day); v_new := shop.days_between(p_from, p_to);
  PERFORM shop.walk_in_lock_days(w.fleet_line_id, v_old || v_new);
  UPDATE shop.walk_ins SET from_day = p_from, to_day = p_to, reminded_on = NULL WHERE id = p_id;
  PERFORM shop.walk_in_sync(w.fleet_line_id, ARRAY(SELECT unnest(v_old) UNION SELECT unnest(v_new)));
  PERFORM shop.walk_in_fits(p_id, ARRAY(SELECT unnest(v_new) EXCEPT SELECT unnest(v_old)));
END $$;

/* เช่าต่อ: วันคืนใหม่ เวลาเดิม · เลยกำหนดแล้วก็ต่อได้ ถ้ารถพอตั้งแต่วันนี้ และไม่ได้ชนกับใครอยู่ */
CREATE FUNCTION shop.walk_in_extend(p_id uuid, p_to date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  w shop.walk_ins := shop.walk_in_mine(p_id); t date := (now() AT TIME ZONE 'Asia/Bangkok')::date; v_new date[]; v_back timestamptz; v_late boolean;
BEGIN
  IF w.status <> 'out' THEN RAISE EXCEPTION 'wrong_status' USING ERRCODE = 'P0001', HINT = 'wrong_status'; END IF;
  v_back := (p_to + (w.return_at AT TIME ZONE 'Asia/Bangkok')::time) AT TIME ZONE 'Asia/Bangkok';
  IF p_to <= w.to_day OR p_to > t + 90 OR v_back <= now() THEN RAISE EXCEPTION 'bad_period' USING ERRCODE = 'P0001', HINT = 'bad_period'; END IF;
  v_late := w.return_at <= now();
  v_new := shop.days_between(greatest(w.to_day, t), p_to);
  PERFORM shop.walk_in_lock_days(w.fleet_line_id, ARRAY(SELECT unnest(v_new) UNION SELECT unnest(ARRAY[t, t + 1])));
  /* เลยกำหนดและชนอยู่แล้ววันนี้หรือพรุ่งนี้: คันนี้ต้องกลับมาก่อน แม้ขอต่อไม่ถึงวันที่ชน */
  IF v_late THEN PERFORM shop.walk_in_fits(p_id, ARRAY[t, t + 1]); END IF;
  UPDATE shop.walk_ins SET to_day = p_to, return_at = v_back, reminded_on = NULL WHERE id = p_id;
  PERFORM shop.walk_in_sync(w.fleet_line_id, v_new);
  PERFORM shop.walk_in_fits(p_id, v_new);
END $$;

/* ส่งรถแล้ว: API บันทึกคันที่ให้ (booking.booking_handovers) ก่อนในธุรกรรมเดียวกัน · กำหนดคืน = วันคืน เวลาเดียวกับตอนนี้
   มารับเร็วกว่าวันที่จดไว้ 1 วัน: กันรถวันนี้เพิ่มด้วย */
CREATE FUNCTION shop.walk_in_out(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  w shop.walk_ins := shop.walk_in_mine(p_id); t date := (now() AT TIME ZONE 'Asia/Bangkok')::date; v_days date[]; n int;
BEGIN
  IF w.status <> 'booked' THEN RAISE EXCEPTION 'wrong_status' USING ERRCODE = 'P0001', HINT = 'wrong_status'; END IF;
  IF t >= w.to_day THEN RAISE EXCEPTION 'walk_in_over' USING ERRCODE = 'P0001', HINT = 'walk_in_over'; END IF;
  IF w.from_day > t + 1 THEN RAISE EXCEPTION 'too_early_for_pickup' USING ERRCODE = 'P0001', HINT = 'too_early_for_pickup'; END IF;
  SELECT count(*) INTO n FROM booking.booking_handovers h JOIN booking.handover_bikes hb ON hb.handover_id = h.id AND hb.archived_at IS NULL WHERE h.walk_in_id = p_id AND h.archived_at IS NULL;
  IF n <> w.quantity THEN RAISE EXCEPTION 'no_handover' USING ERRCODE = 'P0001', HINT = 'no_handover'; END IF;
  v_days := shop.days_between(least(w.from_day, t), w.to_day);
  PERFORM shop.walk_in_lock_days(w.fleet_line_id, v_days);
  UPDATE shop.walk_ins SET status = 'out', from_day = least(w.from_day, t), out_at = now(), reminded_on = NULL,
         return_at = (w.to_day + (now() AT TIME ZONE 'Asia/Bangkok')::time) AT TIME ZONE 'Asia/Bangkok' WHERE id = p_id;
  PERFORM shop.walk_in_sync(w.fleet_line_id, v_days);
  IF w.from_day > t THEN PERFORM shop.walk_in_fits(p_id, ARRAY[t]); END IF;
END $$;

/* รับคืน p_slots: API บันทึกเลขไมล์และน้ำมันของคันเหล่านั้นก่อนในธุรกรรมเดียวกัน · คันที่คืนว่างทันทีตั้งแต่วันนี้ · คืนครบแล้วรายการจบ */
CREATE FUNCTION shop.walk_in_back(p_id uuid, p_slots smallint[], p_fuel bigint, p_late bigint, p_damage bigint, p_deposit bigint, p_note text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  w shop.walk_ins := shop.walk_in_mine(p_id); h record; s record; t date := (now() AT TIME ZONE 'Asia/Bangkok')::date; n int; v_all boolean; v_days date[];
BEGIN
  IF w.status <> 'out' THEN RAISE EXCEPTION 'wrong_status' USING ERRCODE = 'P0001', HINT = 'wrong_status'; END IF;
  SELECT id, deposit_amount INTO h FROM booking.booking_handovers WHERE walk_in_id = p_id AND archived_at IS NULL FOR UPDATE;
  SELECT count(*) INTO n FROM booking.handover_bikes hb WHERE hb.handover_id = h.id AND hb.archived_at IS NULL AND hb.slot = ANY (p_slots) AND hb.in_fuel IS NOT NULL;
  IF n IS DISTINCT FROM cardinality(p_slots) OR EXISTS (SELECT 1 FROM shop.walk_in_returns r WHERE r.walk_in_id = p_id AND r.slots && p_slots) THEN
    RAISE EXCEPTION 'bike_count' USING ERRCODE = 'P0001', HINT = 'bike_count';
  END IF;
  INSERT INTO shop.walk_in_returns (shop_id, walk_in_id, slots, fuel_charge, late_charge, damage_charge, deposit_returned, note)
    VALUES (w.shop_id, p_id, p_slots, p_fuel, p_late, p_damage, p_deposit, nullif(btrim(p_note), ''));
  SELECT sum(fuel_charge) AS fuel, sum(late_charge) AS late, sum(damage_charge) AS damage, sum(deposit_returned) AS deposit INTO s FROM shop.walk_in_returns WHERE walk_in_id = p_id;
  IF s.deposit > h.deposit_amount THEN RAISE EXCEPTION 'deposit_back_too_much' USING ERRCODE = 'P0001', HINT = 'deposit_back_too_much'; END IF;
  v_all := shop.walk_in_open(p_id) = 0;
  v_days := shop.days_between(least(greatest(t, w.from_day), w.to_day), w.to_day);
  PERFORM shop.walk_in_lock_days(w.fleet_line_id, v_days);
  IF v_all THEN
    /* หักมัดจำได้ไม่เกินค่าใช้จ่ายที่บันทึกรวมทุกครั้ง เหมือนการจองผ่านเว็บ (FIX-07) */
    IF h.deposit_amount - s.deposit > s.fuel + s.late + s.damage THEN RAISE EXCEPTION 'deposit_kept_without_charge' USING ERRCODE = 'P0001', HINT = 'deposit_kept_without_charge'; END IF;
    UPDATE booking.booking_handovers SET in_at = now(), in_by = app.user_id(), fuel_charge = s.fuel, late_charge = s.late, damage_charge = s.damage, deposit_returned = s.deposit,
           return_note = nullif(btrim(p_note), '') WHERE id = h.id;
    UPDATE shop.walk_ins SET status = 'returned', returned_at = now() WHERE id = p_id;
  END IF;
  PERFORM shop.walk_in_sync(w.fleet_line_id, v_days);
  RETURN v_all;
END $$;

/* ยกเลิกได้จนกว่าจะส่งรถ */
CREATE FUNCTION shop.walk_in_cancel(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  w shop.walk_ins := shop.walk_in_mine(p_id); v_days date[] := shop.days_between(w.from_day, w.to_day);
BEGIN
  IF w.status <> 'booked' THEN RAISE EXCEPTION 'wrong_status' USING ERRCODE = 'P0001', HINT = 'wrong_status'; END IF;
  PERFORM shop.walk_in_lock_days(w.fleet_line_id, v_days);
  UPDATE shop.walk_ins SET status = 'cancelled', cancelled_at = now() WHERE id = p_id;
  PERFORM shop.walk_in_sync(w.fleet_line_id, v_days);
END $$;
COMMENT ON FUNCTION shop.walk_in_sync(uuid, date[]) IS 'คิดรถหน้าร้านของวันเหล่านี้ใหม่จากรายการ (0160)';
COMMENT ON FUNCTION shop.walk_in_fits(uuid, date[]) IS 'วันไหนรถไม่พอ ถอยทั้งธุรกรรมและบอกวันที่ (0160)';
COMMENT ON FUNCTION shop.walk_in_add(uuid, int, date, date, text, uuid) IS 'จดเช่าหน้าร้าน (0160)';
COMMENT ON FUNCTION shop.walk_in_extend(uuid, date) IS 'เช่าต่อหน้าร้าน (0160)';
COMMENT ON FUNCTION shop.walk_in_back(uuid, smallint[], bigint, bigint, bigint, bigint, text) IS 'รับคืนรถหน้าร้านทีละคันหรือทั้งหมด · true = คืนครบแล้ว (0160)';
REVOKE ALL ON FUNCTION shop.walk_in_sync(uuid, date[]), shop.walk_in_lock_days(uuid, date[]), shop.days_between(date, date), shop.walk_in_fits(uuid, date[]), shop.walk_in_mine(uuid), shop.walk_in_days_ok(date, date),
  shop.walk_in_add(uuid, int, date, date, text, uuid), shop.walk_in_dates(uuid, date, date), shop.walk_in_extend(uuid, date), shop.walk_in_out(uuid),
  shop.walk_in_back(uuid, smallint[], bigint, bigint, bigint, bigint, text), shop.walk_in_cancel(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION shop.walk_in_mine(uuid), shop.walk_in_add(uuid, int, date, date, text, uuid), shop.walk_in_dates(uuid, date, date), shop.walk_in_extend(uuid, date), shop.walk_in_out(uuid),
  shop.walk_in_back(uuid, smallint[], bigint, bigint, bigint, bigint, text), shop.walk_in_cancel(uuid) TO chounngang_app;

-- ---------- 5) คำถามที่พบบ่อย ----------
-- แก้เฉพาะคำตอบที่ยังเป็นข้อความเดิม ดูแยกทีละภาษา: คำตอบที่ทีมงานแก้เองแล้วไม่ทับ (ข้อความเดียวกับ src/data/faqs.js)
WITH said (lang, old, new) AS (VALUES
  ('th', $z$ใช้ปฏิทินรถในเมนูจัดการร้าน ปรับจำนวนรถที่เปิดขายหรือปิดการขายรุ่นใดก็ได้ ผลการค้นหาของลูกค้าเปลี่ยนตามทันที$z$,
   $z$กดปุ่ม "เช่าหน้าร้าน" ในเว็บร้าน เลือกรุ่น จำนวนคัน และวันรับ-คืน ลูกค้าในเว็บจะเห็นรถว่างลดลงเฉพาะวันนั้นทันที เมื่อรถกลับมาให้กดรับคืน ถ้าเลยกำหนดแล้วยังไม่กด ระบบกันรถคันนั้นไว้วันนี้และพรุ่งนี้ไปเรื่อยๆ จนกว่าร้านจะกดรับคืนหรือเช่าต่อ ไม่มีค่าใช้จ่าย และไม่ต้องใส่ชื่อหรือเบอร์ลูกค้า$z$),
  ('en', $z$Use the bike calendar in the shop menu to change how many bikes are on sale or close any model. Customers' search results update immediately.$z$,
   $z$Press "Walk-in rental" on the shop site and choose the model, how many bikes, and the pick-up and return days. Online customers see fewer bikes for those days right away. When a bike comes back, record its return. If it is overdue and not recorded, we keep holding it for today and tomorrow until you record the return or extend the rental. It is free, and you do not need to enter the customer's name or phone number.$z$),
  ('zh', $z$在商家菜单的车辆日历中，可以调整在售车辆数量或关闭某个车型。客人的搜索结果会立即更新。$z$,
   $z$在商家网站点击“到店租车”，选择车型、数量以及取车和还车日期，网上客人看到的可租数量会立即减少，且只影响这些日期。车辆归还后请点击确认还车。如果已过还车时间仍未确认，系统会一直为该车保留今天和明天，直到您确认还车或续租。此功能免费，无需填写客人的姓名或电话。$z$)
), row AS (
  SELECT f.id, max(s.new) FILTER (WHERE s.lang = 'th' AND f.answer_th = s.old) AS th, max(s.new) FILTER (WHERE s.lang = 'en' AND f.answer_en = s.old) AS en,
         max(s.new) FILTER (WHERE s.lang = 'zh' AND f.answer_zh = s.old) AS zh
  FROM content.faqs f CROSS JOIN said s WHERE f.code = 'walk_ins' GROUP BY f.id
)
UPDATE content.faqs f SET answer_th = coalesce(row.th, f.answer_th), answer_en = coalesce(row.en, f.answer_en), answer_zh = coalesce(row.zh, f.answer_zh),
       updated_at = now(), row_version = f.row_version + 1
FROM row WHERE row.id = f.id AND (row.th IS NOT NULL OR row.en IS NOT NULL OR row.zh IS NOT NULL);

COMMIT;
