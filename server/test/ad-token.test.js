/* The token of a sponsored place (lib/ad-token.js): how long ago it was shown, to the millisecond. No database, no server. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { adToken, adTokenAge } from '../lib/ad-token.js';

const T = 1_800_000_000_000;   // a whole second
const age = (shownAt, clickedAt, token = adToken('secret', 'shop', T + shownAt)) => adTokenAge('secret', 'shop', token, T + clickedAt);

describe('the token of a sponsored place', () => {
  it('counts from the moment it was given, wherever in the second that was', () => {
    /* the time used to be cut to a whole second: 60 ms could count as 1.01 s, and the click was paid for */
    for (const shown of [0, 10, 500, 950, 999]) {
      for (const after of [0, 60, 900, 999]) assert.ok(age(shown, shown + after) < 1, `${after} ms after ${shown}`);
      for (const after of [1000, 1400, 60_000]) assert.ok(age(shown, shown + after) >= 1, `${after} ms after ${shown}`);
    }
  });

  it('lasts two hours, and only for the shop and the server it was given by', () => {
    assert.equal(age(0, 2 * 3600_000), 7200);
    assert.equal(age(0, 2 * 3600_000 + 1), null);
    assert.equal(age(10_000, 0), null);   // from the future
    const token = adToken('secret', 'shop', T);
    assert.equal(adTokenAge('secret', 'other-shop', token, T), null);
    assert.equal(adTokenAge('other-secret', 'shop', token, T), null);
    const [t, sig] = token.split('.');
    assert.equal(adTokenAge('secret', 'shop', `${Number(t) - 5000}.${sig}`, T), null);   // an earlier time written in by hand
    for (const bad of ['', undefined, 'x', `${t}.`, `${t}.${sig}x`]) assert.equal(adTokenAge('secret', 'shop', bad, T), null);
  });
});
