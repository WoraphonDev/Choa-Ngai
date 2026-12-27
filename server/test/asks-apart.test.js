/* What the provider has to be asked about keeps nobody waiting whose money can be used by what was told, and what the team is told is so (KickRent spec 3.13; 0156;
   pay/runner.js, pay/alerts.js, pay/books.js). With the pretend Beam, slow, silent or saying less than there is. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { render } from '../messages.js';
import { tellAdmins } from '../pay/alerts.js';
import { createBooks } from '../pay/books.js';
import { LIMITS, moneyDb } from '../pay/db.js';
import { PayError } from '../pay/errors.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock; const open = [], with_ = (over) => ({ ...R.pay, provider: R.pay.provider, mode: R.pay.mode, ...over });
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); });
after(async () => { await Promise.all(open.map((d) => d.end())); await R?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); mock.take(); await fn(); });
const pause = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const db = (max) => { const d = moneyDb(process.env.DATABASE_WORKER_URL, { max, limits: LIMITS }); open.push(d); return d; };
/** a server's own work, with a provider that never answers a question */
const silent = async (fn) => { const asked = [], pay = with_(Object.fromEntries(Object.keys(R.pay).filter((k) => k !== 'readWebhook').map((k) => [k, () => { asked.push(k); return pause(8000).then(() => { throw new PayError('retry', 'timeout', { command: k }); }); }])));
  const run = R.runnerWith({ pay, worker: db(6), front: db(3), every: 100 }); run.start(); try { return await fn(run, asked); } finally { await run.stop(); } };
const events = (id) => w.owner`select event, to_ask, processed_at is not null as done, last_error from pay.provider_events where resource_id = ${id} or source_id = ${id}`;

const past = (fn) => R.past(fn);
T('the provider answers nothing: forty who pay at once are all confirmed as fast as ever, and nothing is asked for them', async () => {
  const all = await Promise.all(Array.from({ length: 40 }, () => R.booking())); for (const b of all) b.link = await R.opened(b);
  await silent(async (run, asked) => {
    const took = []; await Promise.all(all.map(async (b, i) => { await pause(i * 25); mock.pay(b.link); for (const m of mock.take({ shuffle: i % 2 === 1 })) await R.send(m); run.nudge(); const from = performance.now(); while (await R.state(b) !== 'confirmed') { if (performance.now() - from > 15_000) break; await pause(20); } took.push(performance.now() - from); }));
    took.sort((x, y) => x - y); for (const b of all) assert.equal(await R.state(b), 'confirmed'); assert.ok(took.at(-1) < 3000, `the slowest took ${Math.round(took.at(-1))} ms`); assert.ok(took[20] < 1000, `half of them ${Math.round(took[20])} ms`); assert.ok(!asked.includes('readCharge'));
  });
  for (const b of all) assert.deepEqual(await R.outcome(b), ['applied']);
});
T('told of the link alone, or with something missing or changed: asked about in a lane of its own, which keeps no other waiting, and dealt with once there is an answer', async () => {
  const [a, b, c, x] = await Promise.all(Array.from({ length: 4 }, () => R.booking())); for (const y of [a, b, c, x]) y.link = await R.opened(y);
  mock.pay(a.link); for (const m of mock.take({ drop: 'charge.succeeded' })) await R.send(m);
  mock.pay(b.link); { const [m] = mock.take(), body = JSON.parse(m.body); await R.send(m); await R.send(mock.sign('charge.succeeded', JSON.stringify({ ...body, amount: body.amount + 100 }))); }   // the same again, saying something else
  mock.pay(c.link); { const [m] = mock.take(), body = JSON.parse(m.body); await R.send(mock.sign('charge.succeeded', JSON.stringify({ ...body, referenceId: '01900000-0000-7000-8000-000000000009' }))); }   // no link of ours fits it
  await silent(async (run, asked) => { await pause(600); assert.ok(asked.length > 0); for (const y of [a, b, c]) assert.equal(await R.state(y), 'awaiting_payment'); mock.pay(x.link); await R.hear(); run.nudge(); const from = performance.now(); while (await R.state(x) !== 'confirmed' && performance.now() - from < 5000) await pause(20); assert.ok(performance.now() - from < 1500, 'another is not kept waiting'); });
  const rows = (await Promise.all([a, b, c].map((y) => events(y.link)))).flat().filter((e) => e.event !== 'transaction.created'); assert.ok(rows.some((e) => e.toAsk && !e.done)); await R.due(); await R.runner.runOnce(); assert.deepEqual([await R.outcome(a), await R.outcome(b)], [['applied'], ['applied']]); assert.equal((await R.charges(b))[0].amount, 3000, 'as the provider has it');
});
T('a link paid whose payment is dealt with already is not asked about', async () => {
  const b = await R.booking(), id = await R.opened(b); mock.pay(id); const all = mock.take(); await R.send(all[0]); await R.runner.runOnce(); assert.equal(await R.state(b), 'confirmed'); await w.owner`update pay.fee_links set ask_at = null where provider_link_id = ${id}`; mock.requests.length = 0; for (const m of all.slice(1)) await R.send(m); await R.runner.runOnce();
  assert.deepEqual(mock.requests.filter((r) => `${r.path}${r.search}`.includes(id)), []); assert.ok((await events(id)).every((e) => e.done && !e.toAsk), 'nor put with those that wait for an answer');
});
T('a refund that came again saying something else is asked about, in that lane, before it is believed', async () => {
  const b = await R.owed(); await R.run(b); await R.end(b); const [m] = mock.take(), body = JSON.parse(m.body); await R.send(m); await R.send(mock.sign(m.headers.get('x-beam-event'), JSON.stringify({ ...body, amount: 1 }))); await silent(async () => { await pause(500); }); assert.deepEqual(await R.states(b), ['sent']); await R.due(); await R.runner.runOnce(); assert.deepEqual(await R.states(b), ['succeeded']);
});

