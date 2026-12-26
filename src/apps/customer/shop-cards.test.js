/* The bikes of a shop's page: small cards and their summary where there is one plan a bike, the wide cards where there are more.
   The page's own functions, on made-up days, without a browser. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { translate } from '../../i18n/with-dicts.js';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { store } = await vite.ssrLoadModule('/src/store.js'), { shopParts: P } = await vite.ssrLoadModule('/src/apps/customer/pages/shop.js'), { insideOf } = await vite.ssrLoadModule('/src/apps/customer/price-words.js');
  const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10), far = { from: day(30), to: day(33), pick: '10:00', drop: '10:00' };
  const week = Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, open: true, from: '08:00', to: '20:00' })), shop = { ...store.shop('nimman-wheels'), vat: false, plans: ['flex'], week, closures: [] };
  const plan = (x) => ({ id: 'flex', perDay: 150, total: 450, was: 0, save: 0, fee: 54, feeSaved: 0, payTotal: 504, payPerDay: 168, payWas: 0, deal: null, ...x });
  const bike = (id, x = {}, p = {}) => ({ line: { model: id, units: 5 }, model: { id, name: id.toUpperCase(), type: 'scooter', cc: 125, gear: 'auto', tank: 5, note: '' }, left: 5, minDays: 1, plans: [plan(p)], ...x });
  const table = (avail, { s = far, sel = [], sh = shop } = {}) => P.tableHTML(sh, s, avail, new Map(sel), 3);
  const two = [bike('a'), bike('b')], big = bike('a'); big.model.cc = 650;
  const box = (picked, o = {}) => P.summaryHTML({ shop, s: far, days: 3, avail: 'abcdef'.split('').map((id) => bike(id)), picked, money: picked.length ? { bikes: picked.reduce((n, l) => n + l.qty, 0), save: 0 } : null, q: picked.length ? { total: 1140, fee: 137, feeSaved: 0, payTotal: 1277 } : null, unpriced: '', ...o });
  const pick = (...ids) => ids.map((model) => ({ model, plan: 'flex', qty: 1 }));
  const faq = (plans) => P.faqs({ ...shop, plans }).find((f) => f.id === 'cancel').body, words = (html) => Object.fromEntries([...html.match(/<button[^>]*data-vatwhy[^>]*>/)[0].matchAll(/data-([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const out = { plain: table(two), picked: table(two, { sel: [['b|flex', 2]] }), late: table(two, { s: { ...far, from: day(0), to: day(3), pick: '23:30' } }), full: table([bike('a'), bike('b', { left: 0 })]), few: table([bike('a', { left: 2 })]),
    shut: table([bike('a', { left: 0 })], { sh: { ...shop, week: week.map((d) => ({ ...d, open: false })) } }), min: table([bike('a', { left: 0, minDays: 7 })]), big: table([big]),
    less: table([bike('a', {}, { payWas: 554, deal: { pct: 10, label: 'เช่ายาว' } })]), again: table([bike('a', {}, { feeSaved: 20 })]), dear: table([bike('a', {}, { payTotal: 98765, payPerDay: 32922 })]),
    several: table([bike('a', { plans: [plan(), plan({ id: 'nonref' })] }), bike('b')]), mixed: table([bike('a'), bike('b', {}, { id: 'full' })]), nonref: table([bike('a', {}, { id: 'nonref' })]),
    none: box([]), one: box(pick('a')), six: box(pick(...'abcdef')), saved: box(pick('a', 'b'), { q: { total: 1140, fee: 117, feeSaved: 20, payTotal: 1257 } }), waiting: box(pick('a'), { q: null }), failed: box(pick('a'), { q: null, unpriced: 'คิดราคาไม่สำเร็จ' }),
    faqOne: faq(['flex']), faqMany: faq(['flex', 'nonref']) };
  out.inside = insideOf(words(out.one)); out.insideSaved = insideOf(words(out.saved)); out.insideVat = insideOf({ ...words(out.one), vat: '1' }); out.insidePaid = insideOf({ ...words(out.one), paid: '1' });
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;

let at = {};
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 26 }); at = JSON.parse(stdout.trim().split('\n').at(-1)); });
const text = (html) => html.replace(/<(s|script|style)\b[^>]*hidden[^>]*>.*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const cards = (html) => html.split('<article').slice(1), count = (html, re) => [...html.matchAll(re)].length;

test('a card has the bike, its cancelling line, its price with the fee, and its button; what all share is said once', () => {
  const [a] = cards(at.plain);
  assert.equal(cards(at.plain).length, 2); assert.match(a, /class="cn-kc"/); assert.match(a, /data-qty="a\|flex"/); assert.match(a, /<h3><button[^>]*data-model="a"[^>]*>A</);
  assert.match(text(a), /125 cc · \S+ · ถัง 5 ลิตร/); assert.match(a, /cn-kc__free"><span><b>ยกเลิกฟรี<\/b>ก่อน/); assert.match(text(a), /฿504 ฿168\/วัน · 3 วัน/);
  for (const said of ['ตอนรับรถ', 'ประกัน พ.ร.บ. · ค่าเสียหายส่วนแรกตามจริง', 'ราคารวมค่าจองแล้ว']) assert.equal(text(at.plain).split(said).length - 1, 1, said);
  assert.match(at.plain, /is-muted"><svg.*?ประกัน พ\.ร\.บ\./s);   // the insurance is information, not a tick
  assert.match(at.plain, /id="cn-reserve" aria-live="polite"/); assert.doesNotMatch(at.plain, /cn-bk"|แพ็กเกจ|ยืดหยุ่น/);
});

test('a picked bike is marked and keeps its number', () => { const [a, b] = cards(at.picked); assert.match(a, /class="cn-kc"/); assert.match(b, /class="cn-kc is-on"/); assert.match(b, /data-value="2"|value="2"|เลือกแล้ว 2 คัน/); });

test('past free cancellation every card warns, in the colour of a warning', () => {
  for (const c of cards(at.late)) { assert.match(c, /cn-kc__free is-warn"><svg.*?พ้นเวลายกเลิกฟรีแล้ว ยกเลิกจะไม่ได้ค่าจองคืน/s); assert.doesNotMatch(c, /<b>ยกเลิกฟรี/); }
  assert.match(cards(at.nonref)[0], /cn-kc__free is-warn"><svg.*?ไม่สามารถคืนเงินได้/s);
});

test('a bike that cannot be had says why, and has no button', () => {
  const say = { full: 'รถเต็มในวันที่คุณเลือก ลองเปลี่ยนวันดู', shut: 'ร้านปิดวันรับหรือคืนรถ เปลี่ยนวันด้านบน', min: 'วันรับรถนี้ต้องเช่าอย่างน้อย 7 วัน' };
  for (const [k, words] of Object.entries(say)) { const c = cards(at[k]).at(-1); assert.match(c, /is-sold/, k); assert.ok(text(c).includes(words), k); assert.doesNotMatch(c, /data-qty|฿/, k); }
  assert.doesNotMatch(at.shut, /cn-kstrip/); assert.match(text(at.few), /เหลือ 2 คัน/);
});

test('big bikes, long rentals and returning customers', () => {
  assert.match(at.big, /is-warn"><svg.*?ต้องมีใบขับขี่บิ๊กไบค์/s); assert.doesNotMatch(at.plain, /บิ๊กไบค์/);
  assert.match(at.less, /<s>฿554<\/s> <span>เช่ายาว −10%<\/span>/); assert.doesNotMatch(at.plain, /<s>/);
  assert.match(text(at.again), /ลูกค้าเดิม ลดค่าจอง ฿20/); assert.equal(count(at.again, /gk-tag\b(?!_)/g) > 0, true); assert.doesNotMatch(at.plain, /ลูกค้าเดิม/);
  assert.match(at.dear, /<span>เฉลี่ย ฿32,922\/วัน ·<\/span> <span>3 วัน<\/span>/);   // folds between the two, not inside a word
});

test('more than one plan to choose from keeps the wide cards', () => {
  for (const k of ['several', 'mixed']) { assert.match(at[k], /class="cn-bk"/); assert.doesNotMatch(at[k], /cn-kc/); assert.match(at[k], /ยืดหยุ่น/); }
  assert.match(at.several, /data-qty="a\|flex"/); assert.match(at.several, /data-qty="a\|nonref"/);
});

test('the summary: every bike picked, the days, one total, one button', () => {
  assert.match(text(at.none), /เลือกจำนวนรถที่ต้องการ แล้วกดจอง/); assert.doesNotMatch(at.none, /฿/);
  assert.match(text(at.one), /A 1 คัน รับรถ .* 10:00 คืนรถ .* 10:00 รวม 3 วัน ฿1,277 รวมค่าจองแล้ว · ราคาสุทธิ .*จองเลย/);
  assert.equal(count(at.six, /<li>/g), 6); assert.match(at.six, /is-many/); assert.doesNotMatch(at.saved, /is-many/); assert.match(text(at.six), /รวม 3 วัน · 6 คัน/);
  assert.match(text(at.saved), /ลดค่าจองลูกค้าเดิม 20 บาท/); assert.match(at.waiting, /role="status">กำลังคิดราคา/); assert.match(at.failed, /role="status">คิดราคาไม่สำเร็จ/);
  for (const k of ['none', 'one', 'six', 'waiting']) assert.equal(count(at[k], /data-reserve/g), 1, k);
});

test('the box of a price not paid yet says when each part is paid; a paid one names the fee', () => {
  assert.match(text(at.inside), /^จ่ายที่ร้านตอนรับรถ ฿1,140\S* จ่ายตอนจอง ฿137\S* รวม ฿1,277/); assert.doesNotMatch(at.inside, /ค่าธรรมเนียม/);
  assert.match(text(at.insideSaved), /จ่ายตอนจอง ลดค่าจองลูกค้าเดิม 20 บาท ฿117/); assert.match(text(at.insideVat), /ค่าเช่าก่อน VAT ฿1,065\.42 VAT 7% ฿74\.58/);
  assert.match(text(at.insidePaid), /ค่าเช่า \(จ่ายที่ร้าน\) ฿1,140\S* ค่าจอง \(จ่ายแล้ว\) ฿137\S* รวม ฿1,277/);
});

test('the question about cancelling names a plan only where there are several', () => { assert.doesNotMatch(at.faqOne, /แพ็กเกจ/); assert.match(at.faqOne, /ยกเลิก/); assert.match(at.faqMany, /แพ็กเกจยืดหยุ่น:/); });

test('its new words are in English too', () => {
  for (const k of ['รวม {days}', 'รวมค่าจองแล้ว', 'รถเต็มในวันที่คุณเลือก ลองเปลี่ยนวันดู', 'ลูกค้าเดิม ลดค่าจอง {amount}', 'จำนวน {model}', 'จ่ายตอนจอง', 'จ่ายที่ร้านตอนรับรถ', 'รวม', 'ค่าจอง (จ่ายตอนนี้)', 'ค่าจอง (จ่ายแล้ว)']) assert.doesNotMatch(translate('en', k), /[ก-๙]/, k);
});
