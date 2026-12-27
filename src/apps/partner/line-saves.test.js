/* รุ่นรถและราคา: what is said to be saved is saved, and what is shown is what the server has (line-saves.js), for the price, the count and the switch alike. The server here
   keeps one line and answers when the test lets it. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineBook, lineSaves } from './line-saves.js';

const START = { price: 250, units: 5, closed: false }, NEXT = { price: [300, 310, 320], units: [6, 7, 8], closed: [true, false, true] }, FIELDS = Object.keys(START);
const refused = (code, status = 409) => Object.assign(new Error(code), { code, status }), lost = () => new TypeError('Failed to fetch'), tick = async (n = 12) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
/** a server with one line, and the page's side of it */
const world = ({ wait } = {}) => {
  const db = { ...START }, asked = [], said = [], timers = new Set(); let line = { ...START }, reads = 0, down = false;
  const book = lineBook({ put: (_, l) => { line = { ...l }; }, all: (l, newer) => { if (!newer('m')) line = { ...l }; } });
  const send = (model, patch) => book.change(model, () => new Promise((ok, no) => { asked.push({ patch, ok: () => { Object.assign(db, patch); ok({ ...db }); }, no, dropped: () => { Object.assign(db, patch); no(lost()); } }); }));
  const s = lineSaves({ send, now: () => line, tell: (x) => said.push([x.field, x.value, x.ok, x.error?.code ?? (x.error ? 'lost' : null)]), read: () => { reads++; return down ? Promise.reject(lost()) : book.list(async () => ({ ...db })); },
    wait, later: (f) => { const t = { f }; timers.add(t); return t; }, stop: (t) => timers.delete(t) });
  return { db, asked, said, s, book, line: () => line, reads: () => reads, down: (x) => { down = x; }, timeUp: () => [...timers].forEach((t) => { timers.delete(t); t.f(); }) };
};
const each = (name, fn) => { for (const f of FIELDS) test(`${name}: ${f}`, () => fn(f, NEXT[f])); };

each('slow: shown as being saved, and nothing is said until the server has answered', async (f, [v]) => {
  const w = world(), r = w.s.set('m', f, v); await tick(); assert.deepEqual([w.s.saving('m', f), w.s.shown('m')[f], w.line()[f], w.said], [true, v, START[f], []]); w.asked[0].ok(); assert.deepEqual(await r, { ok: true, error: null }); assert.deepEqual([w.s.saving('m', f), w.line()[f], w.said], [false, v, [[f, v, true, null]]]);
});
each('refused: back to what the server has, which may not be what was shown, and why', async (f, [v, other]) => {
  const w = world(), r = w.s.set('m', f, v); await tick(); w.db[f] = other; w.asked[0].no(refused('units_below_sold')); assert.equal((await r).ok, false); assert.deepEqual([w.s.shown('m')[f], w.s.saving('m', f), w.said], [other, false, [[f, v, false, 'units_below_sold']]]);
});
each('the connection is gone, and the server cannot be asked: not saved, and the last value it gave', async (f, [v]) => {
  const w = world(); w.down(true); const r = w.s.set('m', f, v); await tick(); w.asked[0].no(lost()); await r; assert.deepEqual([w.s.shown('m')[f], w.said], [START[f], [[f, v, false, 'lost']]]);
});
each('only the answer was lost: the server is asked, and has it', async (f, [v]) => {
  const w = world(), r = w.s.set('m', f, v); await tick(); w.asked[0].dropped(); assert.equal((await r).ok, true); assert.deepEqual([w.s.shown('m')[f], w.said], [v, [[f, v, true, null]]]);
});
each('no answer at all: given up after a while, and the next one is sent; the first answer, come late, changes nothing', async (f, [v, , last]) => {
  const w = world(), r = w.s.set('m', f, v); await tick(); w.timeUp(); assert.deepEqual([(await r).ok, w.said[0][3]], [false, 'network']); const q = w.s.set('m', f, last); await tick(); w.asked[1].ok(); assert.equal((await q).ok, true); w.asked[0].ok(); w.db[f] = last; await tick(); assert.equal(w.s.shown('m')[f], last);
});
each('pressed fast: one at a time, the last value sent and spoken of once, and the same as what is kept', async (f, [a, b, c]) => {
  const w = world(), rs = [a, b, c].map((v) => w.s.set('m', f, v)); await tick(); assert.equal(w.asked.length, 1); assert.equal(w.s.shown('m')[f], c); w.asked[0].ok(); await tick(); assert.deepEqual([w.asked.length, w.asked[1].patch, w.s.shown('m')[f], w.said], [2, { [f]: c }, c, []]); w.asked[1].ok(); for (const r of await Promise.all(rs)) assert.equal(r.ok, true); assert.deepEqual([w.db[f], w.line()[f], w.said], [c, c, [[f, c, true, null]]]);
});
each('pressed again while the first is refused: the last one is what counts; the last refused: back to the one before', async (f, [a, b]) => {
  const w = world(), r = [w.s.set('m', f, a), w.s.set('m', f, b)]; await tick(); w.asked[0].no(refused('units_below_sold')); await tick(); w.asked[1].ok(); await Promise.all(r); assert.deepEqual([w.said, w.line()[f]], [[[f, b, true, null]], b]);
  const x = world(), q = [x.s.set('m', f, a), x.s.set('m', f, b)]; await tick(); x.asked[0].ok(); await tick(); x.asked[1].no(refused('units_below_sold')); await Promise.all(q); assert.deepEqual([x.said, x.s.shown('m')[f]], [[[f, b, false, 'units_below_sold']], a]);
});
each('a list asked for before it was saved, and read after: the saved value stays; an older list after a newer one changes nothing', async (f, [v, , last]) => {
  const w = world(); let old; const list = w.book.list(() => new Promise((ok) => { const at = { ...w.db }; old = () => ok(at); })), r = w.s.set('m', f, v); await tick(); w.asked[0].ok(); await r; old(); await list; assert.equal(w.line()[f], v);
  let first; const a = w.book.list(() => new Promise((ok) => { const at = { ...w.db }; first = () => ok(at); })); w.db[f] = last; await w.book.list(async () => ({ ...w.db })); first(); await a; assert.equal(w.line()[f], last);
});
test('the switch goes before the numbers that wait, by itself: a count that is refused does not keep the sale open', async () => {
  const w = world(); w.s.set('m', 'units', 6); await tick(); w.s.set('m', 'units', 1); w.s.set('m', 'price', 300); const r = w.s.set('m', 'closed', true); w.asked[0].ok(); await tick(); assert.deepEqual(w.asked[1].patch, { closed: true }); w.asked[1].ok(); assert.equal((await r).ok, true); await tick(); assert.deepEqual(w.asked[2].patch, { price: 300 }); w.asked[2].ok(); await tick(); w.asked[3].no(refused('units_below_sold')); await tick(30); assert.deepEqual(w.line(), { price: 300, units: 6, closed: true });
});
test('one model does not wait for another', async () => { const w = world(); w.s.set('m', 'units', 6); w.s.set('n', 'units', 7); await tick(); assert.equal(w.asked.length, 2); });
