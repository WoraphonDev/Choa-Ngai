/* What has to be seen before a transfer is written down (server/admin/transfers.js confirm_needed) is a list kept in six places: the functions that find it, the API that takes
   it back, the column it is kept in, and the words of the page, the email and the history. One left out of any of them, and a transfer that has left the bank cannot be
   written down. Each file that adds one adds it to all; here they are held against each other, as the database has them now. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import postgres from 'postgres';
import { CONFIRM } from '../admin/transfers.js';
import { TRANSFER_WHY as MAIL } from '../messages.js';
import { valueName } from '../../src/apps/admin/audit-words.js';
import { TRANSFER_WHY as PAGE } from '../../src/error-words.js';

const SKIP = !process.env.DATABASE_WORKER_URL && 'no database'; let sql;
before(() => { if (!SKIP) { const u = new URL(process.env.DATABASE_WORKER_URL); u.username = 'postgres'; u.password = ''; sql = postgres(process.env.DATABASE_OWNER_URL || u.toString(), { max: 1, onnotice: () => {} }); } });
after(async () => { await sql?.end(); });
/** every value these functions can put on the list */
const found = async () => { const rows = await sql`select prosrc from pg_proc where pronamespace = 'pay'::regnamespace and proname in ('transfer_why', 'record_transfer')`; assert.equal(rows.length, 2); return [...new Set(rows.flatMap((r) => [...r.prosrc.matchAll(/v(?:_all)? := v(?:_all)? \|\| '([a-z_]+)'::text/g)].map((m) => m[1])))].sort(); };

test('the API takes back every one that the database finds, and no other', { skip: SKIP }, async () => { assert.deepEqual(await found(), [...CONFIRM].sort()); });
test('the column takes every one that the API takes, by itself and all together', { skip: SKIP }, async () => {
  const [{ rule }] = await sql`select pg_get_expr(conbin, conrelid) as rule from pg_constraint where conrelid = 'pay.hand_transfers'::regclass and conname = 'hand_transfers_confirmed_check'`, takes = async (list) => (await sql.unsafe(`select (${rule}) as yes from (select $1::text[] as confirmed) t`, [list]))[0].yes;
  for (const k of CONFIRM) assert.equal(await takes([k]), true, k); assert.equal(await takes(CONFIRM), true); assert.equal(await takes(['nothing_known']), false);
});
test('each has its words on the page, in the email in both languages, and in the history', () => {
  for (const k of CONFIRM) { assert.ok(PAGE[k], `page: ${k}`); assert.ok(MAIL[k]?.[0] && MAIL[k]?.[1], `email: ${k}`); assert.ok(valueName(k, 'confirmed'), `history: ${k}`); } assert.deepEqual([Object.keys(PAGE).sort(), Object.keys(MAIL).sort()], [[...CONFIRM].sort(), [...CONFIRM].sort()]);
});
