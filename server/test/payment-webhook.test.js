/* The provider's messages, heard and written down (server/pay/webhook.js): sent by the pretend Beam as the real one sends them, through the
   app, and over a real connection where it is the connection that is tried. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createMockBeam } from '../../mock-beam/core.js';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { payProvider } from '../pay/provider.js';
import { mountPaymentWebhook, PATH } from '../pay/webhook.js';
import { SKIP, world } from './hold-world.js';

let w, mock, pay, app; const said = [], log = Object.fromEntries(['log', 'info', 'warn', 'error'].map((k) => [k, (...a) => said.push(a.map(String).join(' '))])), open = [];
const never = (name) => new Proxy(() => {}, { get: () => { throw new Error(`${name} was touched`); }, apply: () => { throw new Error(`${name} was touched`); } });
before(async () => { if (SKIP) return; w = await world(); mock = createMockBeam(); pay = await payProvider({ FEE_PAYMENTS: 'beam-mock' }, { mock }); app = mounted({ logMs: 20 }); });
after(async () => { for (const s of open) { s.closeAllConnections?.(); s.close(); } await w?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const mounted = (over = {}) => { const a = new Hono(); mountPaymentWebhook(a, { pay, worker: w.worker, log, ...over }); return a; };
const post = async (m, on = app, over = {}) => { const r = await on.request(`http://site.example${PATH}`, { method: 'POST', body: m.body, headers: m.headers, ...over }); return { status: r.status, text: await r.text() }; };
const paidLink = async (how) => { const reference = randomUUID(), l = await pay.createLink({ reference, key: randomUUID(), amount: 13000, expiresAt: new Date(Date.now() + 9e5), returnUrl: 'https://site.example/' }); return { reference, linkId: l.linkId, url: l.url, chargeId: mock.pay(l.linkId, how) }; };
const rows = (id) => w.owner`select * from pay.provider_events where resource_id = ${id} order by event`, notes = (hash) => w.owner`select * from sys.audit_log where entity_type = 'pay.provider_events' and after->>'bodySha256' = ${hash}`;
const total = async () => (await w.owner`select (select count(*) from pay.provider_events)::int as events, (select count(*) from sys.audit_log)::int as history`)[0];
const sha = async (m) => { const { createHash } = await import('node:crypto'); return createHash('sha256').update(m.body).digest('hex'); }, pause = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const altered = (m, over, event = m.headers.get('x-beam-event')) => mock.sign(event, JSON.stringify({ ...JSON.parse(m.body), ...over })), OK = { status: 200, text: '{"ok":true}' }, NO = '{"error":"not_accepted"}';

T('a payment’s three messages are three rows waiting to be seen to, in any order, each once however often it comes; no booking and no money is touched', async () => {
  mock.take(); const p = await paidLink(), was = (await w.owner`select (select count(*) from pay.fee_charges)::int as c, (select max(updated_at) from booking.bookings) as b`)[0]; for (const m of mock.take({ twice: true, shuffle: true })) assert.deepEqual(await post(m), OK);
  const [c] = await rows(p.chargeId), [l] = await rows(p.linkId), all = await rows(p.chargeId); assert.deepEqual(all.map((x) => x.event), ['charge.succeeded', 'transaction.created']); assert.deepEqual([c.provider, c.mode, c.resourceStatus, Number(c.amount), c.referenceId, c.sourceId, c.attempts, c.processedAt], ['beam', 'mock', 'SUCCEEDED', 13000, p.reference, p.linkId, 0, null]); assert.deepEqual([l.event, l.resourceStatus, l.referenceId], ['payment_link.paid', 'PAID', p.reference]); assert.deepEqual([all[1].resourceStatus, Number(all[1].amount)], ['PAYMENT', 13000]);
  const waiting = await w.worker`select id from pay.provider_events where processed_at is null order by created_at`; assert.ok([c.id, l.id, all[1].id].every((id) => waiting.some((x) => x.id === id))); assert.deepEqual((await w.owner`select (select count(*) from pay.fee_charges)::int as c, (select max(updated_at) from booking.bookings) as b`)[0], was);
  const { providerRefundId } = await pay.refund({ chargeId: p.chargeId, amount: 13000, refundId: randomUUID(), key: randomUUID() }); mock.finishRefund(providerRefundId); for (const m of mock.take()) assert.deepEqual(await post(m), OK); assert.deepEqual((await rows(providerRefundId)).map((x) => [x.event, x.resourceStatus]), [['refund.succeeded', 'SUCCEEDED'], ['transaction.created', 'REFUND']]);
});
T('heard by many copies at the same moment: one row, and all are told the same', async () => {
  mock.take(); const p = await paidLink({ succeeds: false }), [m] = mock.take(), copies = [app, mounted(), mounted()], r = await Promise.all(Array.from({ length: 12 }, (_, i) => post(m, copies[i % 3]))); assert.ok(r.every((x) => x.status === 200 && x.text === OK.text)); assert.equal((await rows(p.chargeId)).length, 1); assert.equal((await notes(await sha(m))).length, 0);
});
T('the same thing come again saying something else: the first stays, and the team’s history has both, once', async () => {
  mock.take(); const p = await paidLink(), [m] = mock.take(); await post(m); assert.deepEqual(await post(altered(m, { updatedAt: '2027-01-01T00:00:00Z' })), OK); const [first] = await rows(p.chargeId);
  for (const [over, k, v] of [[{ amount: 99900 }, 'amount', 99900], [{ referenceId: randomUUID() }, 'referenceId', null], [{ sourceId: 'another-link' }, 'sourceId', 'another-link']]) {
    const x = altered(m, over), h = await sha(x); const r = await Promise.all([post(x), post(x), post(x, mounted())]); assert.ok(r.every((y) => y.status === 200)); const n = await notes(h); assert.equal(n.length, 1); assert.deepEqual([n[0].action, n[0].risk, n[0].entityId, n[0].after[k]], ['payment.message_differs', 'risky', first.id, v ?? over[k]]); assert.equal(n[0].before.amount, 13000);
  }
  assert.deepEqual((await rows(p.chargeId))[0], first); assert.equal((await notes(await sha(altered(m, { updatedAt: '2027-01-01T00:00:00Z' })))).length, 0, 'what is not used may differ');
});
T('signed and not to be read: of a new kind, or with something missing. Told ok, no work for anyone, and the team sees it once, with no word of what was in it', async () => {
  mock.take(); await paidLink({ method: 'QR_PROMPT_PAY' }); const [m] = mock.take(), before = (await total()).events;
  for (const [x, event, why] of [[altered(m, {}, 'dispute.created'), 'dispute.created', 'new_kind'], [altered(m, { amount: null }), 'charge.succeeded', 'amount'], [altered(m, { currency: 'USD' }), 'charge.succeeded', 'currency'], [altered(m, { note: 1 }, 'mock.payer@example.com'), null, 'event'], [mock.sign('charge.succeeded', 'not json'), 'charge.succeeded', 'shape']]) {
    const r = await Promise.all([post(x), post(x), post(x, mounted())]); assert.ok(r.every((y) => y.status === 200 && y.text === OK.text), why); const n = await notes(await sha(x)); assert.equal(n.length, 1, why); assert.deepEqual([n[0].action, n[0].risk, n[0].after], ['payment.message_unread', 'risky', { event, why, mode: 'mock', bodySha256: await sha(x) }]); assert.doesNotMatch(JSON.stringify(n[0]), /MOCK PAYER|mock\.payer|0800000000|Mock Road/);
  }
  const again = altered(m, {}, 'another.kind'); await post(again); assert.equal((await notes(await sha(again))).length, 1, 'the name is not signed: the same bytes under other names are one'); assert.equal((await total()).events, before);
  const seen = await w.adm('/audit?q=payment.message_unread'); if (seen.status === 200) assert.ok(JSON.stringify(seen.json).includes('payment.message_unread')); else assert.ok((await w.adm('/audit')).text.includes('payment.message_unread'), 'the back office’s history shows it');
});
T('not signed by the provider: refused alike, and nothing is kept, whatever it looks like', async () => {
  mock.take(); await paidLink(); const [m] = mock.take(), was = await total(), bare = new Headers(m.headers); bare.delete('x-beam-signature'); await paidLink(); const [forged] = mock.take({ forge: true });
  for (const x of [forged, { ...m, headers: bare }, { ...m, body: Buffer.concat([m.body, Buffer.from(' ')]) }, { ...m, body: '' }, { ...m, body: '{}' }]) assert.deepEqual(await post(x), { status: 401, text: NO }); assert.deepEqual(await total(), was); assert.equal((await app.request(PATH)).status, 404, 'nothing to look at');
});
T('false ones by the hundred: a line a minute, nothing kept, and the true one among them is heard', async () => {
  const lines = [], quiet = { warn: (x) => lines.push(x) }, on = mounted({ log: quiet, logMs: 250 }); mock.take(); const p = await paidLink(), [m] = mock.take(), was = await total(), bad = () => ({ body: randomBytes(2000), headers: new Headers({ 'x-beam-event': 'charge.succeeded', 'x-beam-signature': randomBytes(32).toString('base64') }) });
  const r = await Promise.all(Array.from({ length: 400 }, (_, i) => post(i === 200 ? m : bad(), on))); assert.equal(r.filter((x) => x.status === 401).length, 399); assert.equal(r[200].status, 200); assert.equal((await rows(p.chargeId)).length, 1); assert.deepEqual(await total(), { ...was, events: was.events + 1 }); await pause(400); assert.equal(lines.length, 1); assert.match(lines[0], /^\[payments\] messages from the provider in the last 0 s: refused 399$/); await pause(300); assert.equal(lines.length, 1, 'and none with nothing to say');
});

/* ---------- the connection ---------- */
const listening = async (over) => { const s = serve({ fetch: mounted(over).fetch, port: 0, hostname: '127.0.0.1' }); open.push(s); if (!s.listening) await once(s, 'listening'); return s.address().port; };
/** what comes back for these pieces of a request, sent as they are, and how long it took · end: hang up after the last */
const raw = (port, pieces, { gap = 0, end = false } = {}) => new Promise((ok) => { const at = Date.now(), s = net.connect(port, '127.0.0.1'); let text = '', sent = 0; s.on('data', (d) => { text += d; }).on('error', () => {}).on('close', () => ok({ status: Number(text.match(/^HTTP\/1\.1 (\d+)/)?.[1] ?? 0), text, sent, ms: Date.now() - at }));
  s.on('connect', async () => { for (const p of pieces) { if (s.destroyed || !s.writable) break; s.write(p); sent += p.length; await pause(gap); } if (end) s.destroy(); }); });
