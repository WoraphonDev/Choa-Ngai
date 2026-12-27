/* Extending a rental with free days (0099, lib/extension.js).
   The traveller, for their own booking while they have the bikes:
     GET  /bookings/:ref/extension ?to=&drop=   how far it could go, and (with a day and time) what that would be. Changes nothing
     POST /bookings/:ref/extension              { to, drop, expected: { days, totalAmount } } asks the shop · Idempotency-Key as a booking
     POST /bookings/:ref/extension/withdraw     { id }: not wanted any more, until the shop answers
     POST /bookings/:ref/parts                 { to, drop, expected: { days, totalAmount, bookingFee } }: days past the free ones, once those
                                                are used: a booking of its own on to this rental, held while its fee is paid (lib/rental-parts.js)
   Past the free days in one request: expected.over = { days } too. The shop is asked for the free ones, and the rest is booked
   by the traveller after it says yes: nothing of it is held or priced for good before that press.
   Anyone on the shop's team, as with the hand-over and the return:
     POST /partner/bookings/:ref/extension/accept | decline   { id }: the request's number and nothing else; its days and amount
                                                are what the traveller agreed to */
import { z } from 'zod';
import { shopClosed, extendOpen, planOf, stopOf } from '../lib/extension.js';
import { forShop } from '../lib/contact.js';
import { fail } from '../lib/errors.js';
import { body, day, parse, ref, time, uuid } from '../lib/http.js';
import { guestReadsEn, when } from '../lib/notify.js';
import { shownName } from '../lib/shop-text.js';
import { bookingBell } from '../lib/shop-bell.js';
import { keepKey, keyOf, madeBefore } from '../lib/request-key.js';
import { mayCollect } from '../lib/holds.js';
import { addDays } from '../lib/pricing.js';
import { createPart, notAPart, partOut, partsBlocked, pricePart } from '../lib/rental-parts.js';
import { exactBaht } from '../../src/data/baht.js';
import { bookingDetail, queueBookingMail, travellerDetail } from './customer.js';

const At = z.object({ to: day, drop: time });
const AskIn = At.extend({ expected: z.object({ days: z.number().int(), totalAmount: z.number().int(), over: z.object({ days: z.number().int().min(1) }).optional() }) });
const PartIn = At.extend({ expected: z.object({ days: z.number().int(), totalAmount: z.number().int(), bookingFee: z.number().int() }) });
const IdIn = z.object({ id: uuid });
/* asked and withdrawn over and over: the shop's bell says so each time, its mailbox is not there to be filled (as lib/tax-invoice.js NEWS_A_DAY) */
const MAILS_A_DAY = 3;
const stamp = (p) => `${p.to} ${p.drop}:00+07`;

/** what an email says of a request: e a row of booking.extensions, b the booking after the change */
const wordsOf = (b, e) => ({ days: e.days, was: e.fromAt, returnAt: e.returnAt, amount: e.totalAmount, lines: e.lines, ...(e.overDays > 0 && { overDays: e.overDays, overReturnAt: e.overReturnAt }), collect: Number(b.totalAmount) + b.extension.amount + (e.status === 'waiting' ? Number(e.totalAmount) : 0) });

