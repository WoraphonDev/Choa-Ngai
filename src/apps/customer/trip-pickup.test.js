/* A trip whose organiser picks people up asks where, the same wherever it is picked, and the answer is in the booking's words */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { pickupField, pickupLine } = await vite.ssrLoadModule('/src/apps/customer/tours-ui.js');
  const yes = { pickup: true }, no = { pickup: false };
  const out = { asks: pickupField(yes, 'โรงแรม "ริมน้ำ" <b>'), none: pickupField(no, 'x'), lines: [pickupLine({ trip: yes, pickup: 'ริมน้ำ <b>' }), pickupLine({ trip: yes, pickup: '' }), pickupLine({ trip: no, pickup: 'x' })] };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;

test('asked only of a trip with pick-up, with what was answered before; said in the summary', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 });
  const { asks, none, lines } = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.match(asks, /ชื่อที่พักให้ไปรับ/); assert.match(asks, /name="pickup"/); assert.match(asks, /maxlength="300"/); assert.doesNotMatch(asks, /<b>|"ริมน้ำ"/);
  assert.equal(none, '');
  assert.deepEqual(lines, ['รับที่ ริมน้ำ &lt;b&gt;', 'ไปเองที่จุดนัดพบ', '']);
});
test('every place a trip is picked asks with the same field', () => {
  const of = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
  assert.equal(of('./tours-ui.js').match(/\$\{pickupField\(t/g).length, 2, 'on its own page, and while booking a bike');
  assert.equal(of('./packages-ui.js').match(/\$\{pickupField\(t/g).length, 1, 'in a package');
});
