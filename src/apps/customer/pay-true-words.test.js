/* If this customer has in fact paid, does what the page says make them pay again? "Not paid yet, press again" is for whoever cannot have paid: they
   had no way to before the press that was lost, as far as the server said a moment ago. Everybody else goes on reading "do not pay again". On a clock of its own. */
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
  globalThis.location = new URL('http://localhost/?data=local#/booking-payment/1');
  const { default: page, heldHTML } = await vite.ssrLoadModule('/src/apps/customer/pages/booking-payment.js'), { default: trip } = await vite.ssrLoadModule('/src/apps/customer/pages/trip.js');
  const { SAYS, backNote, moneyBox } = await vite.ssrLoadModule('/src/apps/customer/pay-state.js'), { datesSaid } = await vite.ssrLoadModule('/src/apps/customer/pay-settled.js'), { store } = await vite.ssrLoadModule('/src/store.js');
  store.feePaid = store.refreshBooking = async () => null;
  const real = { setTimeout, clearTimeout, setInterval, clearInterval }, clock = performance.now, turn = async () => { for (let i = 0; i < 8; i++) await new Promise((ok) => setImmediate(ok)); };
  let now = 0, n = 0; const jobs = new Map(), put = (f, ms = 0, every = 0) => { jobs.set(++n, { f, at: now + ms, every }); return n; };
  Object.assign(globalThis, { setTimeout: (f, ms) => put(f, ms), setInterval: (f, ms) => put(f, ms, ms), clearTimeout: (id) => jobs.delete(id), clearInterval: (id) => jobs.delete(id) }); performance.now = () => now;
  const until = async (t) => { for (;;) { const [id, j] = [...jobs].sort((a, b) => a[1].at - b[1].at)[0] ?? []; if (!j || j.at > t) break; now = Math.max(now, j.at); if (j.every) j.at = now + j.every; else jobs.delete(id); j.f(); await turn(); } now = t; await turn(); };
  globalThis.document = { visibilityState: 'visible', documentElement: { lang: 'th', dataset: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  globalThis.addEventListener = globalThis.removeEventListener = () => {};
  const d = (status, linked, x = {}, f = {}) => ({ refNo: '1', status, shop: { slug: 's', nameTh: 'ร้าน' }, items: [{ quantity: 1, modelName: 'Honda' }], rentalDays: 2, pickAt: '2027-01-10T03:00:00Z', returnAt: '2027-01-12T03:00:00Z', trips: [], partOf: null, payAtShopAmount: 44000, payTotal: 49000,
    bookingFee: { amount: 5000, saved: 0 }, payHere: true, simulate: false, noRefund: false, feeMoney: null, ...x, feePayment: { status: 'awaiting', amount: 5000, leftSeconds: 800, expiresAt: '2027-01-01T03:00:00Z', linked, ...f } });
  /** linked: they had a way to pay when the page was read · offline: no connection for so long before the press · pay: what comes of pressing · again: pressed once more after that */
  const press = async ({ linked, offline = 0, pay, again = false, back = false, deaf = false }) => {
    jobs.clear(); now = 0; let down = deaf, has = linked;
    globalThis.fetch = async (url) => { const path = String(url), J = (x, s = 200) => new Response(JSON.stringify(x), { status: s }); if (down) throw new TypeError('Failed to fetch');
      if (/\\/pay$/.test(path) && trying) { has = true; if (pay === 'lost') throw new TypeError('Failed to fetch'); return pay === 'slow' ? J({ state: 'preparing' }, 202) : J({ error: pay }, 503); }
      if (/\\/pay(\\/check)?$/.test(path)) return J({ linked: has, answered: null, used: false, late: false, review: false });
      return J(d('awaiting_payment', has)); };
    let trying = false, click, html = ''; const stubs = {}, stub = (k) => stubs[k] ??= { innerHTML: 'x', textContent: '', toggleAttribute() {}, setAttribute() {}, removeAttribute() {}, closest: () => null };
    const el = { get innerHTML() { return html; }, set innerHTML(v) { html = v; for (const k of Object.keys(stubs)) delete stubs[k]; }, addEventListener: (k, f) => { click = f; }, querySelectorAll: () => [], querySelector: (s) => { const a = /^\\[([\\w-]+)\\]$/.exec(s)?.[1]; return a && html.includes(a) ? stub(a) : null; } };
    const off = page.mount({ querySelector: () => el, parentElement: { querySelector: () => null } }, null, { go() {} }, { params: { id: '1' }, query: new URLSearchParams(back ? 'back=pay' : '') }); await turn(); await until(25_000);
    const see = () => ({ says: html.replace(/<svg.*?<\\/svg>/gs, ''), message: el.querySelector('[data-payment-message]')?.textContent ?? '' }), seen = [see()];
    if (deaf) { off(); return seen; }
    if (offline) { down = true; has = true; await until(now + offline); }
    for (let i = 0; i < (again ? 2 : 1); i++) { trying = true; const btn = stub('data-pay'); btn.closest = (s) => (s === '[data-pay]' ? btn : null); const done = click({ target: btn }); await turn(); await until(now + (pay === 'slow' ? 41_000 : 2500)); await done; seen.push(see()); down = trying = false; await until(now + 6000); seen.push(see()); }
    off(); return seen;
  };
  const out = { never: await press({ linked: false, pay: 'lost' }), twice: await press({ linked: false, pay: 'lost', again: true }), had: await press({ linked: true, pay: 'lost' }), stale: await press({ linked: false, offline: 120_000, pay: 'lost' }),
    hadSlow: await press({ linked: true, pay: 'slow' }), neverSlow: await press({ linked: false, pay: 'slow' }), hadClosed: await press({ linked: true, pay: 'payment_unavailable' }), neverClosed: await press({ linked: false, pay: 'payment_unavailable' }), deaf: await press({ linked: true, back: true, deaf: true }) };
  Object.assign(globalThis, real); performance.now = clock;
  const part = { partOf: { ref: '9', returnAt: '2027-01-10T03:00:00Z' } };
  out.trial = [{ trial: true }, {}, { trial: true, payHere: false }].map((x) => heldHTML(d('awaiting_payment', false, x)));
  out.over = [heldHTML(d('payment_expired', true, {}, { status: 'unpaid' })), heldHTML(d('payment_expired', true, part, { status: 'unpaid' })), SAYS.over(), heldHTML(d('awaiting_payment', true, { payHere: false }), { phase: 'unpaid' }), SAYS.unpaid('10:00'), SAYS.checking(), SAYS.slow(), SAYS.slowDates(), SAYS.datesOver(), moneyBox({ checking: true, returning: 0, returned: 0 })];
  const base = store.bookings().find((b) => b.status === 'confirmed'), waits = (x) => { store.booking = () => ({ ...base, dateChange: { id: 'c', from: '2027-02-01', to: '2027-02-05', pick: '10:00', drop: '10:00', total: 900, due: 30, payBy: '2027-01-01T03:00:00Z', freeUntilNow: '2027-01-20T03:00:00Z', endsAt: 1e9, simulate: false, payHere: false, ...x } });
    return trip.body(undefined, null, { params: { id: base.id }, query: new URLSearchParams() }).match(/<div data-paybox>.*?<p data-paymsg/s)[0]; };
  out.closed = { had: waits({ linked: true }), never: waits({ linked: false }) };
  /* the booking's own page, whatever became of it, with the difference for new dates being looked for or not */
  out.trips = ['confirmed', 'riding', 'done', 'cancelled', 'noshow'].flatMap((status) => [true, false].map((checking) => { store.booking = () => ({ ...base, status, cancelledAt: '2026-12-20T03:00:00Z', feeMoney: checking ? { checking, returning: 0, returned: 0, held: 0, hand: 0, handed: 0 } : null }); return { status, checking, html: trip.body(undefined, null, { params: { id: base.id }, query: new URLSearchParams() }) }; }));
  /* given some of it back though the rules did not ask for it (0153) */
  out.given = ['done', 'cancelled', 'noshow'].map((status) => { store.booking = () => ({ ...base, status, cancelledAt: '2026-12-20T03:00:00Z', feeRefund: status === 'done' ? null : 0, refundAt: null, feeMoney: null, feeGiven: { amount: 10, sent: 10, going: 0, held: 0, hand: 0, handed: 0 } }); return trip.body(undefined, null, { params: { id: base.id }, query: new URLSearchParams() }); });
  out.dates = [true, false].map((linked) => ['change_expired', 'payment_not_needed'].map((code) => datesSaid({ status: 'confirmed', from: 'x', feeMoney: null, dateChange: null }, { linked }, { from: 'y' }, code).text));
  out.mail = { slowDates: SAYS.slowDates(), datesOver: SAYS.datesOver(), backDates: backNote({ query: new URLSearchParams('back=pay') }, { dates: true }), back: backNote({ query: new URLSearchParams('back=pay') }) };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let at;
before(async () => { at = JSON.parse((await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 })).stdout.trim().split('\n').at(-1)); });

