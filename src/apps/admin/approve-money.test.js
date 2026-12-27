/* An approval asked for over signing in anew: back on the page, what was asked for is looked for in the whole list, and is not said to be gone when it is only further down. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  const kept = {}; globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }; globalThis.sessionStorage = { getItem: (k) => kept[k] ?? null, setItem(k, v) { kept[k] = v; }, removeItem(k) { delete kept[k]; } };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { approveKept, reach } = await vite.ssrLoadModule('/src/apps/admin/approve-money.js'), { who } = await vite.ssrLoadModule('/src/apps/admin/lib.js'); who.user = { id: 'u1' };
  const put = (o) => { kept['cn-approve-ask'] = JSON.stringify({ page: 'approvals', size: 400, ask: 'a', reason: 'ตรวจแล้ว', user: 'u1', until: Date.now() + 60000, items: [{ id: 'x350', amount: 1 }], ...o }); return approveKept('approvals'); };
  const list = (n) => Array.from({ length: n }, (_, i) => ({ id: 'x' + i })), run = async (o, all, { fails = 0, first = 200, most = 5000 } = {}) => { const back = o && put(o); let size = Math.max(first, back?.size ?? 0), rows = [], reads = 0;
    const ok = await reach(back, { load: async () => { reads++; if (reads === fails) return false; rows = all.slice(0, size); return true; }, rows: () => rows, more: () => all.length - rows.length, grow: () => size < most && (size = Math.min(most, size + 200)) }); return { ok, reads, shown: rows.length, has: back?.has(rows) ?? null }; };
  const out = { size: put({}).size, kept: await run({}, list(900)), further: await run({ size: 200, items: [{ id: 'x10', amount: 1 }, { id: 'x650', amount: 1 }] }, list(900)), gone: await run({ size: 200, items: [{ id: 'y1', amount: 1 }] }, list(500)), none: await run(null, list(900)), fails: await run({ size: 200, items: [{ id: 'x350', amount: 1 }] }, list(900), { fails: 2 }), end: await run({ size: 200, items: [{ id: 'x850', amount: 1 }] }, list(900), { most: 600 }),
    account: [put({ items: [{ id: 's', amount: 1, account: 'a1' }] }).has([{ id: 's', account: 'a1' }]), put({ items: [{ id: 's', amount: 1, account: 'a1' }] }).has([{ id: 's', account: 'a2' }])], once: [!!put({}), approveKept('approvals')], other: put({ page: 'hand' }), left: Object.keys(kept).length, someone: put({ user: 'u2' }), late: put({ until: 1 }) };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let at = {};
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 }); at = JSON.parse(stdout.trim().split('\n').at(-1)); });

test('the list comes back as long as it was, so what was picked after "see more" is in it', () => { assert.equal(at.size, 400); assert.deepEqual(at.kept, { ok: true, reads: 1, shown: 400, has: true }); });
test('further down than that: more is read until all of it is there', () => assert.deepEqual(at.further, { ok: true, reads: 4, shown: 800, has: true }));
test('gone is said only once the whole list was read', () => assert.deepEqual(at.gone, { ok: true, reads: 3, shown: 500, has: false }));
test('nothing asked for: read once; not to be read, or as much as can be shown: it stops', () => { assert.deepEqual(at.none, { ok: true, reads: 1, shown: 200, has: null }); assert.deepEqual([at.fails.ok, at.fails.reads], [false, 2]); assert.deepEqual([at.end.reads, at.end.shown], [3, 600]); });
test('to another account than was asked for is not the same', () => assert.deepEqual(at.account, [true, false]));
test('kept for that page, that person and that while alone, and read once', () => { assert.deepEqual(at.once, [true, null]); assert.equal(at.other, null); assert.equal(at.left, 0); assert.equal(at.someone, null); assert.equal(at.late, null); });
