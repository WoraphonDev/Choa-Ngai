/* หลังบ้าน › การจอง › จัดการการจอง (0057, docs/CONTENT-AUDIT.md A4, mockup B in output/design/daily-prices-admin-bookings).
     POST /bookings/:ref/cancel    { who, reason, detail?, fee: terms|waive, waiveReason?, notifyGuest, notifyShop }
                                   cancel for the traveller or the shop, or as the team decided. The fee is the plan's terms
                                   (none when the shop asked) or waived with a reason. Nothing is refunded here: what was paid
                                   online goes back on คืนเงินและโอนให้ร้าน (booking-money.js), as before.
     POST /bookings/:ref/no-show   { who, reason } — only once the pick-up time has passed, as for the shop
     POST /bookings/:ref/return    { reason } — the shop forgot to record the return: any time past the return time, with a
                                   sign-in from the last 10 minutes. No odometer, fuel or deposit is made up (lib/late-return.js, 0087)
     POST /bookings/:ref/notes     { body } — the team's own note on the booking; the traveller and the shop never see it
     POST /bookings/:ref/chat      { reason } — the conversation between the traveller and the shop, read only; each look is
                                   kept with who looked and why (booking.staff_notes kind chat_view, and sys.audit_log)
   Each change: booking.booking_events (actor_type platform) and sys.audit_log, in one transaction with the change. */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse, ref } from '../lib/http.js';
import { needFresh } from '../lib/reauth.js';
import { PRIVATE_KEY } from '../lib/storage.js';
import { bookHeaders } from '../routes/partner-business.js';
import { bookingDetail, queueTeamMail } from '../routes/customer.js';
import { queueAfterChange } from '../pms/queue.js';
import { returnAsTeam } from '../lib/late-return.js';
import { mustChoose, nameNow } from '../lib/choices.js';

const Who = z.enum(['guest', 'shop', 'team']);
const BY = { guest: 'guest', shop: 'shop', team: 'platform' };
/* the reasons the team picks from are catalog.choices 'cancel_reason' (0062, หลังบ้าน › รายการตัวเลือก): the words go in
   the emails, so they read as a sentence; each says which side may ask with it (audiences) */
