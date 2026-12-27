/* Money that needs somebody is heard of (0128, 0129; pay/runner.js, pay/books.js): each thing the money's history calls risky reaches every admin by email and in the bell, a
   payment that came in and is not dealt with within minutes, its owner when a person has to look at it, and one that the provider turns out not to have. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { render } from '../messages.js';
import { tellAdmins } from '../pay/alerts.js';
import { createBooks } from '../pay/books.js';
import { PayError } from '../pay/errors.js';
import { settle } from '../pay/settle.js';
import { SKIP } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock;
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R);
  await R.past((tx) => tx`update pay.book_runs set created_at = created_at - interval '1 day'`); });   // rounds other files began, some of them hours from now: over before any refund of this file is stopped
after(async () => { if (SKIP) return; await R.close(); });
/* what the tests before left is told of already, and long ago */
const quiet = () => R.past(async (tx) => { await tx`update pay.team_alerts set sent_at = clock_timestamp() - interval '2 hours'`; await tx`update pay.undecided set told_at = coalesce(told_at, created_at), over_at = coalesce(over_at, created_at)`; });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); mock.take(); await quiet(); await fn(); });
const admins = async () => (await w.owner`select u.id, u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.archived_at is null order by u.id`);
const mark = async () => (await w.owner`select clock_timestamp() as t`)[0].t, SITE = { siteUrl: 'https://example.test' };
/** what every admin was sent since: [kind, [what, ...]] of each email. Each is to all of them, and in the bell of all of them */
const told = async (from) => {
  await tellAdmins(w.worker); const all = await admins(), m = await w.owner`select payload, created_at from sys.outbox where event_type = 'email.staff_money_alert' and created_at >= ${from} order by created_at, id`, kinds = [...new Set(m.map((x) => x.payload.kind))], out = [];
  for (const k of kinds) { const mine = m.filter((x) => x.payload.kind === k), first = mine.filter((x) => x.payload.to === all[0].email); assert.deepEqual(mine.map((x) => x.payload.to).sort(), first.flatMap(() => all.map((a) => a.email)).sort(), `${k}: to every admin`);
    const bells = await w.owner`select user_id from core.notifications where event = ${`money_${k}`} and created_at >= ${from}`; assert.equal(bells.length, mine.length, `${k}: and in the bell`); for (const x of first) { const t = render('email.staff_money_alert', x.payload, SITE); assert.doesNotMatch(t.subject + t.text, /undefined|null|\b[a-z]+_[a-z]+\b/); out.push([k, x.payload.items.map((i) => i.what)]); } }
  return out;
};
const altered = (m, over) => mock.sign(m.headers.get('x-beam-event'), JSON.stringify({ ...JSON.parse(m.body), ...over })), same = (over) => ({ ...R.pay, provider: R.pay.provider, mode: R.pay.mode, ...over });
const refuse = (kind, code) => async () => { throw new PayError(kind, code, { command: 'test' }); };
const review = async (b) => { const id = await R.opened(b); b.chargeId = mock.pay(id); const [m] = mock.take(); await R.send(altered(m, { amount: 2900 })); await R.runner.runOnce(); assert.deepEqual(await R.outcome(b), ['review amount_mismatch']); return b; };

/* ---------- each to every admin ---------- */
const NEWS = {
  'payment.review': ['review', 'review', async () => { await review(await R.booking()); }],
  'payment.stuck': ['stuck', 'stuck', async () => { const b = await R.booking(); await R.runnerWith({ pay: same({ createLink: refuse('unknown', 'no_answer') }) }).links.prepare({ customerId: b.who.id, bookingId: b.id }); await R.past((tx) => tx`update pay.fee_links set work_tries = 9, work_at = now() where booking_id = ${b.id}`); await R.runnerWith({ pay: same({ createLink: refuse('unknown', 'no_answer') }) }).runOnce(); }],
  'payment.doubtful': ['unread', 'doubtful', async () => { const b = await R.booking(); await R.opened(b); await R.askNow(b); await R.runnerWith({ pay: same({ chargesOf: async () => ({ charges: [], doubtful: 1 }) }) }).runOnce(); }],
  'payment.link_refused': ['stuck', 'link_refused', async () => { const b = await R.booking(), x = R.runnerWith({ pay: same({ createLink: refuse('refused', 'NO_PERMISSION_ERROR') }) }), { link } = await x.links.prepare({ customerId: b.who.id, bookingId: b.id }); await x.links.make(link); }],
  'payment.message_differs': ['unread', 'message_differs', async () => { const b = await R.booking(), id = await R.opened(b); mock.pay(id); const [m] = mock.take(); await R.send(m); await R.send(altered(m, { amount: 1 })); }],
  'payment.message_unread': ['unread', 'message_unread', async () => { await R.send(mock.sign('something.new', JSON.stringify({ hello: Date.now() }))); }],
};
for (const [action, [kind, what, make]] of Object.entries(NEWS)) T(`${action}: every admin has an email and a line in the bell, once`, async () => {
  const from = await mark(); await make(); assert.equal((await w.owner`select 1 from sys.audit_log where action = ${action} and created_at >= ${from}`).length, 1); assert.deepEqual((await told(from)).filter(([k]) => k === kind), [[kind, [what]]]);
  const two = await mark(); await R.runner.runOnce(); assert.deepEqual((await told(two)).filter(([, all]) => all.includes(what)), []);
});

