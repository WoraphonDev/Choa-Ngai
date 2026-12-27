/* An amount that is paid, given back or transferred is said to the satang when it has any, and as whole baht when it has none: on the customer's pages, the shop's, the back office's and in the emails. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { baht as bell } from '../server/lib/notify.js';
import { render } from '../server/messages.js';
import { exactBaht } from './data/baht.js';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { baht, bahtExact, bahtSatang, bahtSum } = await vite.ssrLoadModule('/src/ui.js'), { satang } = await vite.ssrLoadModule('/src/apps/admin/lib.js'), { feeRows } = await vite.ssrLoadModule('/src/apps/customer/price-words.js'), { errorText } = await vite.ssrLoadModule('/src/error-words.js');
  const out = { customer: [30.5, 30, 1250].map(bahtExact), sum: [30.5, 30, 1250].map(bahtSum), admin: [3050, 3000, 125000].map(satang), always: bahtSatang(30), price: baht(213.57), rows: feeRows({ total: 1143.9, fee: 70, feeSaved: 0 }), owed: [3050, 3000].map((amount) => errorText({ code: 'refund_waiting', body: { amount } })) };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let at = {};
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('..', import.meta.url)), maxBuffer: 1 << 24 }); at = JSON.parse(stdout.trim().split('\n').at(-1)); });

test('30.50 and 30, on the customer’s pages, in the back office and in the emails', () => {
  const shown = ['฿30.50', '฿30', '฿1,250']; assert.deepEqual(at.customer, shown); assert.deepEqual(at.sum, shown); assert.deepEqual(at.admin, shown); assert.deepEqual([3050, 3000, 125000].map(bell), shown);
  for (const lang of ['th', 'en']) for (const [amount, say] of [[3050, '฿30.50'], [3000, '฿30']]) { const t = render('email.complaint_update', { kind: 'closed', lang, audience: 'customer', outcome: 'partial_refund', amount, refNo: 'C1', ref: '1234.567.890', to: 'a@example.test' }, { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' }).text; assert.deepEqual(t.match(/฿[\d,.]*\d/g), [say], lang); }
  assert.match(at.owed[0], /฿30\.50 /); assert.match(at.owed[1], /฿30 /);
});
test('off by a hair is no satang; nothing is 0; what always has two decimals still has, and a price to compare stays whole', () => {
  assert.deepEqual([90.00000001, 89.99999999, 0.1 + 0.2, 0, null, undefined, 'x', -0.001, '30.5', -1.5].map(exactBaht), ['฿90', '฿90', '฿0.30', '฿0', '฿0', '฿0', '฿0', '฿0', '฿30.50', '฿-1.50']); assert.equal(at.always, '฿30.00'); assert.equal(at.price, '฿214');
});
test('the rows of a price say what adds up to its total', () => assert.deepEqual(at.rows.match(/฿[\d,.]*\d/g), ['฿1,143.90', '฿70']));
