-- 0055 ลูกค้าและเรื่องร้องเรียนในหลังบ้าน (docs/CONTENT-AUDIT.md A2 + A3)
--   core.customer_blocks: การบล็อกลูกค้าแต่ละครั้ง เหตุผล ใครบล็อก · ปลดบล็อกพร้อมเหตุผล (แถวเดิมเก็บไว้เป็นประวัติ)
--     บล็อกอยู่ = จองใหม่ไม่ได้ทั้งเว็บ (POST /api/bookings ตอบ customer_blocked) · การจองเดิมยังอยู่ตามปกติ
--     บล็อกที่ยังไม่ปลดมีได้ครั้งละหนึ่งแถวต่อคน · ลูกค้าอ่านได้แค่ของตัวเอง (ให้ API ตรวจตอนจอง) ทีมงานอ่านและเขียนได้
--   core.customer_notes: บันทึกของทีมงานเกี่ยวกับลูกค้า ลูกค้าและร้านไม่เห็น
--   booking.complaints: เรื่องร้องเรียนหนึ่งเรื่องผูกกับการจองหนึ่งรายการ ลูกค้าหรือร้านเป็นคนแจ้ง ทีมงานเปิดเรื่องแทน
--     (โทร อีเมล LINE) รับเรื่อง ขอข้อมูล ตัดสิน และปิดพร้อมผล · หลักฐานคือบันทึกส่งมอบ/รับคืนของการจอง (0054)
--     ผลสรุปบันทึกอย่างเดียว การคืนเงินทำที่หน้า "คืนเงินและโอนให้ร้าน" ตามขั้นตอนการเงินเดิม
--   booking.complaint_events: ความเคลื่อนไหวของเรื่อง บันทึกภายใน ข้อความถึงลูกค้าหรือร้าน (ส่งอีเมล) การเปลี่ยนสถานะ ผู้รับผิดชอบ และผล
--   เงินเป็นสตางค์ · ทุกการเปลี่ยนแปลงลง sys.audit_log ใน transaction เดียวกัน (server/admin/customers.js)

-- ---------- การบล็อกลูกค้า ----------
CREATE TABLE core.customer_blocks (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES core.users (id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
  blocked_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  blocked_at timestamptz NOT NULL DEFAULT now(),
  lifted_at timestamptz,
  lifted_by uuid REFERENCES core.users (id),
  lift_reason text CHECK (length(btrim(lift_reason)) BETWEEN 5 AND 300),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT customer_blocks_lifted CHECK ((lifted_at IS NULL) = (lift_reason IS NULL) AND (lifted_at IS NULL OR lifted_at >= blocked_at))
);
COMMENT ON TABLE core.customer_blocks IS 'การบล็อกลูกค้าแต่ละครั้ง (0055) · บล็อกอยู่ = จองใหม่ไม่ได้ทั้งเว็บ การจองเดิมยังอยู่ · ปลดแล้วแถวยังอยู่เป็นประวัติ';
COMMENT ON COLUMN core.customer_blocks.user_id IS 'บัญชีลูกค้าที่ถูกบล็อก';
COMMENT ON COLUMN core.customer_blocks.reason IS 'เหตุผลที่บล็อก (ทีมงานเห็น ลูกค้าไม่เห็น) เช่น ไม่มารับรถ 3 ครั้งใน 60 วัน';
COMMENT ON COLUMN core.customer_blocks.blocked_by IS 'ทีมงานที่บล็อก';
COMMENT ON COLUMN core.customer_blocks.blocked_at IS 'บล็อกเมื่อ';
COMMENT ON COLUMN core.customer_blocks.lifted_at IS 'ปลดบล็อกเมื่อ · Null = ยังบล็อกอยู่';
COMMENT ON COLUMN core.customer_blocks.lifted_by IS 'ทีมงานที่ปลดบล็อก';
COMMENT ON COLUMN core.customer_blocks.lift_reason IS 'เหตุผลที่ปลดบล็อก';
CREATE UNIQUE INDEX customer_blocks_active ON core.customer_blocks (user_id) WHERE lifted_at IS NULL AND archived_at IS NULL;
CREATE TRIGGER customer_blocks_touch BEFORE UPDATE ON core.customer_blocks FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE core.customer_blocks ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON core.customer_blocks TO chounngang_app;
CREATE POLICY customer_blocks_own ON core.customer_blocks FOR SELECT TO chounngang_app USING (user_id = app.user_id());
GRANT SELECT, INSERT ON core.customer_blocks TO chounngang_admin;
GRANT UPDATE (lifted_at, lifted_by, lift_reason, updated_by, updated_at, row_version) ON core.customer_blocks TO chounngang_admin;

-- ---------- บันทึกทีมงานเกี่ยวกับลูกค้า ----------
CREATE TABLE core.customer_notes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES core.users (id) ON DELETE RESTRICT,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 1000),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
COMMENT ON TABLE core.customer_notes IS 'บันทึกของทีมงานเกี่ยวกับลูกค้า (0055) · ลูกค้าและร้านไม่เห็น';
COMMENT ON COLUMN core.customer_notes.user_id IS 'ลูกค้าที่บันทึกถึง';
COMMENT ON COLUMN core.customer_notes.body IS 'ข้อความ เช่น โทรคุยแล้ว ลูกค้าแจ้งว่าเที่ยวบินเลื่อน';
CREATE INDEX customer_notes_by_user ON core.customer_notes (user_id, created_at DESC) WHERE archived_at IS NULL;
CREATE TRIGGER customer_notes_touch BEFORE UPDATE ON core.customer_notes FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE core.customer_notes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON core.customer_notes TO chounngang_admin;

