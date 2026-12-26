/* What is paid when, and until when the booking fee comes back: the same words on the pages for search engines and in the app */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAY, cancelUntil, payAnswer, rangeOf } from './pay-words.js';

test('the hours: none, one, the same everywhere, or from the least to the most', () => {
  assert.deepEqual([[], [24], [24, 24], [48, 24, 72], [0], [0, 48], [1]].map((h) => cancelUntil('en', h)), ['', 'You can cancel for free up to 24 hours before pick-up.', 'You can cancel for free up to 24 hours before pick-up.',
    'You can cancel for free up to 24–72 hours before pick-up, depending on the shop.', 'You can cancel for free until the pick-up time.',
    'You can cancel for free up to 48 hours before pick-up, or as late as the pick-up time, depending on the shop.', 'You can cancel for free up to 1 hour before pick-up.']);
  for (const l of ['th', 'en', 'zh']) { assert.equal(payAnswer(l, []), PAY[l].rule); assert.doesNotMatch(PAY[l].rule, /\d|%/); for (const h of [[24], [0, 24], [24, 48]]) assert.doesNotMatch(cancelUntil(l, h), /[{}]/); }
});

test('a range is one value when both ends are the same', () => {
  assert.deepEqual([rangeOf([]), rangeOf([5]), rangeOf([5, 5]), rangeOf([9, 5], (x) => `฿${x}`)], [null, '5', '5', '฿5–฿9']);
});
