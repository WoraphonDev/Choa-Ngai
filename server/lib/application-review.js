/* ผลตรวจใบสมัครร้าน (0058, docs/CONTENT-AUDIT.md A7, mockup C in output/design/shop-page-commission-reject):
   the reasons the team picks when turning an application down. The applicant reads them in the email and on the join
   page (/partner/#/join), so each is a title and a line that says what it means. Kept in shop.applications.reject_reasons by code. */
export const REJECT_REASONS = {
  docs: ['เอกสารไม่ครบหรืออ่านไม่ออก', 'ส่งบัตรประชาชนและทะเบียนพาณิชย์ที่ชัดเจน'],
  licence: ['ไม่มีใบอนุญาตหรือทะเบียนธุรกิจ', 'ร้านเช่าต้องจดทะเบียนพาณิชย์หรือบริษัท'],
  area: ['ยังไม่เปิดรับในพื้นที่นี้', 'ตอนนี้รับเฉพาะร้านในจุดหมายที่มีในเว็บ'],
  fleet: ['รถน้อยกว่าเกณฑ์', 'ต้องมีรถพร้อมให้เช่าอย่างน้อย 5 คัน'],
  insurance: ['ไม่มีประกันภัยรถ', 'รถทุกคันต้องมี พ.ร.บ. และประกันภาคสมัครใจ'],
  contact: ['ติดต่อไม่ได้', 'โทรและส่งอีเมลแล้วไม่มีคนตอบ'],
  other: ['เหตุผลอื่น', 'ดูข้อความจากทีมงาน'],
};
/** the reasons as the applicant reads them: "title: line", the "other" one only as its title (the message says the rest) */
export const reasonTexts = (codes = []) => (codes || []).filter((k) => REJECT_REASONS[k])
  .map((k) => (k === 'other' ? REJECT_REASONS[k][0] : `${REJECT_REASONS[k][0]}: ${REJECT_REASONS[k][1]}`));
/** days the applicant has to fix and send again */
export const FIX_DAYS = [14, 30];
