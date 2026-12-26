/* The page where the fee is paid, left open past the end of the time to pay, on a clock of its own: it keeps asking, does not ask them to book
   again before the server knows, says by itself what became of the money, and ends. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local#/booking-payment/1');
  const { default: page } = await vite.ssrLoadModule('/src/apps/customer/pages/booking-payment.js');
  const { store } = await vite.ssrLoadModule('/src/store.js'); store.feePaid = store.refreshBooking = async () => null;
  const real = { setTimeout, clearTimeout }, turn = async () => { for (let i = 0; i < 6; i++) await new Promise((ok) => setImmediate(ok)); };
  /* the clock */
  let now = 0, n = 0; const jobs = new Map(), start = Date.now(), put = (f, ms = 0, every = 0) => { jobs.set(++n, { f, at: now + ms, every }); return n; };
  Object.assign(globalThis, { setTimeout: (f, ms) => put(f, ms), setInterval: (f, ms) => put(f, ms, ms), clearTimeout: (id) => jobs.delete(id), clearInterval: (id) => jobs.delete(id) });
  performance.now = () => now;
  const until = async (t) => { for (;;) { const [id, j] = [...jobs].sort((a, b) => a[1].at - b[1].at)[0] ?? []; if (!j || j.at > t) break; now = Math.max(now, j.at); if (j.every) j.at = now + j.every; else jobs.delete(id); j.f(); await turn(); } now = t; await turn(); };
  globalThis.document = { visibilityState: 'visible', documentElement: { lang: 'th', dataset: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  globalThis.addEventListener = globalThis.removeEventListener = () => {};

  const END = 900_000, MIN = 60_000, d = (status, fee, x = {}) => ({ refNo: '1', status, shop: { slug: 's', nameTh: 'ร้าน' }, items: [{ quantity: 1, modelName: 'Honda' }], rentalDays: 2, pickAt: '2027-01-10T03:00:00Z', returnAt: '2027-01-12T03:00:00Z', trips: [], partOf: null,
    payAtShopAmount: 44000, payTotal: 49000, bookingFee: { amount: 5000, saved: 0 }, payHere: true, simulate: false, noRefund: false, feeMoney: null, ...x, feePayment: { amount: 5000, leftSeconds: 0, expiresAt: '2027-01-01T03:00:00Z', ...fee } });
  /** linked: they had gone to the provider · known: when the provider said there was no money yet · money: when it came in, and what it became · part: days added */
  const run = async ({ linked = true, known = 3000, money = null, becomes = 'confirmed', part = false }, stops) => {
    jobs.clear(); now = 0; const asked = [], extra = part ? { partOf: { ref: '9', returnAt: '2027-01-10T03:00:00Z' } } : {};
    globalThis.fetch = async (url) => {
      const path = String(url), since = now - END, came = money !== null && since >= money, J = (x) => new Response(JSON.stringify(x), { status: 200 }); asked.push([now, path]);
      if (/\\/pay(\\/check)?$/.test(path)) return J({ linked, answered: 1, used: came && becomes === 'confirmed', late: came && becomes === 'confirmed', review: false });
      if (!/\\/payment$/.test(path)) return J({ error: 'x' });
      if (since < 0) return J(d('awaiting_payment', { status: 'awaiting', leftSeconds: -since / 1000, linked }, extra));
      if (came && becomes === 'confirmed') return J(d('confirmed', { status: 'paid', paidAmount: 5000, linked }, extra));
      return J(d('payment_expired', { status: 'unpaid', linked }, { ...extra, feeMoney: came ? { checking: false, returning: 5000, returned: 0, held: 0 } : linked && since < known ? { checking: true, returning: 0, returned: 0, held: 0 } : null }));
    };
    const stub = { toggleAttribute() {}, setAttribute() {}, removeAttribute() {} }, out = { innerHTML: '', addEventListener() {}, querySelectorAll: () => [], querySelector: (s) => { const at = /^\\[([\\w-]+)\\]$/.exec(s)?.[1]; return at && out.innerHTML.includes(at) ? stub : null; } };
    const off = page.mount({ querySelector: () => out, parentElement: { querySelector: () => null } }, null, { go() {} }, { params: { id: '1' }, query: new URLSearchParams() }); await turn();
    const seen = []; for (const t of stops) { await until(END + t); seen.push(out.innerHTML.replace(/<svg.*?<\\/svg>/gs, '')); }
    const looks = asked.filter(([, p]) => /\\/payment$/.test(p)).map(([t]) => t - END); await until(END + 60 * MIN); const all = asked.filter(([, p]) => /\\/payment$/.test(p)).map(([t]) => t - END); off();
    return { seen, looks, last: all.at(-1), after: all.filter((t) => t > 0).length, left: jobs.size };
  };
  const out = {};
  for (const part of [false, true]) for (const becomes of ['confirmed', 'refund']) out[(part ? 'part ' : 'booking ') + becomes] = await run({ part, becomes, money: 12_000 }, [1000, 6000, 15_000]);
  out.minutes = await run({ money: 5 * MIN }, [4 * MIN, 5 * MIN + 21_000]);
  out.silent = await run({ known: Infinity }, [1000, 9 * MIN]);
  out.never = await run({ linked: false }, [2000]);
  Object.assign(globalThis, real); await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let at;
before(async () => { at = JSON.parse((await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 })).stdout.trim().split('\n').at(-1)); });

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), main = (html) => (html.match(/<a class="[^"]*gk-btn--primary[^"]*"[^>]*>.*?<\/a>/g) ?? []).map(text);

