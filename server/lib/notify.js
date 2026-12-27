/* What goes in the traveller's bell (core.notifications). Changes the traveller makes are written as their own rows (RLS lets
   them); what the shop does to a booking or a reply from the shop goes through core.notify_customer (db/migrations/0007),
   which only reaches the customer of that shop's own booking or conversation and sets the link itself.
   The traveller's rows are in their account's language, like their emails; the shop's bell (shop-bell.js) is Thai. */
import { exactBaht } from '../../src/data/baht.js';
import { shownName } from './shop-text.js';

const fmt = (locale) => new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' });
const WHEN = fmt('th-TH'), WHEN_EN = fmt('en-GB');
export const when = (d, en = false) => (en ? WHEN_EN.format(new Date(d)) : `${WHEN.format(new Date(d))} น.`);
export const bikes = (b) => (b.items || []).map((i) => `${i.quantity > 1 ? `${i.quantity}× ` : ''}${i.modelName}`).join(', ');
export const baht = (satang) => exactBaht(Number(satang) / 100);
/** "วันนี้" / "พรุ่งนี้" by the calendar in Thailand, or '' for another day: a reminder may go out on the day itself */
export const dayWord = (at, en = false, now = Date.now()) => {
  const d = (t) => Math.floor((new Date(t).getTime() + 7 * 36e5) / 864e5), n = d(at) - d(now);
  return n === 0 ? (en ? 'today' : 'วันนี้') : n === 1 ? (en ? 'tomorrow' : 'พรุ่งนี้') : '';
};
const shopOf = shownName;   // never a phone, LINE or link a shop put in its name

/** " · กำลังคืนค่าจอง ฿72 เข้าช่องทางที่จ่าย": what became of a paid booking fee, or ''. On its way, never "sent": that is a row of its own
    (refund_sent). Each way by itself: hand, what the team transfers (0148) · pretend, what was paid on a test machine: there is no money */
export const feeWords = (fee, en) => (!fee?.paid ? '' : fee.refund ? [
  fee.refund > (fee.hand || 0) + (fee.pretend || 0) && (en ? ` · Refunding your ${baht(fee.refund - (fee.hand || 0) - (fee.pretend || 0))} booking fee the way you paid` : ` · กำลังคืนค่าจอง ${baht(fee.refund - (fee.hand || 0) - (fee.pretend || 0))} เข้าช่องทางที่จ่าย`),
  fee.hand > 0 && (en ? ` · Our team will transfer ${baht(fee.hand)} to the bank account you give on your booking page` : ` · ทีมงานจะโอนคืนค่าจอง ${baht(fee.hand)} เข้าบัญชีที่คุณใส่ในหน้าการจอง`),
  fee.pretend > 0 && (en ? ` · Booking fee refund ${baht(fee.pretend)} (pretended, no real money)` : ` · คืนค่าจอง ${baht(fee.pretend)} (จำลอง ไม่มีเงินจริง)`)].filter(Boolean).join('')
  : (en ? ` · Booking fee ${baht(fee.paid)} not refunded` : ` · ไม่คืนค่าจอง ${baht(fee.paid)}`));
/** what was paid of a booking's fee and is owed back (null: none, or a shop is asking: RLS) */
export const feeBack = async (tx, bookingId) => (await tx`select f.paid_amount as paid, coalesce(r.amount, 0)::bigint as refund, coalesce((pay.ways_for_me(f.booking_id) ->> 'hand')::bigint, 0) as hand, coalesce((pay.ways_for_me(f.booking_id) ->> 'pretend')::bigint, 0) as pretend from booking.booking_fees f left join booking.fee_refunds r on r.booking_id = f.booking_id
  where f.booking_id = ${bookingId} and f.paid_at is not null`)[0] ?? null;

/* why a payment is not used, in a few words */
const RETURNING = {
  th: { twice: 'มีเงินเข้าซ้ำสำหรับรายการนี้', cancelled: 'การจองนี้ยกเลิกแล้ว', dates: 'ไม่ได้เปลี่ยนวัน การจองเดิมไม่เปลี่ยน', part: 'ไม่ได้ต่อวันเพิ่ม กำหนดคืนรถเหมือนเดิม', late: 'เงินเข้าหลังหมดเวลา ยืนยันการจองให้ไม่ได้' },
  en: { twice: 'You paid twice for this', cancelled: 'This booking was cancelled', dates: 'The dates were not changed. Your booking is as it was', part: 'No days were added. The return time is as it was', late: 'It came after the time to pay, and the booking could not be confirmed' },
};
/** the difference of new dates: { amount, hand }, to the card, and by the team where the payment is too old for that (0148) */
const backWords = ({ amount, hand = 0 }, en) => [amount > hand && (en ? `Refunding ${baht(amount - hand)} to your card` : `กำลังคืน ${baht(amount - hand)} เข้าบัตร`),
  hand > 0 && (en ? `Our team will transfer ${baht(hand)} to the bank account you give on your booking page` : `ทีมงานจะโอนคืน ${baht(hand)} เข้าบัญชีที่คุณใส่ในหน้าการจอง`)].filter(Boolean).join(' · ');
