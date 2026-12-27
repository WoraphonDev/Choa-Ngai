/* หลังบ้าน › เงินที่ต้องคืน (0122): where every baht owed back to travellers is, from the one place that knows (pay.refund_items).
     GET /refunds   → { totals: { owed, done, going, stuck, pretend, closed }, sending, approvals: { count, total }, items: [...], more, disputes: [...], moreDisputes }
       ?show=       waiting: what is decided on this page, the oldest first; then what was only pretended. Not what waits for a yes (approvals has how many and how much of it, as GET /approvals)
                    and not what is closed for good · going: on its way · without it: all that is stopped or closed
       ?limit=      how many of each at the most. In `waiting` what a person has to decide comes first, then what waits for a switch, a pause or the team's own transfer; each the oldest first
       ?q=          a booking's number, or a part of it: all there is of it, done or not
     items:         { id, state, reason, amount, since, ref, shop, mode, can, step, method, paidAt, number, attempts, sentAt, because, why, asked, neverCame, booksLack, hand, decideFrom }
       can          what may be done about it, by the names of money.js and approvals.js (id is the send's, or the payment's for `review`)
       because      what it is given back for: cancelled, dates_lower (the difference of new dates that cost less), duplicate ...
       step         the send's own state · number: the provider's number for it, to ask them by · why, asked: of a payment to look at, why, and what was asked for · why, of mismatch: 'over' when it stopped because, with what has gone out by every way, it
                    would be more than came in or more than is owed (0170); else null
       neverCame    closed because the provider never had the payment. It opens by itself if it is found · booksLack: of not_received, whether the last whole round of the books lacks it too: only then may it be closed
     disputes: [{ id, amount, happenedAt, heardAt, heardBy, payment, refunded, going, refundWaits, sends, ref, shop, mode, can }]
       hand         at which step it is, of one the team transfers itself (transfers.js). There it is dealt with, and not by what is asked of one that Beam may still take
       decideFrom   disputed when it had been sent already, and nobody knows whether it went back: from when it can be closed or given back all the same, once the provider has been
                    asked anew. Until then, and while the provider shows a refund that may be this one, only what can be done now is in `can`
   disputes: payments taken back through the bank that nobody has seen to yet, the newest first: when it was heard of, how much of it, and what of the payment we
     have given back, or have on its way. Not money that is owed: in none of the totals. refundWaits: a refund of it is stopped, among the items, and is decided there (sends: which)
   Admins only, as every page about money. It reads: nothing is decided or sent from here. Satang. */
import { z } from 'zod';
import { parse } from '../lib/http.js';

