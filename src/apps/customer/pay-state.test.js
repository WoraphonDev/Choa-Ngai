/* What the pages say of a payment, and going to where it is paid (pay-state.js). */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import en from '../../i18n/en.js';

/* the pages' own files name their data as the build reads it */
registerHooks({ load: (url, ctx, next) => (url.endsWith('.json') ? { format: 'json', shortCircuit: true, source: readFileSync(new URL(url)) } : next(url, ctx)), resolve: (s, ctx, next) => (s.endsWith('.json') ? { ...next(s, { ...ctx, importAttributes: { type: 'json' } }), importAttributes: { type: 'json' } } : next(s, ctx)) });
const { SAYS, TRY_FOR, datesSay, goPay, howLine, moneyBox, nextLook, payable, phaseOf, refundTime } = await import('./pay-state.js');

const real = globalThis.fetch; afterEach(() => { globalThis.fetch = real; });
/** the server's answers, one after another, the last for ever */
const answers = (...list) => { const asked = []; globalThis.fetch = async (url, o) => { asked.push([url, o.body]); const a = list.length > 1 ? list.shift() : list[0]; if (a === null) throw new TypeError('network'); return new Response(JSON.stringify(a[1]), { status: a[0] }); }; return asked; };
const clock = () => { let t = 0; return { now: () => t, wait: async (ms) => { t += ms; }, at: () => t }; };