T('a refund we had given up on, whose place the team has taken to transfer it: told in a way that must be asked about, it is asked, and the transfer is over', async () => {
  const b = await R.owed(); mock.trouble('after', { on: 'refunds' }); await R.run(b); await R.hoursLater(b, 13); await R.run(b); await R.run(b); const [s] = await R.sends(b); assert.equal(s.status, 'unknown');
  await past(async (tx) => { await tx`update pay.fee_refund_sends set status = 'failed', fail_reason = 'told', finished_at = now() where id = ${s.id}`; await tx`insert into pay.fee_refund_sends (provider, mode, fee_charge_id, booking_id, fee_refund_id, retry_of, reason, amount, status, stop_reason, manual_at) values (${s.provider}, ${s.mode}, ${s.feeChargeId}, ${s.bookingId}, ${s.feeRefundId}, ${s.id}, ${s.reason}, ${s.amount}, 'manual', 'over_days', now())`; });
  await R.end(b); const [m] = mock.take(), body = JSON.parse(m.body); await R.send(mock.sign('refund.succeeded', JSON.stringify({ ...body, refundReason: '' }))); await silent(async (run, asked) => { await pause(500); assert.ok(asked.includes('readRefund')); }); assert.deepEqual((await R.sends(b)).map((x) => x.status), ['failed', 'manual']); await R.due(); await R.runner.runOnce(); assert.deepEqual((await R.sends(b)).map((x) => x.status), ['succeeded', 'cancelled']); assert.equal(await R.out(b.chargeId), 3000);
});

/* ---------- silence ---------- */
const beats = (min) => past((tx) => tx`update pay.runner_beats set beat_at = clock_timestamp() - make_interval(mins => ${min}) where mode = 'mock'`), watch = (seen, up = '-infinity') => past((tx) => tx`update pay.runner_watch set seen_at = clock_timestamp() - make_interval(mins => ${seen}), up_since = ${up}::timestamptz, down_from = null where mode = 'mock'`);
const quiet = () => past((tx) => tx`update pay.team_alerts set sent_at = clock_timestamp() - interval '2 hours'`), alerts = async (from) => (await w.owner`select what, times from pay.team_alerts where created_at >= ${from} and (what like 'runner%' or kind = 'back') order by created_at, id`).map((x) => (x.what === 'back' ? `back ${x.times}` : x.what)), look = () => tellAdmins(w.worker, R.pay);
const start = async () => { await R.runner.runOnce(); await look(); await quiet(); return (await w.owner`select clock_timestamp() as t`)[0].t; };
T('switched off for a while and on again: nobody is told that work is stuck; for over fifteen minutes, they hear once for how long, when it works again', async () => {
  for (const [off, said] of [[5, []], [14, []], [40, ['back 40']]]) {
    const from = await start(); await beats(off); await watch(off); await look(); await look(); assert.deepEqual(await alerts(from), [], `${off}: on again, and nothing done yet`); await R.runner.runOnce(); for (let i = 0; i < 3; i++) await look(); assert.deepEqual(await alerts(from), said, `${off} minutes`);
  }
  const m = await w.owner`select payload from sys.outbox where event_type = 'email.staff_money_alert' and payload->>'kind' = 'back' order by id desc limit 1`; for (const lang of ['th', 'en']) { const t = render('email.staff_money_alert', { ...m[0].payload, lang }, { siteUrl: 'https://example.test' }); assert.match(t.text, /40/); assert.doesNotMatch(t.subject + t.text, /undefined|null|\b[a-z]+_[a-z]+\b/); }
});
T('on again, and one kind of work stays silent: told of when its time is over from then; and with the system on all along, as soon as ever', async () => {
  let from = await start(); await beats(40); await watch(40); await look(); await past((tx) => tx`update pay.runner_watch set up_since = up_since - interval '119 seconds' where mode = 'mock'`); await look(); assert.deepEqual(await alerts(from), []); await past((tx) => tx`update pay.runner_watch set up_since = up_since - interval '2 seconds' where mode = 'mock'`); await look(); assert.deepEqual((await alerts(from)).sort(), ['runner_stop', 'runner_told']);
  from = await start(); await past((tx) => tx`update pay.runner_beats set beat_at = clock_timestamp() - interval '121 seconds' where mode = 'mock' and lane = 'told'`); await watch(0, '2020-01-01'); await look(); assert.deepEqual(await alerts(from), ['runner_told']); await R.runner.runOnce();
});

