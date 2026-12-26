/* The tries at Beam's trial system (scripts/beam-playground), with the pretend Beam in its place: only the trial system's keys are kept, none of them is ever shown or written
   where it does not belong, and the whole of it goes through, our own server and a database of its own included, and goes on from where it stopped. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { CARDS, CASES } from '../../scripts/beam-playground/cases.mjs';
import { FINDINGS, compare, leaks, report } from '../../scripts/beam-playground/findings.mjs';
import { fileOf, odd, readKeys, removeKeys, saveKeys, tidy, tryKeys } from '../../scripts/beam-playground/keys.mjs';
import { WHY, paste } from '../../scripts/beam-playground/paste.mjs';
import { openPlace } from '../../scripts/beam-playground/place.mjs';
import { createPretend } from '../../scripts/beam-playground/pretend.mjs';
import { rehearse, run } from '../../scripts/beam-playground/run.mjs';
import { createTerminal } from '../../scripts/beam-playground/terminal.mjs';

const homes = [], home = () => { const h = mkdtempSync(join(tmpdir(), 'beam-play-')); homes.push(h); return { ...process.env, KICKRENT_HOME: h }; };
after(() => { for (const h of homes) rmSync(h, { recursive: true, force: true }); });
/** a window with these lines typed in it, and all that was shown there */
const window = (...lines) => { const input = new PassThrough(), output = new PassThrough(); let shown = ''; output.on('data', (d) => { shown += d; }); input.write(lines.map((l) => `${l}\n`).join('')); input.end(); return { term: createTerminal({ input, output }), shown: () => shown }; };
const KEY = `test-only-${'k'.repeat(30)}`, HMAC = Buffer.alloc(32, 7).toString('base64'), PAIR = { merchantId: 'm_test00000001', apiKey: KEY };
const TRIAL = 'https://playground.api.beamcheckout.com/', REAL = 'https://api.beamcheckout.com/';
const no = () => new Response(JSON.stringify({ code: 401, error: { errorCode: 'INVALID_CREDENTIALS_ERROR' } }), { status: 401 }), list = () => new Response(JSON.stringify({ data: [], totalCount: 0 }), { status: 200 });
/** Beam with these keys known where it is said · asked: every request */
const beamAt = ({ trial = no, real = no }) => { const asked = []; return { asked, fetch: async (url, init) => { asked.push([init.method, String(url)]); return String(url).startsWith(TRIAL) ? trial() : String(url).startsWith(REAL) ? real() : Promise.reject(new TypeError('fetch failed')); } }; };

