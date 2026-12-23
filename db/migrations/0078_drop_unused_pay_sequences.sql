-- 0078 ลบ sequence สองตัวใน pay ที่ไม่มีใครใช้แล้ว: pay.shop_invoice_number (0047) และ pay.shop_receipt_number (0048)
--   เดิมให้เลขใบแจ้งหนี้ของร้าน (INV-YYYYMM-n) และเลขใบเสร็จ (RC-YYYYMM-n) · ตั้งแต่ FIX-28 เลขทั้งสองมาจาก
--   nextInvoiceNumber (server/admin/charge-drafts.js) และ nextReceiptNumber (server/admin/invoice-receipts.js):
--   เลขล่าสุดในตาราง + 1 ภายใต้ advisory lock ใน transaction เดียวกับเอกสาร จึงคืนเลขเมื่อออกเอกสารไม่สำเร็จ
--   sequence เดินหน้าอย่างเดียวและไม่รู้เลขในตาราง ถ้ามีโค้ดกลับไปเรียกโดยไม่ตั้งใจ เลขจะซ้ำหรือข้าม จึงลบทิ้ง
--   ไม่มีตารางหรือคอลัมน์ใดอ้างถึง (ไม่ใช่ DEFAULT ของคอลัมน์ใด) · สิทธิ์ USAGE ของ chounngang_admin หายไปพร้อมกัน
--   ไม่แตะใบแจ้งหนี้และใบเสร็จที่ออกไปแล้ว · ไม่มี IF EXISTS และไม่มี CASCADE: ถ้ายังมีอะไรผูกอยู่ migration จะหยุด

BEGIN;

DROP SEQUENCE pay.shop_invoice_number;
DROP SEQUENCE pay.shop_receipt_number;

COMMIT;
