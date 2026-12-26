/* หลังบ้าน › เงินที่ต้องคืน (0122): where every baht owed back to travellers is, from the one place that knows (pay.refund_items).
     GET /refunds   → { totals: { owed, done, going, stuck, pretend, closed }, sending, items: [{ id, state, reason, amount, since, ref, shop, mode, can }], more }
   can: what may be done about it, by the names of money.js and approvals.js (id is the send's, or the payment's for `review`)
   items: what waits for a person, or for the stop to be lifted, the oldest first; then what was only pretended, which has no money in it.
   Admins only, as every page about money. It reads: nothing is decided or sent from here. Satang. */
const LIMIT = 200;
const LOST = () => ['check', 'number', 'not-refunded'], AGAIN = (confirmed) => ['retry', confirmed ? 'manual' : 'cannot'];
const CAN = { over_cap: () => ['approve'], approval: () => ['approve'], failed_three: AGAIN, cannot: AGAIN, unknown: LOST, mismatch: LOST, disputed: () => ['check', 'close', 'refund-anyway'], review: () => ['refund'] };
export function mountRefunds(r, { db, as, adminOnly }) {
  r.get('/refunds', (c) => {
    adminOnly(c);
    return as(db, c, async (tx) => {
      const [t] = await tx`select coalesce(sum(amount), 0) as owed, coalesce(sum(amount) filter (where state = 'done'), 0) as done, coalesce(sum(amount) filter (where state = 'going'), 0) as going,
          coalesce(sum(amount) filter (where state = 'stuck'), 0) as stuck, coalesce(sum(amount) filter (where state = 'pretend'), 0) as pretend, coalesce(sum(amount) filter (where state = 'closed'), 0) as closed, count(*) filter (where state in ('stuck', 'pretend', 'closed'))::int as n from pay.refund_items`;
      const items = await tx`select i.id, i.state, i.reason, i.amount, i.since, i.mode, q.cannot_at is not null as confirmed, b.ref_no as ref, s.name_th as shop from pay.refund_items i left join pay.fee_refund_sends q on q.id = i.id left join booking.bookings b on b.id = i.booking_id left join shop.shops s on s.id = b.shop_id
        where i.state in ('stuck', 'pretend', 'closed') order by i.state desc, i.since, i.id limit ${LIMIT}`;
      const [{ sending }] = await tx`select pay.switch_on('money.send_on') as sending`, { n, ...totals } = t;
      c.header('cache-control', 'no-store');
      return c.json({ totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Number(v)])), sending, items: items.map(({ confirmed, ...i }) => ({ ...i, can: i.state === 'closed' ? ['reopen'] : CAN[i.reason]?.(confirmed) ?? [] })), more: Math.max(0, n - items.length) });
    });
  });
}
