/* หลังบ้าน › การจอง › จัดการการจอง (0057, docs/CONTENT-AUDIT.md A4, mockup B in output/design/daily-prices-admin-bookings).
     POST /bookings/:ref/cancel    { who, reason, detail?, fee: terms|waive, waiveReason? }
                                   cancel for the traveller or the shop, or as the team decided; both sides always hear by email
                                   (spec 3.4). fee is the shop's, on a booking from before 0093: the plan's terms (none when the
                                   shop asked) or waived with a reason. The booking fee is owed back in full unless it is for a
                                   traveller past their free time; the database writes it (booking.fee_refunds). Nothing is
                                   sent here: what was paid online goes back on คืนเงินและโอนให้ร้าน (booking-money.js), as before.
     POST /bookings/:ref/no-show   { who, reason } — from booking.no_show_hours after the pick-up time, as for the shop
     POST /bookings/:ref/undo-no-show { reason } — a no-show set by mistake: confirmed again, if every bike is still free on every day
     GET  /bookings/:ref/alternatives — where a booking the shop has no bike for could go; POST /bookings/:ref/move
                                   { shop, lines, agreed: true, reason } moves it there for the traveller, who agreed to it
     POST /bookings/:ref/return    { reason } — the shop forgot to record the return, or recorded nothing at all: any time past the
                                   return time. No odometer, fuel or deposit is made up (lib/late-return.js, 0087)
     Undoing, moving and returning need a sign-in from the last 10 minutes, and go through functions of the database that check
     them again (0093): the back office's role cannot write those columns itself.
     POST /bookings/:ref/notes     { body } — the team's own note on the booking; the traveller and the shop never see it
     POST /bookings/:ref/chat      { reason } — the conversation between the traveller and the shop, read only; each look is
                                   kept with who looked and why (booking.staff_notes kind chat_view, and sys.audit_log)
   Each change: booking.booking_events (actor_type platform) and sys.audit_log, in one transaction with the change. */
import { z } from 'zod';
import { inShopsLanguage, shopWords } from '../lib/shop-lang.js';
import { FIRST, isPart } from '../lib/rental-parts.js';
import { fail } from '../lib/errors.js';
import { body, parse, ref } from '../lib/http.js';
import { needFresh } from '../lib/reauth.js';
import { PRIVATE_KEY } from '../lib/storage.js';
import { bookHeaders } from '../routes/partner-business.js';
import { alternativesFor, bookingDetail, LineIn, periodOf, priceBooking, queueTeamMail } from '../routes/customer.js';
import { checkNoShow } from '../lib/cancel.js';
import { hashPin } from '../lib/pin.js';
import { newPin, newRef } from '../lib/pricing.js';
import { baht, bikes, feeBack, feeWords, when } from '../lib/notify.js';
import { queueAfterChange, queueMoved } from '../pms/queue.js';
import { returnAsTeam } from '../lib/late-return.js';
import { shownName } from '../lib/shop-text.js';
import { mustChoose, nameNow } from '../lib/choices.js';

const Who = z.enum(['guest', 'shop', 'team']);
const BY = { guest: 'guest', shop: 'shop', team: 'platform' };
/* the reasons the team picks from are catalog.choices 'cancel_reason' (0062, หลังบ้าน › รายการตัวเลือก): the words go in
   the emails, so they read as a sentence; each says which side may ask with it (audiences) */
const text = (min, max) => z.string().trim().min(min).max(max);
const CancelIn = z.object({
  who: Who, reason: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/), detail: text(0, 300).optional(),
  fee: z.enum(['terms', 'waive']), waiveReason: text(5, 300).optional(),
}).refine((x) => x.fee !== 'waive' || x.waiveReason, { message: 'waive_reason', path: ['waiveReason'] })
  .refine((x) => x.reason !== 'other' || (x.detail && x.detail.length >= 5), { message: 'detail', path: ['detail'] });
const NoShowIn = z.object({ who: Who, reason: text(5, 300) });

/** the team's notes and looks at the chat on a booking, with who wrote them (the history on the booking page) */
export const staffNotesOf = (tx, bookingId) => tx`
  select n.id, n.kind, n.body, n.created_at, coalesce(u.display_name, u.email, 'ทีมงาน') as staff
  from booking.staff_notes n left join core.users u on u.id = n.created_by
  where n.booking_id = ${bookingId} and n.archived_at is null order by n.created_at, n.id`;

