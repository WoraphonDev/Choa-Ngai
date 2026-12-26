/* What is paid when, and until when the booking fee comes back: the same words on the pages for search engines and in the app */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAY, cancelUntil, depositAnswer, inDays, payAnswer, rangeOf } from './pay-words.js';

test('the hours: none, one, the same everywhere, or from the least to the most', () => {
  assert.deepEqual([[], [24], [24, 24], [48, 24, 72], [0], [0, 48], [1]].map((h) => cancelUntil('en', h)), ['', 'You can cancel for free up to 24 hours before pick-up.', 'You can cancel for free up to 24 hours before pick-up.',
    'You can cancel for free up to 24 hours – 3 days before pick-up, depending on the shop.', 'You can cancel for free until the pick-up time.',
    'You can cancel for free up to 48 hours before pick-up, or as late as the pick-up time, depending on the shop.', 'You can cancel for free up to 1 hour before pick-up.']);
  for (const l of ['th', 'en', 'zh']) { assert.equal(payAnswer(l, []), PAY[l].rule); assert.doesNotMatch(PAY[l].rule, /\d|%/); for (const h of [[24], [0, 24], [24, 48]]) assert.doesNotMatch(cancelUntil(l, h), /[{}]/); }
});

test('a range is one value when both ends are the same', () => {
  assert.deepEqual([rangeOf([]), rangeOf([5]), rangeOf([5, 5]), rangeOf([9, 5], (x) => `฿${x}`)], [null, '5', '5', '฿5–฿9']);
});

test('the deposit: every shop, some of them or none takes one', () => {
  const thb = (n) => `฿${n.toLocaleString('en-US')}`, th = (a) => depositAnswer('th', 'ร้านในปายเก็บมัดจำ {deposit} ต่อคัน', a, thb), en = (a) => depositAnswer('en', 'Shops take a deposit of {deposit} per bike.', a, thb);
  assert.deepEqual([[1500], [1500, 1500], [1000, 1500], [0, 1500], [0, 1000, 1500], [0, 0]].map(th), ['ร้านในปายเก็บมัดจำ ฿1,500 ต่อคัน', 'ร้านในปายเก็บมัดจำ ฿1,500 ต่อคัน', 'ร้านในปายเก็บมัดจำ ฿1,000–฿1,500 ต่อคัน',
    'ร้านในปายเก็บมัดจำไม่เกิน ฿1,500 ต่อคัน บางร้านไม่เก็บมัดจำ', 'ร้านในปายเก็บมัดจำไม่เกิน ฿1,500 ต่อคัน บางร้านไม่เก็บมัดจำ', 'ร้านในหน้านี้ไม่เก็บมัดจำ']);
  assert.deepEqual([[0, 1500], [0]].map(en), ['Shops take a deposit of up to ฿1,500 per bike. Some shops take no deposit.', 'The shops on this page take no deposit.']);
  assert.equal(depositAnswer('zh', '押金每辆 {deposit}。', [0, 1500], thb), '押金每辆最高 ฿1,500。部分车行不收押金。');
});

test('from 72 hours on, whole days are said in days', () => {
  for (const [a, b] of [['ก่อนรับรถ 168 ชม.', 'ก่อนรับรถ 7 วัน'], ['72 ชั่วโมงค่ะ', '3 วันค่ะ'], ['48 hours', '48 hours'], ['100 hours', '100 hours'], ['24–48 ชั่วโมง', '24–48 ชั่วโมง'], ['24–168 hours', '24 hours – 7 days'], ['72–168 小时', '3–7 天'], ['24–100 ชม.', '24–100 ชม.']]) assert.equal(inDays(a), b);
  assert.deepEqual(['th', 'en', 'zh'].map((l) => cancelUntil(l, [168])), ['ยกเลิกฟรีได้ถึง 7 วันก่อนเวลารับรถ', 'You can cancel for free up to 7 days before pick-up.', '取车前 7 天可免费取消。']);
  assert.equal(cancelUntil('th', [24, 168]), 'ยกเลิกฟรีได้ถึง 24 ชั่วโมง – 7 วันก่อนเวลารับรถ แล้วแต่ร้าน');
  assert.match(cancelUntil('en', [0, 168]), /up to 7 days before/);
});
