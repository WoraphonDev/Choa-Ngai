-- 0133 กำลังเครื่องของรุ่นรถ และกฎใบขับขี่บิ๊กไบค์: 400 cc ขึ้นไป หรือ 35 กิโลวัตต์ขึ้นไป
--   power_kw                 กำลังสูงสุดจากผู้ผลิต ว่าง = ไม่ทราบ ดูจาก cc อย่างเดียว
--   needs_big_bike_licence   ฐานข้อมูลคิดเองเหมือนเดิม เพิ่มเงื่อนไขกำลัง และนับ 400 cc พอดีด้วย
--   รุ่นตั้งต้นที่หาตัวเลขจากเว็บผู้ผลิตได้ใส่ให้เลย เฉพาะรุ่นที่ยังเป็นรุ่นเดิม (รหัสและ cc ตรง) · คำอธิบาย MT-03 ที่บอกว่าต้องมีใบขับขี่บิ๊กไบค์แก้ให้ เฉพาะที่ยังไม่มีใครแก้
ALTER TABLE catalog.bike_models ADD COLUMN power_kw numeric(5,2) CONSTRAINT bike_models_power_kw_check CHECK (power_kw > 0 AND power_kw <= 300);
COMMENT ON COLUMN catalog.bike_models.power_kw IS 'กำลังสูงสุดของเครื่อง (กิโลวัตต์) จากผู้ผลิต · Null = ไม่ทราบ (0133)';
ALTER TABLE catalog.bike_models ALTER COLUMN needs_big_bike_licence SET EXPRESSION AS (engine_cc >= 400 OR coalesce(power_kw >= 35, false));
COMMENT ON COLUMN catalog.bike_models.needs_big_bike_licence IS 'ต้องใช้ใบขับขี่บิ๊กไบค์ · คำนวณอัตโนมัติ: 400 cc ขึ้นไป หรือ 35 กิโลวัตต์ขึ้นไป (0133)';

UPDATE catalog.bike_models m SET power_kw = v.kw
  FROM (VALUES ('pcx160', 160, 12), ('nmax155', 155, 11.1), ('adv160', 160, 12), ('xmax300', 300, 20.6), ('forza350', 350, 21.5), ('xsr155', 155, 14.2), ('mt03', 321, 30.9), ('ninja400', 399, 35), ('crf300l', 286, 20.1)) v (code, cc, kw)
 WHERE m.code = v.code AND m.engine_cc = v.cc;
UPDATE catalog.bike_models SET description_th = '2 สูบ ขี่สนุก' WHERE code = 'mt03' AND description_th = '2 สูบ ขี่สนุก ต้องมีใบขับขี่บิ๊กไบค์';