/** the traveller's own change to a booking (b: bookingDetail) → a row in their bell */
const SELF = {
  /* a payment came in and is not used for the booking (pay/settle.js): on its way back, never "sent" · x: { amount, why } */
  fee_returning: (b, en, x) => (en ? { title: 'We received your payment and are refunding it', body: `${b.refNo} · ${baht(x.amount)} in full · ${RETURNING.en[x.why]}` }
    : { title: 'ได้รับเงินแล้ว กำลังคืนให้คุณ', body: `${b.refNo} · คืนเต็มจำนวน ${baht(x.amount)} · ${RETURNING.th[x.why]}` }),
  /* a payment that a person has to look at first: never why, and nothing of what will come of it */
  fee_checking: (b, en) => (en ? { title: 'We received your payment and are checking it', body: `${b.refNo} · You don’t need to pay again. We will email you the result` }
    : { title: 'ได้รับเงินแล้ว กำลังตรวจสอบ', body: `${b.refNo} · ไม่ต้องจ่ายซ้ำ เราจะส่งอีเมลบอกผล` }),
  refund_sent: (b, en, x) => (en ? { title: 'We sent your refund', body: `${b.refNo} · ${baht(x.amount)} to the card or account you paid with. Your bank is processing it` }
    : { title: 'ส่งเงินคืนเข้าช่องทางเดิมแล้ว', body: `${b.refNo} · ${baht(x.amount)} · ธนาคารกำลังดำเนินการ` }),
  /* a refund the team transfers (0148; routes/customer.js queuePayoutMail) */
  payout_ask: (b, en, x) => (en ? { title: 'Add a bank account for your refund', body: `${b.refNo} · We will transfer ${baht(x.amount)} to it` }
    : { title: 'ใส่บัญชีรับเงินคืน', body: `${b.refNo} · ทีมงานจะโอนคืน ${baht(x.amount)} เข้าบัญชีที่คุณใส่` }),
  payout_account: (b, en, x) => (en ? { title: x.changed ? 'Your refund account was changed' : 'Your refund account is saved', body: `${b.refNo} · ${x.bank}, ending ${x.last4}. Not you? Change it on your booking page now and contact us` }
    : { title: x.changed ? 'เปลี่ยนบัญชีรับเงินคืนแล้ว' : 'บันทึกบัญชีรับเงินคืนแล้ว', body: `${b.refNo} · ${x.bank} ลงท้าย ${x.last4} · ถ้าไม่ใช่คุณ เปลี่ยนบัญชีในหน้าการจองทันที แล้วแจ้งทีมงาน` }),
  payout_done: (b, en, x) => (en ? { title: 'We transferred your refund', body: `${b.refNo} · ${baht(x.amount)} to ${x.bank}, ending ${x.last4}` }
    : { title: 'โอนเงินคืนให้คุณแล้ว', body: `${b.refNo} · ${baht(x.amount)} เข้า ${x.bank} ลงท้าย ${x.last4}` }),
  payout_failed: (b, en, x) => (en ? { title: 'The transfer did not go through', body: `${b.refNo} · Add another bank account so we can transfer ${baht(x.amount)}` }
    : { title: 'โอนเงินคืนไม่สำเร็จ', body: `${b.refNo} · ใส่บัญชีใหม่เพื่อให้ทีมงานโอนคืน ${baht(x.amount)}` }),
  /* x.why: the kind of reason, never what the team typed (0166) */
  payout_refused: (b, en, x) => (en ? { title: 'Add another bank account for your refund', body: `${b.refNo} · ${{ name: 'The account name does not match the name on the booking', not_theirs: 'We were told that you did not add this account. Check your account’s security' }[x.why] ?? 'We can’t use the account you gave'}` }
    : { title: 'ขอบัญชีใหม่สำหรับเงินคืน', body: `${b.refNo} · ${{ name: 'ชื่อบัญชีไม่ตรงกับชื่อผู้จอง', not_theirs: 'มีคนแจ้งว่าคุณไม่ได้ใส่บัญชีนี้เอง ตรวจความปลอดภัยของบัญชีคุณ' }[x.why] ?? 'ใช้บัญชีที่ใส่ไว้ไม่ได้'}` }),
  confirmed: (b, en, x) => (x?.late ? (en ? { title: 'We received your payment. Your booking is confirmed', body: `${shopOf(b, en)} · ${bikes(b)} · Pick-up ${when(b.pickAt, en)}` }
    : { title: 'ได้รับเงินแล้ว ยืนยันการจองให้คุณแล้ว', body: `${shopOf(b)} · ${bikes(b)} · รับรถ ${when(b.pickAt)}` }) : en ? { title: `${shopOf(b, en)} confirmed your booking`, body: `${bikes(b)} · Pick-up ${when(b.pickAt, en)}` }
    : { title: `${shopOf(b)} ยืนยันการจองของคุณแล้ว`, body: `${bikes(b)} · รับรถ ${when(b.pickAt)}` }),
  /* x.feeBack: { amount, fee } when the booking fee came out lower (0143): on its way back, never "sent" */
  dates_changed: (b, en, x) => (en ? { title: 'Your booking dates are changed', body: `${shopOf(b, en)} · Pick-up ${when(b.pickAt, en)} · Return ${when(b.returnAt, en)}${x?.feeBack ? ` · Booking fee is now ${baht(x.feeBack.fee)}. ${backWords(x.feeBack, true)}` : ''}` }
    : { title: 'เปลี่ยนวันที่การจองแล้ว', body: `${shopOf(b)} · รับรถ ${when(b.pickAt)} · คืนรถ ${when(b.returnAt)}${x?.feeBack ? ` · ค่าจองใหม่ ${baht(x.feeBack.fee)} ${backWords(x.feeBack, false)}` : ''}` }),
  /* the booking fee: what is going back (never "sent"), or that it is not · x.fee: { paid, refund, pretend }, null without one */
  cancelled: (b, en, x) => (en ? { title: b.cancelledBy === 'shop' ? `${shopOf(b, en)} cancelled your booking` : 'Your booking is cancelled',
    body: `${shopOf(b, en)} · ${b.refNo}${x.cancelFee ? ` · Cancellation fee ${baht(x.cancelFee)}` : ' · No cancellation fee'}${feeWords(x.fee, en)}` }
    : { title: b.cancelledBy === 'shop' ? `${shopOf(b)} ยกเลิกการจองของคุณ` : 'ยกเลิกการจองแล้ว',
      body: `${shopOf(b)} · ${b.refNo}${x.cancelFee ? ` · ค่ายกเลิก ${baht(x.cancelFee)}` : ' · ไม่มีค่ายกเลิก'}${feeWords(x.fee, en)}` }),
  part_added: (b, en, { extension: e }) => (en ? { title: 'Your rental is longer', body: `Return ${when(e.returnAt, en)} · Pay ${baht(e.amount)} more at the shop` }
    : { title: 'จองวันที่ต่อเพิ่มแล้ว', body: `คืนรถ ${when(e.returnAt)} · จ่ายที่ร้านเพิ่ม ${baht(e.amount)}` }),
  addons_added: (b, en, x) => (en ? { title: 'Add-ons added', body: `${shopOf(b, en)} · ${(x.added || []).map((a) => a.nameEn || a.name).join(', ')} · Pay at the shop ${baht(x.addedAmount || 0)}` }
    : { title: 'เพิ่มบริการเสริมแล้ว', body: `${shopOf(b)} · ${(x.added || []).map((a) => a.name).join(', ')} · จ่ายที่ร้าน ${baht(x.addedAmount || 0)}` }),
  overbooked: (b, en) => (en ? { title: `${shopOf(b, en)} can't confirm your bike yet`, body: 'Cancel for free, or move to another shop with bikes free, from your booking' }
    : { title: `${shopOf(b)} ยังยืนยันรถให้ไม่ได้`, body: 'ยกเลิกฟรี หรือย้ายไปร้านอื่นที่มีรถว่างได้จากหน้าการจอง' }),
};
export async function notifySelf(tx, kind, b, extra = {}, user = null) {   // user: the traveller, when it is the team that does it
  const n = SELF[kind]?.(b, b.customerLanguage === 'en', extra);
  if (!n) return;
  await tx`insert into core.notifications (user_id, kind, title, body, link, created_by)
           values (coalesce(${user}::uuid, app.user_id()), 'booking', ${n.title}, ${n.body}, ${`#/trips/${b.refNo}`}, app.user_id())`;
}

