/* Paying the booking fee at the provider (KickRent spec 3.3, 3.13; pay/links.js), for the traveller whose booking it is:
     POST /bookings/:ref/pay        { change? }   where to pay. change: the difference for new dates (booking.dateChange.id); without it the booking's
                                     own fee, a part of a rental by its own number
          200 { state: 'open', url, expiresAt, leftSeconds }   · 202 { state: 'preparing' }: ask again in a moment, there is never a second link
          409 payment_expired | change_expired | payment_not_needed | payment_checking (money came in and a person looks at it)
          503 fee_payments_off | payment_unavailable (the provider would not make one)
     POST /bookings/:ref/pay/check  { change? }   202 { state: 'asking', ...facts }: they are back from the provider's page. No proof of anything:
                                     the provider is only asked sooner, at most every CHECK_EVERY seconds for one link
     GET  /bookings/:ref/pay ?dates=1             200 { ...facts }, asking nobody. dates: of the latest change of dates, and ended: seconds since it was over without being paid, or null
          facts, of the latest link: { linked, used, late, review, answered }. used: money came in and is used for this · late: after its
          time, and confirmed all the same · review: a person looks at it · answered: seconds since the provider last said
          whether money came in, or null
     GET  /pay/back/:ref (/dates)   where the provider's page sends them, paid or not: on to the booking's own page, which asks the server. A path
                                     without a #, as some banks' apps lose what follows one. It says nothing of the payment, and leads nowhere else
   The address to pay at is in the answer of the first and nowhere else: not in a list, a log or the history. */
import { z } from 'zod';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { mayCollect } from '../lib/holds.js';
import { body, parse, ref, userId, uuid } from '../lib/http.js';

const CHECK_EVERY = 5;
const PayIn = z.object({ change: uuid.optional() });

/** the way back is there on every machine: a link made before the provider was taken away still ends at it */
export function mountPayBack(app) {
  app.get('/pay/back/:ref/:what{dates}?', (c) => {
    const no = ref.safeParse(c.req.param('ref')), at = no.success ? encodeURIComponent(no.data) : null;
    c.header('cache-control', 'no-store'); c.header('x-robots-tag', 'noindex, nofollow'); c.header('referrer-policy', 'no-referrer');
    return c.redirect(!at ? '/#/trips' : c.req.param('what') ? `/#/trips/${at}?back=pay` : `/#/booking-payment/${at}?back=pay`, 302);
  });
}

/** money: the runner (pay/runner.js), or null: then there are no such addresses · urlOf: what is told of a link's address (the pretend
    provider's pages are this server's own) */
export function mountPayLinks(app, { sql, worker, env, pay, money, urlOf = (url) => url }) {
  if (!pay || !money || !worker) return;
  const mine = async (c) => {
    const uid = userId(c), refNo = parse(ref, c.req.param('ref')), { change = null } = parse(PayIn, await body(c));
    c.header('cache-control', 'no-store');
    const [b] = await withCtx(sql, { userId: uid }, (tx) => tx`select b.id from booking.bookings b where b.ref_no = ${refNo} and b.customer_id = ${uid}
      and (${change}::uuid is null or exists (select 1 from booking.date_changes d where d.id = ${change} and d.booking_id = b.id))`);
    return { customerId: uid, bookingId: b?.id ?? fail(404, 'unknown_booking'), changeId: change };
  };
  app.post('/api/bookings/:ref/pay', async (c) => {
    const who = await mine(c);
    if (!(await mayCollect(sql, { env, pay }))) fail(503, 'fee_payments_off');
    let now = await money.links.prepare(who);
    if (now.state === 'make') now = await money.links.make(now.link);
    switch (now.state) {
      case 'open': {
        const left = Math.floor((now.link.expiresAt - Date.now()) / 1000);
        return left > 0 ? c.json({ state: 'open', url: urlOf(now.link.url), expiresAt: now.link.expiresAt, leftSeconds: left }) : fail(409, who.changeId ? 'change_expired' : 'payment_expired');
      }
      case 'preparing': return c.json({ state: 'preparing' }, 202);
      case 'expired': return fail(409, who.changeId ? 'change_expired' : 'payment_expired');
      case 'checking': return fail(409, 'payment_checking');
      case 'off': return fail(503, 'fee_payments_off');
      case 'unavailable': return fail(503, 'payment_unavailable');
      default: return fail(409, 'payment_not_needed');
    }
  });
  app.post('/api/bookings/:ref/pay/check', async (c) => {
    const { bookingId, changeId } = await mine(c);
    const asked = await worker`update pay.fee_links set ask_at = clock_timestamp() where id = (select id from pay.fee_links where booking_id = ${bookingId} and change_id is not distinct from ${changeId}
      and status <> 'failed' order by created_at desc limit 1) and (asked_at is null or asked_at < clock_timestamp() - make_interval(secs => ${CHECK_EVERY})) returning id`;
    if (asked.length) money.nudge();
    return c.json({ state: 'asking', ...await facts(bookingId, changeId) }, 202);
  });
  /* booleans and a number of seconds: nothing of the payment itself (its number, its method, the provider's codes) */
  const facts = async (bookingId, changeId) => {
    const [f] = await worker`select l.status <> 'failed' as linked, extract(epoch from clock_timestamp() - l.answered_at)::int as answered,
        coalesce(bool_or(c.outcome = 'applied'), false) as used, coalesce(bool_or(c.outcome = 'applied' and c.outcome_reason = 'late'), false) as late, coalesce(bool_or(c.outcome in ('pending', 'review')), false) as review
      from (select * from pay.fee_links where booking_id = ${bookingId} and change_id is not distinct from ${changeId} order by created_at desc limit 1) l left join pay.fee_charges c on c.target_id = coalesce(l.change_id, l.booking_id) group by l.id, l.status, l.answered_at`;
    return f ?? { linked: false, answered: null, used: false, late: false, review: false };
  };
  app.get('/api/bookings/:ref/pay', async (c) => {
    const uid = userId(c), refNo = parse(ref, c.req.param('ref')); c.header('cache-control', 'no-store');
    const [b] = await withCtx(sql, { userId: uid }, (tx) => tx`select b.id, d.id as change_id, case when d.status in ('expired', 'cancelled') then extract(epoch from clock_timestamp() - d.ended_at)::int end as ended
      from booking.bookings b left join lateral (select * from booking.date_changes x where x.booking_id = b.id order by x.created_at desc limit 1) d on true where b.ref_no = ${refNo} and b.customer_id = ${uid}`);
    if (!b) fail(404, 'unknown_booking');
    if (c.req.query('dates') && !b.changeId) return c.json({ linked: false, answered: null, used: false, late: false, review: false });
    return c.json({ ...await facts(b.id, c.req.query('dates') ? b.changeId : null), ...(c.req.query('dates') && { ended: b.ended }) });
  });
}