-- ---------- เรื่องร้องเรียน ----------
CREATE SEQUENCE booking.complaint_no START 1001;
CREATE TABLE booking.complaints (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  ref_no text NOT NULL UNIQUE DEFAULT ('C-' || nextval('booking.complaint_no')),
  booking_id uuid NOT NULL REFERENCES booking.bookings (id) ON DELETE RESTRICT,
  shop_id uuid NOT NULL REFERENCES shop.shops (id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES core.users (id) ON DELETE RESTRICT,
  raised_by text NOT NULL CHECK (raised_by IN ('customer', 'shop')),
  kind text NOT NULL CHECK (kind IN ('deposit', 'damage', 'no_bike', 'extra_charge', 'service', 'refund', 'other')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 3 AND 120),
  detail text NOT NULL CHECK (length(btrim(detail)) BETWEEN 5 AND 2000),
  amount bigint CHECK (amount BETWEEN 0 AND 100000000),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_review', 'waiting_shop', 'waiting_customer', 'closed')),
  assignee_id uuid REFERENCES core.users (id),
  due_at timestamptz NOT NULL DEFAULT (now() + interval '2 days'),
  outcome text CHECK (outcome IN ('shop_right', 'partial_refund', 'full_refund', 'customer_pays', 'withdrawn')),
  outcome_amount bigint CHECK (outcome_amount BETWEEN 0 AND 100000000),
  outcome_note text CHECK (length(btrim(outcome_note)) BETWEEN 5 AND 500),
  closed_at timestamptz,
  closed_by uuid REFERENCES core.users (id),
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT complaints_closed CHECK ((status = 'closed') = (closed_at IS NOT NULL) AND (status <> 'closed' OR (outcome IS NOT NULL AND outcome_note IS NOT NULL))),
  CONSTRAINT complaints_outcome_amount CHECK ((outcome IN ('partial_refund', 'full_refund', 'customer_pays')) = (outcome_amount IS NOT NULL) OR outcome IS NULL)
);
COMMENT ON TABLE booking.complaints IS 'เรื่องร้องเรียน (0055) · หนึ่งเรื่องผูกกับการจองหนึ่งรายการ · ทีมงานรับเรื่อง ขอข้อมูล ตัดสิน ปิดพร้อมผล · หลักฐาน = บันทึกส่งมอบ/รับคืน (0054) · ผลบันทึกอย่างเดียว เงินคืนทำที่หน้าคืนเงินและโอนให้ร้าน';
COMMENT ON COLUMN booking.complaints.ref_no IS 'เลขเรื่องที่คนอ่าน เช่น C-1042';
COMMENT ON COLUMN booking.complaints.shop_id IS 'ร้านของการจอง (ซ้ำกับ bookings.shop_id ไว้กรอง)';
COMMENT ON COLUMN booking.complaints.customer_id IS 'ลูกค้าของการจอง (ซ้ำกับ bookings.customer_id ไว้กรอง)';
COMMENT ON COLUMN booking.complaints.raised_by IS 'ใครแจ้ง: customer ลูกค้า · shop ร้าน (ทีมงานเปิดเรื่องแทนจากโทร อีเมล หรือแชต)';
COMMENT ON COLUMN booking.complaints.kind IS 'เรื่อง: deposit มัดจำ · damage ความเสียหาย · no_bike ร้านไม่มีรถ · extra_charge ค่าใช้จ่ายเพิ่ม · service บริการ เช่น ส่งรถช้า · refund การคืนเงิน · other อื่นๆ';
COMMENT ON COLUMN booking.complaints.title IS 'หัวเรื่องสั้นๆ เช่น หักมัดจำค่ารอยขีดข่วน';
COMMENT ON COLUMN booking.complaints.detail IS 'สิ่งที่ผู้แจ้งเล่า';
COMMENT ON COLUMN booking.complaints.amount IS 'ยอดที่โต้แย้ง (สตางค์) · Null = ไม่เกี่ยวกับเงิน';
COMMENT ON COLUMN booking.complaints.status IS 'new เปิดใหม่ · in_review กำลังดู · waiting_shop รอร้านตอบ · waiting_customer รอลูกค้าตอบ · closed ปิดแล้ว';
COMMENT ON COLUMN booking.complaints.assignee_id IS 'ทีมงานที่รับผิดชอบ · Null = ยังไม่มีคนรับ';
COMMENT ON COLUMN booking.complaints.due_at IS 'ต้องตอบหรือปิดภายใน (เริ่มต้น 2 วันหลังเปิด)';
COMMENT ON COLUMN booking.complaints.outcome IS 'ผล: shop_right ร้านถูก ไม่คืน · partial_refund คืนบางส่วน · full_refund คืนเต็ม · customer_pays ลูกค้าต้องจ่ายร้าน · withdrawn ผู้แจ้งถอนเรื่อง';
COMMENT ON COLUMN booking.complaints.outcome_amount IS 'ยอดตามผล (สตางค์) · มีเมื่อคืนเงินหรือลูกค้าต้องจ่าย';
COMMENT ON COLUMN booking.complaints.outcome_note IS 'เหตุผลของผล (ส่งถึงลูกค้าและร้านในอีเมลปิดเรื่อง)';
COMMENT ON COLUMN booking.complaints.closed_at IS 'ปิดเรื่องเมื่อ';
COMMENT ON COLUMN booking.complaints.closed_by IS 'ทีมงานที่ปิดเรื่อง';
CREATE INDEX complaints_open ON booking.complaints (status, due_at) WHERE archived_at IS NULL;
CREATE INDEX complaints_by_booking ON booking.complaints (booking_id);
CREATE INDEX complaints_by_customer ON booking.complaints (customer_id);
CREATE TRIGGER complaints_touch BEFORE UPDATE ON booking.complaints FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.complaints ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON booking.complaints TO chounngang_admin;
GRANT UPDATE (status, assignee_id, due_at, outcome, outcome_amount, outcome_note, closed_at, closed_by, updated_by, updated_at, row_version) ON booking.complaints TO chounngang_admin;
GRANT USAGE ON SEQUENCE booking.complaint_no TO chounngang_admin;

-- ---------- ความเคลื่อนไหวของเรื่อง ----------
CREATE TABLE booking.complaint_events (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  complaint_id uuid NOT NULL REFERENCES booking.complaints (id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('opened', 'note', 'message', 'status', 'assign', 'closed', 'reopened')),
  audience text NOT NULL DEFAULT 'team' CHECK (audience IN ('team', 'customer', 'shop')),
  body text CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  before jsonb,
  after jsonb,
  archived_at timestamptz,
  created_by uuid DEFAULT app.user_id() REFERENCES core.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES core.users (id) ON DELETE SET NULL,
  updated_at timestamptz,
  row_version integer NOT NULL DEFAULT 1,
  CONSTRAINT complaint_events_message CHECK (kind <> 'message' OR (audience <> 'team' AND body IS NOT NULL))
);
COMMENT ON TABLE booking.complaint_events IS 'ความเคลื่อนไหวของเรื่องร้องเรียน (0055) · บันทึกภายใน ข้อความถึงลูกค้าหรือร้าน (ส่งอีเมล) และการเปลี่ยนสถานะ ผู้รับผิดชอบ ผล';
COMMENT ON COLUMN booking.complaint_events.kind IS 'opened เปิดเรื่อง · note บันทึกภายใน · message ข้อความถึงลูกค้าหรือร้าน · status เปลี่ยนสถานะ · assign เปลี่ยนผู้รับผิดชอบ · closed ปิดพร้อมผล · reopened เปิดใหม่';
COMMENT ON COLUMN booking.complaint_events.audience IS 'ใครเห็น: team ทีมงานเท่านั้น · customer ส่งถึงลูกค้า · shop ส่งถึงร้าน';
COMMENT ON COLUMN booking.complaint_events.body IS 'ข้อความ (บันทึกหรือข้อความที่ส่ง)';
COMMENT ON COLUMN booking.complaint_events.before IS 'ค่าก่อนเปลี่ยน เช่น {"status":"new"}';
COMMENT ON COLUMN booking.complaint_events.after IS 'ค่าหลังเปลี่ยน เช่น {"status":"in_review"}';
CREATE INDEX complaint_events_by_complaint ON booking.complaint_events (complaint_id, created_at);
CREATE TRIGGER complaint_events_touch BEFORE UPDATE ON booking.complaint_events FOR EACH ROW EXECUTE FUNCTION sys.touch_row();
ALTER TABLE booking.complaint_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON booking.complaint_events TO chounngang_admin;
