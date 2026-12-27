/* The page where the booking fee is paid: what stands out is what is paid now, the same amount as on the button and as the server takes. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { heldHTML, titleOf } = await vite.ssrLoadModule('/src/apps/customer/pages/booking-payment.js');
  const { payPageFor } = await vite.ssrLoadModule('/src/booking-status.js');
  const d = (x = {}, f = {}) => ({ refNo: '1234.567.890', status: 'awaiting_payment', shop: { slug: 's', nameTh: 'ร้าน' }, items: [{ quantity: 1, modelName: 'Honda' }], rentalDays: 2, pickAt: '2027-01-10T03:00:00Z', returnAt: '2027-01-12T03:00:00Z', trips: [], partOf: null,
    payAtShopAmount: 44000, payTotal: 49000, bookingFee: { amount: 5000, saved: 0 }, payHere: true, simulate: false, noRefund: false, feeMoney: null, ...x, feePayment: { status: 'awaiting', amount: 5000, leftSeconds: 800, expiresAt: '2027-01-01T03:00:00Z', linked: false, ...f } });
  const back = { feeMoney: { checking: false, returning: 5000, returned: 0, held: 0 } };
  const half = { payTotal: 46500, bookingFee: { amount: 2500, saved: 2500 } }, part = { partOf: { ref: '1111.222.333', returnAt: '2027-01-10T03:00:00Z' } };
  const out = { first: heldHTML(d()), pretend: heldHTML(d({ simulate: true })), back: heldHTML(d({}, { linked: true }), { phase: 'unpaid' }), again: heldHTML(d(half, { amount: 2500 })), part: heldHTML(d({ ...part, ...half }, { amount: 2500 })),
    asking: heldHTML(d({}, { linked: true }), { phase: 'checking' }), review: heldHTML(d({}, { linked: true }), { phase: 'review' }), off: heldHTML(d({ payHere: false })), offHalf: heldHTML(d({ ...half, payHere: false }, { amount: 2500 })), paid: heldHTML(d({ status: 'confirmed' }, { status: 'paid', paidAmount: 5000 })), over: heldHTML(d({ status: 'payment_expired' }, { status: 'unpaid' })), gone: heldHTML(d({ status: 'cancelled' }, { status: 'unpaid' })), noRefund: heldHTML(d({ noRefund: true })), money: Object.fromEntries([['awaiting', d(back, { linked: true }), { phase: 'unpaid' }], ['expired', d({ ...back, status: 'payment_expired' }, { status: 'unpaid', linked: true })], ['cancelled', d({ ...back, status: 'cancelled' }, { status: 'unpaid', linked: true })], ['confirmed', d({ ...back, status: 'confirmed' }, { status: 'paid', paidAmount: 5000, linked: true })], ['part', d({ ...back, ...part, status: 'payment_expired' }, { status: 'unpaid', linked: true })], ['sent', d({ feeMoney: { checking: false, returning: 0, returned: 5000, held: 0 }, status: 'payment_expired' }, { status: 'unpaid', linked: true })]].map(([k, x, o]) => [k, heldHTML(x, o)])),
    leads: ['trips/1.1', 'trips/1.2', 'trips/1.3', 'trips/1.4', 'trips/9.9', 'trips/upcoming', 'trips', 'booking-payment/1.1'].map((path) => payPageFor(path, (id) => { const status = { 1.1: 'awaiting_payment', 1.2: 'payment_expired', 1.3: 'confirmed', 1.4: 'cancelled' }[id]; return status ? { id, status } : null; })),
    settled: Object.fromEntries([['confirmed'], ['part', 'confirmed', { ...part, ...half }], ['picked_up'], ['returned'], ['no_show'], ['cancelled']].map(([k, status = k, x = {}]) => [k, heldHTML(d({ ...x, status }, { status: 'paid', amount: x.bookingFee?.amount ?? 5000, paidAmount: x.bookingFee?.amount ?? 5000, linked: true }))])),
    looking: heldHTML(d({ status: 'payment_expired', feeMoney: { checking: true, returning: 0, returned: 0, held: 0 } }, { status: 'unpaid', linked: true })),
    /* every state of a booking that was given a way to pay, while money is looked for, or a person looks at it, and once it is known that none came */
    states: ['awaiting_payment', 'payment_expired', 'cancelled'].flatMap((status) => [{}, part].flatMap((x) => [['checking', { checking: true, returning: 0, returned: 0, held: 0 }, null], ['review', { checking: true, returning: 0, returned: 0, held: 0 }, { review: true }], ['review, not said by the booking', null, { review: true }], ['known', null, null]]
      .map(([how, feeMoney, facts]) => ({ how, status, part: !!x.partOf, html: heldHTML(d({ ...x, status, feeMoney }, { status: status === 'awaiting_payment' ? 'awaiting' : 'unpaid', linked: true }), { facts, phase: status !== 'awaiting_payment' ? null : facts?.review ? 'review' : 'checking' }) })))),
    titles: [titleOf(d()), titleOf(d(), true), titleOf(d({ status: 'confirmed' })), titleOf(d({ status: 'payment_expired' }))] };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let at = {};
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 }); at = JSON.parse(stdout.trim().split('\n').at(-1)); });

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), amounts = (html) => text(html).match(/฿[\d,.]+/g);
const box = (html) => html.match(/<div class="cn-money__total" data-paynow>.*?<\/div>/s)?.[0], button = (html) => html.match(/<button[^>]*data-(?:pay|simulate)\b.*?<\/button>/s)[0];

