import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { twoDecimals } from './percent.js';

describe('a rate in percent, at most two decimals (รล-07)', () => {
  it('takes all 5,001 rates from 0 to 50%, whatever the computer makes of them × 100', () => {
    for (let i = 0; i <= 5000; i++) assert.ok(twoDecimals(Number(`${Math.floor(i / 100)}.${String(i % 100).padStart(2, '0')}`)), String(i));
  });
  it('still refuses a third decimal, and what is not a number', () => {
    for (const n of [1.123, 0.001, 49.999, 11.505, 1.1000001, NaN, Infinity]) assert.equal(twoDecimals(n), false, String(n));
  });
});
