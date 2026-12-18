-- 0062 รายการตัวเลือก (docs/DATA-SOURCE-AUDIT.md ข้อ 2.2 เฟส 3, mockup B ใน output/design/master-lists):
--   ตัวเลือกที่เคยเขียนตายในโค้ด ย้ายมาเป็นแถวใน catalog.choices ให้ทีมงาน admin แก้ชื่อ เพิ่ม เรียงลำดับ และปิดใช้งาน
--   ได้ในหลังบ้าน › รายการตัวเลือก โดยไม่ต้อง deploy · รหัส (code) ตั้งตอนสร้างแล้วเปลี่ยนไม่ได้ เพราะตารางอื่นเก็บรหัส
--   ตัวเลือกที่โค้ดอ่านรหัสโดยตรง (is_system) ปิดใช้งานไม่ได้ แก้ได้แค่ชื่อ
--   ตารางที่เก็บรหัสเหล่านี้ เดิมมี CHECK (x IN (...)) แทนด้วย trigger catalog.check_choice() ที่ตรวจกับตารางนี้
--   (ตรวจเฉพาะตอนเขียนค่าใหม่ แถวเก่าที่ใช้ตัวเลือกที่ปิดไปแล้วยังอยู่ได้ · ตัวเลือกที่ปิดแล้วเลือกใหม่ไม่ได้ ตรวจที่ API)
--   ไม่รวมในรอบนี้: แบบเงื่อนไขการยกเลิก (ตัวเลขผูกกับ CHECK ของ shop.shops) หัวข้อรีวิว (ใช้คำค้น) คำตอบอัตโนมัติ
--   ประเภทเอกสารสมัครร้าน (ไฟล์และการตรวจครบ) ย่านและสถานที่ (ตารางมีแล้ว รอหน้าแก้)

BEGIN;

CREATE TABLE catalog.choices (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  list_code text NOT NULL CONSTRAINT choices_list_code_check CHECK (list_code IN ('cancel_reason', 'close_reason', 'reject_reason', 'case_kind',
    'case_outcome', 'contact_channel', 'bank', 'handover_doc', 'tour_category')),
  code text NOT NULL CONSTRAINT choices_code_check CHECK (code ~ '^[a-z][a-z0-9_]{1,29}$'),
  name_th text NOT NULL CONSTRAINT choices_name_th_check CHECK (length(btrim(name_th)) BETWEEN 1 AND 120),
  name_en text NOT NULL CONSTRAINT choices_name_en_check CHECK (length(btrim(name_en)) BETWEEN 1 AND 120),
  name_zh text CONSTRAINT choices_name_zh_check CHECK (length(btrim(name_zh)) BETWEEN 1 AND 120),
  detail_th text CONSTRAINT choices_detail_th_check CHECK (length(btrim(detail_th)) BETWEEN 1 AND 300),
  detail_en text CONSTRAINT choices_detail_en_check CHECK (length(btrim(detail_en)) BETWEEN 1 AND 300),
  audiences text[] CONSTRAINT choices_audiences_check CHECK (cardinality(audiences) BETWEEN 1 AND 3 AND audiences <@ ARRAY['guest', 'shop', 'team']::text[]),
  is_system boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0 CONSTRAINT choices_sort_order_check CHECK (sort_order BETWEEN 0 AND 9999),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT choices_list_code_code_key UNIQUE (list_code, code),
  CONSTRAINT choices_system_live_check CHECK (NOT is_system OR archived_at IS NULL)
);
COMMENT ON TABLE catalog.choices IS 'ตัวเลือกในรายการที่ร้าน ลูกค้า และทีมงานเลือกจาก (เหตุผลยกเลิก ธนาคาร ประเภทเรื่องร้องเรียน ...) · แก้ในหลังบ้าน › รายการตัวเลือก · ตารางที่เก็บรหัสตรวจด้วย catalog.check_choice()';
COMMENT ON COLUMN catalog.choices.list_code IS 'รายการ · ค่า: cancel_reason เหตุผลยกเลิกการจอง, close_reason เหตุผลปิดร้าน, reject_reason เหตุผลไม่อนุมัติใบสมัคร, case_kind ประเภทเรื่องร้องเรียน, case_outcome ผลสรุปเรื่องร้องเรียน, contact_channel ช่องทางติดต่อร้าน, bank ธนาคาร, handover_doc เอกสารที่ตรวจตอนส่งมอบรถ, tour_category หมวดทริป';
COMMENT ON COLUMN catalog.choices.code IS 'รหัสที่ตารางอื่นเก็บ (a–z 0–9 _) · ตั้งตอนสร้าง เปลี่ยนไม่ได้';
COMMENT ON COLUMN catalog.choices.name_th IS 'ชื่อที่แสดงภาษาไทย · เหตุผลยกเลิก/ปิดร้าน/ไม่อนุมัติ อยู่ในอีเมลด้วย จึงควรอ่านเป็นประโยค';
COMMENT ON COLUMN catalog.choices.name_zh IS 'ชื่อภาษาจีน (ตัวย่อ) · Null = ใช้ชื่ออังกฤษ';
COMMENT ON COLUMN catalog.choices.detail_th IS 'คำอธิบายบรรทัดที่สอง เช่น สิ่งที่ผู้สมัครต้องแก้ (reject_reason) หรือผลกับเงิน (case_outcome) · Null = ไม่มี';
COMMENT ON COLUMN catalog.choices.audiences IS 'ใช้กับใคร (cancel_reason: ฝ่ายที่ขอยกเลิก) · ค่า: guest, shop, team · Null = ทุกฝ่าย';
COMMENT ON COLUMN catalog.choices.is_system IS 'โค้ดอ่านรหัสนี้โดยตรง (เช่น shop_closed ตอนปิดร้าน, other) · ปิดใช้งานไม่ได้ แก้ได้แค่ชื่อ';
COMMENT ON COLUMN catalog.choices.sort_order IS 'ลำดับในรายการ (น้อยขึ้นก่อน)';
CREATE TRIGGER choices_touch BEFORE UPDATE ON catalog.choices FOR EACH ROW EXECUTE FUNCTION sys.touch_row();

