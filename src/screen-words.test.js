/* Small rules the pages share: a price a day beside its total, the hours a closed day opens with again, what a change in the history says changed. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { rateText } = await vite.ssrLoadModule('/src/ui.js'), { timesOf } = await vite.ssrLoadModule('/src/apps/partner/pages/partner-hours.js'), { changesOf } = await vite.ssrLoadModule('/src/apps/admin/pages/audit.js');
  const open = (from, to) => ({ open: true, from, to }), shut = { open: false, from: null, to: null }, week = [open('09:00', '19:00'), open('09:00', '19:00'), shut, open('08:00', '20:00')];
  const was = { nameTh: 'ก', nameEn: 'A', areaName: 'ย่าน', address: 'เดิม' };
  const out = { rate: [rateText(250, 3, 750), rateText(250, 3, 1500, 2), rateText(264, 7, 1845), rateText(264, 7, 3690, 2)],
    shown: [rateText(267.5, 2, 535), rateText(267.5, 2, 1070, 2), rateText(133.75, 4, 535), rateText(250.4, 2, 500.8), rateText(249.5, 2, 499), rateText(1250, 3, 3750), rateText(0.4, 1, 0.4)],
    times: [timesOf(week, 2, {}), timesOf(week, 2, { 2: { from: '10:00', to: '21:00' } }), timesOf(week, 3, {}), timesOf([shut, shut], 0, {})],
    changes: [changesOf({ action: 'shop.change_approve', before: was, after: { address: 'ใหม่' } }), changesOf({ action: 'shop.details', before: { phone: '1', email: 'a' }, after: { phone: '1' } })] };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let at = {};
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('..', import.meta.url)), maxBuffer: 1 << 24 }); at = JSON.parse(stdout.trim().split('\n').at(-1)); });

test('a price a day is multiplied only where that is the total, else it is called an average', () =>
  assert.deepEqual(at.rate, ['฿250 × 3 วัน', '฿250 × 3 วัน × 2 คัน', 'เฉลี่ยวันละ ฿264 · 7 วัน', 'เฉลี่ยคันละ ฿264 ต่อวัน · 7 วัน · 2 คัน']));
test('a closed day opens again with its own hours, else the ones most days have', () =>
  assert.deepEqual(at.times, [{ from: '09:00', to: '19:00' }, { from: '10:00', to: '21:00' }, { from: '08:00', to: '20:00' }, { from: '08:00', to: '18:00' }]));
test('a request to change a shop’s details says only what was asked for; anything else, what went too', () => assert.deepEqual(at.changes, [['address'], ['email']]));
test('the two amounts are multiplied as they are shown: rounded ones that do not come to the total are an average (QA 11f75cb9)', () =>
  assert.deepEqual(at.shown, ['เฉลี่ยวันละ ฿268 · 2 วัน', 'เฉลี่ยคันละ ฿268 ต่อวัน · 2 วัน · 2 คัน', 'เฉลี่ยวันละ ฿134 · 4 วัน', 'เฉลี่ยวันละ ฿250 · 2 วัน', 'เฉลี่ยวันละ ฿250 · 2 วัน', '฿1,250 × 3 วัน', '฿0 × 1 วัน']));
test('no page writes a price times days or bikes by itself', () => {
  const files = readdirSync(new URL('.', import.meta.url), { recursive: true }).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js') && !f.startsWith('i18n') && f !== 'ui.js');
  assert.deepEqual(files.flatMap((f) => readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').flatMap((l, i) => (/(baht|bahtExact|bahtSatang|bahtSum|money|thb)\([^\n]{0,160}?\)\}[^`]{0,20} × (?!\$\{percent)|× \$\{(daysText|bikesText)/.test(l) ? [`${f}:${i + 1}`] : []))), []);
});