const text = (min, max) => z.string().trim().min(min).max(max);
const CancelIn = z.object({
  who: Who, reason: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/), detail: text(0, 300).optional(),
  fee: z.enum(['terms', 'waive']), waiveReason: text(5, 300).optional(),
  notifyGuest: z.boolean().default(true), notifyShop: z.boolean().default(true),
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
const shopBell = (tx, b, title, bodyText) => tx`select shop.notify_team(${b.shopId}, 'booking', ${title}, ${bodyText}, ${`/partner/#/bookings/${b.refNo}`}, false)`;
const baht = (satang) => `฿${(Number(satang) / 100).toLocaleString('th-TH')}`;

/** the fee the plan's terms put on a cancellation now, and what this one would charge: nothing when the shop asked (the
    traveller is not at fault) or when the team waives it. forgiven: money the traveller owed and will not pay */
const feeOf = (b, input) => {
  const owed = Number(b.cancelFeeNow) || 0, fee = input.who === 'shop' || input.fee === 'waive' ? 0 : owed;
  return { fee, forgiven: owed - fee };
};

/** cancel a confirmed booking as the team (b: bookingDetail, locked by the caller). The traveller's or the shop's
    asking, or the team's own decision, with the plan's fee or none. Also used when a shop closes for good (shop-close.js). */
export async function cancelAsTeam(tx, c, audit, b, input) {
  const { fee, forgiven } = feeOf(b, input), waived = input.fee === 'waive' && input.who !== 'shop' && forgiven > 0;
  await mustChoose(tx, 'cancel_reason', input.reason, input.reason === 'shop_closed' ? undefined : input.who);   // shop_closed: the code's own
  const reason = `${nameNow('cancel_reason', input.reason)}${input.detail ? ` · ${input.detail}` : ''}`;
  const by = BY[input.who];
  await tx`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = ${by}, cancel_reason = ${reason}, cancel_fee = ${fee}
           where id = ${b.id}`;
  const after = { status: 'cancelled', cancelFee: fee, who: input.who, reason, reasonCode: input.reason, ...(waived ? { waived: forgiven, waiveReason: input.waiveReason } : forgiven ? { shopAskedNoFee: forgiven } : {}),
    notified: { guest: input.notifyGuest, shop: input.notifyShop } };
  await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after, amount_change)
           values (${b.shopId}, ${b.id}, 'cancelled', 'platform', ${tx.json({ status: b.status })}, ${tx.json(after)}, ${-(Number(b.totalAmount) - fee)})`;
  await audit(tx, c, { shopId: b.shopId, action: 'booking.cancel', entityType: 'booking.bookings', entityId: b.id, before: { status: b.status, cancelFee: null },
    after, why: waived ? `${reason} · ยกเว้นค่ายกเลิก: ${input.waiveReason}` : forgiven ? `${reason} · ร้านเป็นฝ่ายขอ ไม่คิดค่ายกเลิก ${baht(forgiven)}` : reason,
    risky: forgiven > 0 });   // a fee let go is money, whichever way
  await tx`select booking.release_inventory(${b.id})`;
  const [{ trips }] = await tx`select count(*)::int as trips from tour.cancel_package_trip(${b.id}, 'platform', ${reason})`;   // the package's trip goes with its bike (0027)
  await queueAfterChange(tx, b.id, 'cancel');
  await queueTeamMail(tx, 'cancelled', b.id, { guest: input.notifyGuest, shop: input.notifyShop,
    cancelFee: fee, cancelReason: reason, cancelledBy: by, byTeam: true, tripsGone: trips });
  if (input.notifyGuest) {
    await guestBell(tx, b, [`ยกเลิกการจองที่ ${b.shopName} แล้ว`, `${b.refNo} · ${reason}${fee ? ` · ค่ายกเลิก ${baht(fee)}` : ' · ไม่มีค่ายกเลิก'}`],
      [`Your booking at ${b.shopNameEn || b.shopName} is cancelled`, `${b.refNo} · ${nameNow('cancel_reason', input.reason, 'en')}${input.detail ? ` · ${input.detail}` : ''}${fee ? ` · Cancellation fee ${baht(fee)}` : ' · No cancellation fee'}`]);
  }
  if (input.notifyShop) await shopBell(tx, b, `ทีมงานยกเลิกการจอง ${b.refNo}`, reason);
  return { fee, trips };
}

export function mountBookingActions(r, { db, as, audit, storage, onQueued = () => {} }) {
  /* the booking, locked for the change */
  const locked = async (tx, c) => {
    const refNo = parse(ref, c.req.param('ref'));
    const [row] = await tx`select id from booking.bookings where ref_no = ${refNo} for update`;
    if (!row) fail(404, 'not_found');
    return bookingDetail(tx, tx`b.id = ${row.id}`);
  };

  r.post('/bookings/:ref/cancel', async (c) => {
    const input = parse(CancelIn, await body(c));
    const res = await as(db, c, async (tx) => {
      const b = await locked(tx, c);
      if (b.status !== 'confirmed') fail(409, 'not_cancellable', { status: b.status });
      /* letting a traveller off a fee they owe is money, waived or because "the shop asked": a sign-in in the last 10
         minutes (QA audit L4, FIX-21) */
      if (feeOf(b, input).forgiven > 0) needFresh(c);
      const { fee, trips } = await cancelAsTeam(tx, c, audit, b, input);
      return c.json({ booking: await bookingDetail(tx, tx`b.id = ${b.id}`), cancelFee: fee, tripsGone: trips });
    });
    onQueued();
    return res;
  });

  r.post('/bookings/:ref/no-show', async (c) => {
    const input = parse(NoShowIn, await body(c));
    return as(db, c, async (tx) => {
      const b = await locked(tx, c);
      if (b.status !== 'confirmed') fail(409, 'wrong_status', { status: b.status });
      if (new Date(b.pickAt) > new Date()) fail(409, 'pickup_time_not_reached');
      await tx`update booking.bookings set status = 'no_show', no_show_at = now() where id = ${b.id}`;
      const after = { status: 'no_show', who: input.who, reason: input.reason };
      await tx`insert into booking.booking_events (shop_id, booking_id, kind, actor_type, before, after)
               values (${b.shopId}, ${b.id}, 'no_show', 'platform', ${tx.json({ status: b.status })}, ${tx.json(after)})`;
      await audit(tx, c, { shopId: b.shopId, action: 'booking.no_show', entityType: 'booking.bookings', entityId: b.id, before: { status: b.status }, after, why: input.reason });
      await tx`select booking.release_inventory(${b.id})`;
      await guestBell(tx, b, [`บันทึกว่าคุณไม่ได้มารับรถที่ ${b.shopName}`, 'ถ้าไม่ถูกต้อง ส่งข้อความถึงร้านจากหน้าการจองนี้'],
        [`Recorded that you didn't pick up your bike at ${b.shopNameEn || b.shopName}`, 'If this is wrong, message the shop from this booking']);
      await shopBell(tx, b, `ทีมงานตั้ง ${b.refNo} เป็นไม่มารับรถ`, input.reason);
      return c.json({ booking: await bookingDetail(tx, tx`b.id = ${b.id}`) });
    });
  });

  r.post('/bookings/:ref/return', async (c) => {
    const input = parse(z.object({ reason: text(5, 300) }), await body(c));
    needFresh(c);
    const res = await as(db, c, async (tx) => {
      const b = await locked(tx, c);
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
