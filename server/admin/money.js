/* Money that waits for a person (KickRent spec 3.3, 3.15; 0124_money_for_people.sql). Admins only, signed in lately, each with a reason that goes into the history.
   The database decides whether it may be done, on the row as it is at that moment. What would send money waits for the owner or two others (approvals.js): the
   admin who asks for it counts as the first. This server has no key of the provider's: what must be asked there is asked by the runner (pay/refunds.js check).
     POST /money/reviews/:charge/refund    { amount, reason }          money that nobody could place goes back in full → { send, status }
     POST /money/bookings/:ref/refund      { amount, reason }          one who has no right to it, of a booking that is over → { sends: [{ id, amount, status }] }
     POST /money/sends/:id/withdraw        { reason }                  a refund outside the rules is called off before any money went, by any admin: it may be asked for again → { send, status: cancelled }
              409 being_transferred: the team has the traveller's number open to transfer it
     POST /money/sends/:id/retry           { reason }                  refused or failed three times: once more → { send, status }
     POST /money/sends/:id/cannot          { reason }                  the provider confirmed that it never will: written down
     POST /money/sends/:id/manual          { reason }                  ... and then moved to those the team transfers itself. No way back
     POST /money/sends/:id/check           { reason, number? }         the provider is asked → 202 { check }. number: a refund found there; if it is this one's, done and whole, it is written down as sent back
     POST /money/disputes/:id/done         { reason }                  disputed after it went back, or of no payment of ours: seen to. No money moves
     GET  /money/checks/:id                                            → { status: waiting | done | no_answer, outcome, disputes, refunds, unread, seen, checkedAt }
     POST /money/sends/:id/not-refunded    { check, reason }           no answer, or one that did not fit: it has not gone back, send it anew → { send, status }
     POST /money/sends/:id/close           { check, reason }           disputed: their bank has given it back, we do not → { send, status: closed | needs_approval }
     POST /money/sends/:id/reopen          { reason }
     POST /money/sends/:id/refund-anyway   { check, reason }           disputed: the dispute came to nothing → { send, status, mayPayTwice }: true while the provider still shows one
   check: of the last ten minutes. Satang. */
import { z } from 'zod';
import { again } from '../lib/db-again.js';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';

const reason = z.string().trim().min(5, 'reason').max(300), amount = z.number().int().min(1);

export function mountMoney(r, { db, as: once, adminOnly, adminRisky }) {
  const as = (...a) => again(() => once(...a));
  const does = (path, shape, fn, status = 200) => r.post(path, async (c) => {
    adminRisky(c);
    const input = parse(z.object({ reason, ...shape }), await body(c)), id = c.req.param('id') === undefined ? null : parse(uuid, c.req.param('id'));
    return as(db, c, async (tx) => c.json(await fn(tx, id, input, c), status));
  });
  const now = async (tx, id) => { const [s] = await tx`select status, stop_reason from pay.fee_refund_sends where id = ${id}`; return { send: id, status: s.stopReason === 'closed' ? 'closed' : s.status }; };

  does('/money/reviews/:id/refund', { amount }, async (tx, id, x) => now(tx, (await tx`select pay.refund_review(${id}, ${x.amount}, ${x.reason}) as id`)[0].id));
  does('/money/bookings/:ref/refund', { amount }, async (tx, _, x, c) => {
    const [{ ids }] = await tx`select pay.refund_off_rule(${parse(z.string().max(20), c.req.param('ref'))}, ${x.amount}, ${x.reason}) as ids`;
    return { sends: (await tx`select id, amount, status from pay.fee_refund_sends where id = any(${ids}) order by id`).map((s) => ({ ...s, amount: Number(s.amount) })) };
  });
  does('/money/sends/:id/withdraw', {}, async (tx, id, x) => { await tx`select pay.withdraw_off_rule(${id}, ${x.reason})`; return now(tx, id); });
  does('/money/sends/:id/retry', {}, async (tx, id, x) => now(tx, (await tx`select pay.try_again(${id}, ${x.reason}) as id`)[0].id));
  does('/money/sends/:id/cannot', {}, async (tx, id, x) => { await tx`select pay.confirm_cannot(${id}, ${x.reason})`; return now(tx, id); });
  does('/money/sends/:id/manual', {}, async (tx, id, x) => { await tx`select pay.to_manual(${id}, ${x.reason})`; return now(tx, id); });
  does('/money/sends/:id/check', { number: z.string().trim().regex(/^[A-Za-z0-9_-]{4,100}$/, 'number').optional() }, async (tx, id, x) => ({ check: (await tx`select pay.ask_provider(${id}, ${x.number ?? null}, ${x.reason}) as id`)[0].id }), 202);
  does('/money/sends/:id/not-refunded', { check: uuid }, async (tx, id, x) => now(tx, (await tx`select pay.not_refunded(${id}, ${x.check}, ${x.reason}) as id`)[0].id));
  does('/money/sends/:id/close', { check: uuid }, async (tx, id, x) => { const [d] = await tx`select * from pay.close_dispute(${id}, ${x.check}, ${x.reason})`; return { send: d.sendId, status: d.state }; });
  does('/money/sends/:id/reopen', {}, async (tx, id, x) => { await tx`select pay.reopen_dispute(${id}, ${x.reason})`; return now(tx, id); });
  does('/money/sends/:id/refund-anyway', { check: uuid }, async (tx, id, x) => {
    const [{ made }] = await tx`select pay.refund_anyway(${id}, ${x.check}, ${x.reason}) as made`, [s] = await tx`select cardinality(disputes_ok) > 0 as twice from pay.fee_refund_sends where id = ${made}`;
    return { ...await now(tx, made), mayPayTwice: s.twice };
  });

  does('/money/disputes/:id/done', {}, async (tx, id, x) => { await tx`select pay.dispute_done(${id}, ${x.reason})`; return { dispute: id, status: 'decided' }; });

  r.get('/money/checks/:id', (c) => {
    adminOnly(c);
    return as(db, c, async (tx) => {
      const [k] = await tx`select status, outcome, result, checked_at from pay.money_checks where id = ${parse(uuid, c.req.param('id'))}`;
      if (!k) fail(404, 'not_found');
      c.header('cache-control', 'no-store');
      return c.json({ status: k.status, outcome: k.outcome, checkedAt: k.checkedAt, disputes: (k.result?.disputes ?? []).map(({ at, amount: n }) => ({ at, amount: n })), refunds: k.result?.refunds ?? [], unread: k.result?.unread ?? 0, seen: k.result?.seen ?? null });
    });
  });
}
