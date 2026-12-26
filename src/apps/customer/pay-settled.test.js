/* Pressed "pay" on something that does not wait to be paid any more (paid in another tab, out of time, dropped, looked at): what is so is read
   first and then said, and the refusal is never what they read. The new dates (tellDates), and the page of the booking fee with its button pressed. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const said = globalThis.said = [], wait = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));
  const kit = { name: 'kit', enforce: 'pre', resolveId: (id) => (id === '@gecko-ui-kit/overlays' ? '\\0kit' : null), load: (id) => (id === '\\0kit' ? 'export const toast = (text) => { globalThis.said.push(text); return () => {}; }; export const confirm = async () => true, modal = () => {}, drawer = modal, popover = modal, menu = modal, reduceMotion = modal, tooltip = modal;' : null) };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, plugins: [kit], ssr: { noExternal: ['@gecko-ui-kit/overlays'] }, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local#/trips/B1');
  globalThis.addEventListener = globalThis.removeEventListener = () => {};
  globalThis.document = { visibilityState: 'visible', body: {}, documentElement: { lang: 'th', dataset: {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  const { tellDates, settled } = await vite.ssrLoadModule('/src/apps/customer/pay-settled.js'), { store } = await vite.ssrLoadModule('/src/store.js');
  const out = { settled: [[409, 'payment_not_needed'], [409, 'change_expired'], [409, 'payment_checking'], [503, 'payment_unavailable'], [409, 'sold_out'], [0, undefined]].map(([status, code]) => settled({ status, code })) };

  /* ---------- the new dates ---------- */
  const change = { id: 'c', from: '2027-02-01', pick: '10:00', to: '2027-02-05', drop: '10:00' }, old = { id: 'B1', status: 'confirmed', from: '2027-02-01', pick: '10:00', to: '2027-02-03', drop: '10:00', dateChange: null, feeMoney: null };
  const dates = async (now, facts, { code = 'payment_not_needed', simulate = false } = {}) => {
    const log = []; let later = null;
    await tellDates({ id: 'B1', change: { ...change, simulate }, code, here: () => true, redraw: () => log.push('draw'), tell: (t) => log.push(t), later: (id, f) => { log.push('being checked'); later = f; },
      read: async () => { await wait(5); if (!now) throw new TypeError('network'); log.push('read'); return { ...old, ...now }; }, money: async () => { await wait(10); log.push('money'); return facts; } });
    return { log, later };
  };
  const m = (x) => ({ feeMoney: { checking: false, returning: 0, returned: 0, held: 0, ...x } }), no = { used: false, review: false }, D = async (...a) => (await dates(...a)).log;
  out.dates = { paid: await D({ to: change.to }, { used: true }), pretended: await D({ to: change.to }, null, { simulate: true }), expired: await D({}, no, { code: 'change_expired' }), dropped: await D({}, no), cancelled: await D({ status: 'cancelled' }, no), returning: await D(m({ returning: 30 }), no, { code: 'change_expired' }),
    held: await D(m({ returning: 30, held: 30 }), no), review: await D({ dateChange: { id: 'c' } }, { review: true }, { code: 'payment_checking' }), checking: await D(m({ checking: true }), no, { code: 'change_expired' }), returned: await D(m({ returned: 30 }), no), twice: await D({ to: change.to, ...m({ returning: 30 }) }, { used: true }), waits: await D({ dateChange: { id: 'c' } }, no) };
  const deaf = await dates(null, no), half = await dates({ to: change.to }, null); out.deaf = deaf.log; out.half = [...half.log]; half.later({ id: 'B1' }); await wait(40); out.halfThen = half.log.slice(out.half.length);

  /* ---------- the page of the booking fee ---------- */
  const { default: page } = await vite.ssrLoadModule('/src/apps/customer/pages/booking-payment.js'); store.feePaid = async () => null;
  const press = async ({ code, becomes, simulate = false, part = false, deafAfter = false }) => {
    said.length = 0; let refused = false, went = null; const reads = [];
    const d = (status, fee, x = {}) => ({ refNo: '1', status, shop: { slug: 's', nameTh: 'ร้าน' }, items: [{ quantity: 1, modelName: 'Honda' }], rentalDays: 2, pickAt: '2027-01-10T03:00:00Z', returnAt: '2027-01-12T03:00:00Z', trips: [], partOf: part ? { ref: '9', returnAt: '2027-01-10T03:00:00Z' } : null,
      payAtShopAmount: 44000, payTotal: 49000, bookingFee: { amount: 5000, saved: 0 }, payHere: true, simulate, noRefund: false, feeMoney: null, ...x, feePayment: { amount: 5000, leftSeconds: 800, expiresAt: '2027-01-01T03:00:00Z', linked: !simulate, ...fee } });
    const NOW = { paid: ['confirmed', { status: 'paid', paidAmount: 5000 }], over: ['payment_expired', { status: 'unpaid', leftSeconds: 0 }], returning: ['payment_expired', { status: 'unpaid', leftSeconds: 0 }, { feeMoney: { checking: false, returning: 5000, returned: 0, held: 0 } }], review: ['awaiting_payment', { status: 'awaiting' }] };
    store.refreshBooking = async () => ({ id: '1', status: becomes === 'paid' ? 'confirmed' : 'payment_expired', partOf: part ? { id: '9' } : null, to: '2027-01-12', drop: '10:00' });
    store.simulatePayment = async () => { refused = true; throw Object.assign(new Error(code), { status: 409, code }); };
    globalThis.fetch = async (url) => { const path = String(url), J = (x, s = 200) => new Response(JSON.stringify(x), { status: s });
      if (/\\/pay$/.test(path) && !refused) { refused = true; return J({ error: code }, 409); }
      if (refused && deafAfter) throw new TypeError('Failed to fetch');
      if (/\\/pay(\\/check)?$/.test(path)) return J({ linked: true, answered: 1, used: refused && becomes === 'paid', late: false, review: refused && becomes === 'review' });
      reads.push(refused); return J(d(...(refused ? NOW[becomes] : ['awaiting_payment', { status: 'awaiting' }]))); };
    const stubs = {}, stub = (k) => stubs[k] ??= { innerHTML: 'x', textContent: '', attrs: {}, toggleAttribute() {}, setAttribute(a, v) { this.attrs[a] = v; }, removeAttribute(a) { delete this.attrs[a]; }, closest: () => null }; let click, html = ''; const texts = [];
    const el = { get innerHTML() { return html; }, set innerHTML(v) { html = v; texts.push(v); for (const k of Object.keys(stubs)) delete stubs[k]; }, addEventListener: (k, f) => { click = f; }, querySelectorAll: () => [], querySelector: (s) => { const a = /^\\[([\\w-]+)\\]$/.exec(s)?.[1]; return a && html.includes(a) ? stub(a) : null; } };
    const off = page.mount({ querySelector: () => el, parentElement: { querySelector: () => null } }, null, { go: (to) => { went = to; } }, { params: { id: '1' }, query: new URLSearchParams() }); await wait(40);
    const what = simulate ? 'data-simulate' : 'data-pay', btn = stub(what); btn.closest = (s) => (s === '[' + what + ']' ? btn : null); await click({ target: btn }); await wait(20);
    const r = { html: html.replace(/<svg.*?<\\/svg>/gs, ''), message: el.querySelector('[data-payment-message]')?.textContent ?? '', said: [...said], went, off: !!btn.disabled, read: reads.includes(true) }; off(); return r;
  };
  out.fee = {}; for (const part of [false, true]) for (const [k, code, becomes] of [['paid', 'payment_not_needed', 'paid'], ['over', 'payment_expired', 'over'], ['returning', 'payment_expired', 'returning'], ['review', 'payment_checking', 'review']]) out.fee[(part ? 'part ' : '') + k] = await press({ code, becomes, part });
  out.fee.deaf = await press({ code: 'payment_not_needed', becomes: 'paid', deafAfter: true });
  out.pretend = { paid: await press({ code: 'payment_not_needed', becomes: 'paid', simulate: true }), part: await press({ code: 'payment_not_needed', becomes: 'paid', simulate: true, part: true }), over: await press({ code: 'payment_expired', becomes: 'over', simulate: true }), deaf: await press({ code: 'payment_not_needed', becomes: 'paid', simulate: true, deafAfter: true }) };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let at;
