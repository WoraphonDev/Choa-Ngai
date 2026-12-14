-- 0038 index ของ FK ที่ยังขาด (พบตอนเพิ่มคอลัมน์ที่เพิ่มทีหลังลง scripts/data-dictionary/tables.py)
-- booking.bookings.moved_to_booking_id (0018): ลูกค้าย้ายไปจองร้านอื่นหลังจองซ้อน · มีค่าน้อยแถว จึงเป็น partial index
CREATE INDEX IF NOT EXISTS bookings_moved_to_booking_id_idx ON booking.bookings USING btree (moved_to_booking_id) WHERE (moved_to_booking_id IS NOT NULL);