/** does the customer of this shop's booking read English? Their account is hidden from the shop */
export const guestReadsEn = async (tx, bookingId) => (await tx`select booking.customer_language(${bookingId}) as l`)[0].l === 'en';

/** what the shop did to a booking: pickup, return, no-show (b: bookingDetail after the change) */
const STEP = {
  picked_up: (b, en) => ['booking', ...(en ? [`Your rental with ${shopOf(b, en)} has started`, `${bikes(b)} · Return ${when(b.returnAt, en)}. Ride safely`]
    : [`เริ่มเช่ากับ ${shopOf(b)} แล้ว`, `${bikes(b)} · คืนรถ ${when(b.returnAt)} ขับขี่ปลอดภัย`])],
  returned: (b, en) => ['review', ...(en ? [`Bike returned to ${shopOf(b, en)}`, 'How was it? Rate the shop to help other travellers choose']
    : [`คืนรถที่ ${shopOf(b)} เรียบร้อย`, 'การเช่าเป็นอย่างไรบ้าง ให้คะแนนร้านช่วยนักเดินทางคนอื่นตัดสินใจ'])],
  no_show: (b, en) => ['booking', ...(en ? [`${shopOf(b, en)} recorded that you didn't pick up the bike`, 'If this is wrong, message the shop from this booking']
    : [`${shopOf(b)} บันทึกว่าคุณไม่ได้มารับรถ`, 'ถ้าไม่ถูกต้อง ส่งข้อความถึงร้านจากหน้าการจองนี้'])],
};
export async function notifyStep(tx, b) {
  const n = STEP[b.status]?.(b, await guestReadsEn(tx, b.id));
  if (n) await tx`select core.notify_customer(${b.id}, null, ${n[0]}, ${n[1]}, ${n[2]})`;
}