test('waiting to be paid: the amount that stands out is the one on the button, and the one the server takes', () => {
  for (const [k, taken] of [['first', '฿50'], ['pretend', '฿50'], ['back', '฿50'], ['asking', '฿50'], ['again', '฿25'], ['part', '฿25']]) {
    assert.deepEqual(amounts(box(at[k])).at(-1), taken, k); assert.deepEqual(amounts(button(at[k])), [taken], k); assert.match(text(box(at[k])), /^จ่ายตอนนี้ ค่าจอง/, k);
    assert.equal(at[k].match(/cn-money__total/g).length, 1, k); assert.doesNotMatch(at[k], /\d ?%/, k);
  }
  assert.match(text(at.first), /จ่ายตอนนี้ ค่าจอง ฿50 จ่ายที่ร้านตอนรับรถ ฿440 รวมทั้งหมด ฿490/); assert.match(text(at.part), /ค่าเช่า \(จ่ายที่ร้าน\) ฿440/, 'the bike is with them already: not "at pick-up"');
});
test('the booking fee at half still says what is off it', () => { assert.match(text(box(at.again)), /ลดค่าจองลูกค้าเดิม 25 บาท/); assert.match(text(box(at.part)), /ลดค่าจองวันที่ต่อ 25 บาท/); assert.doesNotMatch(box(at.first), /cn-saved/); });
test('no button to pay with, while our team looks at the money or paying is closed for now: nothing says "pay now", and the sum is right', () => {
  for (const k of ['review', 'off', 'offHalf']) { assert.doesNotMatch(at[k], /จ่ายตอนนี้|data-pay\b|data-simulate/, k); assert.doesNotMatch(at[k], /cn-money__total/, k); }
  for (const k of ['review', 'off']) assert.match(text(at[k]), /ค่าเช่า ฿440 ค่าจอง ฿50 รวมทั้งหมด ฿490/, k);
  assert.match(text(at.offHalf), /ค่าเช่า ฿440 ค่าจอง ลดค่าจองลูกค้าเดิม 25 บาท ฿25 รวมทั้งหมด ฿465/);
});
test('nothing to pay now: paid, out of time, cancelled or with our team, the page says it as before', () => {
  for (const k of ['review', 'paid', 'over', 'gone']) { assert.equal(box(at[k]), undefined, k); assert.match(text(at[k]), /รวมทั้งหมด ฿490/, k); }
  for (const k of ['paid', 'over', 'gone']) assert.doesNotMatch(at[k], /data-pay\b|data-simulate|data-left|data-cancel-booking/, k);
});
test('paying for a booking is under "bookings" in the bar at the foot of a phone', () => assert.match(readFileSync(new URL('./main.js', import.meta.url), 'utf8'), /IN = \{[^}]*'booking-payment': 'trips'[^}]*\}/));
test('the same frame whatever the booking is: what is said of it, what is booked, what is paid', () => {
  for (const [k, html] of Object.entries(at)) if (typeof html === 'string') { const order = ['cn-pay__says', 'cn-pay__what', 'cn-pay__pay'].map((c) => html.indexOf(`cn-pay__card ${c}`) + 1 || html.indexOf(c) + 1); assert.ok(order[1] && order[2] > order[1] && order[0] < order[1], `${k} ${order}`); }
  for (const k of ['back', 'asking', 'review', 'off', 'offHalf', 'over', 'gone']) assert.match(at[k], /^<div class="cn-pay__says"><div class="cn-warnbox/, k);
  assert.deepEqual(at.titles, ['จ่ายค่าจอง', 'ค่าจอง', 'ค่าจอง', 'ค่าจอง']);
});
test('that the fee does not come back is read before the button', () => {
  const before = (html, words) => { const i = text(html).indexOf(words); assert.ok(i > 0 && i < text(html).indexOf('จ่ายค่าจอง ฿'), words); };
  before(at.noRefund, 'พ้นเวลายกเลิกฟรีแล้ว'); before(at.part, 'ไม่คืนค่าจอง แม้คืนรถก่อน');
  assert.match(at.noRefund, /<li data-refundtime hidden>/); assert.match(at.first, /<p class="[^"]*" data-norefund hidden>/); assert.match(at.first, /<li data-refundtime >/); assert.doesNotMatch(at.part, /data-refundtime/);
});
test('no tab bar on a phone while paying, and it is back on the next page (seen in a browser: scripts/check-overflow.mjs)', () => {
  const main = readFileSync(new URL('./main.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8');
  assert.match(main, /classList\.toggle\('cn-paying', [^\n]* === 'booking-payment'\);\n\s+app\.on\('route', paying\); paying\(app\.route\(\)\);/); assert.match(css, /html\.cn-paying \.cn-lqwrap \{ display: none; \}/);
});
test('money that is going back, or was sent, is the first thing on the page whatever the booking is', () => {
  for (const [k, html] of Object.entries(at.money)) assert.match(text(html), k === 'sent' ? /^ส่งเงินคืนเข้าช่องทางเดิมแล้ว เต็มจำนวน ฿50/ : /^ได้รับเงินแล้ว กำลังคืนให้คุณ คืนเต็มจำนวน ฿50/, k);
});
test('"confirmed, the PIN is in your email" is said until the bikes are picked up, not after', () => {
  for (const [k, html] of Object.entries(at.settled)) { const said = /ยืนยันการจองแล้ว|จองวันที่ต่อเพิ่มแล้ว|PIN/.test(html); assert.equal(said, ['confirmed', 'part'].includes(k), k); }
});
test('while money is looked for or looked at, no way to the shop or to the search, where they would pay again; back by itself when none came', () => {
  assert.equal(at.states.length, 24);
  for (const { how, status, part, html } of at.states) { const k = `${status} ${how} ${part}`, over = status !== 'awaiting_payment';
    if (how !== 'known') { assert.doesNotMatch(html, /#\/search|จองร้านนี้อีกครั้ง/, k); if (over) assert.match(html, part ? /กลับไปการเช่านี้/ : /<a [^>]*href="#\/trips">ดูการจองของฉัน<\/a>/, k); }
    else if (over && !part) assert.match(html, /<a [^>]*href="#\/search\/s">จองร้านนี้อีกครั้ง<\/a>/, k); }
});
test('a link to a booking that is not paid for opens the page where it is paid; any other opens as it is', () => {
  assert.deepEqual(at.leads, ['#/booking-payment/1.1', '#/booking-payment/1.2', null, null, null, null, null, null]);
});
test('confirmed: what is still to be paid at the shop stands out; over, looked at or under way: no amount does', () => {
  const large = (html) => html.match(/<div class="cn-money__total".*?<\/div>/gs)?.map(text) ?? [], { settled } = at;
  assert.deepEqual([large(settled.confirmed), large(settled.part)], [['จ่ายที่ร้านตอนรับรถ ฿440'], ['ค่าเช่า (จ่ายที่ร้าน) ฿440']]);
  assert.match(text(settled.confirmed), /฿440 ค่าจอง \(จ่ายแล้ว\) ฿50 รวมทั้งหมด ฿490/); assert.match(text(settled.part), /฿440 ค่าจอง \(จ่ายแล้ว\) ลดค่าจองวันที่ต่อ 25 บาท ฿25 รวมทั้งหมด ฿465/);
  assert.match(at.part, /คืนรถถ้าจ่ายแล้ว/); assert.doesNotMatch(settled.part, /ถ้าจ่ายแล้ว/, 'it is paid');
  for (const [k, html] of Object.entries({ over: at.over, gone: at.gone, looking: at.looking, picked_up: settled.picked_up, returned: settled.returned, no_show: settled.no_show, cancelled: settled.cancelled })) { assert.deepEqual(large(html), [], k); assert.match(text(html), /฿440 .*฿50 รวมทั้งหมด ฿490/, k); }
});