test('just out of time: it says that it is looking, not to pay again, and booking again is not the button that stands out', () => {
  for (const k of ['booking confirmed', 'booking refund', 'part confirmed', 'part refund']) {
    const [first, known] = at[k].seen; assert.match(text(first), /^หมดเวลาจ่ายแล้ว กำลังตรวจว่ามีเงินเข้าหรือไม่ ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ/, k); assert.doesNotMatch(first, /is-bad|data-pay\b/, k); assert.ok(!main(first).includes('จองร้านนี้อีกครั้ง'), k);
    assert.match(known, /is-bad/, `${k}: the server knows there was none`);
  }
  assert.deepEqual(main(at['booking confirmed'].seen[1]), ['จองร้านนี้อีกครั้ง']);
});
test('the money comes in seconds after: the page says so by itself, confirmed or on its way back, for a booking and for days added', () => {
  assert.match(text(at['booking confirmed'].seen[2]), /^ยืนยันการจองแล้ว เงินของคุณเข้าหลังหมดเวลาจ่าย/); assert.match(text(at['part confirmed'].seen[2]), /^จองวันที่ต่อเพิ่มแล้ว/);
  for (const k of ['booking refund', 'part refund']) assert.match(text(at[k].seen[2]), /^ได้รับเงินแล้ว กำลังคืนให้คุณ คืนเต็มจำนวน ฿50/, k);
});
test('minutes after, too; often at first, then seldom, and it ends', () => {
  assert.match(at.minutes.seen[0], /is-bad/); assert.match(text(at.minutes.seen[1]), /^ยืนยันการจองแล้ว/);
  const { looks, last, after, left } = at.silent, gaps = looks.filter((t) => t > 0).map((t, i, l) => t - (l[i - 1] ?? 0)); assert.ok(gaps[1] <= 2500 && gaps.at(-1) >= 20_000, gaps.join()); assert.ok(last > 9 * 60_000 && last < 11 * 60_000 && after < 70, `${last} ${after}`); assert.equal(left, 0);
  assert.match(text(at.silent.seen[1]), /กำลังตรวจว่ามีเงินเข้าหรือไม่/, 'the provider never answered: it is not said that there was none');
});
test('never sent to pay: over at once, nothing to look for', () => { assert.match(text(at.never.seen[0]), /ยังไม่มีการเก็บเงิน/); assert.deepEqual(main(at.never.seen[0]), ['จองร้านนี้อีกครั้ง']); assert.ok(at.never.last < 2000 && at.never.after <= 2, `${at.never.last} ${at.never.after}`); });
