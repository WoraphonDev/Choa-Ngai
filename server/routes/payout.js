/* The account a refund is transferred to when the provider can no longer send it back (KickRent spec 3.15; 0148): paid more than 60 days ago, or refused
   for good. Its owner alone, signed in within the last 10 minutes, on the booking's own page; never by chat or email.
     POST /bookings/:ref/payout-account  { kind: 'thai', bank: <code>, number, name, accept: true }
                                         { kind: 'foreign', bank: <name>, country, swift, number, address, name, accept: true }
        200 { payout } (what the booking says of it: booking.payout, last 4 only) · 422 name_mismatch: not the booker's name · 409 no_payout_waiting
        403 reauth_required · 503 payout_off (no key to keep it with)
   Given again: the one before is kept, and is no longer used. The team can approve it 24 hours later (pay.hand_state). */
import { mustChoose, nameNow } from '../lib/choices.js';
import { fail } from '../lib/errors.js';
import { body, parse, ref, userId } from '../lib/http.js';
import { AccountIn, nameCheck } from '../lib/payout.js';
import { needFresh } from '../lib/reauth.js';
import { payoutKey, sealAccount } from '../pay/payout-secret.js';
import { withCtx } from '../db.js';
import { queuePayoutMail } from './customer.js';

export function mountPayout(app, { sql, env = process.env, onQueued = () => {} }) {
  app.post('/api/bookings/:ref/payout-account', async (c) => {
    const uid = userId(c), refNo = parse(ref, c.req.param('ref')); c.header('cache-control', 'no-store');
    const as = (fn) => withCtx(sql, { userId: uid }, fn);
    const [b] = await as((tx) => tx`select b.id, g.first_name || ' ' || g.last_name as booker from booking.bookings b left join booking.booking_guests g on g.booking_id = pay.payout_home(b.id) where b.ref_no = ${refNo} and b.customer_id = ${uid}`);
    if (!b) fail(404, 'unknown_booking');
    needFresh(c);
    const x = parse(AccountIn, await body(c)), key = payoutKey(env);
    if (!key) fail(503, 'payout_off');
    const said = nameCheck(x.name, b.booker ?? '');
    if (said === 'other') fail(422, 'name_mismatch');
    if (x.kind === 'thai') await mustChoose(sql, 'bank', x.bank);
    const bank = x.kind === 'thai' ? nameNow('bank', x.bank) : x.bank;
    const payout = await as(async (tx) => {
      const [made] = await tx`select * from pay.set_payout_account(${b.id}, ${x.kind}, ${x.name}, ${x.kind === 'thai' ? x.bank : null}, ${bank}, ${x.kind === 'thai' ? 'TH' : x.country}, ${sealAccount(x, key)}, ${x.number.slice(-4)}, ${said === 'same'})`;
      const [{ home, payout: now }] = await tx`select pay.payout_home(${b.id}) as home, pay.payout_of(${b.id}) as payout`;
      await queuePayoutMail(tx, 'account', home, { bank, bankCode: x.kind === 'thai' ? x.bank : null, last4: x.number.slice(-4), changed: made.changed });
      return now;
    });
    onQueued();
    return c.json({ payout });
  });
}