export function customerExtensionRoutes(r, { as, env = process.env, onQueued = () => {}, pay = null }) {
  const own = async (tx, c, lock = false) => {
    const mine = tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.customer_id = ${c.get('userId')}`;
    if (lock) await tx`select b.id from booking.bookings b where ${mine} for update`;
    return await bookingDetail(tx, mine) ?? fail(404, 'unknown_booking');
  };
  /** what asking for `p` would be, as things are now */
  const look = async (tx, b, p) => {
    notAPart(b);
    if (b.status !== 'picked_up') fail(409, 'extension_not_riding', { status: b.status });
    if (b.readAt >= b.returnAt) fail(409, 'extension_too_late');
    const x = await planOf(tx, b.id, p && stamp(p)), { freeDays, usedDays, freeLeft, maxDays, maxAll } = x;
    /* the rules of a new booking, and of a change of dates at a shop closing for good. The free days are the shop's to give */
    const stop = await stopOf(tx, b.id), stopped = !p ? null : stop.last && p.to > stop.last ? { code: 'shop_closes', last: stop.last } : stop.part && x.days > freeLeft ? { code: stop.part } : null;
    const over = !stopped && x.days > freeLeft && x.days <= maxAll ? await pastFree(tx, b, x, stamp(p)) : null;
    return { open: await extendOpen(tx), freeDays, usedDays, freeLeft, maxDays, maxAll, returnAt: b.returnAt, until: new Date(b.returnAt.getTime() + maxDays * 864e5), bikes: b.bikeCount, partStop: stop.part, lastDay: stop.last,
      ...(p && (x.days == null ? { later: false } : { later: true, days: x.days, lines: x.lines, rentAmount: x.rent, addonsAmount: x.addons, totalAmount: x.total, bookingFee: 0,
        shopTotal: Number(b.totalAmount) + b.extension.amount + x.total, closed: await shopClosed(tx, b.shopId, stamp(p)), overFree: x.days > freeLeft, short: x.days > (x.days <= freeLeft ? maxDays : maxAll), stopped, ...over })) };
  };
  /** what `look` found against it, said as a new booking says it */
  const mayGo = ({ stopped: s }) => { if (s) fail(s.code === 'customer_blocked' ? 403 : 409, s.code, s.last ? { last: s.last } : {}); };
  /** the two parts of asking past the free days: { free, over }. free: null once they are used */
  const pastFree = async (tx, b, x, at) => {
    const priced = await pricePart(tx, b, { start: addDays(x.start, x.freeLeft), days: x.days - x.freeLeft }), free = x.freeLeft ? await planOf(tx, b.id, x.freeReturn) : null;
    return { free: free && { days: free.days, returnAt: x.freeReturn, lines: free.lines, totalAmount: free.total }, over: priced && partOut(priced, { from: new Date(x.freeReturn), returnAt: at }), priced };
  };

  r.get('/bookings/:ref/extension', (c) => as(c, async (tx) => {
    const q = c.req.query(), p = q.to || q.drop ? parse(At, q) : null;
    c.header('cache-control', 'no-store');
    const { priced, ...x } = await look(tx, await own(tx, c), p);
    return c.json(x);
  }));

  r.post('/bookings/:ref/extension', async (c) => {
    const { expected, ...p } = parse(AskIn, await body(c)), key = keyOf(c), refNo = parse(ref, c.req.param('ref'));
    const res = await as(c, async (tx) => {
      const uid = c.get('userId'), input = { extend: refNo, ...p, expected };
      const before = await madeBefore(tx, uid, key, input);   // sent again: the booking as it is by now, and nothing asked twice
      if (before) return before.bookingId ? c.json({ booking: await travellerDetail(tx, tx`b.id = ${before.bookingId}`) }) : fail(409, 'request_key_used');
      const b = await own(tx, c, true), x = await look(tx, b, p);
      if (b.extension.waiting) fail(409, 'extension_waiting');
      if (!x.open) fail(409, 'extension_off');
      if (!x.later) fail(422, 'extension_not_later');
      mayGo(x);
      if (x.closed) fail(422, x.closed.code, x.closed);
      if (x.overFree && (!expected.over || !x.freeLeft)) fail(409, 'extension_over_free', { freeLeft: x.freeLeft });   // said to be free and it is not
      if (x.short || (x.overFree && !x.over)) fail(409, 'sold_out', { maxDays: x.maxDays });
      const free = x.free ?? x, days = x.over?.days;
      if (expected.days !== free.days || expected.totalAmount !== free.totalAmount || expected.over?.days !== days) fail(409, 'extension_terms', { days: free.days, totalAmount: free.totalAmount, ...(days && { over: { days } }) });
      await tx`select booking.ask_extension(${b.id}, ${x.free ? x.free.returnAt : stamp(p)}::timestamptz, ${free.days}, ${free.totalAmount}, ${x.free ? stamp(p) : null}::timestamptz)`;
      await keepKey(tx, uid, key, input, { bookingId: b.id });
      const now = await bookingDetail(tx, tx`b.id = ${b.id}`), extension = wordsOf(now, now.extension.waiting);
      const [{ asked }] = await tx`select count(*)::int as asked from booking.extensions where booking_id = ${b.id} and created_at > now() - interval '1 day'`;   // the withdrawn ones too
      if (asked <= MAILS_A_DAY) await queueBookingMail(tx, 'extension_asked', b.id, { bell: false, extension }); else await bookingBell(tx, 'extension_asked', now, { extension });
      return c.json({ booking: await travellerDetail(tx, tx`b.id = ${b.id}`) }, 201);
    });
    onQueued();
    return res;
  });

  r.post('/bookings/:ref/parts', async (c) => {
    const { expected, ...p } = parse(PartIn, await body(c)), key = keyOf(c), refNo = parse(ref, c.req.param('ref'));
    return as(c, async (tx) => {
      if (!(await mayCollect(tx, { env, pay }))) fail(503, 'fee_payments_off');
      const uid = c.get('userId'), input = { part: refNo, ...p, expected }, before = await madeBefore(tx, uid, key, input);
      if (before) return before.bookingId ? c.json({ booking: await travellerDetail(tx, tx`b.id = ${before.bookingId}`) }) : fail(409, 'request_key_used');
      const b = await own(tx, c, true), x = await look(tx, b, p);   // the first booking's row is held from here: a return, or a second press, waits
      if (b.partWaiting) fail(409, 'part_waiting', { ref: b.partWaiting.refNo });
      if (b.extension.waiting) fail(409, 'extension_waiting');
      if (x.freeLeft) fail(409, 'part_free_first', { freeLeft: x.freeLeft });
      if (!x.later) fail(422, 'extension_not_later');
      mayGo(x);
      if (x.closed) fail(422, x.closed.code, x.closed);
      const blocked = await partsBlocked(tx, b.id);
      if (blocked) fail(409, 'too_many_expired_holds', blocked);
      if (x.short || !x.priced) fail(409, 'sold_out', { maxDays: x.maxAll });
      if (expected.days !== x.priced.days || expected.totalAmount !== x.priced.total || expected.bookingFee !== x.priced.fee.fee) fail(409, 'price_changed', { ...x.over });
      const id = await createPart(tx, uid, b, x.priced, stamp(p));
      await keepKey(tx, uid, key, input, { bookingId: id });
      return c.json({ booking: await travellerDetail(tx, tx`b.id = ${id}`) }, 201);
    });
  });

  r.post('/bookings/:ref/extension/withdraw', async (c) => {
    const { id } = parse(IdIn, await body(c));
    return as(c, async (tx) => {
      const b = await own(tx, c, true), [e] = await tx`select id from booking.extensions where id = ${id} and booking_id = ${b.id}`;
      if (!e) fail(404, 'unknown_extension');
      const [{ state }] = await tx`select booking.withdraw_extension(${id}) as state`;
      if (state !== 'done' && state !== 'withdrawn') fail(409, 'extension_answered', { status: state });
      return c.json({ booking: await travellerDetail(tx, tx`b.id = ${b.id}`) });
    });
  });
}

/* the traveller's bell, in their language: how the shop answered */
const ANSWER = {
  accepted: (b, e, en) => (en ? [`${shownName(b, en)} agreed to your longer rental`, `Return ${when(e.returnAt, en)} · Pay ${exactBaht(e.totalAmount / 100)} more at the shop`]
    : [`${shownName(b)} ยืนยันให้เช่าต่อแล้ว`, `คืนรถ ${when(e.returnAt)} · จ่ายที่ร้านเพิ่ม ${exactBaht(e.totalAmount / 100)}`]),
  declined: (b, e, en) => (en ? [`${shownName(b, en)} can't extend your rental`, `The return time is as it was: ${when(e.fromAt, en)}`] : [`${shownName(b)} ไม่รับคำขอเช่าต่อ`, `กำหนดคืนรถยังเป็น ${when(e.fromAt)}`]),
  sold_out: (b, e, en) => (en ? ['No bike free for the longer rental', `Someone booked those days first. Return ${when(e.fromAt, en)}, or ask for fewer days`] : ['รถไม่ว่างสำหรับวันที่ขอเช่าต่อ', `มีคนจองวันนั้นไปก่อน กำหนดคืนรถยังเป็น ${when(e.fromAt)} ลองขอจำนวนวันน้อยลงได้`]),
};

export function shopExtensionRoutes(r, { asShop, audit, onQueued = () => {} }) {
  r.post('/bookings/:ref/extension/:answer{accept|decline}', async (c) => {
    const { id } = parse(IdIn, await body(c)), yes = c.req.param('answer') === 'accept';
    const { state, booking } = await asShop(c, async (tx) => {
      const [e] = await tx`select e.id, e.booking_id, e.status, e.return_at from booking.extensions e join booking.bookings b on b.id = e.booking_id
        where e.id = ${id} and b.ref_no = ${parse(ref, c.req.param('ref'))} and b.shop_id = ${c.get('shopId')}`;
      if (!e) fail(404, 'unknown_extension');
      /* the shop set a closure since it was asked: it could not take the bikes back then */
      const closed = yes && e.status === 'waiting' && await shopClosed(tx, c.get('shopId'), e.returnAt);
      if (closed) fail(422, closed.code, closed);
      const [{ state }] = await tx`select booking.answer_extension(${id}, ${yes}) as state`;
      if (state !== 'done' && state !== 'sold_out') return { state };
      const b = await bookingDetail(tx, tx`b.id = ${e.bookingId}`), [now] = await tx`select * from booking.extensions where id = ${id}`;
      await audit(tx, c, `booking.extension_${now.status}`, 'booking.bookings', b.id, { returnAt: now.fromAt }, { returnAt: b.returnAt, days: now.days, amount: now.totalAmount, status: now.status });
      const [title, text] = ANSWER[now.status](b, now, await guestReadsEn(tx, b.id));
      await tx`select core.notify_customer(${b.id}, null, 'booking', ${title}, ${text})`;
      await queueBookingMail(tx, now.status === 'accepted' ? 'extended' : 'not_extended', b.id, { bell: false, result: now.status, extension: wordsOf(b, now) });
      return { state, booking: forShop(b) };
    });
    onQueued();
    /* said after what happened is saved: the request that found no bikes is over, and the traveller has been told */
    if (state === 'sold_out') fail(409, 'extension_sold_out');
    if (state !== 'done') fail(409, state === 'expired' ? 'extension_expired' : 'extension_answered', { status: state });
    return c.json({ booking });
  });
}
