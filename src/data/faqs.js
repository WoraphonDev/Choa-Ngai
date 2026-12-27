/* คำถามที่พบบ่อย: on the real backend the help page reads /api/faqs (content.faqs, 0063, edited in หลังบ้าน ›
   คำถามที่พบบ่อย). DEMO_FAQS are the same questions the migration starts with, for the demo without a server.
   An answer may carry links, [words](target) with target partner:<route>, customer:<route>, #/<route> or https://…,
   and {a setting's key}, shown as its value now (src/config.js SETTINGS). {refund.time} is how long a refund takes, in the
   answer's language, from the one place it is written (refund-time.js). */
import { SETTINGS } from '../config.js';
import { choicesOf } from './choices.js';
import { REFUND_TIME } from './refund-time.js';

export const DEMO_FAQS = [
 {
  "code": "guaranteed",
  "groupCode": "booking",
  "questionTh": "จองแล้วได้รถแน่นอนไหม",
  "questionEn": "Is my bike guaranteed once I book?",
  "answerTh": "ได้ เมื่อจ่ายค่าจองแล้ว การจองยืนยันทันทีจากจำนวนรถว่างของร้าน ระบบกันรถไว้ให้ {booking.hold_minutes} นาทีระหว่างที่คุณจ่าย แล้วคุณจะได้หมายเลขการจองและรหัส PIN ไว้แจ้งร้านตอนรับรถ ถ้าร้านจัดรถให้ไม่ได้ คุณย้ายไปร้านอื่นได้โดยไม่เสียค่าจองเพิ่ม หรือยกเลิกและได้ค่าจองคืนเต็มจำนวน",
  "answerEn": "Yes. Once you pay the booking fee, your booking is confirmed at once from the shop's live availability. We hold the bikes for {booking.hold_minutes} minutes while you pay, and then you get a booking number and a PIN to give the shop at pick-up. If the shop can't provide the bike, you can move to another shop with no extra booking fee, or cancel and get the booking fee back in full.",
  "questionZh": "预订后一定有车吗？",
  "answerZh": "是的。支付预订费后，预订会按商家的实时库存立即确认。付款期间我们为您保留车辆 {booking.hold_minutes} 分钟，付款后您会收到预订编号和一个 PIN 码，取车时交给商家。如果商家无法提供车辆，您可以换到其他商家而无需再付预订费，或取消并获得预订费全额退款。",
  "showsWhen": null,
  "sortOrder": 1
 },
 {
  "code": "price_includes",
  "groupCode": "booking",
  "questionTh": "ราคาที่เห็นรวมอะไรบ้าง",
  "questionEn": "What's included in the price?",
  "answerTh": "รวมค่าเช่า ค่าจอง (รวมค่าธรรมเนียมชำระเงินแล้ว) หมวกกันน็อก 1 ใบ ประกัน พ.ร.บ. และภาษี ค่าจองจ่ายออนไลน์ตอนจอง ค่าเช่าจ่ายที่ร้าน ส่วนเงินมัดจำจ่ายที่ร้านและได้คืนเมื่อคืนรถ",
  "answerEn": "Includes the rental, the booking fee (payment charges included), one helmet, compulsory insurance and taxes. You pay the booking fee online when you book and the rental at the shop. The deposit is paid at the shop and refunded when you return the bike.",
  "questionZh": "价格包含哪些？",
  "answerZh": "包含租金、预订费（已含支付手续费）、一顶头盔、强制保险和税费。预订费在预订时在线支付，租金到店支付。押金在店里支付，还车时退还。",
  "showsWhen": null,
  "sortOrder": 2
 },
 {
  "code": "rental_days",
  "groupCode": "booking",
  "questionTh": "วันเช่านับอย่างไร",
  "questionEn": "How are rental days counted?",
  "answerTh": "นับเป็นรอบ 24 ชั่วโมงจากเวลารับรถ เช่น รับ 10:00 น. คืน 10:00 น. อีก 3 วันถัดไป = 3 วัน หากคืนช้ากว่าเวลารับเกิน {booking.late_day_minutes} นาที นับเพิ่ม 1 วัน",
  "answerEn": "Days are counted in 24-hour blocks from pick-up. For example, pick up at 10:00 and return at 10:00 three days later = 3 days. Returning more than {booking.late_day_minutes} minutes after the pick-up time adds one day.",
  "questionZh": "租期天数怎么计算？",
  "answerZh": "从取车时间起每 24 小时算一天。例如 10:00 取车，三天后 10:00 还车 = 3 天。还车比取车时间晚超过 {booking.late_day_minutes} 分钟，加算 1 天。",
  "showsWhen": null,
  "sortOrder": 3
 },
 {
  "code": "several_bikes",
  "groupCode": "booking",
  "questionTh": "เช่าหลายคันในการจองเดียวได้ไหม",
  "questionEn": "Can I rent several bikes in one booking?",
  "answerTh": "ได้ เลือกจำนวนของแต่ละรุ่นและแพ็กเกจในรายการรถที่ว่างของร้าน แล้วจองรวมกันครั้งเดียว",
  "answerEn": "Yes. Choose the number of each model and plan in the shop's list of available bikes, then book them together.",
  "questionZh": "一笔预订可以租多辆车吗？",
  "answerZh": "可以。在商家的可租车辆列表中选择每个车型和套餐的数量，然后一起预订。",
  "showsWhen": null,
  "sortOrder": 4
 },
 {
  "code": "pay_online",
  "groupCode": "payment",
  "questionTh": "ต้องจ่ายเงินตอนจองไหม",
  "questionEn": "Do I have to pay when I book?",
  "answerTh": "จ่ายเฉพาะค่าจองตอนจอง เพื่อยืนยันการจอง ด้วยบัตรหรือพร้อมเพย์บนหน้าของผู้ให้บริการชำระเงิน เว็บเราไม่เห็นและไม่เก็บเลขบัตร ส่วนค่าเช่าจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง)",
  "answerEn": "Only the booking fee, to confirm the booking, by card or PromptPay on the payment provider's page. We never see or keep your card number. You pay the rental at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop).",
  "questionZh": "预订时需要付款吗？",
  "answerZh": "预订时只需支付预订费以确认预订，在支付服务商的页面上使用银行卡或 PromptPay 付款。我们看不到也不保存您的卡号。租金在取车时到店支付（现金、银行转账或 PromptPay，直接付给商家）。",
  "showsWhen": "payments_on",
  "sortOrder": 1
 },
 {
  "code": "pay_at_shop",
  "groupCode": "payment",
  "questionTh": "ต้องจ่ายเงินตอนจองไหม",
  "questionEn": "Do I have to pay when I book?",
  "answerTh": "จ่ายเฉพาะค่าจองตอนจอง เพื่อยืนยันการจอง ด้วยบัตรหรือพร้อมเพย์บนหน้าของผู้ให้บริการชำระเงิน เว็บเราไม่เห็นและไม่เก็บเลขบัตร ส่วนค่าเช่าจ่ายที่ร้านตอนรับรถ (เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง)",
  "answerEn": "Only the booking fee, to confirm the booking, by card or PromptPay on the payment provider's page. We never see or keep your card number. You pay the rental at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop).",
  "questionZh": "预订时需要付款吗？",
  "answerZh": "预订时只需支付预订费以确认预订，在支付服务商的页面上使用银行卡或 PromptPay 付款。我们看不到也不保存您的卡号。租金在取车时到店支付（现金、银行转账或 PromptPay，直接付给商家）。",
  "showsWhen": "payments_off",
  "sortOrder": 2
 },
 {
  "code": "paid_not_confirmed",
  "groupCode": "payment",
  "questionTh": "จ่ายแล้วแต่หน้าเว็บยังไม่ยืนยัน ทำอย่างไร",
  "questionEn": "I paid, but the page does not say confirmed. What do I do?",
  "answerTh": "ไม่ต้องจ่ายซ้ำ หน้านั้นจะเปลี่ยนเองเมื่อเงินเข้า และเราส่งอีเมลบอกผล ถ้าเงินเข้าหลังหมดเวลาจ่ายไม่นานและรถยังว่าง เรายืนยันให้ ถ้ายืนยันให้ไม่ได้ เราคืนเงินเต็มจำนวน",
  "answerEn": "Do not pay again. The page changes by itself when the payment comes in, and we email you the result. If the payment comes in shortly after the time to pay and the bikes are still free, we confirm your booking. If we can't confirm it, we refund you in full.",
  "questionZh": "已付款但页面仍未显示确认，怎么办？",
  "answerZh": "请勿重复付款。款项到账后页面会自动更新，我们也会通过电子邮件通知您结果。如果款项在付款时限过后不久到账且车辆仍有空，我们会为您确认预订；如无法确认，我们会全额退款。",
  "showsWhen": null,
  "sortOrder": 2
 },
 {
  "code": "cancel_free",
  "groupCode": "payment",
  "questionTh": "ยกเลิกฟรีถึงเมื่อไร",
  "questionEn": "Until when can I cancel for free?",
  "answerTh": "ยกเลิกฟรีได้จนถึงเวลาที่แต่ละร้านตั้งไว้ก่อนรับรถ และได้ค่าจองคืนเต็มจำนวน เวลาที่แน่นอนแสดงในหน้าร้านและในใบยืนยัน หลังจากนั้นยกเลิกได้แต่ไม่คืนค่าจอง ร้านไม่คิดค่ายกเลิก",
  "answerEn": "You can cancel for free up to the time each shop sets before pick-up, and the booking fee is refunded in full. The exact time shows on the shop page and in your confirmation. After that you can still cancel, but the booking fee is not refunded. The shop charges no cancellation fee.",
  "questionZh": "最晚什么时候可以免费取消？",
  "answerZh": "在每家商家设定的取车前截止时间之前可以免费取消，预订费全额退还。具体时间显示在商家页面和您的确认单中。之后仍可取消，但预订费不予退还。商家不收取取消费。",
  "showsWhen": null,
  "sortOrder": 3
 },
 {
  "code": "refund_when",
  "groupCode": "payment",
  "questionTh": "ได้ค่าจองคืนเมื่อไร",
  "questionEn": "When do I get my booking fee back?",
  "answerTh": "{refund.time}",
  "answerEn": "{refund.time}",
  "questionZh": "预订费什么时候退回？",
  "answerZh": "{refund.time}",
  "showsWhen": null,
  "sortOrder": 3
 },
 {
  "code": "change_dates",
  "groupCode": "payment",
  "questionTh": "เปลี่ยนวันได้ไหม",
  "questionEn": "Can I change dates?",
  "answerTh": "ได้ ก่อนรับรถและก่อนหมดเวลายกเลิกฟรี ในหน้าการจองของฉัน เลือก \"เปลี่ยนวันที่\" ระบบจะตรวจรถว่างและบอกราคาใหม่ก่อนยืนยัน ถ้าค่าจองเพิ่ม อาจต้องจ่ายส่วนต่างก่อนวันใหม่มีผล ถ้าค่าจองลดลงและคุณจ่ายด้วยบัตร เราคืนส่วนต่างเข้าบัตรให้ และบอกยอดก่อนยืนยัน ถ้าคืนเฉพาะส่วนต่างไม่ได้ เช่น จ่ายด้วยพร้อมเพย์ หรือคืนส่วนต่างของการจองนี้ครบ 3 ครั้งแล้ว และไม่ได้ลดจำนวนวัน เลือกได้ว่าจะเปลี่ยนเลยโดยไม่คืนส่วนต่าง หรือยกเลิกแล้วจองใหม่ ถ้าลดจำนวนวัน ให้ยกเลิกแล้วจองใหม่",
  "answerEn": "Yes, before pick-up and while you can still cancel for free. In My bookings, choose \"Change dates\". We check availability and show the new price before you confirm. If the booking fee goes up, you may need to pay the difference before the new dates apply. If it goes down and you paid by card, we refund the difference to your card and show the amount before you confirm. If the difference cannot be refunded by itself, for example when you paid with PromptPay or it was already refunded 3 times for this booking, and you keep as many days, choose: change now without getting the difference back, or cancel and book again. For fewer days, cancel and book again.",
  "questionZh": "可以改日期吗？",
  "answerZh": "可以，但须在取车前且仍在免费取消期限内。在“我的预订”中选择“更改日期”。我们会先确认是否有车并显示新价格，再由您确认。如果预订费增加，您可能需要先支付差额，新日期才会生效。如果预订费减少且您使用银行卡付款，我们会将差额退回您的银行卡，并在您确认前显示金额。如果无法单独退还差额（例如使用 PromptPay 付款，或该预订已退过 3 次差额），而天数没有减少，您可以选择直接改期（差额不退），或取消后重新预订；如果减少天数，请取消后重新预订。",
  "showsWhen": null,
  "sortOrder": 4
 },
 {
  "code": "extend_rental",
  "groupCode": "payment",
  "questionTh": "รับรถแล้ว อยากเช่าต่อทำอย่างไร",
  "questionEn": "Can I keep the bike longer after pick-up?",
  "answerTh": "ได้ หลังรับรถและก่อนถึงเวลาคืนรถ เปิดหน้าการจองแล้วกด \"ขอเช่าต่อ\" หน้านั้นบอกจำนวนวันต่อฟรีที่เหลือ ซึ่งไม่เสียค่าจองเพิ่ม เมื่อร้านยืนยันแล้ววันคืนรถจะเปลี่ยนทันที ถ้าต่อเกินวันฟรี จ่ายค่าจองเฉพาะวันที่เกินในเว็บ โดยเห็นยอดก่อนกด วันที่เกินยกเลิกหรือเปลี่ยนวันไม่ได้ และไม่คืนค่าจอง ค่าเช่าของวันที่ต่อทั้งหมดจ่ายที่ร้าน",
  "answerEn": "Yes, after pick-up and before your return time. Open your booking and choose \"Ask for more days\". It shows how many free extra days you have left, with no extra booking fee. Your return time changes as soon as the shop agrees. To go past the free days, you pay a booking fee here for those days only, and you see the amount first. Those days cannot be cancelled or moved, and their booking fee is not refunded. You pay the rental for all the added days at the shop.",
  "questionZh": "取车后可以续租吗？",
  "answerZh": "可以，须在取车后、还车时间之前。打开您的预订并选择续租，页面会显示剩余的免费续租天数，这些天数无需再付预订费。商家同意后，还车时间立即更新。如需超出免费天数，只需在网站上为超出的天数支付预订费，付款前会显示金额。超出的天数不能取消或更改日期，预订费不予退还。所有续租天数的租金均在店内支付。",
  "showsWhen": null,
  "sortOrder": 5
 },
 {
  "code": "documents",
  "groupCode": "pickup",
  "questionTh": "ต้องใช้เอกสารอะไร",
  "questionEn": "What documents do I need?",
  "answerTh": "บัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ตัวจริง ชาวต่างชาติใช้ใบขับขี่สากล (IDP) ประเภท A รถ 400 cc ขึ้นไป หรือกำลัง 35 กิโลวัตต์ขึ้นไป ต้องมีใบขับขี่บิ๊กไบค์",
  "answerEn": "ID card or passport and an original motorcycle licence. Visitors from abroad need an International Driving Permit (IDP) with category A. Bikes of 400 cc or more, or 35 kW or more, need a big-bike licence.",
  "questionZh": "需要带哪些证件？",
  "answerZh": "身份证或护照，以及摩托车驾照原件。外国游客需要持有含 A 类的国际驾照（IDP）。排量 400cc 及以上或功率 35 千瓦及以上的摩托车需要大排量摩托车驾照。",
  "showsWhen": null,
  "sortOrder": 1
 },
 {
  "code": "passport",
  "groupCode": "pickup",
  "questionTh": "ร้านยึดพาสปอร์ตไหม",
  "questionEn": "Do shops keep my passport?",
  "answerTh": "ร้านที่มีป้าย \"ไม่ยึดพาสปอร์ต\" ใช้สำเนาและเงินมัดจำแทน กรองร้านแบบนี้ได้ในหน้าผลการค้นหา",
  "answerEn": "Shops marked \"No passport held\" take a copy and a deposit instead. You can filter for them in the search results.",
  "questionZh": "商家会扣押我的护照吗？",
  "answerZh": "标有“不扣押护照”的商家会改为复印证件并收取押金。您可以在搜索结果中筛选这些商家。",
  "showsWhen": null,
  "sortOrder": 2
 },
 {
  "code": "breakdown",
  "groupCode": "pickup",
  "questionTh": "ถ้ารถมีปัญหาระหว่างทาง",
  "questionEn": "If the bike has a problem on the road",
  "answerTh": "โทรหาร้านจากเบอร์ในใบยืนยัน ร้านที่มีบริการช่วยเหลือฉุกเฉิน 24 ชม. จะส่งช่างหรือเปลี่ยนรถให้ หากติดต่อร้านไม่ได้ ทีมงานของเราช่วยประสานให้",
  "answerEn": "Call the shop on the number in your confirmation. Shops with 24-hour roadside assistance will send a mechanic or swap the bike. If you can't reach the shop, our team will help.",
  "questionZh": "路上车子出问题怎么办？",
  "answerZh": "请拨打确认单上的商家电话。提供 24 小时道路救援的商家会派技师前来或为您换车。如果联系不上商家，我们的团队会协助您。",
  "showsWhen": null,
  "sortOrder": 3
 },
 {
  "code": "shop_fee",
  "groupCode": "shop",
  "questionTh": "ลงทะเบียนร้านมีค่าใช้จ่ายไหม",
  "questionEn": "Does it cost anything to list a shop?",
  "answerTh": "ไม่มีค่าแรกเข้าและค่ารายเดือน ค่าธรรมเนียมและเงื่อนไขทั้งหมดอยู่ในหน้าลงทะเบียนร้านเช่า [ไปหน้าลงทะเบียนร้านเช่า](partner:join)",
  "answerEn": "No sign-up or monthly fees. All fees and terms are on the shop sign-up page. [Go to shop sign-up](partner:join)",
  "questionZh": "商家入驻需要付费吗？",
  "answerZh": "没有注册费或月费。所有费用和条款都在商家注册页面上。[前往商家注册](partner:join)",
  "showsWhen": null,
  "sortOrder": 1
 },
 {
  "code": "walk_ins",
  "groupCode": "shop",
  "questionTh": "กันรถซ้อนกับลูกค้าหน้าร้านอย่างไร",
  "questionEn": "How do you avoid double-booking with walk-in customers?",
  "answerTh": "กดปุ่ม \"เช่าหน้าร้าน\" ในเว็บร้าน เลือกรุ่น จำนวนคัน และวันรับ-คืน ลูกค้าในเว็บจะเห็นรถว่างลดลงเฉพาะวันนั้นทันที เมื่อรถกลับมาให้กดรับคืน ถ้าเลยกำหนดแล้วยังไม่กด ระบบกันรถคันนั้นไว้วันนี้และพรุ่งนี้ไปเรื่อยๆ จนกว่าร้านจะกดรับคืนหรือเช่าต่อ ไม่มีค่าใช้จ่าย และไม่ต้องใส่ชื่อหรือเบอร์ลูกค้า",
  "answerEn": "Press \"Walk-in rental\" on the shop site and choose the model, how many bikes, and the pick-up and return days. Online customers see fewer bikes for those days right away. When a bike comes back, record its return. If it is overdue and not recorded, we keep holding it for today and tomorrow until you record the return or extend the rental. It is free, and you do not need to enter the customer's name or phone number.",
  "questionZh": "如何避免与到店客人重复订车？",
  "answerZh": "在商家网站点击“到店租车”，选择车型、数量以及取车和还车日期，网上客人看到的可租数量会立即减少，且只影响这些日期。车辆归还后请点击确认还车。如果已过还车时间仍未确认，系统会一直为该车保留今天和明天，直到您确认还车或续租。此功能免费，无需填写客人的姓名或电话。",
  "showsWhen": null,
  "sortOrder": 2
 },
 {
  "code": "shop_payments",
  "groupCode": "shop",
  "questionTh": "ลูกค้าจ่ายเงินอย่างไร",
  "questionEn": "How do customers pay?",
  "answerTh": "ลูกค้าจ่ายค่าจองกับเว็บตอนจอง และจ่ายค่าเช่าที่ร้านตอนรับรถ ร้านไม่ต้องเก็บหรือคืนค่าจอง และไม่เห็นยอดค่าจอง ถ้าลูกค้าจ่ายค่าจองไม่ทันเวลา รถกลับมาว่างให้คนอื่นจอง ถ้าเงินเข้าช้าและรถยังว่าง การจองอาจกลับมายืนยันได้ ร้านได้รับแจ้งเหมือนการจองใหม่",
  "answerEn": "Customers pay the booking fee to the website when they book, and the rental at your shop at pick-up. Your shop does not collect or refund the booking fee, and does not see its amount. If a customer does not pay the booking fee in time, the bikes are free for others again. If the payment comes in late and the bikes are still free, the booking may be confirmed after all. You are told as with any new booking.",
  "questionZh": "客人如何付款？",
  "answerZh": "客人在预订时向网站支付预订费，取车时到店支付租金。商家无需收取或退还预订费，也看不到预订费金额。如果客人未按时支付预订费，车辆会重新开放给他人预订。如果款项稍后到账且车辆仍有空，预订可能会恢复确认，商家会像收到新预订一样收到通知。",
  "showsWhen": null,
  "sortOrder": 3
 }
];