const head = (more) => `POST ${PATH} HTTP/1.1\r\nHost: site.example\r\nX-Beam-Event: charge.succeeded\r\n${more}\r\n\r\n`, chunk = (n) => `${n.toString(16)}\r\n${'x'.repeat(n)}\r\n`;
T('too much is stopped as it comes: said in Content-Length, left out, or a lie', async () => {
  const port = await listening({ maxBody: 4096, readMs: 3000 }), was = await total(); const big = await raw(port, [head('Content-Length: 5000000')]); assert.equal(big.status, 413); assert.ok(big.ms < 1500, 'not waited for');
  const open1 = await raw(port, [head('Transfer-Encoding: chunked'), ...Array.from({ length: 300 }, () => chunk(1024))], { gap: 5 }); assert.equal(open1.status, 413); assert.ok(open1.sent < 100_000, `stopped after ${open1.sent}`); assert.match(open1.text, /connection: close/i); assert.ok(open1.text.endsWith(NO));
  const lie = await raw(port, [`${head('Content-Length: 10\r\nConnection: close')}${'x'.repeat(60000)}`]); assert.ok([401, 400].includes(lie.status), 'only what it said is read'); assert.deepEqual(await total(), was);
  mock.take(); const p = await paidLink(), [m] = mock.take(), exact = mounted({ maxBody: m.body.length }), less = mounted({ maxBody: m.body.length - 1 }); const piped = () => ({ body: new ReadableStream({ start(c) { c.enqueue(m.body); c.close(); } }), duplex: 'half' }); assert.equal((await post(m, less, piped())).status, 413); assert.equal((await rows(p.chargeId)).length, 0); assert.equal((await post(m, exact, piped())).status, 200, 'exactly as much is fine');
});
T('too slow is stopped, a byte now and then or none at all, and one cut off half-way is nothing', async () => {
  const port = await listening({ readMs: 300 }), was = await total(); const drip = await raw(port, [head('Content-Length: 1000'), ...Array.from({ length: 60 }, () => 'x')], { gap: 40 }); assert.equal(drip.status, 408); assert.ok(drip.ms < 1500, `${drip.ms} ms`); assert.equal((await raw(port, [head('Content-Length: 1000')])).status, 408);
  mock.take(); const p = await paidLink(), [m] = mock.take(), sig = m.headers.get('x-beam-signature'), h = head(`X-Beam-Signature: ${sig}\r\nContent-Length: ${m.body.length}\r\nConnection: close`); await raw(port, [h, m.body.subarray(0, 200)], { gap: 30, end: true }); await pause(150); assert.deepEqual(await total(), was);
  const whole = await raw(port, [h, m.body.subarray(0, 200), m.body.subarray(200)], { gap: 30 }); assert.equal(whole.status, 200); assert.equal((await rows(p.chargeId)).length, 1);
});

