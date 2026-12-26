/* The terms and the privacy policy in Thai and in English say the same things in the same places: a rule added to one and not
   the other is found here (the English cancellation terms were left behind once). How many, not how well they are translated. */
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
  const { legalTexts } = await vite.ssrLoadModule('/src/apps/customer/pages/legal.js'), { store } = await vite.ssrLoadModule('/src/store.js'), { planWord } = await vite.ssrLoadModule('/src/ui.js'), out = legalTexts();
  store.payments = () => true; const pay = () => { const x = legalTexts().terms; return [planWord('flex'), planWord('full'), JSON.stringify(x.th), JSON.stringify(x.en)]; }; out.many = pay(); store.planOpen = (c) => c === 'flex'; out.one = pay();
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let docs = {};
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 }); docs = JSON.parse(stdout.trim().split('\n').at(-1)); });

/** a section as its shape: 'p' for a paragraph, the number of items for a list; and the blanks a lawyer still fills in */
const shape = ([, parts]) => parts.map((p) => (Array.isArray(p) ? p[1].length : 'p')).join(' '), blanks = (x) => (JSON.stringify(x).match(/cn-legal__blank/g) || []).length;

for (const doc of ['terms', 'privacy']) test(`${doc}: as many sections, paragraphs and list items in both languages`, () => {
  const { th, en } = docs[doc]; assert.ok(th.length > 5); assert.equal(en.length, th.length);
  th.forEach((s, i) => { assert.equal(shape(en[i]), shape(s), `${i + 1}. ${s[0]} / ${en[i][0]}`); assert.equal(blanks(en[i]), blanks(s), s[0]); });
});

test('cancelling in English: no fee to a shop, and each of the round 1 rules', () => {
  const said = JSON.stringify(docs.terms.en[4]); assert.match(docs.terms.en[4][0], /^Cancelling/); assert.doesNotMatch(said, /may charge|no more than the rent/);
  for (const rule of [/booking fee is refunded in full/, /after that: the booking fee is not refunded/, /better of the two shops/, /without a refund of the difference/, /no-show .* not refunded/]) assert.match(said, rule);
});

test('the one kind of price sold is not called by a name, and is again once another opens', () => {
  assert.equal(docs.one[0], ''); assert.ok(docs.one[1]); assert.doesNotMatch(docs.one[2], /ยืดหยุ่น|ราคาพิเศษ/); assert.doesNotMatch(docs.one[3], /flexible|special price/); assert.match(docs.one[2], /ค่าเช่าชำระที่ร้านตอนรับรถ/);
  assert.equal(docs.many[0], 'ยืดหยุ่น'); assert.match(docs.many[2], /แพ็กเกจยืดหยุ่นชำระที่ร้าน/); assert.match(docs.many[3], /flexible plans/);
});

test('the terms name no number of hours for free cancellation: each shop sets its own', () => {
  for (const L of ['th', 'en']) assert.doesNotMatch(JSON.stringify(docs.terms[L][4]), /\d+ *(ชั่วโมง|ชม|hours?)/, L);
  assert.match(docs.terms.th[4][1][1][1][0], /ก่อนเวลาที่ร้านกำหนด ซึ่งเว็บแสดงให้เห็นก่อนยืนยันการจอง/);
});