/* the traveller's bell, written by the team's role (core.notify_customer is for the shop's own staff).
   No shop_id: a row with one is the shop's bell, and the customer site leaves it out (0037). th, en: [title, body] */
const guestBell = (tx, b, th, en) => {
  const [title, bodyText] = b.customerLanguage === 'en' ? en : th;
  return tx`insert into core.notifications (user_id, kind, title, body, link) values (${b.customerId}, 'booking', ${title}, ${bodyText}, ${`#/trips/${b.refNo}`})`;
};
const shopBell = async (tx, b, words, event = null) => {   // words: { th: [title, body], en: [title, body] }, in the shop's language
  const [title, bodyText] = inShopsLanguage(await shopWords(tx, b.shopId), words);
  return tx`select shop.notify_team(${b.shopId}, 'booking', ${title}, ${bodyText}, ${`/partner/#/bookings/${b.refNo}`}, false, ${event})`;
};

/** the fee the plan's terms put on a cancellation now, and what this one would charge: nothing when the shop asked (the
    traveller is not at fault) or when the team waives it. forgiven: money the traveller owed and will not pay */
const feeOf = (b, input) => {
  const owed = Number(b.cancelFeeNow) || 0, fee = input.who === 'shop' || input.fee === 'waive' ? 0 : owed;
  return { fee, forgiven: owed - fee };
};
/** the booking fee given back although the traveller's own time to cancel is over: because the shop or the team ends it (0093).
    Nothing when the shop said it has no bike, or in the free time: that is theirs either way */
const givenBack = async (tx, b, input) => (input.who === 'guest' || b.cancelFree ? 0 : Number((await feeBack(tx, b.id))?.paid) || 0);

/** days past the free ones that had not begun are cancelled (0100): the rental ends when it did before them. The database gave their bikes
    back, moved the return time and wrote what is owed of their booking fee (never of another's) */
async function cancelledPart(tx, b, { reason, notifyGuest, notifyShop }) {
  const fee = await feeBack(tx, b.id), back = Number(fee?.refund) || 0, extension = { days: b.rentalDays, was: b.returnAt, returnAt: b.pickAt, amount: b.totalAmount, partRef: b.refNo, removed: true };
  await queueTeamMail(tx, 'part_added', b.rentalId, { guest: notifyGuest, shop: notifyShop, result: 'part_cancelled', cancelReason: reason, extension, guestOnly: { partRefund: back, ...(Number(fee?.pretend) > 0 && { partPretend: true }), ...(Number(fee?.hand) > 0 && { partHand: Number(fee.hand) }) } });
  const first = await bookingDetail(tx, tx`b.id = ${b.rentalId}`);
  if (notifyGuest) await guestBell(tx, first, [`ยกเลิกวันที่ต่อที่ ${shownName(b)} แล้ว`, `คืนรถ ${when(b.pickAt)} · ${reason}${back ? feeWords(fee, false) : ''}`],
    [`The added days at ${shownName(b, true)} are cancelled`, `Return ${when(b.pickAt, true)}${back ? feeWords(fee, true) : ''}`]);
  if (notifyShop) await shopBell(tx, first, { th: [`ทีมงานยกเลิกวันที่ต่อของ ${first.refNo}`, `คืนรถ ${when(b.pickAt)} · ${reason}`], en: [`Our team cancelled the added days of ${first.refNo}`, `Return ${when(b.pickAt, true)}`] });
  return { fee: 0, trips: 0 };
}

/** cancel a confirmed booking as the team (b: bookingDetail, locked by the caller). The traveller's or the shop's
    asking, or the team's own decision, with the plan's fee or none. Also used when a shop closes for good (shop-close.js),
    which tells the shop once about all of them (notifyShop: false). */
