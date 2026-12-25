/* What goes in the traveller's bell (core.notifications). Changes the traveller makes are written as their own rows (RLS lets
   them); what the shop does to a booking or a reply from the shop goes through core.notify_customer (db/migrations/0007),
   which only reaches the customer of that shop's own booking or conversation and sets the link itself.
   The traveller's rows are in their account's language, like their emails; the shop's bell (shop-bell.js) is Thai. */
const fmt = (locale) => new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' });
const WHEN = fmt('th-TH'), WHEN_EN = fmt('en-GB');
export const when = (d, en = false) => (en ? WHEN_EN.format(new Date(d)) : `${WHEN.format(new Date(d))} น.`);
export const bikes = (b) => (b.items || []).map((i) => `${i.quantity > 1 ? `${i.quantity}× ` : ''}${i.modelName}`).join(', ');
export const baht = (satang) => `฿${(Number(satang) / 100).toLocaleString('th-TH')}`;
/** "วันนี้" / "พรุ่งนี้" by the calendar in Thailand, or '' for another day: a reminder may go out on the day itself */
export const dayWord = (at, en = false, now = Date.now()) => {
  const d = (t) => Math.floor((new Date(t).getTime() + 7 * 36e5) / 864e5), n = d(at) - d(now);
  return n === 0 ? (en ? 'today' : 'วันนี้') : n === 1 ? (en ? 'tomorrow' : 'พรุ่งนี้') : '';
};
const shopOf = (b, en) => (en && b.shopNameEn) || b.shopName;

/** the traveller's own change to a booking (b: bookingDetail) → a row in their bell */
const SELF = {
  confirmed: (b, en) => (en ? { title: `${shopOf(b, en)} confirmed your booking`, body: `${bikes(b)} · Pick-up ${when(b.pickAt, en)}` }
    : { title: `${b.shopName} ยืนยันการจองของคุณแล้ว`, body: `${bikes(b)} · รับรถ ${when(b.pickAt)}` }),
  dates_changed: (b, en) => (en ? { title: 'Your booking dates are changed', body: `${shopOf(b, en)} · Pick-up ${when(b.pickAt, en)} · Return ${when(b.returnAt, en)}` }
    : { title: 'เปลี่ยนวันที่การจองแล้ว', body: `${b.shopName} · รับรถ ${when(b.pickAt)} · คืนรถ ${when(b.returnAt)}` }),
  cancelled: (b, en, x) => (en ? { title: b.cancelledBy === 'shop' ? `${shopOf(b, en)} cancelled your booking` : 'Your booking is cancelled',
    body: `${shopOf(b, en)} · ${b.refNo}${x.cancelFee ? ` · Cancellation fee ${baht(x.cancelFee)}` : ' · No cancellation fee'}` }
    : { title: b.cancelledBy === 'shop' ? `${b.shopName} ยกเลิกการจองของคุณ` : 'ยกเลิกการจองแล้ว',
      body: `${b.shopName} · ${b.refNo}${x.cancelFee ? ` · ค่ายกเลิก ${baht(x.cancelFee)}` : ' · ไม่มีค่ายกเลิก'}` }),
  addons_added: (b, en, x) => (en ? { title: 'Add-ons added', body: `${shopOf(b, en)} · ${(x.added || []).map((a) => a.nameEn || a.name).join(', ')} · Pay at the shop ${baht(x.addedAmount || 0)}` }
    : { title: 'เพิ่มบริการเสริมแล้ว', body: `${b.shopName} · ${(x.added || []).map((a) => a.name).join(', ')} · จ่ายที่ร้าน ${baht(x.addedAmount || 0)}` }),
  overbooked: (b, en) => (en ? { title: `${shopOf(b, en)} can't confirm your bike yet`, body: 'Cancel for free, or move to another shop with bikes free, from your booking' }
    : { title: `${b.shopName} ยังยืนยันรถให้ไม่ได้`, body: 'ยกเลิกฟรี หรือย้ายไปร้านอื่นที่มีรถว่างได้จากหน้าการจอง' }),
};
export async function notifySelf(tx, kind, b, extra = {}) {
  const n = SELF[kind]?.(b, b.customerLanguage === 'en', extra);
  if (!n) return;
  await tx`insert into core.notifications (user_id, kind, title, body, link, created_by)
           values (app.user_id(), 'booking', ${n.title}, ${n.body}, ${`#/trips/${b.refNo}`}, app.user_id())`;
}

/** does the customer of this shop's booking read English? Their account is hidden from the shop */
export const guestReadsEn = async (tx, bookingId) => (await tx`select booking.customer_language(${bookingId}) as l`)[0].l === 'en';

/** what the shop did to a booking: pickup, return, no-show (b: bookingDetail after the change) */
const STEP = {
  picked_up: (b, en) => ['booking', ...(en ? [`Your rental with ${shopOf(b, en)} has started`, `${bikes(b)} · Return ${when(b.returnAt, en)}. Ride safely`]
    : [`เริ่มเช่ากับ ${b.shopName} แล้ว`, `${bikes(b)} · คืนรถ ${when(b.returnAt)} ขับขี่ปลอดภัย`])],
  returned: (b, en) => ['review', ...(en ? [`Bike returned to ${shopOf(b, en)}`, 'How was it? Rate the shop to help other travellers choose']
    : [`คืนรถที่ ${b.shopName} เรียบร้อย`, 'การเช่าเป็นอย่างไรบ้าง ให้คะแนนร้านช่วยนักเดินทางคนอื่นตัดสินใจ'])],
  no_show: (b, en) => ['booking', ...(en ? [`${shopOf(b, en)} recorded that you didn't pick up the bike`, 'If this is wrong, message the shop from this booking']
    : [`${b.shopName} บันทึกว่าคุณไม่ได้มารับรถ`, 'ถ้าไม่ถูกต้อง ส่งข้อความถึงร้านจากหน้าการจองนี้'])],
};
export async function notifyStep(tx, b) {
  const n = STEP[b.status]?.(b, await guestReadsEn(tx, b.id));
  if (n) await tx`select core.notify_customer(${b.id}, null, ${n[0]}, ${n[1]}, ${n[2]})`;
}

/** a reply from the shop (nameTh, nameEn), its contacts already hidden (or { th, en }): one row per conversation while unread (core.notify_customer folds them) */
export async function notifyReply(tx, threadId, shop, text) {
  const en = (await tx`select msg.customer_language(${threadId}) as l`)[0].l === 'en', said = typeof text === 'string' ? text : text[en ? 'en' : 'th'];
  const body = said.length > 140 ? `${said.slice(0, 139)}…` : said;
  await tx`select core.notify_customer(null, ${threadId}, 'message', ${en ? `${shop.nameEn || shop.nameTh} replied to your message` : `${shop.nameTh} ตอบข้อความของคุณ`}, ${body})`;
}