/* ---------- the database ---------- */
T('not written down is not ok: with the database away or stuck it is asked to be sent again, and then it is one row', async () => {
  const u = new URL(process.env.DATABASE_WORKER_URL); u.port = '1'; const away = connect(u.href, { max: 1, connect_timeout: 2 }); mock.take(); const p = await paidLink(), [m] = mock.take(), odd = altered(m, { amount: null }); try { for (const x of [m, odd]) assert.deepEqual(await post(x, mounted({ worker: away, keepMs: 3000 })), { status: 503, text: NO }); } finally { await away.end({ timeout: 1 }); }
  assert.equal((await rows(p.chargeId)).length, 0); let done; const held = new Promise((ok) => { done = ok; }), locked = new Promise((ok) => { w.owner.begin(async (tx) => { await tx`lock table pay.provider_events in access exclusive mode`; ok(); await held; }).catch(() => {}); }); await locked;
  const stuck = await post(m, mounted({ keepMs: 200 })); done(); assert.equal(stuck.status, 503); assert.deepEqual(await post(m), OK); await pause(100); assert.equal((await rows(p.chargeId)).length, 1);
  let committed = false; const late = { begin: async (fn) => { const r = await w.worker.begin(fn); await pause(150); committed = true; return r; } }; await paidLink(); const [m2] = mock.take(); assert.equal((await post(m2, mounted({ worker: late }))).status, 200); assert.equal(committed, true, 'answered after it was committed');
});
T('both stops pressed: heard and written down as before', async () => {
  const s = (await w.adm('/settings')).json.settings.filter((x) => ['money.collect_on', 'money.send_on'].includes(x.key)); assert.deepEqual(s.map((x) => x.value), [false, false]); mock.take(); const p = await paidLink(), [m] = mock.take(); assert.deepEqual(await post(m), OK); assert.equal((await rows(p.chargeId)).length, 1);
});

