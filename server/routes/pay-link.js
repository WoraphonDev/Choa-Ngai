/* Paying the booking fee at the provider (KickRent spec 3.3, 3.13; pay/links.js), for the traveller whose booking it is:
     POST /bookings/:ref/pay        { change? }   where to pay. change: the difference for new dates (booking.dateChange.id); without it the booking's
                                     own fee, a part of a rental by its own number
          200 { state: 'open', url, expiresAt, leftSeconds }   · 202 { state: 'preparing' }: ask again in a moment, there is never a second link
          409 payment_expired | change_expired | payment_not_needed | payment_checking (money came in and a person looks at it)
          503 fee_payments_off | payment_unavailable (the provider would not make one)
     POST /bookings/:ref/pay/check  { change? }   202: they are back from the provider's page. No proof of anything: the provider is
                                     only asked sooner, at most every CHECK_EVERY seconds for one link
   The address is in this answer and nowhere else: not in a list, a log or the history. */
import { z } from 'zod';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { mayCollect } from '../lib/holds.js';
import { body, parse, ref, userId, uuid } from '../lib/http.js';

const CHECK_EVERY = 5;
const PayIn = z.object({ change: uuid.optional() });

/** money: the runner (pay/runner.js), or null: then there are no such addresses */
export function mountPayLinks(app, { sql, worker, env, pay, money }) {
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
        return left > 0 ? c.json({ state: 'open', url: now.link.url, expiresAt: now.link.expiresAt, leftSeconds: left }) : fail(409, who.changeId ? 'change_expired' : 'payment_expired');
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
    return c.json({ state: 'asking' }, 202);
  });
}