const NOT_YET = 'ยังไม่ได้จ่าย กดจ่ายได้อีกครั้ง', NO_MORE = /ไม่ต้องจ่ายซ้ำ/, all = ({ says, message }) => `${says} ${message}`;

test('the booking’s page has no way to the shop while money for it is looked for, and has it again after', () => {
  for (const { status, checking, html } of at.trips) { if (checking) assert.doesNotMatch(html, /#\/search|data-act="again"/, status); else assert.match(html, /#\/search\//, status); if (['done', 'cancelled', 'noshow'].includes(status)) assert.equal(/ดูการจองของฉัน/.test(html), checking, status); }
});
test('the press was lost: "not paid yet" only for whoever had no way to pay before it', () => {
  assert.equal(at.never.at(-1).message, NOT_YET); assert.equal(at.twice.at(-1).message, NOT_YET, 'nor before the second, never having left');
  for (const k of ['had', 'stale']) { assert.match(at[k].at(-1).says, NO_MORE, k); assert.doesNotMatch(all(at[k].at(-1)), new RegExp(NOT_YET), k); }
  assert.match(at.had[0].says, NO_MORE, 'as it said before the press');
});
test('the payment page took too long, or could not be opened: whoever may have paid still reads not to pay again', () => {
  for (const k of ['hadSlow', 'hadClosed']) for (const [i, x] of at[k].entries()) { assert.match(all(x), NO_MORE, `${k} ${i}`); assert.doesNotMatch(all(x), new RegExp(NOT_YET), k); }
  assert.match(at.hadSlow[1].message, NO_MORE); assert.match(at.hadSlow.at(-1).says, NO_MORE); assert.match(at.neverSlow[1].message, /ถ้ายังไม่ได้จ่าย กดจ่ายอีกครั้งได้/); assert.match(at.hadClosed[1].message, NO_MORE); assert.doesNotMatch(at.neverClosed[1].message, NO_MORE);
});
test('a page that pays in the provider’s trial system says that no money is real, before the button; no other says so', () => {
  const [is, not, shut] = at.trial, said = /ระบบทดลอง ไม่มีการตัดเงินจริง/; assert.match(is, said); assert.ok(is.search(said) < is.indexOf('data-pay ')); assert.doesNotMatch(not, said); assert.doesNotMatch(shut, said, 'nothing to pay with there');
  assert.match(readFileSync(new URL('./pages/trip.js', import.meta.url), 'utf8'), /\$\{d\.trial \? `<p class="cn-warnline" data-trial>/, 'and where the difference for new dates is paid');
});
test('back from paying and the page cannot be read: "try again" is not to be taken for paying', () => assert.match(at.deaf[0].says, NO_MORE));
test('whatever it is, while money may be on its way: not to pay again', () => { at.over.forEach((html, i) => assert.match(html, NO_MORE, String(i))); });
test('paying is stopped while new dates wait: whoever was given a way to pay reads the same as for the booking fee', () => { assert.match(at.closed.had, NO_MORE); assert.match(at.closed.never, /รับชำระค่าจองไม่ได้ชั่วคราว/); assert.doesNotMatch(at.closed.never, NO_MORE); });
test('new dates that ended: whoever was given a way to pay reads what becomes of it', () => { for (const t of at.dates[0]) assert.match(t, NO_MORE); for (const t of at.dates[1]) assert.doesNotMatch(t, NO_MORE); });
test('no email is promised for new dates that run out: the bell alone tells of them', () => {
  for (const k of ['slowDates', 'datesOver', 'backDates']) { assert.match(at.mail[k], NO_MORE, k); assert.doesNotMatch(at.mail[k], /อีเมล/, k); } assert.match(at.mail.slowDates, /กระดิ่ง/); assert.match(at.mail.back, /อีเมล/);
  const src = readFileSync(new URL('./pages/trip.js', import.meta.url), 'utf8'); assert.match(src, /SAYS\[phase === 'slow' \? 'slowDates' : phase\]/); assert.match(src, /datesSay\(x, b\.feeMoney, came\)/, 'what it says: pay-state.test.js'); assert.match(src, /backNote\(route, \{ dates: true \}\)/); assert.match(src, /say\(slowWords\(\)\)/); assert.match(src, /notOpened\(errorText\(err\), change\.linked\)/);
});
test('some of it given back outside the rules: said once, how much and where it is; never "in full", and never next to "not refunded"', () => {
  for (const html of at.given) { assert.equal(html.split('ตามเงื่อนไขค่าจองนี้ไม่คืน แต่ทีมงานคืนให้').length, 2); assert.match(html, /ทีมงานคืนให้ <b>฿10<\/b> · ส่งเงินคืน ฿10 เข้าช่องทางเดิมแล้ว/); assert.equal(html.split('ส่งเงินคืน').length, 2); assert.doesNotMatch(html, /เต็มจำนวน|· ไม่คืนค่าจอง/); }
});