/* ---------- the books ---------- */
let ago = 0; const long = () => `19${30 + Math.floor(++ago / 28)}-02-${String(1 + (ago % 28)).padStart(2, '0')}`;   // a day of long ago, of no other round
const round = async (pay = R.pay) => { await past((tx) => tx`update pay.book_runs set day = ${long()}, status = 'done', finished_at = coalesce(finished_at, clock_timestamp()) where day = pay.today() and mode = 'mock'`); const books = createBooks({ worker: w.worker, pay, take: async () => 'decided', hour: 0 }); for (let i = 0; i < 12; i++) { await books.step(); await past((tx) => tx`update pay.book_runs set lease_until = null where mode = 'mock'`); } return R.one(w.owner`select status, unread, pass from pay.book_runs where mode = 'mock' order by created_at desc limit 1`); };
const old = () => past(async (tx) => { await tx`update pay.fee_charges set paid_at = paid_at - interval '3 hours', created_at = created_at - interval '3 hours' where mode = 'mock'`; await tx`update pay.fee_refund_sends set finished_at = finished_at - interval '3 hours' where mode = 'mock' and finished_at is not null`; });
const missing = async (from) => [...await w.owner`select about, type from pay.book_diffs where kind = 'not_there' and mode = 'mock' and created_at >= ${from}`], now = async () => (await w.owner`select clock_timestamp() as t`)[0].t;
T('a list that is shorter than it was, whatever it says it has: read again, and then a round that could not be read to the end, which says nothing of what is not there', async () => {
  await R.foreign(); await past((tx) => tx`delete from pay.provider_transactions where mode = 'mock'`); const b = await R.owed(); await R.run(b); await R.end(b); await R.run(b); await old(); const whole = await round(); assert.deepEqual([whole.status, whole.unread], ['done', 0]); const from = await now();
  const none = await round(with_({ transactions: async () => ({ rows: [], total: 0, unread: 0 }) })); assert.equal(none.status, 'done'); assert.ok(none.unread >= 2, `${none.unread}`); assert.ok(none.pass > 1, 'read more than once'); assert.deepEqual(await missing(from), []);
  const less = await round(with_({ transactions: async (o) => { const p = await R.pay.transactions(o); return { ...p, rows: p.rows.filter((r) => r.type !== 'REFUND'), total: p.total - p.rows.filter((r) => r.type === 'REFUND').length }; } })); assert.ok(less.unread >= 1); assert.deepEqual(await missing(from), []);
  let first = true; const once = await round(with_({ transactions: async (o) => { if (first) { first = false; return { rows: [], total: 0, unread: 0 }; } return R.pay.transactions(o); } })); assert.deepEqual([once.status, once.unread], ['done', 0], 'whole the second time');
});
T('the oldest of their list is not shown any more, or one of it has another time or amount than before: a round is whole all the same, that one and the next, and says what does not match', async () => {
  await R.foreign(); await past((tx) => tx`delete from pay.provider_transactions where mode = 'mock'`); const all = [await R.paid(), await R.paid(), await R.paid()], ids = all.map((b) => b.chargeId); await old(); await past(async (tx) => { for (const [i, id] of ids.entries()) await tx`update pay.fee_charges set paid_at = paid_at - make_interval(hours => ${10 - i}) where charge_id = ${id}`; });
  /* their list, with times of its own: the first of ours is the oldest of it */
  const listed = (over) => with_({ transactions: async (o) => { const p = await R.pay.transactions(o), rows = p.rows.map((r) => { const i = ids.indexOf(r.transactionId); return { ...r, at: i < 0 ? r.at : new Date(Date.UTC(2020, 0, 1 + i)) }; }).flatMap(over); return { rows, total: p.total - (p.rows.length - rows.length), unread: 0 }; } });
  const whole = async (over, what) => { const r = await round(listed(over)); assert.deepEqual([r.status, r.unread, r.pass], ['done', 0, 1], what); }, wrong = async (id) => (await w.owner`select kind from pay.book_diffs where about = ${id} and resolved_at is null`).map((x) => x.kind);
  await whole((r) => [r], 'all of it'); const later = (r) => [r.transactionId === ids[1] ? { ...r, at: new Date(+r.at + 36e5) } : r]; await whole(later, 'one from among them has another time'); await whole(later, 'and the next round'); const gone = (r) => (r.transactionId === ids[0] ? [] : [r]); await past((tx) => tx`update pay.fee_charges set amount = 9900 where charge_id = ${ids[2]}`); try { await whole(gone, 'the oldest is gone'); assert.deepEqual(await wrong(ids[2]), ['amount'], 'and what does not match is said'); await whole(gone, 'and the next round'); assert.deepEqual(await wrong(ids[0]), [], 'found by its number'); } finally { await past((tx) => tx`update pay.fee_charges set amount = 3000 where charge_id = ${ids[2]}`); }
  const moved = (r) => (r.transactionId === ids[0] ? [] : r.transactionId === ids[1] ? [{ ...r, at: new Date(+r.at + 36e5) }] : [r]); await whole(moved, 'another time'); await whole(moved, 'and the next round'); await whole((r) => moved(r).map((x) => (x.transactionId === ids[1] ? { ...x, fee: x.fee + 1, gross: x.gross } : x)), 'another fee');
  const middle = await round(listed((r) => (r.transactionId === ids[1] || r.transactionId === ids[0] ? [] : [r]))), kept = await round(listed(moved)); assert.equal(middle.unread, 0, 'now the oldest'); assert.equal(kept.unread, 0); const newest = await round(listed((r) => (r.transactionId === ids[2] ? [] : moved(r)))); assert.ok(newest.unread >= 1, 'one that is missing from among them is still missed');
});
T('a refund that is not in their list is asked for by its number before anybody is told: there, nothing is said; not there, it is; no answer, the round waits', async () => {
  await R.foreign(); await past((tx) => tx`delete from pay.provider_transactions where mode = 'mock'`); const b = await R.owed(); await R.run(b); await R.end(b); await R.run(b); await old(); const [s] = await R.sends(b), without = { transactions: async (o) => { const p = await R.pay.transactions(o); return { ...p, rows: p.rows.filter((r) => r.type !== 'REFUND'), total: p.total - p.rows.filter((r) => r.type === 'REFUND').length }; } };
  let from = await now(); assert.equal((await round(with_(without))).status, 'done'); assert.deepEqual((await missing(from)).filter((x) => x.about === s.providerRefundId), []);
  from = await now(); assert.equal((await round(with_({ ...without, readRefund: async () => { throw new PayError('retry', 'timeout', { command: 'readRefund' }); } }))).status, 'matching'); assert.deepEqual(await missing(from), []);
  from = await now(); assert.equal((await round(with_({ ...without, readRefund: async () => { throw new PayError('refused', 'NOT_FOUND_ERROR', { command: 'readRefund', status: 404 }); } }))).status, 'done'); assert.deepEqual((await missing(from)).filter((x) => x.about === s.providerRefundId).map((x) => x.type), ['REFUND']); await round();
});