/* ---------- came in, and not dealt with ---------- */
/** a worker that cannot write a payment down, while `on` */
const failing = () => { const s = { on: true }; const wrap = (sql) => new Proxy(sql, { apply: (f, self, args) => (s.on && args[0]?.raw && /insert into pay\.fee_charges/.test(args[0].join('?')) ? Promise.reject(Object.assign(new Error('no'), { code: '53100' })) : Reflect.apply(f, self, args)), get: (f, k) => (k === 'begin' ? (fn) => f.begin((tx) => fn(wrap(tx))) : f[k]) }); return { s, db: wrap(w.worker) }; };
const older = (secs) => R.past((tx) => tx`update pay.undecided set created_at = created_at - make_interval(secs => ${secs}) where over_at is null`);
for (const way of ['a message', 'asking']) T(`money that came in and cannot be dealt with, known by ${way}: told within five minutes of the first time, once, and still tried`, async () => {
  const b = await R.booking(), id = await R.opened(b), { s, db } = failing(), bad = R.runnerWith({ worker: db }); b.chargeId = mock.pay(id); if (way === 'asking') mock.take(); else await R.hear({ drop: 'payment_link.paid' }); const from = await mark();
  const go = async (x = bad) => { await R.due(); if (way === 'asking') await R.askNow(b); await x.runOnce(); }; await go(); assert.equal((await R.charges(b)).length, 0); assert.deepEqual(await told(from), [], 'the first time may be nothing'); await older(119); assert.deepEqual(await told(from), []);
  await older(2); assert.deepEqual(await told(from), [['money_in', ['undecided']]], 'without waiting for the next try'); const [u] = await w.owner`select * from pay.undecided where about = ${b.chargeId}`; assert.ok(u.toldAt && u.lastError === 'db_53100'); const two = await mark();
  await R.past((tx) => tx`update pay.team_alerts set sent_at = sent_at - interval '1 hour'`); for (let i = 0; i < 12; i++) await go(); await R.past((tx) => tx`update pay.provider_events set attempts = 9 where resource_id = ${b.chargeId}`); await go(); await older(3600); assert.deepEqual(await told(two), [], 'once, and not again at the tenth');
  s.on = false; await go(); assert.deepEqual(await R.outcome(b), ['applied']); await tellAdmins(w.worker); assert.ok((await w.owner`select over_at from pay.undecided where about = ${b.chargeId}`)[0].overAt); assert.deepEqual(await told(two), []);
});
T('dealt with in the second minute: nobody is troubled; and a second one just after the first is told of within two minutes more', async () => {
  const b = await R.booking(), id = await R.opened(b), { s, db } = failing(), bad = R.runnerWith({ worker: db }), from = await mark(); mock.pay(id); await R.hear(); await bad.runOnce(); s.on = false; await R.due(); await bad.runOnce(); await older(600); assert.deepEqual(await told(from), []);
  s.on = true; for (let i = 0; i < 2; i++) { const x = await R.booking(), l = await R.opened(x); mock.pay(l); await R.hear(); await bad.runOnce(); await older(121); if (!i) assert.equal((await told(from)).length, 1); } assert.equal((await told(from)).length, 1); await R.past((tx) => tx`update pay.team_alerts set sent_at = sent_at - interval '2 minutes' where kind = 'money_in'`); assert.equal((await told(from)).length, 2);
});

