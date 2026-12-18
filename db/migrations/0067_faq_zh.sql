-- 0067 คำถามที่พบบ่อยภาษาจีน (docs/DATA-SOURCE-AUDIT.md ข้อ 10): 13 ข้อที่เริ่มต้นมาจาก 0063 ยังไม่มีภาษาจีน
--   ใส่เฉพาะข้อที่ยังไม่มีภาษาจีน (ข้อที่ทีมใส่เองแล้วไม่ทับ) · หน้าภาษาจีนยังเป็นร่างจนกว่าจะเปิด seo.zh_reviewed
--   ให้ผู้แปลตรวจในหลังบ้าน › คำถามที่พบบ่อย (ตัวกรอง "ขาดภาษาจีน" จะว่าง)
--   rental_days: จำนวนนาทีที่คืนช้าแล้วนับเพิ่มวัน อ่านจากค่าตั้งค่ากลาง booking.late_day_minutes (0066) แทนการเขียน "1 ชั่วโมง"
--     แก้เฉพาะเมื่อข้อความยังเป็นข้อความเดิมจาก 0063

BEGIN;

UPDATE content.faqs f SET question_zh = z.q, answer_zh = z.a, updated_at = now(), row_version = f.row_version + 1
FROM (VALUES
  ('shop_fee', $z$商家入驻需要付费吗？$z$, $z$没有注册费或月费。所有费用和条款都在商家注册页面上。[前往商家注册](partner:join)$z$),
  ('guaranteed', $z$预订后一定有车吗？$z$, $z$是的。每笔预订都按商家的实时库存即时确认。您会收到预订编号和一个 PIN 码，取车时交给商家。$z$),
  ('documents', $z$需要带哪些证件？$z$, $z$身份证或护照，以及摩托车驾照原件。外国游客需要持有含 A 类的国际驾照（IDP）。400cc 以上的车需要相应等级的驾照。$z$),
  ('pay_online', $z$预订时需要付款吗？$z$, $z$灵活套餐无需预付，取车时在店里付款。特价套餐（优惠幅度由商家设定，显示在商家页面）在预订时付款，且不可退款。$z$),
  ('walk_ins', $z$如何避免与到店客人重复订车？$z$, $z$在商家菜单的车辆日历中，可以调整在售车辆数量或关闭某个车型。客人的搜索结果会立即更新。$z$),
  ('passport', $z$商家会扣押我的护照吗？$z$, $z$标有“不扣押护照”的商家会改为复印证件并收取押金。您可以在搜索结果中筛选这些商家。$z$),
  ('pay_at_shop', $z$预订时需要付款吗？$z$, $z$不需要。目前所有预订都在取车时到店付款（现金、银行转账或 PromptPay，直接付给商家）。在线支付即将推出。$z$),
  ('price_includes', $z$价格包含哪些？$z$, $z$包含租金、一顶头盔、强制保险、税费及所有费用。无预订手续费。押金在店里支付，还车时退还。$z$),
  ('breakdown', $z$路上车子出问题怎么办？$z$, $z$请拨打确认单上的商家电话。提供 24 小时道路救援的商家会派技师前来或为您换车。如果联系不上商家，我们的团队会协助您。$z$),
  ('cancel_free', $z$最晚什么时候可以免费取消？$z$, $z$灵活套餐可在取车前商家设定的时间之前免费取消。具体时间及之后的费用，显示在商家页面的套餐下方和您的确认单中。$z$),
  ('rental_days', $z$租期天数怎么计算？$z$, $z$从取车时间起每 24 小时算一天。例如 10:00 取车，三天后 10:00 还车 = 3 天。还车比取车时间晚超过 {booking.late_day_minutes} 分钟，加算 1 天。$z$),
  ('several_bikes', $z$一笔预订可以租多辆车吗？$z$, $z$可以。在商家的可租车辆列表中选择每个车型和套餐的数量，然后一起预订。$z$),
  ('change_dates', $z$可以改日期吗？$z$, $z$可以。在“我的预订”中选择“更改日期”。我们会先确认是否有车并算出新价格，再由您确认。$z$)
) AS z(code, q, a)
WHERE f.code = z.code AND f.question_zh IS NULL;

UPDATE content.faqs SET answer_th = replace(answer_th, $z$หากคืนช้ากว่าเวลารับเกิน 1 ชั่วโมง นับเพิ่ม 1 วัน$z$, $z$หากคืนช้ากว่าเวลารับเกิน {booking.late_day_minutes} นาที นับเพิ่ม 1 วัน$z$),
                        answer_en = replace(answer_en, $z$Returning more than 1 hour after the pick-up time adds one day.$z$, $z$Returning more than {booking.late_day_minutes} minutes after the pick-up time adds one day.$z$), updated_at = now(), row_version = row_version + 1
WHERE code = 'rental_days' AND (strpos(answer_th, $z$หากคืนช้ากว่าเวลารับเกิน 1 ชั่วโมง นับเพิ่ม 1 วัน$z$) > 0 OR strpos(answer_en, $z$Returning more than 1 hour after the pick-up time adds one day.$z$) > 0);

COMMIT;
