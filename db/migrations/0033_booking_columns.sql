-- 0033 การจองและรีวิว: API แก้ได้เฉพาะคอลัมน์ที่ใช้จริง และร้านแก้เงินในการจองไม่ได้
-- เดิม chounngang_app มี UPDATE ทั้งตาราง booking.bookings และ booking.reviews ถ้ามีช่องให้เขียน SQL ตรงได้
-- ร้านจะลดค่าคอมมิชชันหรือแก้คะแนนรีวิวของตัวเองได้ · งานของ worker (PMS, เตือนล่วงหน้า) ไม่ได้ใช้สิทธิ์นี้

-- ---------- รีวิว: หลังส่งแล้ว ลูกค้าแก้ไม่ได้ ร้านเขียนได้แค่คำตอบ · ทีมงานซ่อน/แสดงด้วย chounngang_admin (0013) ----------
REVOKE UPDATE ON booking.reviews FROM chounngang_app;
GRANT UPDATE (shop_reply, shop_replied_at, updated_by, updated_at, row_version) ON booking.reviews TO chounngang_app;

-- ---------- การจอง: คอลัมน์ที่ API เขียน (ยกเลิก ส่งมอบ/คืน/ไม่มา เพิ่มบริการ เปลี่ยนวัน ย้ายร้าน ถอนทริปในแพ็กเกจ PMS PIN) ----------
-- คอลัมน์ที่ไม่มีในรายการ เช่น shop_id customer_id ref_no commission_rate payment_mode deposit_amount แก้ไม่ได้อีก
-- pick_at return_at rental_days bike_count เปลี่ยนผ่าน booking.change_dates (SECURITY DEFINER) เท่านั้น
REVOKE UPDATE ON booking.bookings FROM chounngang_app;
GRANT UPDATE (status, cancelled_at, cancelled_by, cancel_reason, cancel_fee, picked_up_at, returned_at, no_show_at,
              rent_amount, addons_amount, discount_amount, total_amount, pay_now_amount, pay_at_shop_amount, commission_amount,
              free_cancel_until, delivery_address, arrival_note, package_discount, moved_to_booking_id, pms_status,
              pin_hash, pin_failed_count, pin_last_failed_at, updated_by, updated_at, row_version)
  ON booking.bookings TO chounngang_app;

-- ---------- กฎที่สิทธิ์ระดับคอลัมน์บอกไม่ได้ ----------
-- 1) ค่าคอมมิชชัน = round(ยอดรวม × อัตรา) เสมอ: ใครเขียนเลขอื่นมา ระบบคำนวณใหม่ทับ
-- 2) ร้าน (app.shop_id() มีค่า) เปลี่ยนเงินในการจองไม่ได้ ยกเลิกได้โดยค่าธรรมเนียม 0 เท่านั้น
--    ลูกค้าเปลี่ยนเงินผ่านเพิ่มบริการ เปลี่ยนวัน และถอนทริป ซึ่งรันโดยไม่มี app.shop_id
CREATE FUNCTION booking.guard_booking_money() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF app.shop_id() IS NOT NULL AND (
       NEW.rent_amount IS DISTINCT FROM OLD.rent_amount OR NEW.addons_amount IS DISTINCT FROM OLD.addons_amount
    OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
    OR NEW.pay_now_amount IS DISTINCT FROM OLD.pay_now_amount OR NEW.pay_at_shop_amount IS DISTINCT FROM OLD.pay_at_shop_amount
    OR NEW.package_discount IS DISTINCT FROM OLD.package_discount OR NEW.free_cancel_until IS DISTINCT FROM OLD.free_cancel_until
    OR NEW.commission_amount IS DISTINCT FROM OLD.commission_amount
    OR (NEW.cancel_fee IS DISTINCT FROM OLD.cancel_fee AND coalesce(NEW.cancel_fee, 0) <> 0)) THEN
    RAISE EXCEPTION 'shop_cannot_change_money' USING ERRCODE = '42501';
  END IF;
  NEW.commission_amount := round(NEW.total_amount * NEW.commission_rate);
  RETURN NEW;
END $$;
CREATE TRIGGER bookings_guard_money BEFORE UPDATE OF rent_amount, addons_amount, discount_amount, total_amount, pay_now_amount,
  pay_at_shop_amount, package_discount, free_cancel_until, commission_amount, commission_rate, cancel_fee ON booking.bookings
  FOR EACH ROW EXECUTE FUNCTION booking.guard_booking_money();