/* ---------- a person looks at it ---------- */
T('a payment that waits for a person: its owner hears once that it came in and need not be made again, in their language; not why, and nothing promised', async () => {
  /* the booking's number is any ten digits, and the shop's name has some of its own: what is looked for is looked for beside them */
  const says = (text, b) => text.replaceAll(b.ref, '').replaceAll(b.shop.slug, ''), NEVER = /ยอดไม่ตรง|จะยืนยัน|คืนเงิน|29|30|฿|บาท|baht|will be confirmed|refund|amount|undefined/i; for (const ref of ['3729.617.857', '2930.292.930']) assert.doesNotMatch(says(`การจอง ${ref}`, { ref, shop: { slug: 'x' } }), NEVER);
  for (const language of ['th', 'en']) {
    const start = await mark(), b = await review(await R.booking({ who: await w.newUser('look', { language }) })); await R.askNow(b); await R.runner.runOnce(); const m = (await w.mails(b.id)).filter((x) => x.eventType === 'email.booking_fee_checking'); assert.equal(m.length, 1); assert.deepEqual([(await w.owner`select payload->>'to' as to from sys.outbox where event_type = 'email.booking_fee_checking' and created_at >= ${start}`).map((x) => x.to), Object.keys(m[0].payload).sort()], [[b.who.email], ['lang', 'name', 'ref', 'shop', 'to']], 'to them alone'); const out = render(m[0].eventType, m[0].payload, SITE), all = `${out.subject} ${out.text}`;
    assert.match(all, language === 'th' ? /ได้รับเงินแล้ว กำลังตรวจสอบ[\s\S]*ไม่ต้องจ่ายซ้ำ/ : /We received your payment and are checking it[\s\S]*don’t pay again/); assert.ok(all.includes(b.ref)); assert.doesNotMatch(says(all, b), NEVER);
    const bells = (await R.bells(b)).filter((x) => /ได้รับเงินแล้ว กำลังตรวจสอบ|We received your payment and are checking it/.test(x)); assert.equal(bells.length, 1); assert.doesNotMatch(says(bells[0], b), NEVER); assert.match(bells[0], language === 'th' ? /ไม่ต้องจ่ายซ้ำ/ : /don’t need to pay again/);
  }
  const from = await mark(), l = await R.pay.createLink({ reference: '00000000-0000-7000-8000-00000000abcd', key: '00000000-0000-7000-8000-00000000abce', amount: 5000, expiresAt: new Date(Date.now() + 9e5), returnUrl: 'https://site.example/' }); mock.pay(l.linkId); await R.hear(); await R.runner.runOnce();
  assert.equal((await w.owner`select 1 from pay.fee_charges where outcome = 'review' and link_id is null and created_at >= ${from}`).length, 1); assert.equal((await w.owner`select 1 from sys.outbox where event_type = 'email.booking_fee_checking' and created_at >= ${from}`).length, 0, 'nobody knows whose it is');
});

/* ---------- ours, and not theirs ---------- */
const books = async (pay = R.pay, end = true) => { if (end) await strangers(); await R.past(async (tx) => { await tx`update pay.provider_transactions set seen_run_id = null, seen_pass = null`; await tx`update pay.book_runs set status = 'done', finished_at = coalesce(finished_at, clock_timestamp()) where status <> 'done'`; await tx`update pay.book_runs set day = day - 1000 - (select count(*) from pay.book_runs)::int where day > current_date - 900`; });
  const x = createBooks({ worker: w.worker, pay, hour: 0, take: (c) => settle({ worker: w.worker, pay: R.pay, env: R.env }, c) }), now = () => R.one(w.owner`select status, last_error from pay.book_runs where day > current_date - 900`); for (let i = 0; i < 40; i++) { await x.step(); await R.past((tx) => tx`update pay.book_runs set lease_until = null`); const r = await now(); if (r?.status === 'done' || (!end && r?.lastError)) { await x.step(); return r; } } return assert.fail('the round does not end'); };
