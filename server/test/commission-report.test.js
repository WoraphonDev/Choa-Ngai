/* Codex: commission report validation and read-only database checks. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commissionReport, reportQuery } from '../lib/commission-report.js';
import { connect, withCtx } from '../db.js';

test('report accepts a valid month and rejects malformed dates and offsets', () => {
  assert.deepEqual(reportQuery({ month: '2026-12', offset: '100' }), { month: '2026-12', offset: 100 });
  for (const q of [{ month: '2026-13' }, { month: '2026-00' }, { month: '2026-1' }, { offset: '-1' }, { offset: '1.5' }]) {
    assert.throws(() => reportQuery(q));
  }
});

test('report agrees with returned bookings and respects shop scope', {
  skip: !(process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL) && 'database not configured',
}, async (t) => {
  const worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
  const app = connect(process.env.DATABASE_URL, { max: 1 });
  try {
    const [sample] = await worker`select b.shop_id, m.user_id, to_char(b.returned_at at time zone 'Asia/Bangkok', 'YYYY-MM') as month
      from booking.bookings b join shop.shop_members m on m.shop_id = b.shop_id and m.archived_at is null
      where b.status = 'returned' and b.returned_at is not null and b.archived_at is null
      order by b.returned_at desc limit 1`;
    if (!sample) { t.skip('no returned booking with shop member'); return; }
    await withCtx(app, { userId: sample.userId, shopId: sample.shopId }, async (tx) => {
      const report = await commissionReport(tx, { month: sample.month }, sample.shopId);
      const expected = await tx`select currency, count(*)::int as bookings, sum(commission_amount)::bigint as commission
        from booking.bookings where shop_id = ${sample.shopId} and status = 'returned' and archived_at is null
        and returned_at >= ${sample.month + '-01'}::date and returned_at < (${sample.month + '-01'}::date + interval '1 month')
        group by currency order by currency`;
      assert.ok(expected.length);
      assert.deepEqual(report.rows.map(({ currency, bookings, commission }) => ({ currency, bookings, commission })), [...expected]);
      assert.ok(report.rows.every((row) => row.shopId === sample.shopId));
    });
  } finally { await app.end(); await worker.end(); }
});