test('while the time runs: asked, then what the provider said since, and never for ever', () => {
  const at = (f, ms) => phaseOf(f, ms); assert.equal(at(null, 0), 'checking'); assert.equal(at({ answered: 1 }, 2000), 'checking', 'too soon to say there is none'); assert.equal(at({ answered: 1 }, 5000), 'unpaid'); assert.equal(at({ answered: 30 }, 5000), 'checking', 'an answer from before they came back says nothing');
  assert.equal(at({ answered: null }, 19_000), 'checking'); assert.equal(at({ answered: null }, 20_000), 'slow'); assert.equal(at(null, 60_000), 'slow'); assert.equal(at({ review: true, answered: 1 }, 0), 'review'); let ms = 0, n = 0; while (nextLook(ms)) { ms += nextLook(ms); n++; } assert.ok(ms <= 620_000 && n < 60, `${ms} ${n}`);
});
test('the last change of dates, once nothing waits: over without being paid is said for a day, paid is said beside a second payment that goes back, and else nothing', () => {
  const f = (x) => ({ linked: true, used: false, review: false, ended: null, ...x }), M = { returning: 90, returned: 0, held: 0, hand: 0, handed: 0, checking: false };
  assert.equal(datesSay(f({ ended: 30 }), null), SAYS.datesOver()); assert.equal(datesSay(f({ ended: 90_000 }), null), ''); assert.equal(datesSay(f({ ended: 90_000 }), null, true), SAYS.datesOver(), 'back from paying'); assert.equal(datesSay(f({ ended: 30 }), { ...M, returning: 0, checking: true }), '', 'its own words are there');
  assert.equal(datesSay(f({ linked: false, ended: 30 }), null), ''); assert.equal(datesSay(f({ used: true }), null), ''); assert.equal(datesSay(f({ used: true }), null, true), SAYS.dates()); assert.equal(datesSay(f({ used: true }), M), moneyBox(M) + SAYS.dates(), 'paid twice: the first one counts'); assert.equal(datesSay(f({ review: true }), null), SAYS.review());
});
test('"in full" is said only of all there is: with some of it still to come, what was sent and what is left', () => {
  const M = { checking: false, returning: 0, returned: 0, held: 0, hand: 0, handed: 0 }, text = (m) => moneyBox({ ...M, ...m }).replace(/<[^>]+>/g, '');
  for (const one of [{ returning: 120 }, { returned: 120 }, { hand: 120 }, { handed: 120 }]) { assert.match(text(one), /เต็มจำนวน ฿120/); assert.doesNotMatch(text(one), /ยังเหลือ/); }
  for (const rest of [{ returning: 80 }, { returning: 80, held: 80 }, { hand: 80 }]) { const t = text({ returned: 40, ...rest }); assert.doesNotMatch(t, /เต็มจำนวน/, JSON.stringify(rest)); assert.match(t, /ส่งแล้ว ฿40 [^฿]*ยังเหลืออีก ฿80/); }
  const over = text({ returned: 40, handed: 80 }); assert.doesNotMatch(over, /เต็มจำนวน|ยังเหลือ/); assert.match(over, /฿40/); assert.match(over, /โอนแล้ว ฿80/);
});
test('only the provider over https, or a page of this site, is opened', () => {
  for (const u of ['https://pay.example.com/m/1', '/api/mock-pay/ab12']) assert.ok(payable(u), u); for (const u of ['http://pay.example.com/', '//evil.example/', '/\\evil.example', 'javascript:alert(1)', 'data:text/html,x', '', null, undefined, 'https://']) assert.ok(!payable(u), String(u));
});
test('pressed: opened when it is ready, asked for again by itself while it is not, and a way out in the end', async () => {
  let c = clock(), to = []; const open = (u) => to.push(u), url = '/api/mock-pay/1';
  let asked = answers(null, [202, { state: 'preparing' }], [502, {}], [200, { state: 'open', url }]); assert.equal(await goPay({ id: '1.2', open, ...c }), 'gone'); assert.deepEqual(to, [url]); assert.equal(asked.length, 4); assert.equal(c.at(), 6000);
  to = []; asked = answers(null); assert.equal(await goPay({ id: '1', open, ...clock() }), 'lost', 'the connection is gone: said at once, not after forty seconds'); assert.equal(asked.length, 2); assert.deepEqual(to, []);
  c = clock(); to = []; asked = answers([202, { state: 'preparing' }]); assert.equal(await goPay({ id: '1', change: 'x', open, ...c }), 'slow'); assert.ok(c.at() >= TRY_FOR && c.at() < TRY_FOR + 3000); assert.deepEqual(to, []); assert.equal(asked[0][1], '{"change":"x"}');
  answers([200, { state: 'open', url: 'javascript:alert(1)' }]); assert.equal(await goPay({ id: '1', open, ...clock() }), 'slow'); assert.deepEqual(to, []); answers([200, { state: 'open', url }]); assert.equal(await goPay({ id: '1', open, still: () => false, ...clock() }), 'left'); assert.deepEqual(to, []);
  for (const [status, error] of [[409, 'payment_expired'], [503, 'fee_payments_off'], [503, 'payment_unavailable']]) { answers([status, { error }]); await assert.rejects(goPay({ id: '1', open, ...clock() }), (e) => e.code === error); }
});
test('refunding is said while it is on its way, and refunded only when it is', () => {
  assert.equal(moneyBox(null), ''); const on = moneyBox({ checking: false, returning: 30, returned: 0 }); assert.match(on, /กำลังคืนให้คุณ/); assert.doesNotMatch(on, /ส่งเงินคืนเข้าช่องทางเดิมแล้ว/); assert.match(moneyBox({ checking: false, returning: 0, returned: 30 }), /ส่งเงินคืนเข้าช่องทางเดิมแล้ว/); assert.match(moneyBox({ checking: true, returning: 0, returned: 0 }), /กำลังตรวจ/);
});
test('"nothing was charged" is said only where it is known that they had no way to pay', () => {
  const dir = new URL('./', import.meta.url), files = readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.js$/.test(f) && !/\.test\.js$/.test(f)), all = [];
  for (const f of files) for (const line of readFileSync(new URL(f, dir), 'utf8').split('\n')) if (/ยังไม่มีการเก็บเงิน|ยังไม่มีการตัดเงิน|'ไม่มีการเก็บเงิน'|จึงไม่มียอดที่ต้องคืน/.test(line)) { all.push(f); assert.match(line, /!linked \?|given \?|feeLinked \?/, `${f}: ${line.trim().slice(0, 120)}`); }
  assert.ok(all.length >= 4);
});
test('every word of it is there in English', () => {
  const src = readFileSync(new URL('./pay-state.js', import.meta.url), 'utf8'), keys = [...src.matchAll(/T\('([^']+)'/g)].map((m) => m[1]); assert.ok(keys.length > 25); for (const k of keys) assert.ok(en[k], k); for (const f of Object.values(SAYS)) assert.match(f('10:00'), /cn-warnbox/); assert.doesNotMatch(src, /12%/);
});
test('the connection drops, as they press or once they are back: both pages listen for it to return, keep the button off till the server answers, and end', () => {
  const page = readFileSync(new URL('./pages/booking-payment.js', import.meta.url), 'utf8'), trip = readFileSync(new URL('./pages/trip.js', import.meta.url), 'utf8');
  assert.match(page, /how === 'lost'\) \{[^\n]*wait\('pay'\)/); assert.match(page, /addEventListener\('online', back\)/); assert.match(page, /removeEventListener\('online', back\)/); assert.match(page, /if \(last && !unsure && !busy\) draw\(\);/, 'back and offline: "still checking" comes by itself');
  assert.match(trip, /how === 'lost'\) \{ ready\(false\); keepAsking\(b\.id, /, 'its words are back, and it stays off'); assert.match(trip, /addEventListener\('online', again\)/); assert.match(trip, /removeEventListener\('online', again\)/);
});
test('confirmed by a payment at the provider: the conversations are read again, or the shop’s phone stays hidden in this tab', () => {
  const store = readFileSync(new URL('../../store.js', import.meta.url), 'utf8'), page = readFileSync(new URL('./pages/booking-payment.js', import.meta.url), 'utf8'), trip = readFileSync(new URL('./pages/trip.js', import.meta.url), 'utf8');
  assert.match(store, /feePaid: async \(id\) => \{ chatsChanged\(\);/); assert.match(page, /store\.feePaid/); assert.match(trip, /x\?\.used\) \{ await store\.feePaid\(b\.id\)/);
});
test('when money comes back is a line of its own, that a page can hide, and not part of how it is paid', () => {
  assert.match(refundTime(), /<p [^>]*data-refundtime>/); assert.match(refundTime({ hidden: true }), /<p [^>]*data-refundtime hidden>/); assert.match(refundTime({ hidden: false }), /data-refundtime>/); assert.doesNotMatch(howLine(), /data-refundtime/);
});