GRANT SELECT ON catalog.choices TO chounngang_app, chounngang_worker;
GRANT SELECT, INSERT, UPDATE ON catalog.choices TO chounngang_admin;

/* a column (text or text[]) keeps codes of one list: every code written must be a row of that list
   (archived rows still count, so old rows keep their code; the API refuses archived ones for new choices).
   TG_ARGV: [0] the list, [1] the column */
CREATE FUNCTION catalog.check_choice() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v jsonb := to_jsonb(NEW) -> TG_ARGV[1];
  bad text;
BEGIN
  IF v IS NULL OR v = 'null'::jsonb THEN RETURN NEW; END IF;
  SELECT c INTO bad
  FROM unnest(CASE jsonb_typeof(v) WHEN 'array' THEN ARRAY(SELECT jsonb_array_elements_text(v)) ELSE ARRAY[v #>> '{}'] END) AS c
  WHERE NOT EXISTS (SELECT 1 FROM catalog.choices k WHERE k.list_code = TG_ARGV[0] AND k.code = c)
  LIMIT 1;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown % code: %', TG_ARGV[0], bad USING ERRCODE = '23514', CONSTRAINT = TG_TABLE_NAME || '_' || TG_ARGV[1] || '_check';
  END IF;
  RETURN NEW;
END $$;
COMMENT ON FUNCTION catalog.check_choice() IS 'trigger: ค่าในคอลัมน์ (TG_ARGV[1]) ต้องเป็นรหัสใน catalog.choices ของรายการ TG_ARGV[0] · ใช้แทน CHECK (x IN (...)) เพื่อให้ทีมเพิ่มตัวเลือกได้';
GRANT EXECUTE ON FUNCTION catalog.check_choice() TO chounngang_app, chounngang_worker, chounngang_admin;

INSERT INTO catalog.choices (list_code, code, name_th, name_en, detail_th, detail_en, audiences, is_system, sort_order) VALUES
  -- เหตุผลยกเลิกการจอง (เดิม CANCEL_REASONS ใน server/admin/booking-actions.js) · audiences = ฝ่ายที่ขอยกเลิก
  ('cancel_reason', 'flight', 'เที่ยวบินหรือการเดินทางเปลี่ยน', 'Flight or travel plans changed', NULL, NULL, '{guest}', false, 1),
  ('cancel_reason', 'sick', 'เจ็บป่วยหรือเหตุฉุกเฉิน', 'Illness or an emergency', NULL, NULL, '{guest}', false, 2),
  ('cancel_reason', 'double', 'จองซ้ำ', 'Booked twice', NULL, NULL, '{guest,team}', false, 3),
  ('cancel_reason', 'no_bike', 'ร้านไม่มีรถให้', 'The shop had no bike for you', NULL, NULL, '{shop,team}', false, 4),
  ('cancel_reason', 'shop_closed', 'ร้านปิดหรือเปิดให้บริการไม่ได้', 'The shop was closed', NULL, NULL, '{shop,team}', true, 5),
  ('cancel_reason', 'weather', 'สภาพอากาศหรือเหตุสุดวิสัย', 'Weather or events out of anyone''s control', NULL, NULL, NULL, false, 6),
  ('cancel_reason', 'other', 'เหตุผลอื่น', 'Another reason', NULL, NULL, NULL, true, 99),
  -- เหตุผลปิดร้าน (เดิม CLOSE_REASONS ใน server/lib/shop-closing.js)
  ('close_reason', 'owner', 'เจ้าของขอปิด', 'The owner asked to close', NULL, NULL, NULL, false, 1),
  ('close_reason', 'quit', 'เลิกกิจการ', 'The business closed', NULL, NULL, NULL, false, 2),
  ('close_reason', 'breach', 'ผิดข้อตกลงซ้ำ', 'Repeated breach of the terms', NULL, NULL, NULL, false, 3),
  ('close_reason', 'idle', 'ไม่มีความเคลื่อนไหวนาน', 'No activity for a long time', NULL, NULL, NULL, false, 4),
  ('close_reason', 'other', 'เหตุผลอื่น', 'Another reason', NULL, NULL, NULL, true, 99),
  -- เหตุผลไม่อนุมัติใบสมัคร (เดิม REJECT_REASONS ใน server/lib/application-review.js) · detail = สิ่งที่ผู้สมัครต้องทำ
  ('reject_reason', 'docs', 'เอกสารไม่ครบหรืออ่านไม่ออก', 'Documents missing or unreadable', 'ส่งบัตรประชาชนและทะเบียนพาณิชย์ที่ชัดเจน', 'Send a clear ID card and business registration', NULL, false, 1),
  ('reject_reason', 'licence', 'ไม่มีใบอนุญาตหรือทะเบียนธุรกิจ', 'No licence or business registration', 'ร้านเช่าต้องจดทะเบียนพาณิชย์หรือบริษัท', 'A rental shop must be a registered business or company', NULL, false, 2),
  ('reject_reason', 'area', 'ยังไม่เปิดรับในพื้นที่นี้', 'Not open in this area yet', 'ตอนนี้รับเฉพาะร้านในจุดหมายที่มีในเว็บ', 'We only take shops in the destinations on the site for now', NULL, false, 3),
  ('reject_reason', 'fleet', 'รถน้อยกว่าเกณฑ์', 'Fewer bikes than we need', 'ต้องมีรถพร้อมให้เช่าอย่างน้อย 5 คัน', 'You need at least 5 bikes ready to rent', NULL, false, 4),
  ('reject_reason', 'insurance', 'ไม่มีประกันภัยรถ', 'No bike insurance', 'รถทุกคันต้องมี พ.ร.บ. และประกันภาคสมัครใจ', 'Every bike needs compulsory and voluntary insurance', NULL, false, 5),
  ('reject_reason', 'contact', 'ติดต่อไม่ได้', 'We could not reach you', 'โทรและส่งอีเมลแล้วไม่มีคนตอบ', 'We called and emailed with no answer', NULL, false, 6),
  ('reject_reason', 'other', 'เหตุผลอื่น', 'Another reason', 'ดูข้อความจากทีมงาน', 'See the message from the team', NULL, true, 99),
  -- ประเภทเรื่องร้องเรียน (เดิม CHECK ใน 0055 และ KIND ใน src/apps/admin/pages/cases.js)
  ('case_kind', 'deposit', 'มัดจำ', 'Deposit', NULL, NULL, NULL, false, 1),
  ('case_kind', 'damage', 'ความเสียหาย', 'Damage', NULL, NULL, NULL, false, 2),
  ('case_kind', 'no_bike', 'ร้านไม่มีรถ', 'No bike at the shop', NULL, NULL, NULL, false, 3),
  ('case_kind', 'extra_charge', 'ค่าใช้จ่ายเพิ่ม', 'Extra charge', NULL, NULL, NULL, false, 4),
  ('case_kind', 'service', 'บริการ เช่น ส่งรถช้า', 'Service, e.g. a late delivery', NULL, NULL, NULL, false, 5),
  ('case_kind', 'refund', 'การคืนเงิน', 'Refund', NULL, NULL, NULL, false, 6),
  ('case_kind', 'other', 'อื่นๆ', 'Other', NULL, NULL, NULL, true, 99),
  -- ผลสรุปเรื่องร้องเรียน: ความหมายกับเงินผูกกับโค้ดและ CHECK ของ booking.complaints จึงเป็นของระบบทุกแถว (แก้ได้แค่ชื่อ)
  ('case_outcome', 'shop_right', 'ร้านถูก', 'The shop was right', 'ไม่คืนเงิน', 'No refund', NULL, true, 1),
  ('case_outcome', 'partial_refund', 'คืนบางส่วน', 'Part refund', 'คืนลูกค้าบางส่วน', 'Part of the money back to the customer', NULL, true, 2),
  ('case_outcome', 'full_refund', 'คืนเต็ม', 'Full refund', 'คืนลูกค้าเต็มยอด', 'All the money back to the customer', NULL, true, 3),
  ('case_outcome', 'customer_pays', 'ลูกค้าจ่ายร้าน', 'The customer pays the shop', 'ลูกค้าต้องจ่ายเพิ่ม', 'The customer owes the shop', NULL, true, 4),
  ('case_outcome', 'withdrawn', 'ถอนเรื่อง', 'Withdrawn', 'ผู้แจ้งไม่ติดใจแล้ว', 'The person who raised it let it go', NULL, true, 5),
  -- ช่องทางติดต่อร้าน (เดิม CHANNELS ใน server/admin/shop-page.js และ CHECK ใน 0058)
  ('contact_channel', 'call', 'โทร', 'Call', NULL, NULL, NULL, false, 1),
  ('contact_channel', 'line', 'LINE', 'LINE', NULL, NULL, NULL, false, 2),
  ('contact_channel', 'email', 'อีเมล', 'Email', NULL, NULL, NULL, false, 3),
  ('contact_channel', 'visit', 'เข้าพบ', 'Visit', NULL, NULL, NULL, false, 4),
  ('contact_channel', 'note', 'บันทึก', 'Note', NULL, NULL, NULL, true, 5),
  -- ธนาคาร (เดิม BANKS ใน server/lib/business.js และ CHECK ใน 0053)
  ('bank', 'bbl', 'ธนาคารกรุงเทพ', 'Bangkok Bank', NULL, NULL, NULL, false, 1),
  ('bank', 'kbank', 'ธนาคารกสิกรไทย', 'Kasikornbank', NULL, NULL, NULL, false, 2),
  ('bank', 'ktb', 'ธนาคารกรุงไทย', 'Krungthai Bank', NULL, NULL, NULL, false, 3),
  ('bank', 'scb', 'ธนาคารไทยพาณิชย์', 'Siam Commercial Bank', NULL, NULL, NULL, false, 4),
  ('bank', 'bay', 'ธนาคารกรุงศรีอยุธยา', 'Bank of Ayudhya (Krungsri)', NULL, NULL, NULL, false, 5),
  ('bank', 'ttb', 'ธนาคารทหารไทยธนชาต', 'TMBThanachart Bank (ttb)', NULL, NULL, NULL, false, 6),
  ('bank', 'gsb', 'ธนาคารออมสิน', 'Government Savings Bank', NULL, NULL, NULL, false, 7),
  ('bank', 'baac', 'ธ.ก.ส.', 'BAAC', NULL, NULL, NULL, false, 8),
  ('bank', 'ghb', 'ธนาคารอาคารสงเคราะห์', 'Government Housing Bank', NULL, NULL, NULL, false, 9),
  ('bank', 'kkp', 'ธนาคารเกียรตินาคินภัทร', 'Kiatnakin Phatra Bank', NULL, NULL, NULL, false, 10),
  ('bank', 'cimb', 'ธนาคารซีไอเอ็มบี ไทย', 'CIMB Thai', NULL, NULL, NULL, false, 11),
  ('bank', 'uob', 'ธนาคารยูโอบี', 'UOB', NULL, NULL, NULL, false, 12),
  ('bank', 'lhb', 'ธนาคารแลนด์ แอนด์ เฮ้าส์', 'Land and Houses Bank', NULL, NULL, NULL, false, 13),
  ('bank', 'tisco', 'ธนาคารทิสโก้', 'TISCO Bank', NULL, NULL, NULL, false, 14),
  ('bank', 'icbc', 'ธนาคารไอซีบีซี (ไทย)', 'ICBC (Thai)', NULL, NULL, NULL, false, 15),
  -- เอกสารที่ร้านตรวจตอนส่งมอบรถ (เดิม DOCS ใน server/lib/handover.js และ CHECK ใน 0054) · 4 แบบแรกหน้าส่งมอบเลือกให้ตามใบขับขี่ของลูกค้า
  ('handover_doc', 'id_card', 'บัตรประชาชน', 'ID card', NULL, NULL, NULL, true, 1),
  ('handover_doc', 'passport', 'พาสปอร์ต', 'Passport', NULL, NULL, NULL, true, 2),
  ('handover_doc', 'licence_th', 'ใบขับขี่ไทย', 'Thai licence', NULL, NULL, NULL, true, 3),
  ('handover_doc', 'licence_intl', 'ใบขับขี่สากล (IDP)', 'International Driving Permit (IDP)', NULL, NULL, NULL, true, 4),
  ('handover_doc', 'licence_home', 'ใบขับขี่ประเทศลูกค้า', 'Home country licence', NULL, NULL, NULL, false, 5),
  -- หมวดทริป (เดิม TOUR_CATEGORIES ใน src/data/tours.js และ CHECK ใน 0024)
  ('tour_category', 'snorkel', 'ดำน้ำตื้น', 'Snorkelling', NULL, NULL, NULL, false, 1),
  ('tour_category', 'dive', 'ดำน้ำลึก', 'Scuba diving', NULL, NULL, NULL, false, 2),
  ('tour_category', 'island', 'เที่ยวเกาะ ล่องเรือ', 'Islands & boat trips', NULL, NULL, NULL, false, 3),
  ('tour_category', 'fishing', 'ตกปลา ตกหมึก', 'Fishing & squid fishing', NULL, NULL, NULL, false, 4),
  ('tour_category', 'land', 'เที่ยวบนบก', 'Land tours', NULL, NULL, NULL, false, 5);

-- CHECK (x IN (...)) เดิม → ตรวจกับ catalog.choices (complaints.outcome คง CHECK ไว้: ความหมายกับเงินผูกกับโค้ด)
ALTER TABLE booking.complaints DROP CONSTRAINT complaints_kind_check;
CREATE TRIGGER complaints_kind_choice BEFORE INSERT OR UPDATE OF kind ON booking.complaints FOR EACH ROW EXECUTE FUNCTION catalog.check_choice('case_kind', 'kind');
ALTER TABLE shop.contact_notes DROP CONSTRAINT contact_notes_channel_check;
CREATE TRIGGER contact_notes_channel_choice BEFORE INSERT OR UPDATE OF channel ON shop.contact_notes FOR EACH ROW EXECUTE FUNCTION catalog.check_choice('contact_channel', 'channel');
ALTER TABLE shop.business_profiles DROP CONSTRAINT business_profiles_bank_code_check;
CREATE TRIGGER business_profiles_bank_code_choice BEFORE INSERT OR UPDATE OF bank_code ON shop.business_profiles FOR EACH ROW EXECUTE FUNCTION catalog.check_choice('bank', 'bank_code');
ALTER TABLE booking.booking_handovers DROP CONSTRAINT booking_handovers_docs_checked_check;
ALTER TABLE booking.booking_handovers ADD CONSTRAINT booking_handovers_docs_checked_check CHECK (cardinality(docs_checked) BETWEEN 1 AND 10);
CREATE TRIGGER booking_handovers_docs_checked_choice BEFORE INSERT OR UPDATE OF docs_checked ON booking.booking_handovers FOR EACH ROW EXECUTE FUNCTION catalog.check_choice('handover_doc', 'docs_checked');
ALTER TABLE tour.trips DROP CONSTRAINT trips_category_check;
CREATE TRIGGER trips_category_choice BEFORE INSERT OR UPDATE OF category ON tour.trips FOR EACH ROW EXECUTE FUNCTION catalog.check_choice('tour_category', 'category');
-- ใบสมัครที่ไม่อนุมัติเก็บรหัสเหตุผลเป็น array (0058)
CREATE TRIGGER applications_reject_reasons_choice BEFORE INSERT OR UPDATE OF reject_reasons ON shop.applications FOR EACH ROW EXECUTE FUNCTION catalog.check_choice('reject_reason', 'reject_reasons');

COMMENT ON COLUMN booking.complaints.kind IS 'ประเภทเรื่อง · รหัสใน catalog.choices รายการ case_kind (ตรวจด้วย trigger)';
COMMENT ON COLUMN shop.contact_notes.channel IS 'ช่องทาง · รหัสใน catalog.choices รายการ contact_channel (ตรวจด้วย trigger)';
COMMENT ON COLUMN shop.business_profiles.bank_code IS 'ธนาคาร · รหัสใน catalog.choices รายการ bank (ตรวจด้วย trigger)';
COMMENT ON COLUMN booking.booking_handovers.docs_checked IS 'เอกสารตัวจริงที่ร้านตรวจ · รหัสใน catalog.choices รายการ handover_doc (ตรวจด้วย trigger)';
COMMENT ON COLUMN tour.trips.category IS 'หมวดทริป · รหัสใน catalog.choices รายการ tour_category (ตรวจด้วย trigger)';

COMMIT;
