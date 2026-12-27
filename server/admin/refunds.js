/* หลังบ้าน › เงินที่ต้องคืน (0122): where every baht owed back to travellers is, from the one place that knows (pay.refund_items).
     GET /refunds   → { totals: { owed, done, going, stuck, pretend, closed }, sending, items: [{ id, state, reason, amount, since, ref, shop, mode, can, decideFrom }], more,
                      disputes: [{ id, amount, happenedAt, heardAt, heardBy, payment, refunded, going, refundWaits, ref, shop, mode, can }] }
   hand: at which step it is, of one the team transfers itself (transfers.js). There it is dealt with, and not by what is asked of one that Beam may still take
   can: what may be done about it, by the names of money.js and approvals.js (id is the send's, or the payment's for `review`)
   decideFrom: disputed when it had been sent already, and nobody knows whether it went back: from when it can be closed or given back all the same, once the provider has been asked
     anew. Until then, and while the provider shows a refund that may be this one, only what can be done now is in `can`
   items: what waits for a person, or for the stop to be lifted, the oldest first; then what was only pretended, which has no money in it.
   disputes: payments taken back through the bank that nobody has seen to yet, the newest first: when it was heard of, how much of it, and what of the payment we
     have given back, or have on its way. Not money that is owed: in none of the totals. refundWaits: a refund of it is stopped, among the items, and is decided there
   Admins only, as every page about money. It reads: nothing is decided or sent from here. Satang. */
const LIMIT = 200;
const LOST = () => ['check', 'number', 'not-refunded'], AGAIN = (confirmed) => ['retry', confirmed ? 'manual' : 'cannot'];
const CAN = { over_cap: () => ['approve'], approval: () => ['approve'], failed_three: AGAIN, cannot: AGAIN, unknown: LOST, mismatch: LOST, disputed: (_, q) => (q.status === 'sent' ? ['check'] : q.decideFrom ? ['check', 'number', ...(q.open ? ['close', 'refund-anyway'] : [])] : ['check', 'close', 'refund-anyway']), review: () => ['refund'] };
/** what the database would take now: one that the team transfers is not tried again and not moved again */
const canOf = (i, confirmed, q) => (i.state === 'closed' ? ['reopen'] : i.hand && !['mismatch', 'disputed'].includes(i.reason) ? [] : CAN[i.reason]?.(confirmed, q) ?? []);
export function mountRefunds(r, { db, as, adminOnly }) {
  r.get('/refunds', (c) => {
    adminOnly(c);
    return as(db, c, async (tx) => {
      const [t] = await tx`select coalesce(sum(amount), 0) as owed, coalesce(sum(amount) filter (where state = 'done'), 0) as done, coalesce(sum(amount) filter (where state = 'going'), 0) as going,
          coalesce(sum(amount) filter (where state = 'stuck'), 0) as stuck, coalesce(sum(amount) filter (where state = 'pretend'), 0) as pretend, coalesce(sum(amount) filter (where state = 'closed'), 0) as closed, count(*) filter (where state in ('stuck', 'pretend', 'closed'))::int as n from pay.refund_items`;
      const items = await tx`select i.id, i.state, i.reason, i.amount, i.since, i.mode, q.cannot_at is not null as confirmed, case when q.status = 'manual' then pay.hand_state(q.id) end as hand, q.status, case when i.reason = 'disputed' then pay.decide_from(q.id) end as decide_from,
          clock_timestamp() >= pay.decide_from(q.id) and not coalesce((select pay.refund_there(q.id, k.result) from pay.money_checks k where k.send_id = q.id and k.status = 'done' and k.number is null and k.checked_at > clock_timestamp() - interval '10 minutes' order by k.checked_at desc limit 1), false) as open, b.ref_no as ref, s.name_th as shop from pay.refund_items i left join pay.fee_refund_sends q on q.id = i.id left join booking.bookings b on b.id = i.booking_id left join shop.shops s on s.id = b.shop_id
        where i.state in ('stuck', 'pretend', 'closed') order by i.state desc, i.since, i.id limit ${LIMIT}`;
      const disputes = await tx`select d.id, d.amount, d.happened_at, d.heard_at, d.heard_by, d.mode, c.amount as payment, b.ref_no as ref, s.name_th as shop, coalesce(x.refunded, 0) as refunded, coalesce(x.going, 0) as going, coalesce(x.waits, false) as refund_waits
          from pay.disputes d left join pay.fee_charges c on c.id = d.fee_charge_id left join pay.fee_links l on l.id = c.link_id left join booking.bookings b on b.id = l.booking_id left join shop.shops s on s.id = b.shop_id
          left join lateral (select sum(q.amount) filter (where q.status in ('succeeded', 'transferred')) as refunded, sum(q.amount) filter (where q.status in ('sending', 'sent', 'unknown')) as going, bool_or(q.stop_reason = 'disputed' and q.status not in ('succeeded', 'failed', 'cancelled')) as waits
             from pay.fee_refund_sends q where q.fee_charge_id = c.id) x on true
        where d.status = 'open' order by d.heard_at desc, d.id limit ${LIMIT}`;
      const [{ sending }] = await tx`select pay.switch_on('money.send_on') as sending`, { n, ...totals } = t;
      c.header('cache-control', 'no-store');
      return c.json({ totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Number(v)])), sending, items: items.map(({ confirmed, status, open, ...i }) => ({ ...i, can: canOf(i, confirmed, { status, open, decideFrom: i.decideFrom }) })), more: Math.max(0, n - items.length) , disputes: disputes.map((d) => ({ ...d, amount: Number(d.amount), payment: d.payment === null ? null : Number(d.payment), refunded: Number(d.refunded), going: Number(d.going), can: d.refundWaits ? [] : ['done'] })) });
    });
  });
}
