/* Letting money out that the system will not send by itself (KickRent spec 3.13, 3.15; 0123): the owner alone, or two other admins. The database
   decides who counts, and it is asked again just before the money goes (pay.begin_refund).
     GET  /approvals                              → { owner: { set, me }, from, need, items: [{ id, amount, reason, needs, since, ref, shop, by: [{ name, at }], mine, asked: { by, reason }, mayPayTwice, canWithdraw }], more }
                                                    ?limit= the oldest first, 200 unless more are asked for; more: how many are left out
                                                    needs: why a person has to (null: over the day's cap) · asked: who decided on it, and why
                                                    mayPayTwice: the provider still showed the customer's dispute when it was decided on
     POST /approvals        { items, reason }     an admin who is not the owner says yes → { items: [{ id, status }] }: ready once two have
     POST /approvals/ask    { items }             the owner, with what they see on the page → { ask, expiresAt, total, count }. Nothing is let out yet:
     POST /approvals/alone  { ask, reason }       after signing in anew with a passkey or the app, by that very sign-in, once → { count }
   from: when the one who asks may approve, null: now. The owner alone, once their newest way in is a day old and a day after their ways were cleared; another admin as one
   of two, after a week on the team and once their newest way in is a day old (409 approver_waits)
   A sign-in with one of the app's backup codes approves nothing (403 proof_sign_in_required), and does not count as the first yes of what it asks for (0146)
   items: [{ id, amount, account? }], as they were seen. account: a refund the team transfers itself, to this account and no other (transfers.js); its status is then
   'approve' or 'transfer'. One that is not so any more, and none of them is approved (409 items_changed). Satang. */
import { z } from 'zod';
import { again } from '../lib/db-again.js';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { limitOf } from './refunds.js';
import { PROOF, STRONG, tokenOf } from './session.js';

/** a way in that the back office takes and that approves nothing. (The others it does not take at all, but on a test machine: session.js) */
const proof = (c) => { const m = c.get('signInMethod'); if (STRONG.has(m) && !PROOF.has(m)) fail(403, 'proof_sign_in_required'); };
const reason = z.string().trim().min(5, 'reason').max(300);
const items = z.array(z.object({ id: uuid, amount: z.number().int().min(1), account: uuid.optional() })).min(1).max(100).refine((a) => new Set(a.map((x) => x.id)).size === a.length, 'duplicate');

export function mountApprovals(r, { db, as: once, adminOnly, adminRisky, secret }) {
  const as = (...a) => again(() => once(...a));
  r.get('/approvals', (c) => {
    adminOnly(c); const { limit } = parse(z.object({ limit: limitOf }), c.req.query());
    return as(db, c, async (tx) => {
      const [o] = await tx`select user_id from core.owner_now()`, isOwner = o?.userId === c.get('userId'), [{ from }] = await tx`select core.approves_from(${c.get('userId')}) as "from"`;
      const rows = await tx`select count(*) over ()::int as n, s.id, s.amount, s.reason, s.queued_at as since, s.stop_reason is not null as stopped, s.needs_people as needs, s.reason = 'off_rule' and s.fee_refund_id is null and s.stop_reason is distinct from 'closed' and s.stop_reason is distinct from 'mismatch' as can_withdraw, coalesce(cardinality(s.disputes_ok), 0) > 0 and s.needs_people = 'dispute' as may_pay_twice, b.ref_no as ref,
          (select json_build_object('by', coalesce(u.display_name, 'ทีมงาน'), 'reason', a.reason) from sys.audit_log a left join core.users u on u.id = a.actor_user_id where a.action = 'payment.decided' and a.entity_type = 'pay.fee_refund_sends' and a.entity_id = s.id::text order by a.created_at desc limit 1) as asked, sh.name_th as shop,
          coalesce((select json_agg(json_build_object('name', u.display_name, 'at', a.created_at) order by a.created_at) from pay.fee_refund_approvals a join core.users u on u.id = a.user_id
             join core.platform_staff p on p.user_id = a.user_id and p.role = 'admin' and p.archived_at is null and p.admin_since = a.admin_since and p.ways_cleared_at is not distinct from a.ways_cleared_at where a.send_id = s.id and a.owner_since is null and not core.is_platform_owner(a.user_id)), '[]') as by,
          exists (select 1 from pay.fee_refund_approvals a join core.platform_staff p on p.user_id = a.user_id and p.admin_since = a.admin_since and p.ways_cleared_at is not distinct from a.ways_cleared_at where a.send_id = s.id and a.user_id = ${c.get('userId')} and a.owner_since is null) as mine
        from pay.fee_refund_sends s left join booking.bookings b on b.id = s.booking_id left join shop.shops sh on sh.id = b.shop_id where s.status = 'needs_approval' order by s.queued_at, s.id limit ${limit}`;
      c.header('cache-control', 'no-store');
      return c.json({ owner: { set: !!o, me: isOwner }, from: from && from > new Date() ? from : null, need: 2, items: rows.map(({ n, ...r }) => ({ ...r, amount: Number(r.amount) })), more: Math.max(0, (rows[0]?.n ?? 0) - rows.length) });
    });
  });

  r.post('/approvals', async (c) => {
    adminRisky(c); proof(c);
    const input = parse(z.object({ items, reason }), await body(c));
    return as(db, c, async (tx) => {
      const out = [];
      await tx`select pay.lock_money(${input.items.map((x) => x.id)}::uuid[])`;   // all of them at once, in the one order (0126)
      for (const x of [...input.items].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        if (x.account) { const [{ status }] = await tx`select pay.approve_transfer(${x.id}, ${x.account}, ${x.amount}, ${input.reason}) as status`; out.push({ id: x.id, status }); continue; }
        const [s] = await tx`select amount from pay.fee_refund_sends where id = ${x.id} and stop_reason is null`;
        if (!s || Number(s.amount) !== x.amount) fail(409, 'items_changed');
        const [{ status }] = await tx`select pay.approve_refund(${x.id}, ${input.reason}) as status`; out.push({ id: x.id, status });
      }
      return c.json({ items: out });
    });
  });

  r.post('/approvals/ask', async (c) => {
    adminOnly(c); proof(c);
    const input = parse(z.object({ items }), await body(c));
    return as(db, c, async (tx) => { const [a] = await tx`select * from pay.ask_alone(${tx.json(input.items)})`; return c.json({ ask: a.id, expiresAt: a.expiresAt, total: Number(a.totalAmount), count: a.items }, 201); });
  });
  r.post('/approvals/alone', async (c) => {
    adminOnly(c); proof(c);
    const input = parse(z.object({ ask: uuid, reason }), await body(c)), token = tokenOf(c.req.raw.headers, secret);
    return as(db, c, async (tx) => { const [{ n }] = await tx`select pay.approve_alone(${input.ask}, ${token}, ${input.reason}) as n`; return c.json({ count: n }); });
  });
}