/** what the shop does about a booking it has no bike for (0093) or had none for in its PMS, in the traveller's language.
    The amount of the booking fee is on their booking page and in their email: the shop's session cannot read it */
const SHOP_SIDE = {
  cannot_supply: (b, en) => (en ? [`${shopOf(b, en)} can't give you the bike you booked`, 'Move to another shop with no new booking fee, or cancel, from your booking. Choose before the pick-up time']
    : [`${shopOf(b)} จัดรถให้คุณไม่ได้`, 'ย้ายไปร้านอื่นโดยไม่เสียค่าจองเพิ่ม หรือยกเลิกได้จากหน้าการจอง เลือกก่อนถึงเวลารับรถ']),
  supplied: (b, en) => (en ? [`${shopOf(b, en)} has your bike after all`, 'Your booking goes ahead as it was'] : [`${shopOf(b)} จัดรถให้คุณแล้ว`, 'การจองของคุณเป็นไปตามเดิม']),
  cancelled: (b, en) => (en ? [`${shopOf(b, en)} cancelled your booking`, `${b.refNo} · Nothing to pay the shop. See your booking fee on the booking page`]
    : [`${shopOf(b)} ยกเลิกการจองของคุณ`, `${b.refNo} · ไม่มีค่ายกเลิก ดูเรื่องค่าจองได้ที่หน้าการจอง`]),
};
export async function notifyShopSide(tx, kind, b) {
  const [title, text] = SHOP_SIDE[kind](b, await guestReadsEn(tx, b.id));
  await tx`select core.notify_customer(${b.id}, null, 'booking', ${title}, ${text})`;
}

/** a reply from the shop (nameTh, nameEn), its contacts already hidden (or { th, en }): one row per conversation while unread (core.notify_customer folds them) */
export async function notifyReply(tx, threadId, shop, text, { first = false } = {}) {   // first: the shop writes and nothing was asked
  const en = (await tx`select msg.customer_language(${threadId}) as l`)[0].l === 'en', said = typeof text === 'string' ? text : text[en ? 'en' : 'th'];
  const body = said.length > 140 ? `${said.slice(0, 139)}…` : said;
  const name = shownName(shop, en);
  await tx`select core.notify_customer(null, ${threadId}, 'message', ${en ? (first ? `Message from ${name}` : `${name} replied to your message`) : first ? `ข้อความจาก ${name}` : `${name} ตอบข้อความของคุณ`}, ${body})`;
}
