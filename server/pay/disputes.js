/* A payment the customer took back through their bank (KickRent spec 3.13, 3.15; 0127). Heard of from the provider's message (runner.js), from the day's books (books.js) or
   just before a refund is sent (refunds.js), whichever is first: one row and one telling. What has not gone back is stopped, nothing more is given back, and a person decides.
   The guide does not promise a message for it, so the books find every one by themselves too. */
import { again } from '../lib/db-again.js';

/** to know one again by, wherever it is heard of */
export const markOf = (x) => `${x.transactionId}|${x.at.toISOString()}|${x.gross}`;

/** which payment of ours it is about: by its number, or else by its link when that brought one payment only. Null: none, or not to be told */
async function chargeOf(worker, pay, { transactionId, linkId = null, reference = null }) {
  const mine = worker`c.provider = ${pay.provider} and c.mode = ${pay.mode}`, [c] = await worker`select c.id from pay.fee_charges c where ${mine} and c.charge_id = ${transactionId}`;
  if (c || (!linkId && !reference)) return c?.id ?? null;
  const l = await worker`select c.id from pay.fee_charges c join pay.fee_links l on l.id = c.link_id where ${mine} and (l.provider_link_id = ${linkId} or l.id = ${reference}::uuid)`;
  return l.length === 1 ? l[0].id : null;
}
/** x: { transactionId, at, gross, linkId, reference } · by: message or books → the payment's id, or null */
export async function hearDispute(worker, pay, x, by) {
  const id = await chargeOf(worker, pay, x);
  await again(() => worker`select pay.hear_dispute(${pay.provider}, ${pay.mode}, ${id}, ${markOf(x)}, ${by})`);
  return id;
}