/* ---------- where it is ---------- */
T('in the app it comes before sessions, cookies and the holds’ clock; there only with a provider, and not at the shops’ address', async () => {
  const partner = { origin: 'https://partner.example.com', host: 'partner.example.com' }, base = { sql: never('the site’s database'), auth: never('signing in'), partnerAuth: never('signing in'), worker: w.worker, partner, siteUrl: 'https://site.example', log, template: '<div id="app">', env: { NODE_ENV: 'production', TRUST_PROXY: '1', PIN_HASH_KEY: 'x', FEE_PAYMENTS: '' } }; let real;
  const calls = []; const spy = new Proxy(w.worker, { get: (t, k) => (k === 'begin' ? (fn) => t.begin((tx) => fn(new Proxy(tx, { apply: (f, self, a) => { calls.push(String(a[0]?.join?.('?') ?? '')); return Reflect.apply(f, self, a); } }))) : Reflect.get(t, k)), apply: (f, self, a) => { calls.push(String(a[0]?.join?.('?') ?? '')); return Reflect.apply(f, self, a); } });
  real = createApp({ ...base, worker: spy, pay }); mock.take(); const p = await paidLink(), [m] = mock.take(), h = new Headers(m.headers); h.set('cookie', 'chounngang.session_token=x'); h.set('origin', 'https://elsewhere.example'); h.set('x-forwarded-for', '203.0.113.9');
  assert.deepEqual(await post({ ...m, headers: h }, real), OK); assert.equal((await rows(p.chargeId)).length, 1); assert.ok(calls.length >= 1 && calls.every((q) => !/expire_due|set_config|auth\./.test(q)), calls.join('\n'));
  const shop = await real.request(`https://partner.example.com${PATH}`, { method: 'POST', body: m.body, headers: m.headers }); assert.equal(shop.status, 404); for (const none of [null, undefined]) assert.equal((await mounted({ pay: none }).request(PATH, { method: 'POST', body: m.body, headers: m.headers })).status, 404);
  const files = (await import('node:fs')).readFileSync(new URL('../pay/webhook.js', import.meta.url), 'utf8'); assert.doesNotMatch(files, /beam/i, 'it does not know who the provider is');
});
T('nothing of a message is in the log or in an answer: no signature, no person, no page to pay on', async () => {
  mock.take(); const p = await paidLink({ method: 'QR_PROMPT_PAY' }), list = mock.take(), out = []; for (const m of list) for (const x of [m, altered(m, { amount: null }), altered(m, {}, 'some.thing'), { ...m, body: Buffer.concat([m.body, Buffer.from('x')]) }]) out.push((await post(x)).text); await pause(60);
  const all = [...said, ...out].join('\n'); assert.match(all, /\[payments\]/); for (const n of [mock.settings.apiKey, mock.settings.webhookKeys[0], ...list.map((m) => m.headers.get('x-beam-signature')), 'MOCK PAYER', 'mock.payer', '0800000000', 'Mock Road', p.url, p.chargeId, p.reference, 'some.thing']) assert.ok(!all.includes(n), n); assert.deepEqual([...new Set(out)].sort(), [NO, OK.text]);
});
