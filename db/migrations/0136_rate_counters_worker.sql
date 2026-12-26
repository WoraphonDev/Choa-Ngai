-- 0136 ตัวนับจำกัดความถี่ (0034, 0073) ใช้กับคำขอเรทการ์ดโฆษณาด้วย (server/routes/ad-requests.js) ซึ่งเขียนด้วย role worker
--   key เป็นค่าที่เข้ารหัสทางเดียวของเครือข่าย ไม่มีที่อยู่ IP ในตาราง · แถวหมดอายุภายใน 2 เท่าของช่วงที่นับ และ worker ลบตามรอบ (server/reminders.js)
GRANT EXECUTE ON FUNCTION sys.rate_ok(text, int, int), sys.rate_hit(text, int) TO chounngang_worker;
COMMENT ON TABLE sys.rate_counters IS 'ตัวนับจำกัดความถี่ (ค้นหาการจองด้วย PIN, คำขอเรทการ์ดโฆษณา) ต่อ key ต่อช่วงเวลา ใช้ร่วมกันทุกเครื่อง API · key เป็นค่าที่เข้ารหัสทางเดียว ไม่เก็บ IP';