/** the questions to show: those for the way people pay now, in their groups' order (catalog.choices 'faq_group') */
export function faqGroups(rows, { payments }) {
  const shown = rows.filter((f) => !f.showsWhen || f.showsWhen === (payments ? 'payments_on' : 'payments_off'));
  return choicesOf('faq_group').map((g) => ({ group: g, items: shown.filter((f) => f.groupCode === g.code).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)) }))
    .filter((x) => x.items.length);
}

/** one language of a question: English falls back to Thai, Chinese to English */
export const faqText = (f, lang, k) => (lang === 'th' ? f[`${k}Th`] : (lang === 'zh' && f[`${k}Zh`]) || f[`${k}En`] || f[`${k}Th`]);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const TARGET = /^(https:\/\/\S+|(partner|customer):[A-Za-z0-9/_?=&#.-]*|#\/[A-Za-z0-9/_?=&.-]*)$/;

/** what an answer may name that is not a setting: key → (lang) → words */
export const NAMED = { 'refund.time': (lang) => REFUND_TIME[lang] ?? REFUND_TIME.en };
const filled = (text, settings, lang) => String(text || '').replace(/\{([a-z_]+\.[a-z_.]+)\}/g, (m, key) => (Object.hasOwn(NAMED, key) ? NAMED[key](lang) : key in settings ? String(settings[key]) : m));
/** an answer as plain text, for structured data: a link is its words. lang: the answer's own */
export const answerText = (text, settings = SETTINGS, lang = 'th') => filled(text, settings, lang).replace(/\[([^\]\n]{1,80})\]\([^)\s]{1,300}\)/g, '$1').replace(/\s*\n\s*/g, ' ').trim();

/** an answer as HTML: escaped, its links drawn (linkTo for the other apps), settings filled in, a paragraph per blank line */
export function answerHtml(text, linkTo, settings = SETTINGS, lang = 'th') {
  return esc(filled(text, settings, lang)).split(/\n{2,}/).map((para) => `<p>${para.replace(/\[([^\]\n]{1,80})\]\(([^)\s]{1,300})\)/g, (m, words, raw) => {
    const to = raw.replace(/&amp;/g, '&');
    if (!TARGET.test(to)) return words;
    const [, app, route] = to.match(/^(partner|customer):(.*)$/) || [];
    const href = app ? linkTo(app, route) : to;
    return `<a href="${esc(href)}"${to.startsWith('https://') ? ' target="_blank" rel="noopener"' : ''}>${words}</a>`;
  }).replace(/\n/g, '<br>')}</p>`).join('');
}