/** how many are shown unless more are asked for (?limit=), of the refunds and of the disputes. What is left out is counted: `more`, `moreDisputes` */
export const LIMIT = 200, MOST = 5000, limitOf = z.coerce.number().int().min(1).max(MOST).default(LIMIT);
const LOST = () => ['check', 'number', 'not-refunded'], AGAIN = (confirmed) => ['retry', confirmed ? 'manual' : 'cannot'];
const CAN = { over_cap: () => ['approve'], approval: () => ['approve'], failed_three: AGAIN, cannot: AGAIN, unknown: LOST, mismatch: LOST, disputed: (_, q) => (q.status === 'sent' ? ['check'] : q.decideFrom ? ['check', 'number', ...(q.open ? ['close', 'refund-anyway'] : [])] : ['check', 'close', 'refund-anyway']), review: () => ['refund'], not_received: () => ['check', 'never-came'] };
/** what the database would take now: one that the team transfers is not tried again and not moved again */
const canOf = (i, confirmed, q) => (i.state === 'closed' ? (i.neverCame ? [] : ['reopen']) : i.state !== 'stuck' || (i.hand && !['mismatch', 'disputed', 'not_received'].includes(i.reason)) ? [] : CAN[i.reason]?.(confirmed, q) ?? []);
export function mountRefunds(r, { db, as, adminOnly }) {
  r.get('/refunds', (c) => {
    adminOnly(c);
    const { q, show, limit } = parse(z.object({ limit: limitOf, q: z.string().trim().max(20).regex(/^[\d. ]*$/).default(''), show: z.enum(['all', 'waiting', 'going']).default('all') }), c.req.query()), digits = q.replace(/\D/g, '');
    return as(db, c, async (tx) => {
      const mine = digits ? tx`b.ref_no is not null and replace(b.ref_no, '.', '') like ${`%${digits}%`}` : tx`true`, shown = digits ? mine : show === 'going' ? tx`i.state = 'going'` : show === 'waiting' ? tx`(i.state in ('stuck', 'pretend') and i.reason is distinct from 'over_cap' and i.reason is distinct from 'approval' or i.state = 'closed' and q.stop_reason is distinct from 'never_came')` : tx`i.state in ('stuck', 'pretend', 'closed')`;
      const [t] = await tx`select coalesce(sum(amount), 0) as owed, coalesce(sum(amount) filter (where state = 'done'), 0) as done, coalesce(sum(amount) filter (where state = 'going'), 0) as going,
          coalesce(sum(amount) filter (where state = 'stuck'), 0) as stuck, coalesce(sum(amount) filter (where state = 'pretend'), 0) as pretend, coalesce(sum(amount) filter (where state = 'closed'), 0) as closed from pay.refund_items`;
      const items = await tx`select i.id, i.state, i.reason, i.amount, i.since, i.mode, q.cannot_at is not null as confirmed, case when q.status = 'manual' then pay.hand_state(q.id) end as hand, q.stop_reason = 'never_came' as never_came, case when i.reason = 'not_received' then pay.books_lack(q.fee_charge_id) end as books_lack, b.ref_no as ref, s.name_th as shop, q.status as step, case when i.reason = 'disputed' then pay.decide_from(q.id) end as decide_from,
          clock_timestamp() >= pay.decide_from(q.id) and not coalesce((select pay.refund_there(q.id, k.result) from pay.money_checks k where k.send_id = q.id and k.status = 'done' and k.number is null and k.checked_at > clock_timestamp() - interval '10 minutes' order by k.checked_at desc limit 1), false) as open, q.reason as because, k.method, k.paid_at, q.provider_refund_id as number, q.attempts, q.first_sent_at as sent_at,
          case when i.reason = 'review' then k.outcome_reason when i.reason = 'mismatch' and q.last_error = 'over_paid_in' then 'over' end as why, case when i.reason = 'review' then l.amount end as asked, count(*) over ()::int as n
        from pay.refund_items i left join pay.fee_refund_sends q on q.id = i.id left join pay.fee_charges k on k.id = coalesce(q.fee_charge_id, i.fee_charge_id) left join pay.fee_links l on l.id = k.link_id left join booking.bookings b on b.id = i.booking_id left join shop.shops s on s.id = b.shop_id
        where ${shown} order by ${show === 'waiting' && !digits ? tx`case when i.state <> 'stuck' then 2 when i.reason in ('stopped', 'paused', 'no_answer') or q.status = 'manual' and i.reason not in ('mismatch', 'disputed', 'not_received') then 1 else 0 end,` : tx``} array_position(array['stuck', 'pretend', 'going', 'closed', 'done'], i.state), i.since, i.id limit ${limit}`;
      const disputes = await tx`select count(*) over ()::int as n, d.id, d.amount, d.happened_at, d.heard_at, d.heard_by, d.mode, c.amount as payment, b.ref_no as ref, s.name_th as shop, coalesce(x.refunded, 0) as refunded, coalesce(x.going, 0) as going, coalesce(x.waits, false) as refund_waits, array(select i.id from pay.refund_items i where i.fee_charge_id = c.id and i.reason = 'disputed' and exists (select 1 from pay.fee_refund_sends q where q.id = i.id) order by i.id) as sends
          from pay.disputes d left join pay.fee_charges c on c.id = d.fee_charge_id left join pay.fee_links l on l.id = c.link_id left join booking.bookings b on b.id = l.booking_id left join shop.shops s on s.id = b.shop_id
          left join lateral (select sum(q.amount) filter (where q.status in ('succeeded', 'transferred')) as refunded, sum(q.amount) filter (where q.status in ('sending', 'sent', 'unknown')) as going, bool_or(q.stop_reason = 'disputed' and q.status not in ('succeeded', 'failed', 'cancelled')) as waits
             from pay.fee_refund_sends q where q.fee_charge_id = c.id) x on true
        where d.status = 'open' and ${mine} order by d.heard_at desc, d.id limit ${limit}`;
      const [{ sending }] = await tx`select pay.switch_on('money.send_on') as sending`, [yes] = await tx`select count(*)::int as count, coalesce(sum(amount), 0) as total from pay.fee_refund_sends where status = 'needs_approval'`, totals = t;
      c.header('cache-control', 'no-store');
      return c.json({ totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Number(v)])), sending, approvals: { count: yes.count, total: Number(yes.total) }, items: items.map(({ confirmed, open, n, ...i }) => ({ ...i, amount: Number(i.amount), asked: i.asked === null ? null : Number(i.asked), can: canOf(i, confirmed, { status: i.step, open, decideFrom: i.decideFrom }) })), more: Math.max(0, (items[0]?.n ?? 0) - items.length), moreDisputes: Math.max(0, (disputes[0]?.n ?? 0) - disputes.length), disputes: disputes.map(({ n, ...d }) => ({ ...d, amount: Number(d.amount), payment: d.payment === null ? null : Number(d.payment), refunded: Number(d.refunded), going: Number(d.going), can: d.refundWaits ? [] : ['done'] })) });
    });
  });
}