before(async () => { at = JSON.parse((await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 })).stdout.trim().split('\n').at(-1)); });

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), REFUSAL = /ไม่ได้รอจ่ายค่าจองแล้ว|โหลดหน้าใหม่/, ASKING = /ยังไม่ได้รับคำตอบ รายการอาจสำเร็จแล้ว ระบบกำลังตรวจให้/;

test('only a refusal about what became of it is read again', () => assert.deepEqual(at.settled, [true, true, true, false, false, false]));
test('new dates: read, then said, then drawn, and what is said is what is so', () => {
  const PAID = 'จ่ายส่วนต่างแล้ว วันใหม่มีผลแล้ว', { paid, pretended, waits, ...rest } = at.dates;
  assert.deepEqual(paid, ['read', 'money', PAID, 'draw']); assert.deepEqual(pretended, ['read', PAID, 'draw']); assert.deepEqual(waits, ['read', 'money', 'draw'], 'still waiting: the page says it');
  assert.deepEqual(Object.fromEntries(Object.entries(rest).map(([k, v]) => { assert.deepEqual([v[0], v[1], v[3]], ['read', 'money', 'draw'], k); return [k, v[2]]; })), {
    expired: 'หมดเวลาจ่ายส่วนต่างแล้ว การจองเดิมยังอยู่ครบ', dropped: 'ไม่ได้รอจ่ายส่วนต่างแล้ว การจองเดิมยังอยู่ครบ', cancelled: 'การจองนี้ถูกยกเลิกแล้ว', returning: 'ได้รับเงินแล้ว กำลังคืนให้คุณ', held: 'ได้รับเงินแล้ว กำลังตรวจสอบการคืนเงิน',
    review: 'มีเงินเข้ามาแล้วและทีมงานกำลังตรวจสอบ ยังไม่ต้องจ่ายอีก', checking: 'กำลังตรวจว่ามีเงินเข้าหรือไม่ ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ', returned: 'ส่งเงินคืนเข้าช่องทางเดิมแล้ว', twice: `ได้รับเงินแล้ว กำลังคืนให้คุณ · ${PAID}` });
});
test('new dates, no answer: "being checked" and nothing else, until there is one', () => { assert.deepEqual(at.deaf, ['money', 'being checked']); assert.deepEqual(at.half, ['read', 'money', 'being checked']); assert.deepEqual(at.halfThen, ['read', 'money', 'จ่ายส่วนต่างแล้ว วันใหม่มีผลแล้ว', 'draw']); });
test('the booking fee and days added: the page is read again and says what is so, never the refusal', () => {
  const says = { paid: /^ยืนยันการจองแล้ว/, over: /^หมดเวลาจ่ายแล้ว/, returning: /^ได้รับเงินแล้ว กำลังคืนให้คุณ/, review: /^ได้รับเงินแล้ว ทีมงานกำลังตรวจสอบ/, 'part paid': /^จองวันที่ต่อเพิ่มแล้ว/ };
  for (const [k, r] of Object.entries(at.fee)) { if (k === 'deaf') continue; assert.ok(r.read, k); assert.match(text(r.html), says[k] ?? says[k.replace('part ', '')], k); assert.deepEqual([r.message, r.said], ['', []], k); assert.doesNotMatch(r.html, REFUSAL, k); }
  assert.match(at.fee.deaf.message, ASKING); assert.deepEqual([at.fee.deaf.said, at.fee.deaf.off], [[], true], 'the button stays off until it is known');
});
test('the pretended payment of a test machine: the same', () => {
  const { paid, part, over, deaf } = at.pretend; assert.equal(paid.went, 'trips/1?new=1'); assert.equal(part.went, 'trips/9'); assert.match(part.said.join(), /^จ่ายแล้ว คืนรถใหม่/); assert.match(text(over.html), /^หมดเวลาจ่ายแล้ว/); assert.match(deaf.message, ASKING);
  for (const r of [paid, part, over, deaf]) assert.doesNotMatch(r.html + r.message + r.said.join(), REFUSAL);
});
test('every way of paying on the booking’s own page asks what became of it before a refusal is turned into words', () => {
  const src = readFileSync(new URL('./pages/trip.js', import.meta.url), 'utf8');
  for (const [from, to] of [['paydates: async', 'godates: async'], ['godates: async', 'dropdates: async']]) { const s = src.slice(src.indexOf(from), src.indexOf(to)), first = s.indexOf('errorText('), read = s.search(/if \(settled\(err\)\) \{ await whatOfDates\(change, err\.code\); return; \}/); assert.ok(read > 0 && first > read, from); }
});
