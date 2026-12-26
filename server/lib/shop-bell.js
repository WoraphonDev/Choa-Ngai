/* The shop's bell on /partner/ (core.notifications rows with shop_id, 0037). shop.notify_team writes one row per team member,
   leaving out whoever did it, so a traveller's booking, message, question or review reaches the shop although RLS keeps
   each row to its owner. The links stay inside the shop's site (the function refuses others). */
import { baht, bikes, when } from './notify.js';
import { hideContacts } from './shop-text.js';
import { namesFor } from './guest-name.js';

/* a review or a question is a traveller's words to everyone: the bell, and its email, show it as the shop's page does */
const typed = (event, text) => (['review', 'question'].includes(event) ? hideContacts(text, 'guest') : text);

/** one row per member of the shop (managers: the owner and managers only) · event: what it is in each person's settings
    (shop.notify_prefs, 0060): who turned it off gets no row, and a message, review or question also emails who turned email on */
export const teamBell = (tx, shopId, kind, title, body, link, { managers = false, event = null } = {}) =>
  tx`select shop.notify_team(${shopId}, ${kind}, ${typed(event, title)}, ${typed(event, body) ?? null}, ${link ?? null}, ${managers}, ${event})`;

/** "Lin W." from a full name: enough for the team to know who, without the whole name in every row */
export const shortName = (first, last) => {
  const [a, ...rest] = `${first ?? ''} ${last ?? ''}`.trim().split(/\s+/);
  if (!a) return 'ลูกค้า';
  const b = rest.join(' ');
  return b ? `${a} ${[...b][0]}.` : a;
};
/** the signed-in traveller's short name (their own row in core.users) */
export const myShortName = async (tx) => {
  const [u] = await tx`select display_name from core.users where id = app.user_id()`;
  return shortName(u?.displayName);
};
/** the signed-in traveller as this shop may name them in the chat: "Lin W." once a booking is confirmed, before it the first name alone */
export const myChatName = async (tx, shopId, userId) => shortName((await namesFor(tx, shopId, [userId])).get(userId));
export const clip = (text, n = 140) => (text && text.length > n ? `${text.slice(0, n - 1)}…` : text || '');

/* what happened to a booking (b: bookingDetail after the change), by the same names as the emails (routes/customer.js MAIL) */
const guest = (b) => shortName(b.guest?.firstName, b.guest?.lastName);
const BY = { guest: (b) => `${guest(b)} ยกเลิกการจอง`, shop: (b) => `ร้านยกเลิกการจอง ${b.refNo}`, platform: (b) => `ทีมงานยกเลิกการจอง ${b.refNo}` };
const BOOKING = {
  confirmed: (b) => ['booking', `การจองใหม่ · ${guest(b)}`, `${bikes(b)} · รับรถ ${when(b.pickAt)} · ${baht(b.totalAmount)}`],
  dates_changed: (b) => ['booking', `${guest(b)} เปลี่ยนวันที่การจอง`, `${b.refNo} · รับรถ ${when(b.pickAt)} · คืนรถ ${when(b.returnAt)}`],
  cancelled: (b) => ['booking', (BY[b.cancelledBy] || BY.guest)(b), `${b.refNo} · ${bikes(b)} · รับรถ ${when(b.pickAt)}`],
  addons_added: (b, x = {}) => ['booking', `${guest(b)} เพิ่มบริการเสริม`, `${b.refNo} · ${(x.added || []).map((a) => a.name).join(', ')} · เตรียมไว้ตอนรับรถ`],
  extension_asked: (b, { extension: e }) => ['booking', `${guest(b)} ขอเช่าต่อ ${e.days} วัน${e.overDays ? ` และจะจองเกินวันฟรีอีก ${e.overDays} วัน` : ''}`, `${b.refNo} · คืนรถ ${when(e.returnAt)} · เก็บที่ร้านเพิ่ม ${baht(e.amount)} · ตอบก่อน ${when(e.was)}`],
  part_added: (b, { extension: e }) => ['booking', `${guest(b)} เช่าต่ออีก ${e.days} วัน`, `${b.refNo} · คืนรถ ${when(e.returnAt)} · เก็บที่ร้านเพิ่ม ${baht(e.amount)}`],
  overbooking: (b, x = {}) => ['pms', `จองซ้อน ${b.refNo} ต้องจัดการ`,
    `PMS ไม่มีรถว่างให้ ${(x.short || []).map((s) => `${s.model} ${s.qty} คัน`).join(', ')}${x.deadline ? ` · จัดการก่อน ${when(x.deadline)}` : ''}`],
};
const EVENT = { confirmed: 'booking_new', dates_changed: 'booking_dates', cancelled: 'booking_cancelled', addons_added: 'booking_addons', extension_asked: 'booking_extension', part_added: 'booking_extension', overbooking: 'overbooking' };
export async function bookingBell(tx, kind, b, extra) {
  const n = BOOKING[kind]?.(b, extra);
  if (n) await teamBell(tx, b.shopId, n[0], n[1], n[2], `/partner/#/bookings/${b.refNo}`, { event: EVENT[kind] });
}
