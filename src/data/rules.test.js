/* What the return form proposes for a bike that is late (KickRent spec 3.16): each 24 hours is a day, the rest goes by the shop's own rule, and the first day is what it always was. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RULE_DEFAULTS, lateCharge, lateLine } from './rules.js';

const H = 60, D = 1440, PRICE = 900;
const days = { ...RULE_DEFAULTS }, mixed = { ...RULE_DEFAULTS, lateFeePerHour: 5000, lateFullDayHours: 4 }, hourly = { ...RULE_DEFAULTS, lateFeePerHour: 5000 };
const of = (r, late) => lateCharge(r, late, PRICE).amount;

test('no hourly fee: a day for each 24 hours, the free time taken off what is left over', () => {
  for (const [late, n] of [[-5, 0], [0, 0], [60, 0], [61, 1], [24 * H, 1], [25 * H, 1], [25 * H + 1, 2], [26 * H, 2], [48 * H, 2], [49 * H, 2], [49 * H + 1, 3], [96 * H, 4]]) assert.equal(of(days, late), n * PRICE, `${late} min`);
  assert.equal(of({ ...days, lateGraceMinutes: 0 }, 1), PRICE); assert.equal(of({ ...days, lateGraceMinutes: 0 }, D), PRICE); assert.equal(of({ ...days, lateGraceMinutes: 0 }, D + 1), 2 * PRICE);
});
test('an hourly fee and "a day past 4 hours": whole days as days, the rest by the hour or a day', () => {
  for (const [late, amount] of [[60, 0], [61, 50], [4 * H, 150], [4 * H + 1, PRICE], [D, PRICE], [D + 60, PRICE], [D + 61, PRICE + 50], [D + 3 * H, PRICE + 100], [D + 4 * H + 1, 2 * PRICE], [96 * H, 4 * PRICE], [96 * H + 2 * H, 4 * PRICE + 50]]) assert.equal(of(mixed, late), amount, `${late} min`);
});
test('an hourly fee alone: by the hour all the way, as before', () => {
  for (const [late, h] of [[60, 0], [61, 1], [3 * H, 2], [25 * H, 24], [96 * H, 95]]) assert.equal(of(hourly, late), h * 50, `${late} min`);
});
test('the first day is what it was, for every minute of it and every kind of rule', () => {
  const was = (r, late) => { const over = late - r.lateGraceMinutes; if (over <= 0) return 0; if (r.lateFeePerHour == null) return PRICE; if (r.lateFullDayHours && Math.ceil(late / 60) > r.lateFullDayHours) return PRICE; return Math.ceil(over / 60) * r.lateFeePerHour / 100; };
  for (const grace of [0, 30, 60, 240]) for (const r of [days, mixed, hourly, { ...mixed, lateFullDayHours: 1 }, { ...mixed, lateFullDayHours: 24 }]) for (let late = 0; late < D; late += 1) { const x = { ...r, lateGraceMinutes: grace }; assert.equal(of(x, late), was(x, late), `${JSON.stringify([grace, r.lateFeePerHour, r.lateFullDayHours])} ${late}`); }
});
test('never less for being later, but at the turn of a day that hours had passed the price of', () => {
  for (let late = 1; late < 5 * D; late += 1) assert.ok(of(days, late) >= of(days, late - 1), String(late));
});
test('the reason says how many days at what price, and the rule says it goes on', () => {
  assert.equal(lateCharge(days, 96 * H, PRICE).why, 'คิด 4 วัน × ฿900'); assert.equal(lateCharge(days, 61, PRICE).why, 'คิด 1 วัน × ฿900'); assert.equal(lateCharge(mixed, D + 3 * H, PRICE).why, 'คิด 1 วัน × ฿900 + 2 ชม. × ฿50'); assert.equal(lateCharge(days, 30, PRICE).why, '');
  assert.equal(lateCharge(days, 5 * D, 0).amount, 0); assert.equal(lateCharge(mixed, 2 * D, 0).amount, 47 * 50);
  assert.match(lateLine(days), /เกิน 1 ชม\. คิดค่าเช่าเพิ่มตามจำนวนวันที่ช้า/); assert.match(lateLine({ ...days, lateGraceMinutes: 0 }), /ตามจำนวนวันที่ช้า/); assert.match(lateLine(mixed), /เกิน 4 ชม\. คิดเป็น 1 วัน และคิดต่อทุกวันที่ช้า/); assert.doesNotMatch(lateLine(hourly), /วัน/);
});
