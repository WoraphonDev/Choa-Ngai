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
  const { heldHTML } = await vite.ssrLoadModule('/src/apps/customer/pages/booking-payment.js');
  const d = (x = {}, f = {}) => ({ refNo: '1234.567.890', status: 'awaiting_payment', shop: { slug: 's', nameTh: 'ร้าน' }, items: [{ quantity: 1, modelName: 'Honda' }], rentalDays: 2, pickAt: '2027-01-10T03:00:00Z', returnAt: '2027-01-12T03:00:00Z', trips: [], partOf: null,
    payAtShopAmount: 44000, payTotal: 49000, bookingFee: { amount: 5000, saved: 0 }, payHere: true, simulate: false, noRefund: false, feeMoney: null, ...x, feePayment: { status: 'awaiting', amount: 5000, leftSeconds: 800, expiresAt: '2027-01-01T03:00:00Z', linked: false, ...f } });
  const half = { payTotal: 46500, bookingFee: { amount: 2500, saved: 2500 } }, part = { partOf: { ref: '1111.222.333', returnAt: '2027-01-10T03:00:00Z' } };
  const out = { first: heldHTML(d()), pretend: heldHTML(d({ simulate: true })), back: heldHTML(d({}, { linked: true }), { phase: 'unpaid' }), again: heldHTML(d(half, { amount: 2500 })), part: heldHTML(d({ ...part, ...half }, { amount: 2500 })),
    asking: heldHTML(d({}, { linked: true }), { phase: 'checking' }), review: heldHTML(d({}, { linked: true }), { phase: 'review' }), off: heldHTML(d({ payHere: false })), offHalf: heldHTML(d({ ...half, payHere: false }, { amount: 2500 })), paid: heldHTML(d({ status: 'confirmed' }, { status: 'paid', paidAmount: 5000 })), over: heldHTML(d({ status: 'payment_expired' }, { status: 'unpaid' })), gone: heldHTML(d({ status: 'cancelled' }, { status: 'unpaid' })) };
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
  assert.match(text(at.first), /ค่าเช่า \(จ่ายที่ร้าน\) ฿440 รวมทั้งหมด ฿490 จ่ายตอนนี้ ค่าจอง ฿50/);
});
test('the booking fee at half still says what is off it', () => { assert.match(text(box(at.again)), /ลดค่าจองลูกค้าเดิม 25 บาท/); assert.match(text(box(at.part)), /ลดค่าจองวันที่ต่อ 25 บาท/); assert.doesNotMatch(box(at.first), /cn-saved/); });
test('no button to pay with, while our team looks at the money or paying is closed for now: nothing says "pay now", and the sum is right', () => {
  for (const k of ['review', 'off', 'offHalf']) { assert.doesNotMatch(at[k], /จ่ายตอนนี้|data-pay\b|data-simulate/, k); assert.equal(at[k].match(/cn-money__total/g).length, 1, k); }
  for (const k of ['review', 'off']) assert.match(text(at[k]), /ค่าเช่า ฿440 ค่าจอง ฿50 รวม ฿490/, k);
  assert.match(text(at.offHalf), /ค่าเช่า ฿440 ค่าจอง ลดค่าจองลูกค้าเดิม 25 บาท ฿25 รวม ฿465/);
});
test('nothing to pay now: paid, out of time, cancelled or with our team, the page says it as before', () => {
  for (const k of ['review', 'paid', 'over', 'gone']) { assert.equal(box(at[k]), undefined, k); assert.match(text(at[k]), /รวม ฿490/, k); }
  for (const k of ['paid', 'over', 'gone']) assert.doesNotMatch(at[k], /cn-paynext/, k);
});
test('paying for a booking is under "bookings" in the bar at the foot of a phone', () => assert.match(readFileSync(new URL('./main.js', import.meta.url), 'utf8'), /IN = \{[^}]*'booking-payment': 'trips'[^}]*\}/));
