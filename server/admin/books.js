/* หลังบ้าน › เทียบยอดกับผู้ให้บริการ และเรื่องเงินที่แจ้งทีมงาน (0125). Admins only, reading alone.
     GET /money/books     → { runs: [{ day, status, startedAt, finishedAt, unread, error, theirs: { payments, refunds, fees, vat, disputes }, ours: { payments, refunds } }], diffs: [{ id, kind, about, type, ours, theirs, ref, since }], more }
                            theirs and ours are of the day before the round's, Thai time: { n, amount }. What was only pretended is in neither
     GET /money/alerts    → { alerts: [{ id, kind, what, times, amount, ref, at, sentAt }] }   the last hundred. Satang */
const LIMIT = 200;
export function mountBooks(r, { db, as, adminOnly }) {
  r.get('/money/books', (c) => {
    adminOnly(c);
    return as(db, c, async (tx) => {
      const runs = await tx`select r.day::text as day, r.status, r.created_at as started_at, r.finished_at, r.unread, r.last_error as error,
          (select jsonb_build_object('payments', jsonb_build_object('n', count(*) filter (where t.type = 'PAYMENT'), 'amount', coalesce(sum(t.gross_amount) filter (where t.type = 'PAYMENT'), 0)),
             'refunds', jsonb_build_object('n', count(*) filter (where t.type in ('REFUND', 'VOID')), 'amount', coalesce(sum(abs(t.gross_amount)) filter (where t.type in ('REFUND', 'VOID')), 0)),
             'disputes', jsonb_build_object('n', count(*) filter (where t.type = 'CHARGEBACK'), 'amount', coalesce(sum(abs(t.gross_amount)) filter (where t.type = 'CHARGEBACK'), 0)), 'fees', coalesce(sum(t.fee_amount), 0), 'vat', coalesce(sum(t.vat_amount), 0))
             from pay.provider_transactions t where t.provider = r.provider and t.mode = r.mode and (t.transaction_at at time zone 'Asia/Bangkok')::date = r.day - 1) as theirs,
          jsonb_build_object('payments', (select jsonb_build_object('n', count(*), 'amount', coalesce(sum(x.amount), 0)) from pay.fee_charges x where x.provider = r.provider and x.mode = r.mode and (x.paid_at at time zone 'Asia/Bangkok')::date = r.day - 1),
             'refunds', (select jsonb_build_object('n', count(*), 'amount', coalesce(sum(s.amount), 0)) from pay.fee_refund_sends s where s.provider = r.provider and s.mode = r.mode and s.status = 'succeeded' and (s.finished_at at time zone 'Asia/Bangkok')::date = r.day - 1)) as ours
        from pay.book_runs r order by r.day desc limit 14`;
      const diffs = await tx`select d.id, d.kind, d.about, d.type, d.ours, d.theirs, d.created_at as since, b.ref_no as ref, count(*) over ()::int as n from pay.book_diffs d left join pay.fee_charges c on c.id = d.fee_charge_id left join pay.fee_links l on l.id = c.link_id left join booking.bookings b on b.id = l.booking_id
        where d.resolved_at is null order by d.created_at, d.id limit ${LIMIT}`, total = diffs[0]?.n ?? 0;
      c.header('cache-control', 'no-store');
      return c.json({ runs, diffs: diffs.map(({ n, ...d }) => ({ ...d, ours: d.ours === null ? null : Number(d.ours), theirs: d.theirs === null ? null : Number(d.theirs) })), more: total - diffs.length });
    });
  });
  r.get('/money/alerts', (c) => {
    adminOnly(c);
    return as(db, c, async (tx) => { c.header('cache-control', 'no-store'); return c.json({ alerts: (await tx`select id, kind, what, times, amount, booking_ref as ref, created_at as at, sent_at from pay.team_alerts order by created_at desc, id desc limit 100`).map((a) => ({ ...a, amount: a.amount === null ? null : Number(a.amount) })) }); });
  });
}
