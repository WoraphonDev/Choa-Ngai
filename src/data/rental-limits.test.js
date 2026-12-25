import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inReach, lastPickUp, lastReturn } from './rental-limits.js';
import * as server from '../../server/lib/http.js';
import { BOOK_AHEAD_DAYS, MAX_RENTAL_DAYS } from './rental-limits.js';

describe('the days a rental may be picked on (KickRent 3.14 no. 9)', () => {
  const today = '2026-12-25';
  it('a pick-up up to 365 days ahead, a return up to 90 days after it', () => {
    assert.deepEqual([lastPickUp(today), lastReturn(today)], ['2027-12-25', '2028-03-24']);
    assert.deepEqual([inReach('2027-12-25', today), inReach('2027-12-26', today)], [true, false]);
    assert.deepEqual([inReach('2027-12-26', today, '2027-12-25'), inReach('2028-03-24', today, '2027-12-25'), inReach('2028-03-25', today, '2027-12-25')], [true, true, false]);
    assert.equal(inReach('2027-12-26', today, '2027-01-01'), false);   // more than 90 days after that pick-up
  });
  it('are the server\'s own numbers', () => {
    assert.deepEqual([server.BOOK_AHEAD_DAYS, server.MAX_RENTAL_DAYS], [BOOK_AHEAD_DAYS, MAX_RENTAL_DAYS]);
  });
});
