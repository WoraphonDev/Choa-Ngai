/* Refunds the team transfers itself (KickRent spec 3.15; 0148), what is done with nobody waiting: the traveller is asked for an account, at once and
   after 3, 7, 14 and 30 days; told when it was transferred; and the full numbers go 180 days after. Called at the end of every planRefunds
   (refunds.js), so on every machine every few seconds, with or without a provider (server/index.js, pay/runner.js). Every step is written down in the
   transaction that queues the email: many copies tell once. */
import { withCtx } from '../db.js';
import { again } from '../lib/db-again.js';
import { queuePayoutMail } from '../routes/customer.js';
import { codeOf } from './links.js';

const HOUR = 3600_000;
let cleared = 0;
/** → how many were told */
export async function handWork(worker, log = console) {
  let n = 0;
  const each = async (rows, fn) => { for (const x of rows) try { if (await again(() => withCtx(worker, { userId: x.customerId }, (tx) => fn(tx, x)))) n++; } catch (e) { log.error?.('[payments] by hand:', codeOf(e)); } };
  await each(await worker`select *, since::text as mark from pay.payouts_to_ask()`, async (tx, x) => {
    const [{ first }] = await tx`select pay.payout_asked(${x.bookingId}, ${x.mark}::text::timestamptz, ${x.step}) as first`;
    if (first) await queuePayoutMail(tx, x.failed && x.step === 0 ? 'failed' : 'ask', x.bookingId, { amount: Number(x.amount), step: x.step, ...(x.closed && { closed: true }) });
    return first;
  });
  for (const [{ closed }] of [await again(() => worker`select pay.close_refunded() as closed`)]) n += closed;   // the provider's books say that it went back after all
  await each(await worker`select * from pay.transfers_to_tell()`, async (tx, x) => {
    const [{ first }] = await tx`select pay.transfer_told(${x.transferId}) as first`;
    if (first) await queuePayoutMail(tx, 'done', x.bookingId, { amount: Number(x.amount), bank: x.bank, bankCode: x.bankCode, last4: x.last4, abroad: x.foreignBank, ...(x.closed && { closed: true }) });
    return first;
  });
  await again(() => worker`select pay.warn_openings()`);   // a number opened to transfer, and an hour with no word of what came of it: every admin, once (0157)
  if (Date.now() - cleared > HOUR) { cleared = Date.now(); await worker`select pay.clear_payout_accounts()`; }
  return n;
}
