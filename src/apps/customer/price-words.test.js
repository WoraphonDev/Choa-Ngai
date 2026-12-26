/* What is off the booking fee says why: a customer who comes back, or days added past the free ones. The second is less for a first
   rental too, so it never says "returning customer". Read from the pages' own functions; the English from the site's dictionary. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { translate } from '../../i18n/with-dicts.js';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  const { feeRows, priceWords } = await vite.ssrLoadModule('/src/apps/customer/price-words.js');
  const q = { total: 440, fee: 30, feeSaved: 23 }, all = (part) => [feeRows({ ...q, part }), priceWords({ vat: false }, 440, { ...q, part })];
  await vite.close(); console.log('\\n' + JSON.stringify({ part: all(true), again: all(undefined) })); process.exit(0);`;

test('added days and a returning customer each have their own words', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)) });
  const { part, again } = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.match(part[0], /ลดค่าจองวันที่ต่อ 23 บาท/); assert.doesNotMatch(part[0], /ลูกค้าเดิม/);
  assert.match(again[0], /ลดค่าจองลูกค้าเดิม 23 บาท/); assert.doesNotMatch(again[0], /วันที่ต่อ/);
  assert.match(part[1], /data-part="1"/); assert.match(again[1], /data-part="0"/);   // what the price's own box is opened with
  for (const [n, vars] of [['{n} บาท', { n: '23' }], ['{amount}', { amount: '฿23' }]]) {
    assert.equal(translate('en', `ลดค่าจองวันที่ต่อ ${n}`, vars), 'Added days: ฿23 off the booking fee');
    assert.equal(translate('en', `ลดค่าจองลูกค้าเดิม ${n}`, vars), 'Returning customer: ฿23 off the booking fee');
  }
});
