/* A page that waits for the server to say what a booking is: what it says goes the moment it is known, and a booking left open is asked about
   only while it is looked at and not over. With it, what the box of a shop's English name says */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const said = globalThis.said = [], heard = {}, out = {}, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const kit = { name: 'kit', enforce: 'pre', resolveId: (id) => (id === '@gecko-ui-kit/overlays' ? '\\0kit' : null), load: (id) => (id === '\\0kit' ? 'export const toast = (text) => { const t = { text, open: true }; globalThis.said.push(t); return () => { t.open = false; }; }; export const confirm = async () => true, modal = () => {}, drawer = modal, popover = modal, menu = modal, reduceMotion = modal, tooltip = modal;' : null) };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, plugins: [kit], ssr: { noExternal: ['@gecko-ui-kit/overlays'] }, optimizeDeps: { noDiscovery: true } });
  globalThis.location = Object.assign(new URL('http://localhost/?data=local#/trips/B1'), {});
  globalThis.HTMLElement = class {}; globalThis.window = globalThis;
  globalThis.addEventListener = (k, f) => (heard[k] ||= new Set()).add(f); globalThis.removeEventListener = (k, f) => heard[k]?.delete(f);
  globalThis.document = { visibilityState: 'visible', documentElement: { lang: 'th', dataset: {} }, body: {}, createElement: () => ({ style: {}, setAttribute() {}, append() {} }), querySelector: () => null, querySelectorAll: () => [], addEventListener: globalThis.addEventListener, removeEventListener: globalThis.removeEventListener };
  const { keepAsking, lookAgain } = await vite.ssrLoadModule('/src/lost.js');
  const fire = (k) => [...(heard[k] || [])].forEach((f) => f());

  let down = true, drawn = []; const read = async () => { if (down) throw new TypeError('Failed to fetch'); return { id: 'B1', status: 'confirmed' }; };
  keepAsking('B1', (now) => drawn.push(now), read); fire('online'); await wait(5); out.waiting = [said.at(-1).open, drawn.length];
  down = false; fire('online'); await wait(5); out.known = [said.at(-1).open, drawn, heard.online.size];

  let now = { id: 'B1', status: 'confirmed', endsAt: 1 }, asked = 0, times = 0, busy = false; const ask = async () => { asked++; return now; };
  const b = { ...now }, stop = lookAgain(b, () => times++, { read: ask, every: 10, busy: () => busy });
  now = { ...now, endsAt: 2 }; await wait(60); out.same = [asked > 1, times];
  document.visibilityState = 'hidden'; await wait(5); let n = asked; await wait(50); out.hidden = asked - n;
  now = { ...now, status: 'noshow' }; busy = true; document.visibilityState = 'visible'; await wait(50); out.busy = times;
  busy = false; await wait(50); out.changed = times > 0; stop(); await wait(5); n = asked; await wait(50); fire('visibilitychange'); await wait(5); out.stopped = asked - n;
  const off = lookAgain(b, () => {}, { read: ask, every: 10, over: true }); n = asked; await wait(50); out.over = asked - n; off();
  let resting = true; const got = [], end = lookAgain({ ...now, status: 'confirmed' }, (x) => got.push(x.status), { read: ask, every: 10, rest: () => resting }); n = asked; await wait(50); out.rest = [asked - n];
  fire('visibilitychange'); await wait(5); out.rest.push(asked - n, got[0]); resting = false; await wait(50); out.rest.push(asked - n > 1); end();

  const { watchNameEn, NAME_EN_HINT } = await vite.ssrLoadModule('/src/apps/partner/pages/partner-setup.js');
  const box = { value: '', attr: {}, setCustomValidity(w) { this.why = w; }, setAttribute(k, v) { this.attr[k] = v; }, addEventListener: (k, f) => { box.type = f; } };
  const hint = { innerHTML: NAME_EN_HINT, textContent: '', red: false, classList: { toggle: (c, on) => { hint.red = on; } }, setAttribute() {} };
  watchNameEn({ elements: { nameEn: box }, querySelector: () => hint });
  out.names = ['', 'Nimman Bikes (Old) & Co.', "Joe's 24-7", 'นิม Bikes', 'Bikes_24!', '-Bikes', 'A'].map((v) => { box.value = v; box.type(); return [v, box.why, hint.red, box.attr['aria-invalid']]; });
  out.hint = NAME_EN_HINT;
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let out;
before(async () => { out = JSON.parse((await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('..', import.meta.url)), maxBuffer: 1 << 24 })).stdout.trim().split('\n').at(-1)); });

test('"do not press again" stays while it is not known, and goes at once when it is, with the booking handed on', () => {
  assert.deepEqual(out.waiting, [true, 0]);
  assert.deepEqual(out.known, [false, [{ id: 'B1', status: 'confirmed' }], 0]);
});
test('a booking left open is asked about while it is looked at, and drawn again when it changed and nothing is open over it', () => {
  assert.deepEqual([out.same, out.hidden, out.busy, out.changed], [[true, 0], 0, 0, true]);
});
test('it is not asked about once the page is left or the booking is over', () => assert.deepEqual([out.stopped, out.over], [0, 0]));
test('while something else on the page asks, only a return to the tab reads it, and what changed is handed on', () => assert.deepEqual(out.rest, [0, 1, 'noshow', true]));
test('the English name says which letters it takes, and names the ones it does not', () => {
  assert.match(out.hint, /A–Z a–z 0–9/);
  assert.deepEqual(out.names.map(([v, why, red, aria]) => [v, !!why, red, aria]), [['', false], ['Nimman Bikes (Old) & Co.', false], ["Joe's 24-7", false], ['นิม Bikes', true], ['Bikes_24!', true], ['-Bikes', true], ['A', true]].map(([v, bad]) => [v, bad, bad, String(bad)]));
  assert.match(out.names[3][1], /นิม /, 'as it was typed, not letter by letter'); assert.match(out.names[4][1], /_ !/);
});
