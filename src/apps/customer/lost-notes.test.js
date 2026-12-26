/* What the booking page, the trip panel and the move to another shop say when something went wrong, in the page (note.js): beside the button until the
   next press, or on the page opened next; a trip is "full or closed" only when the server says so; and a day's price beside a total that it does not
   come to is an average. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const ROOT = new URL('../../../', import.meta.url), read = (f) => readFileSync(new URL(f, ROOT), 'utf8');
const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { dayRate } = await vite.ssrLoadModule('/src/ui.js'), N = await vite.ssrLoadModule('/src/note.js'), out = {};
  out.rate = [dayRate(298, 2, 595), dayRate(300, 2, 600), dayRate(297.5, 2, 595), dayRate(100, 3, 300), dayRate(100, 3, 299)];
  const page = () => { const p = { html: '', insertAdjacentHTML: (_, h) => { p.html = h + p.html; } }; return p; }, show = (path) => { const p = page(); N.drawNote(p, path); return p.html; };
  N.noteOn('trips/1111.111.111', [['<b>first</b>', N.MY_BOOKINGS()], ['second']]);
  out.on = show('trips/1111.111.111?new=1'); out.again = show('trips/1111.111.111') === out.on; out.other = show('home'); out.back = show('trips/1111.111.111');
  /* a button in its row, and what stands before it */
  const row = { previousElementSibling: null, insertAdjacentHTML(_, h) { this.previousElementSibling = { html: h, matches: () => true, remove: () => { row.previousElementSibling = null; }, scrollIntoView() {} }; } }, btn = { closest: () => row };
  const off = N.noteBy(btn, 'one'); out.one = row.previousElementSibling.html; N.noteBy(btn, 'two', { href: '#/x', text: 'go' }); out.two = row.previousElementSibling.html; N.offNote(btn); out.gone = row.previousElementSibling; off();
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let out;
before(async () => { out = JSON.parse((await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(ROOT), maxBuffer: 1 << 24 })).stdout.trim().split('\n').at(-1)); });

test('a day\'s price beside a total is said as it is when it comes to it, else as an average', () => assert.deepEqual(out.rate, ['เฉลี่ย ฿298/วัน', '฿300/วัน', 'เฉลี่ย ฿298/วัน', '฿100/วัน', 'เฉลี่ย ฿100/วัน']));
test('a note for the page opened next: there each time it is drawn, text and never markup, and gone once another page is opened', () => {
  assert.match(out.on, /&lt;b&gt;first&lt;\/b&gt; <a href="#\/trips\/upcoming">ไปที่การจองของฉัน<\/a>.*second/s); assert.ok(out.again); assert.deepEqual([out.other, out.back], ['', '']);
});
test('a note by the button: one at a time, until it is taken away', () => { assert.match(out.one, /role="alert".*one/s); assert.match(out.two, /two <a href="#\/x">go/); assert.equal(out.gone, null); });
test('only the server\'s own words make a trip full or closed', () => {
  const book = read('src/apps/customer/pages/book.js'), full = book.match(/TRIP_FULL = new Set\(\[([^\]]+)\]/)[1];
  assert.deepEqual(full.match(/\w+/g), ['sold_out', 'trip_full', 'departure_closed', 'no_departure', 'too_late']);
  assert.match(book, /'unsure' \? unsure : TRIP_FULL\.has\(e\?\.code\) \? full : missed/);
});
test('"look in My bookings" is a box with a link, never a toast', () => {
  for (const f of ['src/apps/customer/pages/book.js', 'src/apps/customer/pages/trip.js', 'src/apps/customer/tours-ui.js']) {
    const text = read(f); assert.doesNotMatch(text, /(toast|say)\([^\n]*ดูที่การจองของฉันก่อน/, f); assert.match(text, /noteBy\((done|btn|go), T\('ยังไม่แน่ใจว่า[^']+ดูที่การจองของฉันก่อน[^']+'\), MY_BOOKINGS\(\)\)/, f);
  }
});
