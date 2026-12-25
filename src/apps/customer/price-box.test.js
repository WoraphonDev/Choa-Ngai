/* The box that opens from "ราคาสุทธิ" on a booking's page adds up to the total it opens from, whatever the booking has had since:
   free days, days past them with booking fees of their own, a returning customer's fee, a package, a shop registered for VAT.
   The page's own body and the box's own words, without a browser. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { store } = await vite.ssrLoadModule('/src/store.js'), { default: trip } = await vite.ssrLoadModule('/src/apps/customer/pages/trip.js'), { insideOf } = await vite.ssrLoadModule('/src/apps/customer/price-words.js');
  const base = store.bookings().find((b) => b.status === 'confirmed'), shop = store.shop(base.shopId);
  const plain = { ...base, status: 'riding', lines: [{ ...base.lines[0], qty: 1, total: 250 }], addons: [], total: 250, payAtShop: 250, payNow: 0, deposit: 2000, packageOff: 0, bookingFee: 30, feePaid: 30, feeSaved: 0, more: 0, partFees: 0, ext: null, added: { days: 0, amount: 0 }, parts: [] };
  const free = { ext: { usedDays: 1, amount: 250 }, more: 250 }, part = (n) => ({ id: 'P' + n, from: base.from, pick: base.pick, to: base.to, drop: base.drop, days: 5, total: 1250 });
  const over = { ...free, more: 1500, added: { days: 5, amount: 1250 }, partFees: 75, parts: [part(1)] };
  const CASES = {
    'nothing added': {}, 'free days only': free, 'past them once': over, 'past them twice': { ...over, more: 2000, added: { days: 7, amount: 1750 }, partFees: 105, parts: [part(1), part(2)] },
    'a returning customer': { ...over, bookingFee: 15, feePaid: 15, feeSaved: 15 }, 'a package': { ...over, total: 200, payAtShop: 200, packageOff: 50 }, 'booked before there was a fee': { ...over, bookingFee: null, feePaid: null },
    'a part on its own': { ...over, partOf: { id: 'X', to: base.to, drop: base.drop }, total: 1250, payAtShop: 1250, bookingFee: 75, feePaid: 75, feeSaved: 75, more: 0, partFees: 0, ext: null, added: { days: 0, amount: 0 }, parts: [] },
    returned: { ...over, status: 'done' }, 'returned before the added days': { ...over, status: 'done', more: 250, added: { days: 0, amount: 0 } },
  };
  const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim(), out = [];
  for (const vat of [false, true]) for (const [name, change] of Object.entries(CASES)) {
    shop.vat = vat; store.booking = () => ({ ...plain, ...change });
    const html = trip.body(undefined, null, { params: { id: base.id }, query: new URLSearchParams() }), at = html.indexOf('cn-money__total'), block = html.slice(at, html.indexOf('</div>', at));
    const button = block.match(/<button[^>]*data-vatwhy[^>]*>/)?.[0], data = button && Object.fromEntries([...button.matchAll(/data-([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    out.push({ name, vat, page: block.match(/<b>([^<]*)<\\/b>$/)[1], box: data ? text(insideOf(data)) : null });
  }
  await vite.close(); console.log('\\n' + JSON.stringify(out)); process.exit(0);`;

let all = [];
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)) }); all = JSON.parse(stdout.trim().split('\n').at(-1)); });
const baht = (s) => Number(s.replace(/[฿,]/g, '')), last = (box) => baht(box.match(/จ่ายจริง (฿[\d,.]+)/)[1]);

test('the box adds up to the total on the page, every time there is one', () => {
  assert.equal(all.length, 20);
  for (const x of all) if (x.box) assert.equal(last(x.box), baht(x.page), `${x.name}, VAT ${x.vat}: ${x.box}`);
  assert.deepEqual(all.filter((x) => !x.box && !x.vat).map((x) => x.name), ['a part on its own', 'returned', 'returned before the added days'], 'these say the total alone, with nothing to open');
  const of = (name) => all.find((x) => x.name === name && !x.vat).page;
  assert.deepEqual([of('nothing added'), of('free days only'), of('past them once'), of('past them twice')], ['฿280', '฿530', '฿1,855', '฿2,385']);
});

test('the fees of the added days are a row of their own, in the words of the page, and only when there are some', () => {
  const box = (name, vat = false) => all.find((x) => x.name === name && x.vat === vat).box;
  assert.match(box('past them once'), /ค่าเช่า \(จ่ายที่ร้าน\) ฿1,750\S* ค่าจอง รวมค่าธรรมเนียมชำระเงินแล้ว \(จ่ายแล้ว\) ฿30\S* ค่าจองของวันที่จองต่อ \(จ่ายแล้ว\) ฿75\S* จ่ายจริง ฿1,855/);
  assert.match(box('past them twice'), /ค่าจองของวันที่จองต่อ \(จ่ายแล้ว\) ฿105/);
  for (const name of ['nothing added', 'free days only']) assert.doesNotMatch(box(name), /ค่าจองของวันที่จองต่อ/);
  assert.match(box('booked before there was a fee'), /ค่าจองของวันที่จองต่อ \(จ่ายแล้ว\) ฿75/); assert.doesNotMatch(box('booked before there was a fee'), /฿0/);
  assert.match(box('past them once', true), /VAT 7% ฿114\.49/);   // of the rent alone: 1,750 × 7 / 107
});
