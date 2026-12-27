/* What the back office says of a refund's number that was looked for, and of a transfer that has to be answered for first. */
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
  const { answerFirstHTML, numberForm, numberSay } = await vite.ssrLoadModule('/src/apps/admin/money-acts.js'), { NEEDS } = await vite.ssrLoadModule('/src/apps/admin/approve-money.js'), { satang } = await vite.ssrLoadModule('/src/apps/admin/lib.js');
  const out = { form: [numberForm(), numberForm('re_1"')], amounts: [3000, 3050, 3005, 125000, 0, null, '9999', -150].map(satang), part: numberSay({ outcome: 'part', part: { back: 3000, left: 6000, send: 's' } }), odd: numberSay({ outcome: 'part', part: { back: 3050, left: 125000, send: 's' } }), found: numberSay({ outcome: 'found', part: null }), none: [...['not_this', 'not_done', 'amount', 'used', 'changed'].map((outcome) => ({ outcome, part: null })), { outcome: 'part', part: null }, null].map(numberSay),
    split: NEEDS.split, all: answerFirstHTML({ by: 'นภา', at: '2026-12-01T03:05:00Z' }), bare: [answerFirstHTML({ error: 'answer_first' }), answerFirstHTML({ by: null, at: null }), answerFirstHTML()] };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let at = {};
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 }); at = JSON.parse(stdout.trim().split('\n').at(-1)); });
const text = (html) => html.replace(/<svg.*?<\/svg>/gs, '').replace(/<[^>]+>/g, '');

test('a part had gone back: how much, and how much is left and waits for approval, both as the server says', () => { assert.equal(at.part, 'คืนไปแล้ว ฿30 เหลือ ฿60 รออนุมัติ'); assert.match(at.odd, /^คืนไปแล้ว ฿30\.50 เหลือ ฿1,250 รออนุมัติ$/); assert.equal(at.found, 'บันทึกว่าคืนแล้ว'); assert.equal(at.split, 'ส่วนที่เหลือ หลังพบว่าคืนไปแล้วบางส่วน'); });
test('nothing was written down: it is not said that anything was', () => assert.deepEqual(at.none, at.none.map(() => '')));
test('a transfer to be answered for first: by whom and when, or without them when the server does not say', () => {
  assert.match(text(at.all), /^นภา เปิดเลขบัญชีไปโอนแล้วเมื่อ .+ น\. และยังไม่บอกผล/); for (const h of at.bare) { assert.match(text(h), /^มีคนเปิดเลขบัญชีไปโอนแล้ว และยังไม่บอกผล/); assert.doesNotMatch(h, /undefined|null|NaN|Invalid|—| {2}/); }
});
test('the button by the number sends it, as Enter does', () => { for (const h of at.form) { assert.match(h, /^<form/); assert.match(h.match(/<button[^>]*data-number[^>]*>/)[0], /type="submit"/); } assert.match(at.form[0], /value=""/); assert.match(at.form[1], /value="re_1&quot;"/); });
test('an amount is never rounded: satang are shown when there are any', () => assert.deepEqual(at.amounts, ['฿30', '฿30.50', '฿30.05', '฿1,250', '฿0', '฿0', '฿99.99', '฿-1.50']));
