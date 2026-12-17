/* Codex: settling by Bangkok weeks must work at the UTC day boundary. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bangkokWeek, weeklyBookingTransfers } from '../lib/weekly-booking-transfers.js';

test('Bangkok week starts Monday even while it is still Sunday in UTC', () => {
  assert.equal(bangkokWeek(new Date('2026-12-13T16:59:59Z')), '2026-12-07');
  assert.equal(bangkokWeek(new Date('2026-12-13T17:00:00Z')), '2026-12-14');
});

test('weekly API rejects a non-Monday before querying the database', async () => {
  await assert.rejects(weeklyBookingTransfers(() => assert.fail('queried database'), { week: '2026-12-15' }),
    { code: 'week_must_start_monday' });
});
