/* What goes in the traveller's bell (core.notifications). Changes the traveller makes are written as their own rows (RLS lets
   them); what the shop does to a booking or a reply from the shop goes through core.notify_customer (db/migrations/0007),
   which only reaches the customer of that shop's own booking or conversation and sets the link itself. */
const WHEN = new Intl.DateTimeFormat('th-TH', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
export const when = (d) => `${WHEN.format(new Date(d))} น.`;
export const bikes = (b) => (b.items || []).map((i) => `${i.quantity > 1 ? `${i.quantity}× ` : ''}${i.modelName}`).join(', ');
export const baht = (satang) => `฿${(Number(satang) / 100).toLocaleString('th-TH')}`;

/** the traveller's own change to a booking (b: bookingDetail) → a row in their bell */
const SELF = {
  confirmed: (b) => ({ title: `${b.shopName} ยืนยันการจองของคุณแล้ว`, body: `${bikes(b)} · รับรถ ${when(b.pickAt)}` }),
  dates_changed: (b) => ({ title: 'เปลี่ยนวันที่การจองแล้ว', body: `${b.shopName} · รับรถ ${when(b.pickAt)} · คืนรถ ${when(b.returnAt)}` }),
  cancelled: (b, x = {}) => ({ title: b.cancelledBy === 'shop' ? `${b.shopName} ยกเลิกการจองของคุณ` : 'ยกเลิกการจองแล้ว',
    body: `${b.shopName} · ${b.refNo}${x.cancelFee ? ` · ค่ายกเลิก ${baht(x.cancelFee)}` : ' · ไม่มีค่ายกเลิก'}` }),
  addons_added: (b, x = {}) => ({ title: 'เพิ่มบริการเสริมแล้ว', body: `${b.shopName} · ${(x.added || []).map((a) => a.name).join(', ')} · จ่ายที่ร้าน ${baht(x.addedAmount || 0)}` }),
  overbooked: (b) => ({ title: `${b.shopName} ยังยืนยันรถให้ไม่ได้`, body: 'ยกเลิกฟรี หรือย้ายไปร้านอื่นที่มีรถว่างได้จากหน้าการจอง' }),
};
export async function notifySelf(tx, kind, b, extra) {
  const n = SELF[kind]?.(b, extra);
  if (!n) return;
  await tx`insert into core.notifications (user_id, kind, title, body, link, created_by)
           values (app.user_id(), 'booking', ${n.title}, ${n.body}, ${`#/trips/${b.refNo}`}, app.user_id())`;
}

/** what the shop did to a booking: pickup, return, no-show (b: bookingDetail after the change) */
const STEP = {
  picked_up: (b) => ['booking', `เริ่มเช่ากับ ${b.shopName} แล้ว`, `${bikes(b)} · คืนรถ ${when(b.returnAt)} ขับขี่ปลอดภัย`],
  returned: (b) => ['review', `คืนรถที่ ${b.shopName} เรียบร้อย`, 'การเช่าเป็นอย่างไรบ้าง ให้คะแนนร้านช่วยนักเดินทางคนอื่นตัดสินใจ'],
  no_show: (b) => ['booking', `${b.shopName} บันทึกว่าคุณไม่ได้มารับรถ`, 'ถ้าไม่ถูกต้อง ส่งข้อความถึงร้านจากหน้าการจองนี้'],
};
export async function notifyStep(tx, b) {
  const n = STEP[b.status]?.(b);
  if (n) await tx`select core.notify_customer(${b.id}, null, ${n[0]}, ${n[1]}, ${n[2]})`;
}

/** a reply from the shop: one row per conversation while unread (core.notify_customer folds them) */
export async function notifyReply(tx, threadId, shopName, text) {
  const body = text.length > 140 ? `${text.slice(0, 139)}…` : text;
  await tx`select core.notify_customer(null, ${threadId}, 'message', ${`${shopName} ตอบข้อความของคุณ`}, ${body})`;
}