/** out of sight: other files' payments, once, before one of ours is forgotten */
let apart = false; const strangers = async () => { if (!apart) await R.foreign(); apart = true; };
/** paid two hours ago by our clock */
const before2 = (b) => R.past((tx) => tx`update pay.fee_charges set paid_at = paid_at - interval '2 hours', created_at = created_at - interval '2 hours' where charge_id = ${b.chargeId}`);
const diffs = async (b) => [...await w.owner`select d.kind, d.resolved_at from pay.book_diffs d join pay.fee_charges c on c.id = d.fee_charge_id where c.charge_id = ${b.chargeId}`], only = (all, what) => all.filter(([, x]) => x.includes(what));
T('used for a booking, and the provider has no such payment: asked for by its number first, then every admin hears; the booking stands', async () => {
  await strangers(); const b = await R.paid(); await before2(b); await books(); await quiet(); const from = await mark(); assert.deepEqual(await diffs(b), []);
  const late = same({ transactions: async (o) => { const p = await R.pay.transactions(o), rows = p.rows.filter((x) => x.transactionId !== b.chargeId); return { ...p, rows, total: p.total - (p.rows.length - rows.length) }; } }); await books(late); assert.deepEqual(await diffs(b), [], 'only late to their list'); assert.deepEqual(only(await told(from), 'not_there_used'), []);
  const back = mock.forget(b.chargeId), r = await books(same({ readCharge: refuse('unknown', 'no_answer') }), false); assert.equal(r.status, 'matching', 'no answer: nothing is said yet'); assert.deepEqual(await diffs(b), []); for (const code of ['INVALID_CREDENTIALS_ERROR', 'NO_PERMISSION_ERROR']) { await books(same({ readCharge: refuse('refused', code) }), false); assert.deepEqual(await diffs(b), [], code); }
  await books(); assert.deepEqual((await diffs(b)).map((d) => [d.kind, d.resolvedAt]), [['not_there', null]]); assert.equal(only(await told(from), 'not_there_used').length, 1); assert.equal(await R.state(b), 'confirmed'); await books(); await R.past((tx) => tx`update pay.team_alerts set sent_at = sent_at - interval '1 hour'`); assert.equal(only(await told(from), 'not_there_used').length, 1, 'once'); back(); await books(); assert.ok((await diffs(b))[0].resolvedAt);
});
T('to be given back, and the provider has no such payment: nothing goes out, found by the books or just before it is sent; found again, it goes by itself, once', async () => {
  await strangers(); const b = await R.paid(); await before2(b); const back = mock.forget(b.chargeId); await books(); await R.cancel(b); await R.run(b); await R.run(b); assert.deepEqual([await R.states(b), await R.where(b), R.asked(b).length], [['planned not_received'], ['stuck not_received 3000'], 0]); await R.whole();
  await quiet(); const from = await mark(), x = await R.owed(), again = mock.forget(x.chargeId); await R.run(x); assert.deepEqual([await R.states(x), R.asked(x).length], [['planned not_received'], 0]); assert.equal(only(await told(from), 'not_received').length, 1); await R.run(x); assert.equal(R.asked(x).length, 0);
  back(); again(); await before2(x); await books(); for (const y of [b, x]) { await R.run(y); await R.end(y); await R.run(y); assert.deepEqual(await R.states(y), ['succeeded']); assert.equal(await R.out(y.chargeId), 3000); } await R.whole();
});

