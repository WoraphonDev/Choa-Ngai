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
     POST /money/sends/:id/check           { reason, number? }         the provider is asked → 202 { check }. number: a refund found there; if it is this one's, done and whole, it is written down as sent back. Less than the refund, which was never sent: that part is written
                                                                       down as sent back, and what is left is a refund of its own that waits for approval; the next number is given to that one.
                                                                       409 answer_first: with a number, while somebody has the account open to transfer it and has not said what came of it
     GET  /bookings/:ref/money                                         every payment that came in for this rental: the booking, new dates, days added, paid twice. For all who may open the booking
                                                                       → { payments: [{ id, amount, method, paidAt, for, partRef, used, why, pretend, refunds: [{ id, amount, state, step, reason, because, at }] }], offRule: { left, card } | null }
                                                                       offRule: what an admin may still give back outside the rules, or null · card: a part of it may be
     POST /money/disputes/:id/done         { reason }                  disputed after it went back, or of no payment of ours: seen to. No money moves
     GET  /money/checks/:id                                            → { status: waiting | done | no_answer, outcome, disputes, refunds, unread, seen, there, checkedAt, part: { back, left, send } | null, over }
                                                                       outcome, of a number: found | part | not_this | not_done | amount | used | changed · part: how much had gone back, how much is left, and the refund it is now · over: how much more went back than this refund could take, or 0 (0170)
     POST /money/sends/:id/not-refunded    { check, reason }           no answer, or one that did not fit: it has not gone back, send it anew → { send, status }
     POST /money/sends/:id/close           { check, reason }           disputed: their bank has given it back, we do not → { send, status: closed | needs_approval }
     POST /money/sends/:id/reopen          { reason }
     POST /money/sends/:id/never-came      { check, reason }           the provider never had the payment, by its number and by the last whole round of the books: closed with nothing given back. Found later, it opens by itself (0152)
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
  const now = async (tx, id) => { const [s] = await tx`select status, stop_reason from pay.fee_refund_sends where id = ${id}`; return { send: id, status: ['closed', 'never_came'].includes(s.stopReason) ? 'closed' : s.status }; };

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
  does('/money/sends/:id/never-came', { check: uuid }, async (tx, id, x) => { await tx`select pay.close_never_came(${id}, ${x.check}, ${x.reason})`; return now(tx, id); });
  does('/money/sends/:id/reopen', {}, async (tx, id, x) => { await tx`select pay.reopen_dispute(${id}, ${x.reason})`; return now(tx, id); });
  does('/money/sends/:id/refund-anyway', { check: uuid }, async (tx, id, x) => {
    const [{ made }] = await tx`select pay.refund_anyway(${id}, ${x.check}, ${x.reason}) as made`, [s] = await tx`select cardinality(disputes_ok) > 0 as twice from pay.fee_refund_sends where id = ${made}`;
    return { ...await now(tx, made), mayPayTwice: s.twice };
  });

  does('/money/disputes/:id/done', {}, async (tx, id, x) => { await tx`select pay.dispute_done(${id}, ${x.reason})`; return { dispute: id, status: 'decided' }; });

  r.get('/bookings/:ref/money', (c) => as(db, c, async (tx) => {
    const [b] = await tx`select id, status, moved_to_booking_id from booking.bookings where ref_no = ${parse(z.string().max(20), c.req.param('ref'))}`;
    if (!b) fail(404, 'not_found');
    /* the booking, those it was moved from, and the days added to it */
    const rows = await tx`with recursive line as (select ${b.id}::uuid as id union select x.id from line join booking.bookings x on x.moved_to_booking_id = line.id or x.rental_id = line.id)
      select c.id, c.amount, c.method, c.paid_at, c.outcome as used, c.outcome_reason as why, l.kind as "for", case when b.rental_id is not null then b.ref_no end as part_ref, case when b.moved_to_booking_id is not null then b.ref_no end as moved_from, false as pretend, c.charged_back_at is not null as disputed,
             coalesce((select json_agg(json_build_object('id', i.id, 'amount', i.amount, 'state', i.state, 'reason', i.reason, 'step', s.status, 'because', s.reason, 'at', coalesce(s.finished_at, s.first_sent_at, i.since)) order by i.since, i.id) from pay.refund_items i left join pay.fee_refund_sends s on s.id = i.id where i.fee_charge_id = c.id), '[]') as refunds
        from line join pay.fee_links l on l.booking_id = line.id join pay.fee_charges c on c.link_id = l.id join booking.bookings b on b.id = l.booking_id
      union all select d.id, d.due_amount, null, d.paid_at, 'applied', null, 'dates', null, null, true, false, '[]' from line join booking.date_changes d on d.booking_id = line.id where d.status = 'paid' and d.paid_via = 'simulated'
      union all select b.id, f.paid_amount - coalesce((select sum(d.due_amount) from booking.date_changes d where d.booking_id = b.id and d.status = 'paid'), 0), null, f.paid_at, 'applied', null, case when b.rental_id is null then 'booking' else 'part' end, case when b.rental_id is not null then b.ref_no end, null, true, false, '[]'
        from line join booking.bookings b on b.id = line.id join booking.booking_fees f on f.booking_id = b.id where f.paid_via = 'simulated' and f.paid_at is not null and b.moved_to_booking_id is null
      order by 4, 1`;
    /* what pay.refund_off_rule would take, for the button; it decides again itself */
    const over = ['cancelled', 'no_show', 'returned'].includes(b.status) && !b.movedToBookingId && !(await tx`select 1 from booking.fee_refunds where booking_id = ${b.id}`).length;
    const [left] = over && c.get('staffRole') === 'admin' ? await tx`with recursive line as (select ${b.id}::uuid as id union select x.id from line join booking.bookings x on x.moved_to_booking_id = line.id), t as (select id from line union select d.id from booking.date_changes d join line on d.booking_id = line.id)
      select coalesce(sum(c.amount - c.refund_amount), 0) as left, coalesce(bool_or(c.method = 'CARD'), false) as card, coalesce(bool_or(c.charged_back_at is not null), false) as disputed from pay.fee_charges c join t on t.id = c.target_id where c.outcome = 'applied'` : [];
    c.header('cache-control', 'no-store');
    return c.json({ payments: rows.map((x) => ({ ...x, amount: Number(x.amount) })), offRule: left && Number(left.left) > 0 && !left.disputed ? { left: Number(left.left), card: left.card } : null });
  }));

  r.get('/money/checks/:id', (c) => {
    adminOnly(c);
    return as(db, c, async (tx) => {
      const [k] = await tx`select status, outcome, result, checked_at from pay.money_checks where id = ${parse(uuid, c.req.param('id'))}`;
      if (!k) fail(404, 'not_found');
      c.header('cache-control', 'no-store');
      return c.json({ status: k.status, outcome: k.outcome, checkedAt: k.checkedAt, disputes: (k.result?.disputes ?? []).map(({ at, amount: n }) => ({ at, amount: n })), refunds: k.result?.refunds ?? [], unread: k.result?.unread ?? 0, seen: k.result?.seen ?? null, there: k.result?.there ?? null, part: k.outcome === 'part' ? { back: k.result.back, left: k.result.left, send: k.result.send } : null, over: k.result?.over ?? 0 });
    });
  });
}
