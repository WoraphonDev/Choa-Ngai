-- 0070 บันทึกว่าฐานข้อมูลนี้รัน migration ไหนไปแล้ว (deploy/migrate.sh อ่านตารางนี้ แล้วรันเฉพาะไฟล์ที่ยังไม่เคยรัน)
--   ระบบจริงอัปเดตทีละเวอร์ชันได้โดยไม่รันไฟล์เดิมซ้ำ · ตารางเขียนครั้งเดียว (ไม่แก้ ไม่ลบ) มีแค่ created_by created_at
--   ไฟล์นี้ใส่ 0000–0070 ให้เลย เพราะ migration รันตามลำดับ ถึงไฟล์นี้ได้แปลว่าไฟล์ก่อนหน้ารันครบแล้ว
--   (scripts/db/local-db.sh ใส่ไฟล์ที่รันต่อจากนี้ให้เองตอนสร้างฐานข้อมูลในเครื่อง)

BEGIN;

CREATE TABLE sys.schema_migrations (
  id uuid DEFAULT uuidv7() NOT NULL,
  version text NOT NULL,
  file_name text,
  created_by uuid DEFAULT app.user_id(),
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT schema_migrations_pkey PRIMARY KEY (id),
  CONSTRAINT schema_migrations_version_key UNIQUE (version),
  CONSTRAINT schema_migrations_version_check CHECK (version ~ '^[0-9]{4}$'),
  CONSTRAINT schema_migrations_file_name_len_check CHECK (length(file_name) <= 120)
);

COMMENT ON TABLE sys.schema_migrations IS 'migration ที่ฐานข้อมูลนี้รันแล้ว แถวละไฟล์ (deploy/migrate.sh) · เขียนครั้งเดียว ไม่แก้ ไม่ลบ';
COMMENT ON COLUMN sys.schema_migrations.id IS 'รหัสแถว (uuidv7)';
COMMENT ON COLUMN sys.schema_migrations.version IS 'เลข 4 หลักหน้าชื่อไฟล์ เช่น 0070 · ไม่ซ้ำ';
COMMENT ON COLUMN sys.schema_migrations.file_name IS 'ชื่อไฟล์ที่รัน เช่น 0070_schema_migrations.sql · Null = ใส่ย้อนหลังตอนสร้างตารางนี้';
COMMENT ON COLUMN sys.schema_migrations.created_by IS 'ผู้สร้าง (Null = รันจากสคริปต์ ไม่มีผู้ใช้)';
COMMENT ON COLUMN sys.schema_migrations.created_at IS 'รันเมื่อ';

INSERT INTO sys.schema_migrations (version, file_name)
SELECT lpad(g::text, 4, '0'), CASE WHEN g = 70 THEN '0070_schema_migrations.sql' END FROM generate_series(0, 70) g;

COMMIT;