/* ---------- the keys ---------- */
test('a key of the real system is refused, with why, and nothing is kept; only lists are asked for', async () => {
  const env = home(), b = beamAt({ real: list }), { term, shown } = window(PAIR.merchantId, KEY, 'n'); await paste({ term, env, fetch: b.fetch });
  assert.equal(existsSync(fileOf(env)), false); for (const l of WHY.live) assert.ok(shown().includes(l), l); assert.ok(!shown().includes(KEY) && !shown().includes(PAIR.merchantId)); assert.ok(b.asked.every(([m, u]) => m === 'GET' && /\/api\/v1\/transactions\?/.test(u)), JSON.stringify(b.asked)); assert.ok(b.asked[0][1].startsWith(TRIAL), 'the trial system first');
  /* let in there in any way at all, it is the real one's */
  for (const code of ['NO_PERMISSION_ERROR', 'MERCHANT_STATUS_INVALID_ERROR']) { const status = code === 'NO_PERMISSION_ERROR' ? 403 : 422; assert.deepEqual(await tryKeys(PAIR, { fetch: beamAt({ real: () => new Response(JSON.stringify({ error: { errorCode: code } }), { status }) }).fetch }), { ok: false, why: 'live' }); }
});
test('whatever cannot be told for sure is not kept either', async () => {
  const gone = () => Promise.reject(new TypeError('fetch failed')), busy = () => new Response(JSON.stringify({ error: { errorCode: 'TOO_MANY_REQUESTS_ERROR' } }), { status: 429 }), odder = () => new Response('<html>', { status: 200 });
  for (const [b, why] of [[{}, 'wrong'], [{ real: gone }, 'unsure'], [{ trial: gone }, 'no_answer'], [{ trial: busy }, 'busy'], [{ trial: odder }, 'strange'], [{ trial: () => new Response('', { status: 302, headers: { location: REAL } }) }, 'strange']]) {
    const env = home(), { term } = window(PAIR.merchantId, KEY, 'n'), beam = beamAt(b); assert.equal((await tryKeys(PAIR, { fetch: beam.fetch })).why, why); await paste({ term, env, fetch: beam.fetch }); assert.equal(existsSync(fileOf(env)), false, why); }
});
test('the trial system’s: kept for the owner of the computer alone, outside the repository, put in again and taken away; never shown', async () => {
  const env = home(), b = beamAt({ trial: list }), one = window(` ${PAIR.merchantId}\u200b `, `  ${KEY} `); await paste({ term: one.term, env, fetch: b.fetch }); assert.deepEqual(readKeys(env), { ...PAIR, webhookKey: '' }); assert.ok(b.asked.every(([, u]) => u.startsWith(TRIAL)), 'the real system is not asked at all');
  assert.equal(statSync(fileOf(env)).mode & 0o777, 0o600); assert.equal(statSync(env.KICKRENT_HOME).mode & 0o777, 0o700); chmodSync(fileOf(env), 0o644); readKeys(env); assert.equal(statSync(fileOf(env)).mode & 0o777, 0o600);
  saveKeys({ ...PAIR, webhookKey: HMAC }, env); const two = window('2', '1', PAIR.merchantId, `${KEY}2`); await paste({ term: two.term, env, fetch: b.fetch }); assert.deepEqual(readKeys(env), { ...PAIR, apiKey: `${KEY}2`, webhookKey: HMAC }, 'the same account keeps the key of its messages');
  const bad = window('1', PAIR.merchantId, 'short', ''); await paste({ term: bad.term, env, fetch: b.fetch }); assert.equal(readKeys(env).apiKey, `${KEY}2`, 'one that is no key changes nothing');
  const gone = window('3', 'ไม่', '3', 'ลบ'); await paste({ term: gone.term, env, fetch: b.fetch }); assert.equal(readKeys(env), null); assert.equal(removeKeys(env), false); assert.deepEqual(readdirSync(env.KICKRENT_HOME), []);
  for (const w of [one, two, bad, gone]) assert.ok(![KEY, HMAC, PAIR.merchantId].some((x) => w.shown().includes(x)));
  const other = home(); writeFileSync(join(other.KICKRENT_HOME, 'x'), 'mine'); symlinkSync(join(other.KICKRENT_HOME, 'x'), fileOf(other)); assert.throws(() => saveKeys(PAIR, other), /plain file/); assert.throws(() => readKeys(other), /plain file/); assert.equal(readFileSync(join(other.KICKRENT_HOME, 'x'), 'utf8'), 'mine');
  assert.equal(tidy(' a\u200bb \n'), 'ab'); assert.equal(odd({ merchantId: 'm', apiKey: KEY }), 'merchantId'); assert.equal(odd({ ...PAIR, webhookKey: 'x' }), 'webhookKey');
});
test('on a real terminal what is pasted is not echoed', { skip: spawnSync('python3', ['-c', 'import pty']).status !== 0 && 'no python3' }, () => {
  const py = `import os,pty,sys,time,select
pid,fd=pty.fork()
if pid==0: os.execvp(sys.argv[1],sys.argv[1:])
out=b''
def until(t):
  global out
  end=time.time()+20
  while t not in out and time.time()<end:
    if select.select([fd],[],[],0.5)[0]:
      try: out+=os.read(fd,4096)
      except OSError: return
until('(จะไม่ขึ้นบนจอ)'.encode()); os.write(fd,b'\\x1b[200~m_test00000001\\x1b[201~\\r')
until('2. API Key'.encode()); time.sleep(0.5); os.write(fd,b'${KEY}'+b'\\x03'); until(b'\\xe0\\xb8\\xab\\xe0\\xb8\\xa2\\xe0\\xb8\\xb8\\xe0\\xb8\\x94\\xe0\\xb9\\x81\\xe0\\xb8\\xa5\\xe0\\xb9\\x89\\xe0\\xb8\\xa7')
sys.stdout.buffer.write(out)`;
  const env = home(), out = execFileSync('python3', ['-c', py, process.execPath, new URL('../../scripts/beam-playground/paste.mjs', import.meta.url).pathname.replaceAll('%20', ' ')], { env, encoding: 'utf8' });
  assert.match(out, /รับแล้ว 14 ตัว/); assert.ok(!out.includes(KEY) && !out.includes('m_test00000001')); assert.match(out, /หยุดแล้ว/); assert.equal(existsSync(fileOf(env)), false);
});

