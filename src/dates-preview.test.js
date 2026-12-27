/* The box that changes a booking's dates shows what the server said, in baht, and says "more" or "less" beside what the booking costs now, not what its page was drawn with. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { datesPreview } from './dates-preview.js';

const R = { short: [], totalAmount: 100000, payTotal: 107050, now: 135050, same: false, minDays: null, closed: null, due: 0, feePaid: 9000, feeLower: true, freeEnds: false, refund: 1950, refundByHand: 950, bookingFee: { amount: 7050 }, keep: 0, trips: [{ titleTh: 'ดำน้ำ', titleEn: 'Diving', day: '2027-01-02' }] };
test('every amount is in baht, and what it costs now is there to compare with', () => {
  const v = datesPreview(R, 'en'); assert.deepEqual([v.total, v.payTotal, v.now, v.paid, v.back, v.backByHand, v.newFee], [1000, 1070.5, 1350.5, 90, 19.5, 9.5, 70.5]); assert.equal(v.trips[0].title, 'Diving'); assert.equal(v.terms.totalAmount, 100000, 'sent back as it came'); assert.equal(datesPreview({ ...R, now: undefined }, 'th').now, null);
  assert.match(readFileSync(new URL('./apps/customer/pages/trip.js', import.meta.url), 'utf8'), /const diff = pays - \(v\.now \?\? /);
});