/* ---------- the first part only pretended ---------- */
T('a fee that was pretended, and more of it paid by card: what the page says goes back is what goes back', async () => {
  const at = (n) => ({ from: day(30), to: day(30 + n), pick: '10:00', drop: '10:00' }), who = await R.person(), shop = await R.shopAt(1), h = await w.hold(shop, who, at(3)); assert.equal((await w.pay(h.refNo, who)).status, 200); const b = { kind: 'booking', shop, who, ref: h.refNo, id: h.id };
  const look = async (n) => (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(n))}`, who)).json, change = async (n) => { const { totalAmount, due, freeEnds, refund, keep } = await look(n); return R.post(`/bookings/${b.ref}/change-dates`, who, { ...at(n), expected: { totalAmount, due, freeEnds, refund, keep } }); };
  const r = await change(5); assert.equal(r.status, 202, r.text); const d = { ...b, change: r.json.booking.dateChange.id }, card = mock.pay(await R.opened(d)); await R.WAYS.message(d); assert.equal(await R.state(d), 'paid');
  assert.equal((await look(4)).refund, 3000); assert.equal((await change(4)).status, 200); assert.equal((await look(3)).refund, 3000); const last = await change(3); assert.equal(last.status, 200, last.text); for (let i = 0; i < 5; i++) { await R.run(b); await R.end({ chargeId: card }); mock.take(); } await R.run(b); assert.equal(await R.out(card), 6000); assert.equal((await look(2)).refund, 0, 'the rest was never real money');
  await R.cancel(b); await R.run(b); assert.equal(await R.out(card), 6000);
});
