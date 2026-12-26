/* A booking's status in words, and what is next for it ("อีก 6 วันถึงวันรับรถ"): the same for the traveller and the shop. */
import { diffDays, today } from './data/catalog.js';
import { T } from './i18n.js';

/** what a booking costs the traveller in all: the rent and its booking fee (none on one from before the fee) */
export const payTotalOf = (b) => b.total + (b.bookingFee || 0);
export const unpaid = (b) => b.status === 'awaiting_payment' || b.status === 'payment_expired';   // held, or let go: its page is #/booking-payment
/** '#/booking-payment/<ref>' in place of a booking's own page while it is not paid for (links that were sent say trips/<ref>): what became of its money is
    said there. null: the page asked for. bookingOf(ref) → the booking as this tab knows it */
export const payPageFor = (path, bookingOf) => { const id = /^trips\/([^/?]+)$/.exec(path)?.[1], b = id && bookingOf(decodeURIComponent(id)); return b && unpaid(b) ? `#/booking-payment/${encodeURIComponent(b.id)}` : null; };
export const STATUS = { awaiting_payment: [T('รอจ่ายค่าจอง'), 'warn'], payment_expired: [T('หมดเวลาจ่าย'), 'plain'],
  confirmed: [T('ยืนยันแล้ว'), 'good'], riding: [T('กำลังเช่า'), 'accent'], done: [T('คืนรถแล้ว'), 'plain'], noshow: [T('ไม่มารับรถ'), 'bad'], cancelled: [T('ยกเลิกแล้ว'), 'bad'] };

/** "อีก 6 วันถึงวันรับรถ" and the like */
export function when(b) {
  const t = today();
  if (b.status === 'riding') { const n = diffDays(t, b.to); return n > 0 ? T(n === 1 ? 'คืนรถในอีก {n} วัน·1' : 'คืนรถในอีก {n} วัน', { n }) : n === 0 ? T('คืนรถวันนี้') : T('เลยกำหนดคืนรถ'); }
  if (b.status === 'confirmed') { const n = diffDays(t, b.from); return n > 1 ? T('อีก {n} วันถึงวันรับรถ', { n }) : n === 1 ? T('รับรถพรุ่งนี้') : n === 0 ? T('รับรถวันนี้') : T('ถึงกำหนดรับรถแล้ว'); }
  return '';
}
