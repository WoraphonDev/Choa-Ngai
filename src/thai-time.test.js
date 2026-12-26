/* Days and times are Thailand's, whatever clock the traveller's phone keeps (bug ลค-02): from London or Los Angeles, near
   midnight in Thailand, "today", the end of free cancellation and a booking's times read as they do in Chiang Mai. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const TIMES = [['2027-01-31T16:59:00Z', '2027-01-31'], ['2027-01-31T17:01:00Z', '2027-02-01'], ['2027-02-01T09:00:00Z', '2027-02-01']];
const ZONES = ['Asia/Bangkok', 'Europe/London', 'America/Los_Angeles', 'Pacific/Auckland'];
/* the pages' own functions on a phone in that zone: a process of its own, as a page reads the zone once */
const PHONE = `
  import { createServer } from 'vite';
  const Real = Date; let at = Real.now();
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  const { today } = await vite.ssrLoadModule('/src/data/catalog.js'), { freeUntil } = await vite.ssrLoadModule('/src/store.js'), { dShort, dTime } = await vite.ssrLoadModule('/src/ui.js');
  const { bookingOf } = await vite.ssrLoadModule('/src/remote.js');
  /* a booking as the API sends it: pick-up 10:00 on 24 January, free until the day before (QA N-01, bug ลค-27) */
  const sent = { refNo: '7723.556.070', status: 'confirmed', pickAt: '2027-01-24T03:00:00.000Z', returnAt: '2027-01-26T03:00:00.000Z', freeCancelUntil: '2027-01-23T03:00:00.000Z', createdAt: '2027-01-01T17:30:00.000Z', items: [], addons: [], guest: null };
  globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [at])); } static now() { return at; } };
  const out = ${JSON.stringify(TIMES.map(([now]) => now))}.map((now) => {
    at = Real.parse(now);
    const until = freeUntil({ from: '2027-02-02', pick: '10:00' }, { cancelHours: 24 });
    return { today: today(), until: until.toISOString(), untilText: dTime(until), madeOn: dShort('2027-01-31T17:30:00.000Z'), day: dShort('2027-02-01'), booked: ((b) => [b.from, b.pick, b.to, b.drop, dTime(freeUntil(b)), dShort(b.createdAt)])(bookingOf(sent)) };
  });
  globalThis.Date = Real; await vite.close(); console.log('\\n' + JSON.stringify(out)); process.exit(0);`;
const phones = {};
before(async () => {
  await Promise.all(ZONES.map(async (TZ) => {
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PHONE], { env: { ...process.env, TZ }, cwd: fileURLToPath(new URL('..', import.meta.url)) });
    phones[TZ] = JSON.parse(stdout.trim().split('\n').at(-1));
  }));
});

TIMES.forEach(([now, today], i) => test(`at ${now} it is ${today} in Thailand, on every phone`, () => {
  const home = phones['Asia/Bangkok'][i];
  assert.equal(home.today, today);
  assert.equal(home.until, '2027-02-01T03:00:00.000Z', '24 hours before 10:00 in Thailand');
  assert.match(home.untilText, /10:00$/);
  assert.equal(home.madeOn, home.day, '00:30 on 1 February in Thailand');
  assert.deepEqual(home.booked, ['2027-01-24', '10:00', '2027-01-26', '10:00', '23 ม.ค. 10:00', 'เสาร์ 2 ม.ค.']);
  for (const zone of ZONES) assert.deepEqual(phones[zone][i], home, zone);
}));

/* a moment is turned into words in one place (ui.js thaiDate, dTime, dShort): a page that formats one itself shows the phone's
   own clock. A formatter here either names its time zone or reads a day the page made ('YYYY-MM-DD' at local midnight) */
test('no page of the customer or shop site formats a time by the phone\'s clock', () => {
  const root = fileURLToPath(new URL('.', import.meta.url)), bad = [];
  for (const f of readdirSync(root, { recursive: true }).filter((x) => x.endsWith('.js') && !/\.test\.js$|^i18n\/|^apps\/admin\//.test(x))) {
    readFileSync(root + f, 'utf8').split('\n').forEach((line) => {
      for (const m of line.matchAll(/toLocale(?:Date|Time)String\([^)]*\)|\)\.toLocaleString\((?:LOCALE|'[a-z-]+'), \{[^}]*\}|DateTimeFormat\([^)]*\)|\.get(?:Hours|Minutes)\(\)/g)) {
        if (!/timeZone|minimumFractionDigits/.test(m[0]) && !/T00:00:00`\)/.test(line)) bad.push(`${f} ${m[0].slice(0, 70)}`);
      }
    });
  }
  assert.deepEqual(bad, ['ui.js DateTimeFormat(LOCALE, opt)']);   // what the shared words are made with, on days (asDate)
});
