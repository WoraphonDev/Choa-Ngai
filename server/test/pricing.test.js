/* The pricing rules give the same money as the demo (src/data/catalog.js, src/store.js). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cancelFee, daysOf, longStay, quote, rentalDays } from '../lib/pricing.js';

const DEALS = [{ minDays: 7, discountPct: 10, labelTh: 'ดีลรายสัปดาห์' }, { minDays: 28, discountPct: 25, labelTh: 'ดีลรายเดือน' }];
const FLEX = { code: 'flex', discountPct: 0, includesInsurance: false };
const FULL = { code: 'full', discountPct: 0, includesInsurance: true };
const NONREF = { code: 'nonref', discountPct: 10, includesInsurance: false };
const days = (n, p = null) => Array.from({ length: n }, () => p);

test('rental days are 24-hour blocks from pickup; more than an hour late adds a day', () => {
  assert.equal(rentalDays('2026-12-18', '2026-12-21', '10:00', '10:00'), 3);
  assert.equal(rentalDays('2026-12-18', '2026-12-21', '10:00', '11:00'), 3);
  assert.equal(rentalDays('2026-12-18', '2026-12-21', '10:00', '11:30'), 4);
  assert.equal(rentalDays('2026-12-18', '2026-12-18', '09:00', '18:00'), 1);
  assert.deepEqual(daysOf('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01']);
});

test('the demo bookings cost the same', () => {
  // 4827.193.551: Honda Click 125i (฿250) with full insurance, 3 days → ฿330 a day
  assert.deepEqual(quote({ basePricePerDay: 25000, engineCc: 125 }, FULL, days(3), DEALS).perDay, 33000);
  // 5310.448.027: Honda PCX 160 (฿420), flexible, 4 days → ฿1,680
  assert.equal(quote({ basePricePerDay: 42000, engineCc: 160 }, FLEX, days(4), DEALS).total, 168000);
});

test('long stays, non-refundable and insurance by engine size', () => {
  const week = quote({ basePricePerDay: 25000, engineCc: 125 }, FLEX, days(7), DEALS);
  assert.equal(week.perDay, 22500);
  assert.equal(week.deal.minDays, 7);
  assert.equal(week.was, 175000);
  /* 250 × 0.9 × 0.9 = 202.5 a day: rounded once on the week (฿1,417.50 → ฿1,420), not each day to ฿205 (฿1,435) (QA-03) */
  const both = quote({ basePricePerDay: 25000, engineCc: 125 }, NONREF, days(7), DEALS);
  assert.deepEqual([both.total, both.perDay], [142000, 20286]);
  /* a 10% weekly deal is 10%: ฿220 × 7 = ฿1,540 → ฿1,386, rounded to ฿1,385 (it was ฿200 × 7 = ฿1,400, 9.1%) */
  assert.equal(quote({ basePricePerDay: 22000, engineCc: 110 }, FLEX, days(7), [{ minDays: 7, discountPct: 10 }]).total, 138500);
  assert.equal(longStay(30, DEALS).discountPct, 25);
  assert.equal(quote({ basePricePerDay: 95000, engineCc: 286 }, FULL, days(1)).insurancePerDay, 15000);
  assert.equal(quote({ basePricePerDay: 150000, engineCc: 471 }, FULL, days(1)).insurancePerDay, 25000);
});

test('a price per day from the calendar is used for that day only', () => {
  const q = quote({ basePricePerDay: 25000, engineCc: 125 }, FLEX, [null, 30000, null], DEALS);
  assert.equal(q.total, 80000);
  assert.equal(q.perDay, 26667);
});

test('cancelling: free before the notice, then a day each; non-refundable costs it all', () => {
  const pick = '2026-12-20T03:00:00Z';
  const flex = { lineAmount: 66000, pricePerDay: 22000, quantity: 1, freeCancelHours: 24, lateCancelFeeDays: 1 };
  const nonref = { lineAmount: 60000, pricePerDay: 20000, quantity: 1, freeCancelHours: null };
  assert.equal(cancelFee([flex], pick, new Date('2026-12-18T03:00:00Z')), 0);
  assert.equal(cancelFee([flex], pick, new Date('2026-12-19T12:00:00Z')), 22000);
  assert.equal(cancelFee([flex, nonref], pick, new Date('2026-12-10T00:00:00Z')), 60000);
});