T('a round dies just after it said that all is there: the refund that was stopped goes on at the next turn all the same; one stopped since that round waits for another', async () => {
  await strangers(); const x = await R.owed(), back = mock.forget(x.chargeId); await R.run(x); const hold = async () => (await R.sends(x)).at(-1).stopReason; assert.equal(await hold(), 'not_received'); back(); await before2(x);
  const make = (ago) => R.past((tx) => tx`insert into pay.book_runs (provider, mode, day, status, created_at) values ('beam', 'mock', ${`19${70 + ago}-01-01`}, 'matching', clock_timestamp() - make_interval(hours => ${ago})) returning id`), said = async (id) => w.worker`select pay.match_books(${id}, array(select id from pay.fee_charges))`, turn = () => createBooks({ worker: w.worker, pay: R.pay, hour: 25, take: async () => {} }).step();
  await said((await make(1))[0].id); await turn(); assert.equal(await hold(), 'not_received', 'begun before it was stopped'); await said((await make(0))[0].id); assert.equal(await hold(), 'not_received', 'nobody has let it go yet'); await turn(); assert.equal(await hold(), null); await R.run(x); assert.equal(R.asked(x).length, 1);
});
T('a round that could not read all of their list: it says so and no more; what was missing before stays missing, and a round that read it all decides', async () => {
  await strangers(); const [b, x, y] = [await R.paid(), await R.paid(), await R.owed()]; await R.run(y); await R.end(y); await R.run(y); for (const o of [b, x, y]) await before2(o); await R.past((tx) => tx`update pay.fee_refund_sends set finished_at = finished_at - interval '2 hours' where booking_id = ${y.id}`); await books(); await quiet();
  const partly = (n) => same({ transactions: async (o) => { const p = await R.pay.transactions(o); return o.offset ? p : { ...p, rows: p.rows.slice(n), unread: n }; } }), kinds = async () => (await w.owner`select d.kind, count(*)::int as n from pay.book_diffs d left join pay.fee_charges c on c.id = d.fee_charge_id where d.resolved_at is null and (d.kind = 'unread' or c.charge_id = any(${[b, x, y].map((o) => o.chargeId)})) group by 1 order by 1`).map((d) => `${d.kind} ${d.n}`), hold = async () => (await R.sends(x)).at(-1).stopReason;
  const back = mock.forget(b.chargeId), refund = mock.refundsOf(y.chargeId)[0].refundId; const from = await mark(); await books(partly(1)); assert.deepEqual(await kinds(), ['unread 1'], 'nothing is called missing'); assert.deepEqual((await told(from)).filter(([k]) => k === 'books'), [['books', ['unread']]]);
  const lacking = same({ transactions: async (o) => { const p = await R.pay.transactions(o), rows = p.rows.filter((t) => t.transactionId !== refund); return { ...p, rows, total: p.total - (p.rows.length - rows.length) }; }, readRefund: async (id) => { if (id === refund) throw new PayError('refused', 'NOT_FOUND_ERROR', { command: 'readRefund', status: 404 }); return R.pay.readRefund(id); } });   // nor by its number (0156)
  await R.past((tx) => tx`delete from pay.provider_transactions where transaction_id = any(${[b.chargeId, refund]})`);   // never seen there: one that was, and is gone, is a list not read to its end
  await books(lacking); assert.deepEqual(await kinds(), ['not_there 2'], 'the payment and the refund');
  await R.cancel(x); const gone = mock.forget(x.chargeId); await R.run(x); assert.equal(await hold(), 'not_received'); gone(); back(); await books(partly(1)); assert.deepEqual(await kinds(), ['not_there 2', 'unread 1'], 'neither is over'); assert.equal(await hold(), 'not_received', 'nor let go');
  await books(); assert.deepEqual(await kinds(), []); assert.equal(await hold(), null);
});

/* ---------- never less than a baht ---------- */
T('the least booking fee cannot be set under a baht, on the page, several at once or in the table; at a baht the fee is one whatever the rest is', async () => {
  const all = async () => Object.fromEntries((await w.adm('/settings')).json.settings.map((s) => [s.key, s])), KEY = 'booking_fee.min_amount', was = await all(), put = async (value) => w.adm(`/settings/${KEY}`, { method: 'PUT', body: { value, reason: 'ทดสอบค่าจองขั้นต่ำ', rowVersion: (await all())[KEY].rowVersion } });
  for (const v of [0, 1, 50, 99]) { const r = await put(v); assert.deepEqual([r.status, r.json.error, r.json.min], [422, 'out_of_range', 100], r.text); } const many = await w.adm('/settings', { method: 'PUT', body: { reason: 'ทดสอบค่าจองขั้นต่ำ', changes: [{ key: 'booking_fee.rate', value: 0, rowVersion: was['booking_fee.rate'].rowVersion }, { key: KEY, value: 0, rowVersion: was[KEY].rowVersion }] } }); assert.equal(many.json.error, 'out_of_range'); assert.equal((await all())['booking_fee.rate'].value, was['booking_fee.rate'].value, 'all or none');
  for (const v of ['0', '99', '"x"', 'null']) await assert.rejects(w.owner`update sys.settings set value = ${v}::text::jsonb where key = ${KEY}`, /settings_least_fee|settings_/);
  const keep = {}; try { for (const [k, v] of [[KEY, 100], ['booking_fee.rate', 0], ['booking_fee.repeat_discount', 1], ['booking_fee.round_to', 1000]]) keep[k] = await w.set(k, v); assert.equal(Number((await w.row((await R.booking()).ref)).feeAmount), 100); await w.set('booking_fee.rate', 0.12); assert.equal(Number((await w.row((await R.booking()).ref)).feeAmount), 100, 'rounded down to none'); const b = await R.booking(); await R.opened(b); } finally { for (const [k, v] of Object.entries(keep)) await w.set(k, v); }
});