/* ---------- the report ---------- */
test('what differs and touches money is on top; nothing of a key, a card, a person or a page can be written', () => {
  const found = { more_than_left: 'taken', declined: 'CH_CARD_DECLINED', close_again: '404 NOT_FOUND_ERROR', refund_not_taken: '422 SOMETHING_NEW' }, how = Object.fromEntries(compare(found).map((x) => [x.name, x.how])); assert.deepEqual(how, { close_again: 'differs', more_than_left: 'money', refund_not_taken: 'learned', declined: 'same' });
  const make = (f) => report({ found: f, cases: CASES.map((c) => ({ id: c.id, title: c.title, status: 'done' })), mode: 'playground', at: 'วันนี้', secrets: [KEY] }), text = make(found); assert.ok(text.indexOf('และกระทบเงิน') < text.indexOf('แต่ไม่กระทบเงิน')); assert.ok(text.indexOf('สั่งคืนเกินยอดที่เหลือ') < text.indexOf('สั่งปิดลิงก์ที่ปิดไปแล้ว')); assert.match(text, /ห้ามเปิดส่งเงินจริง/);
  const second = (f) => compare({ refund_while_one_waits: 'taken', ...f })[0].how; assert.equal(second({ one_waited_at_once: true }), 'money', 'another refund taken while one waits'); assert.equal(second({ one_waited_at_once: false }), 'learned');
  for (const bad of [KEY, CARDS.good[0], CARDS.good[0].replaceAll(' ', ''), 'a@example.com', '081 234 5678', '+66812345678', 'https://x.example']) assert.throws(() => make({ declined: `x ${bad}` }), /was not written/, bad); assert.equal(leaks(text, [KEY]), null);
  /* the six guesses of the pretend Beam are all there, or in what only Beam can say */
  const guesses = [...readFileSync(new URL('../../mock-beam/core.js', import.meta.url), 'utf8').matchAll(/\bGUESS\b/g)].length - 1; assert.equal(guesses, 6, 'a new GUESS in mock-beam/core.js: give it a line in findings.mjs'); assert.deepEqual([...new Set(Object.values(FINDINGS).map((f) => f.guess).filter(Boolean))].sort(), [1, 3, 4, 5, 6]); assert.match(text, /chargeback/);
});
test('every case has a name, a time and an end, and every line of the report can be said', () => { assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length); for (const c of CASES) assert.ok(c.title && c.minutes > 0 && typeof c.run === 'function'); });