export async function cancelAsTeam(tx, c, audit, b, { notifyGuest = true, notifyShop = true, ...input }) {
  const { fee, forgiven } = feeOf(b, input), given = await givenBack(tx, b, input), waived = input.fee === 'waive' && input.who !== 'shop' && forgiven > 0;
  await mustChoose(tx, 'cancel_reason', input.reason, input.reason === 'shop_closed' ? undefined : input.who);   // shop_closed: the code's own
  const reason = `${nameNow('cancel_reason', input.reason)}${input.detail ? ` · ${input.detail}` : ''}`;
  const by = b.overbooking?.late ? 'shop' : BY[input.who];   // the shop had no bike: its doing, whoever asked (spec 3.14 #3)
  await tx`update booking.bookings set status = 'cancelled', cancelled_at = ${b.readAt}, cancelled_by = ${by}, cancel_reason = ${reason}, cancel_fee = ${fee}
           where id = ${b.id}`;
  const after = { status: 'cancelled', cancelFee: fee, who: input.who, reason, reasonCode: input.reason, ...(waived ? { waived: forgiven, waiveReason: input.waiveReason } : forgiven ? { shopAskedNoFee: forgiven } : {}),
    notified: { guest: notifyGuest, shop: notifyShop } };
  await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change)
           values (${b.shopId}, ${b.id}, 'cancelled', 'platform', ${tx.json({ status: b.status })}, ${tx.json(after)}, ${-(Number(b.totalAmount) - fee)})`;
  await audit(tx, c, { shopId: b.shopId, action: 'booking.cancel', entityType: 'booking.bookings', entityId: b.id, before: { status: b.status, cancelFee: null },
    after, why: waived ? `${reason} · ยกเว้นค่ายกเลิก: ${input.waiveReason}` : forgiven ? `${reason} · ร้านเป็นฝ่ายขอ ไม่คิดค่ายกเลิก ${baht(forgiven)}` : reason,
    risky: forgiven > 0 || given > 0 });   // a fee let go is money, whichever way
  await tx`select booking.release_inventory(${b.id})`;
  const [{ trips }] = await tx`select count(*)::int as trips from tour.cancel_package_trip(${b.id}, 'platform', ${reason})`;   // the package's trip goes with its bike (0027)
  await queueAfterChange(tx, b.id, 'cancel');
  if (isPart(b)) return cancelledPart(tx, b, { reason, notifyGuest, notifyShop });   // the rental goes on without it
  await queueTeamMail(tx, 'cancelled', b.id, { guest: notifyGuest, shop: notifyShop,
    cancelFee: fee, cancelReason: reason, cancelledBy: by, byTeam: true, tripsGone: trips });
  if (notifyGuest) {
    const back = await feeBack(tx, b.id);
    await guestBell(tx, b, [`ยกเลิกการจองที่ ${shownName(b)} แล้ว`, `${b.refNo} · ${reason}${fee ? ` · ค่ายกเลิก ${baht(fee)}` : ' · ไม่มีค่ายกเลิก'}${feeWords(back, false)}`],
      [`Your booking at ${shownName(b, true)} is cancelled`, `${b.refNo} · ${nameNow('cancel_reason', input.reason, 'en')}${input.detail ? ` · ${input.detail}` : ''}${fee ? ` · Cancellation fee ${baht(fee)}` : ' · No cancellation fee'}${feeWords(back, true)}`]);
  }
  if (notifyShop) await shopBell(tx, b, { th: [`ทีมงานยกเลิกการจอง ${b.refNo}`, reason], en: [`Our team cancelled booking ${b.refNo}`, `${nameNow('cancel_reason', input.reason, 'en')}${input.detail ? ` · ${input.detail}` : ''}`] });
  return { fee, trips };
}

const MoveIn = z.object({ shop: z.string().regex(/^[a-z0-9-]{1,80}$/), lines: z.array(LineIn).min(1).max(10), agreed: z.literal(true), reason: text(5, 300) });

export function mountBookingActions(r, { db, as, audit, storage, onQueued = () => {} }) {
  /* the booking, locked for the change */
  const locked = async (tx, c, { whole = false } = {}) => {
    const refNo = parse(ref, c.req.param('ref'));
    /* a part of a rental (0100): its first booking's row first, the order a return and a payment take them in */
    await tx`select id from booking.bookings where id = ${FIRST(tx, tx`x.ref_no = ${refNo}`)} for update`;
    const [row] = await tx`select id from booking.bookings where ${whole ? tx`id = ${FIRST(tx, tx`x.ref_no = ${refNo}`)}` : tx`ref_no = ${refNo}`} for update`;
    if (!row) fail(404, 'not_found');
    return bookingDetail(tx, tx`b.id = ${row.id}`);
  };

  r.post('/bookings/:ref/cancel', async (c) => {
    const input = parse(CancelIn, await body(c));
    const res = await as(db, c, async (tx) => {
      const b = await locked(tx, c);
      if (b.status !== 'confirmed') fail(409, 'not_cancellable', { status: b.status });
      /* letting a traveller off a fee they owe, or giving back a booking fee past their free time, is money, waived or
         because "the shop asked": a sign-in in the last 10 minutes (QA audit L4, FIX-21) */
      if (feeOf(b, input).forgiven > 0 || await givenBack(tx, b, input) > 0) needFresh(c);
      const { fee, trips } = await cancelAsTeam(tx, c, audit, b, input);
      return c.json({ booking: await bookingDetail(tx, tx`b.id = ${b.id}`), cancelFee: fee, tripsGone: trips });
    });
    onQueued();
    return res;
  });

  r.post('/bookings/:ref/no-show', async (c) => {
    const input = parse(NoShowIn, await body(c));
    const res = await as(db, c, async (tx) => {
      const b = await locked(tx, c);
      if (isPart(b)) fail(409, 'part_fixed');   // the bikes are out: there is no pick-up to miss
      if (b.status !== 'confirmed') fail(409, 'wrong_status', { status: b.status });
      await checkNoShow(tx, b);
      await tx`update booking.bookings set status = 'no_show', no_show_at = now() where id = ${b.id}`;
      const after = { status: 'no_show', who: input.who, reason: input.reason };
      await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
               values (${b.shopId}, ${b.id}, 'no_show', 'platform', ${tx.json({ status: b.status })}, ${tx.json(after)})`;
      await audit(tx, c, { shopId: b.shopId, action: 'booking.no_show', entityType: 'booking.bookings', entityId: b.id, before: { status: b.status }, after, why: input.reason });
      await tx`select booking.release_inventory(${b.id})`;
      await guestBell(tx, b, [`บันทึกว่าคุณไม่ได้มารับรถที่ ${shownName(b)}`, 'ถ้าไม่ถูกต้อง ส่งข้อความถึงร้านจากหน้าการจองนี้'],
        [`Recorded that you didn't pick up your bike at ${shownName(b, true)}`, 'If this is wrong, message the shop from this booking']);
      await shopBell(tx, b, { th: [`ทีมงานตั้ง ${b.refNo} เป็นไม่มารับรถ`, input.reason], en: [`Our team recorded ${b.refNo} as not picked up`, input.reason] });
      await queueTeamMail(tx, 'no_show', b.id, { byTeam: true, teamReason: input.reason });
      return c.json({ booking: await bookingDetail(tx, tx`b.id = ${b.id}`) });
    });
    onQueued();
    return res;
  });

  r.post('/bookings/:ref/undo-no-show', async (c) => {
    const input = parse(z.object({ reason: text(5, 300) }), await body(c));
    needFresh(c);
    const res = await as(db, c, async (tx) => {
      const b = await locked(tx, c);
      await tx`select booking.undo_no_show(${b.id}, ${input.reason})`;   // every bike on every day, or sold_out and nothing changes; its history too
      await audit(tx, c, { shopId: b.shopId, action: 'booking.undo_no_show', entityType: 'booking.bookings', entityId: b.id, before: { status: 'no_show' }, after: { status: 'confirmed' }, why: input.reason, risky: true });
      await guestBell(tx, b, [`การจองที่ ${shownName(b)} กลับมาใช้ได้แล้ว`, `${b.refNo} · ทีมงานแก้รายการไม่มารับรถให้ รับรถ ${when(b.pickAt)}`],
        [`Your booking at ${shownName(b, true)} is back on`, `${b.refNo} · Our team took back the no-show. Pick-up ${when(b.pickAt, true)}`]);
      await shopBell(tx, b, { th: [`ทีมงานแก้ ${b.refNo} กลับเป็นยืนยันแล้ว`, `ลูกค้ายังมารับรถ · ${input.reason}`], en: [`Our team confirmed ${b.refNo} again`, `The customer is still coming · ${input.reason}`] });
      await queueTeamMail(tx, 'no_show_undone', b.id, { teamReason: input.reason });
      return c.json({ booking: await bookingDetail(tx, tx`b.id = ${b.id}`) });
    });
    onQueued();
    return res;
  });

  /* the shop has no bike and the traveller asked us to find another (spec 3.14 #3) */
  const movable = (b) => { if (b.paymentMode === 'pay_now') fail(409, 'online_booking_fixed'); if (!b.overbooking?.late) fail(409, 'not_overbooked'); if (b.readAt >= b.pickAt) fail(409, 'choice_over'); return b; };
  r.get('/bookings/:ref/alternatives', (c) => as(db, c, async (tx) => {
    const b = await bookingDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))}`);
    return c.json(await alternativesFor(tx, movable(b || fail(404, 'not_found'))));
  }));
  r.post('/bookings/:ref/move', async (c) => {
    const input = parse(MoveIn, await body(c));
    needFresh(c);
    const res = await as(db, c, async (tx) => {
      const old = movable(await locked(tx, c));
      if (input.lines.reduce((n, l) => n + l.qty, 0) > old.bikeCount) fail(422, 'too_many_bikes', { bikes: old.bikeCount });
      const p = await priceBooking(tx, { ...periodOf(old), shop: input.shop, lines: input.lines, addons: [], paymentMode: 'at_shop' });
      if (p.shop.id === old.shopId) fail(422, 'same_shop');
      const lines = p.items.map((i) => ({ fleetLineId: i.line.id, planId: i.plan.id, qty: i.qty, perDay: i.q.perDay, was: i.q.was ? i.q.was * i.qty : null, total: i.q.total * i.qty,
        deal: i.q.deal ? (i.q.deal.minDays >= 28 ? 'monthly' : 'weekly') : null, insurance: i.q.insurancePerDay }));
      const pin = newPin(), refNo = newRef();
      const [{ id }] = await tx`select booking.team_move(${old.id}, ${p.shop.id}, ${refNo}, ${hashPin(pin)}, ${tx.json(lines)}, ${input.reason}) as id`;
      const [{ trips }] = await tx`select count(*)::int as trips from tour.cancel_package_trip(${old.id}, 'shop', 'ร้านจัดรถให้ไม่ได้ ย้ายไปร้านอื่นแล้ว')`;
      await queueAfterChange(tx, old.id, 'cancel');
      await queueMoved(tx, id);
      const made = await bookingDetail(tx, tx`b.id = ${id}`);
      await audit(tx, c, { shopId: old.shopId, action: 'booking.move', entityType: 'booking.bookings', entityId: old.id, before: { status: old.status, ref: old.refNo },
        after: { status: 'cancelled', movedTo: refNo, shop: made.shopName, agreed: true }, why: input.reason, risky: true });
      /* one email each: the traveller's about where they go now, the first shop's, the new shop's */
      await queueTeamMail(tx, 'cancelled', old.id, { guest: false, cancelFee: 0, moved: true, tripsGone: trips });
      await queueTeamMail(tx, 'confirmed', id, { pin, guestOnly: { movedFrom: { ref: old.refNo, shop: (old.customerLanguage === 'en' && old.shopNameEn) || old.shopName }, byTeam: true } });
      await guestBell(tx, made, [`ทีมงานย้ายการจองไปที่ ${shownName(made)} แล้ว`, `${bikes(made)} · รับรถ ${when(made.pickAt)} · ไม่เสียค่าจองเพิ่ม`],
        [`Our team moved your booking to ${shownName(made, true)}`, `${bikes(made)} · Pick-up ${when(made.pickAt, true)} · No new booking fee`]);
      await shopBell(tx, old, { th: [`ร้านยกเลิกการจอง ${old.refNo}`, 'จัดรถให้ไม่ได้ ทีมงานย้ายลูกค้าไปร้านอื่นแล้ว'], en: [`Cancelled by your shop: ${old.refNo}`, 'No bike for this booking. Our team moved the customer to another shop'] });
      await shopBell(tx, made, { th: [`การจองใหม่ · ${bikes(made)}`, `รับรถ ${when(made.pickAt)} · ${baht(made.totalAmount)} · ทีมงานย้ายมาจากร้านอื่น`],
        en: [`New booking · ${bikes(made)}`, `Pick-up ${when(made.pickAt, true)} · ${baht(made.totalAmount)} · Moved here from another shop by our team`] }, 'booking_new');
      return c.json({ booking: made, from: old.refNo }, 201);
    });
    onQueued();
    return res;
  });

  r.post('/bookings/:ref/return', async (c) => {
    const input = parse(z.object({ reason: text(5, 300) }), await body(c));
    needFresh(c);
    const res = await as(db, c, async (tx) => {
      const b = await locked(tx, c, { whole: true });   // one return for the whole rental
      await returnAsTeam(tx, c, audit, b, input.reason);
      return c.json({ booking: await bookingDetail(tx, tx`b.id = ${b.id}`) });
    });
    onQueued();
    return res;
  });

  r.post('/bookings/:ref/notes', async (c) => {
    const input = parse(z.object({ body: text(1, 1000) }), await body(c));
    return as(db, c, async (tx) => {
      const [b] = await tx`select id, shop_id from booking.bookings where ref_no = ${parse(ref, c.req.param('ref'))}`;
      if (!b) fail(404, 'not_found');
      const [n] = await tx`insert into booking.staff_notes (booking_id, kind, body) values (${b.id}, 'note', ${input.body}) returning id`;
      await audit(tx, c, { shopId: b.shopId, action: 'booking.note', entityType: 'booking.staff_notes', entityId: n.id, after: { bookingId: b.id } });
      return c.json({ notes: await staffNotesOf(tx, b.id) });
    });
  });

  r.post('/bookings/:ref/chat', async (c) => {
    const input = parse(z.object({ reason: text(5, 300) }), await body(c));
    return as(db, c, async (tx) => {
      const [b] = await tx`select id, shop_id, customer_id from booking.bookings where ref_no = ${parse(ref, c.req.param('ref'))}`;
      if (!b) fail(404, 'not_found');
      const [n] = await tx`insert into booking.staff_notes (booking_id, kind, body) values (${b.id}, 'chat_view', ${input.reason}) returning id`;
      await audit(tx, c, { shopId: b.shopId, action: 'booking.chat_view', entityType: 'booking.staff_notes', entityId: n.id, after: { bookingId: b.id }, why: input.reason, risky: true });
      /* the traveller's conversation with this shop (one per pair, 0000), the latest 200 messages */
      const messages = await tx`select * from (
          select m.id, m.sender_type, coalesce(o.body, m.body) as body, m.created_at, m.hidden_kinds as hidden, m.image_key is not null as image
          from msg.messages m join msg.threads t on t.id = m.thread_id left join msg.message_originals o on o.message_id = m.id   -- as it was typed (0096)
          where t.shop_id = ${b.shopId} and t.customer_id = ${b.customerId} order by m.created_at desc, m.id desc limit 200) x
        order by created_at, id`;
      return c.json({ messages, notes: await staffNotesOf(tx, b.id) });
    });
  });
  /* a picture of that chat: for whoever gave a reason to open it in the last hour, and each look is in the history too */
  r.get('/bookings/:ref/chat/images/:message', (c) => as(db, c, async (tx) => {
    const [m] = await tx`select m.id, m.image_key, b.id as booking_id, b.shop_id, (select n.body from booking.staff_notes n where n.booking_id = b.id and n.kind = 'chat_view'
        and n.created_by = ${c.get('userId')} and n.created_at > now() - interval '1 hour' order by n.created_at desc limit 1) as why
      from booking.bookings b join msg.threads t on t.shop_id = b.shop_id and t.customer_id = b.customer_id join msg.messages m on m.thread_id = t.id
      where b.ref_no = ${parse(ref, c.req.param('ref'))} and m.id = ${parse(z.string().regex(/^\d{1,18}$/), c.req.param('message'))}`;
    if (!m?.imageKey || !PRIVATE_KEY.test(m.imageKey) || !storage) fail(404, 'not_found');
    if (!m.why) fail(404, 'not_found');   // a reason comes first: the page asks for it when it opens the chat
    const bytes = await storage.get(m.imageKey);
    if (!bytes) fail(404, 'file_missing');
    await audit(tx, c, { shopId: m.shopId, action: 'booking.chat_view', entityType: 'msg.messages', entityId: m.id, after: { bookingId: m.bookingId, picture: true }, why: m.why, risky: true });
    return c.body(bytes, 200, bookHeaders('image/jpeg', bytes.length, m.imageKey));
  }));
}