test('the developer’s own database is never used: told to, it stops and says why, before anything is asked or opened', async () => {
  const env = { ...home(), BEAM_TRY_DB_PORT: '55440' }; saveKeys(PAIR, env); const w = window(), b = beamAt({ trial: list }), r = await run({ env, term: w.term, pretend: { fetch: b.fetch } }); assert.deepEqual([r.ok, r.why], [false, 'not_ours']); assert.match(w.shown(), /55440[\s\S]*ฐานข้อมูลของตัวเองเท่านั้น/); assert.equal(b.asked.length, 0); assert.ok(!existsSync(join(env.KICKRENT_HOME, 'beam-playground', 'db')));
  await assert.rejects(openPlace({ home: env.KICKRENT_HOME, keys: PAIR, ports: { db: 55440 } }), /developer's own/); assert.deepEqual(readdirSync(env.KICKRENT_HOME), ['beam-playground.env']);
});

/* ---------- all of it ---------- */
const port = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); }); }), ports = async () => ({ db: await port(), api: await port(), page: await port(), gate: await port() });
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === 'db' ? [] : f.isDirectory() ? files(join(dir, f.name)) : f.isFile() ? [join(dir, f.name)] : []));
const noDb = spawnSync('initdb', ['--version']).error && 'no PostgreSQL programs here';
test('from one end to the other with the pretend Beam: every case is done, nothing differs from our guesses, and no key is shown, logged or reported', { skip: noDb, timeout: 420_000 }, async () => {
  const env = home(), { term, shown } = window(), r = await rehearse({ args: ['--messages'], env, term, ports: await ports() }); const keys = readKeys(env);
  assert.deepEqual(r.list.filter((c) => c.status !== 'done').map((c) => `${c.id} ${c.status} ${c.why ?? ''}`), ['old_key later เปิดอีกครั้งหลังจากนี้ 12 ชั่วโมง']); assert.ok(r.ok);
  assert.deepEqual(r.rows.filter((x) => ['money', 'differs'].includes(x.how)).map((x) => `${x.about}: ${x.is}`), []); assert.ok(r.rows.length > 45, `${r.rows.length}`); assert.match(r.text, /จำลอง \(ซ้อมเท่านั้น/);
  const secret = [keys.apiKey, keys.webhookKey, Buffer.from(`${keys.merchantId}:${keys.apiKey}`).toString('base64')]; for (const s of secret) { assert.ok(!shown().includes(s)); for (const f of files(env.KICKRENT_HOME)) if (f !== fileOf(env)) assert.ok(!readFileSync(f, 'utf8').includes(s), f); }
  for (const f of files(env.KICKRENT_HOME)) assert.ok(!(statSync(f).mode & 0o077) || f.includes('/uploads/'), f);
  /* opened again: nothing is done twice */
  const again = window(); const x = await rehearse({ args: [], env, term: again.term, ports: await ports() }); assert.match(again.shown(), /เหลือ 1 กรณี/); assert.equal(x.list.filter((c) => c.status === 'done').length, CASES.length - 1);
});
test('stopped in the middle, it goes on with the same payment; a case that fails holds up none of the others; keys that are the real system’s stop it at once', { skip: noDb, timeout: 240_000 }, async () => {
  const env = home(), p = await createPretend(), at = await ports(); try {
    saveKeys(p.keys, env); const w = window(), asked = []; const cut = { ...p, get at() { return p.at; }, fetch: async (u, i) => { if (i.method === 'POST' && /refunds$/.test(u)) { asked.push(i.body); if (asked.length === 2) w.term.stop(); } return p.fetch(u, i); } };
    const one = await run({ args: ['--only=refund_rules'], env, term: w.term, ports: at, pretend: cut }); assert.equal(one.ok, false); assert.match(w.shown(), /หยุดแล้ว/); const paid = p.beam.chargeIds().length; assert.equal(paid, 1);
    const more = window(), rest = await run({ args: ['--only=refund_rules'], env, term: more.term, ports: at, pretend: p }); assert.equal(rest.list.find((c) => c.id === 'refund_rules').status, 'done'); assert.equal(p.beam.chargeIds().length, 1, 'not paid again'); assert.equal(rest.rows.find((x) => x.name === 'same_key_same_refund').how, 'same');
    const w2 = window(), two = await run({ args: ['--auto'], env, term: w2.term, ports: at, pretend: { ...p, fetch: (u, i) => (/payment-links\/nothing/.test(u) ? Promise.reject(new TypeError('fetch failed')) : p.fetch(u, i)) } }); assert.deepEqual(two.list.filter((c) => c.status === 'failed').map((c) => c.id), ['lists']); assert.equal(two.list.filter((c) => c.status === 'done').length, 5);
    const w3 = window(), three = await run({ args: ['--auto'], env, term: w3.term, ports: at, pretend: p }); assert.equal(three.list.find((c) => c.id === 'lists').status, 'done');
    const w4 = window(), real = await run({ args: [], env, term: w4.term, ports: at, pretend: { ...p, fetch: beamAt({ real: list }).fetch } }); assert.deepEqual([real.ok, real.why], [false, 'live']); assert.match(w4.shown(), /ระบบจริง/); assert.equal(p.beam.chargeIds().length, paid);
    const none = window(); assert.equal((await run({ env: home(), term: none.term, ports: at, pretend: p })).why, 'no_keys');
  } finally { await p.close(); }
});
