/* A bank account opened to transfer a refund to (KickRent spec 3.15; 0157; server/admin/transfers.js): whoever opened it says what came of it, and until then nothing else ends
   that refund; money that has left the bank can always be written down, whatever has changed since; and all of it follows the booking to another shop. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Hono } from 'hono';
import { mountTransfers } from '../admin/transfers.js';
import { createStorage } from '../lib/storage.js';
import { render } from '../messages.js';
import { handWork } from '../pay/hand.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let people = 0, R, w, mock, db, dir, a, b2, c3, sup;
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
before(async () => {
  if (SKIP) return;
  dir = mkdtempSync(join(tmpdir(), 'slips-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R); db = (await import('../db.js')).connect(process.env.DATABASE_ADMIN_URL, { max: 4 }); await noOwner();
  const team = async (role) => { const u = await w.newUser('one', { name: `คนที่ ${++people}` }); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, ${role})`; if (role === 'admin') await w.adminFor(u.id, 30); return u; };
  a = await team('admin'); b2 = await team('admin'); c3 = await team('admin'); sup = await team('support');
  /* what other files left waiting is not this one's */
  await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = 'infinity' where status = 'manual'`);
});
after(async () => { if (SKIP) return; await noOwner();
  /* what is left waiting here would fill the back office's list, which other files read: over, as if transferred */
  await R.past((tx) => tx`update pay.fee_refund_sends set status = 'transferred', finished_at = clock_timestamp() where status = 'manual' and manual_at <> 'infinity'`);
  await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id, c3.id, sup.id])}`; await db.end(); await R.close(); rmSync(dir, { recursive: true, force: true }); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await noOwner(); await fn(); });
const noOwner = () => R.past((tx) => tx`delete from core.platform_owner`);
const at = (days, from = 30) => ({ from: day(from), to: day(from + days), pick: '10:00', drop: '10:00' });

/* ---------- on the way there ---------- */
/** paid 120 this many days ago, and confirmed */
const paid = async (ago = 61, how = {}, over = {}) => { const b = await R.paid(how, { extra: at(4), ...over }); if (ago) await R.paidDaysAgo(b, ago); return b; };
/** and cancelled in time: waiting for an account · tell: the emails too */
const owed = async (...x) => { const b = await paid(...x); await R.cancel(b); await R.run(b); return b; };
const send = async (b) => (await R.sends(b)).at(-1), state = async (b) => (await R.one(w.owner`select pay.hand_state(${(await send(b)).id}) as s`)).s;
const KBANK = { kind: 'thai', name: 'สมชาย ใจดีมาก', bank: 'kbank', number: '731-4-82657-8', accept: true };
const give = (b, x = KBANK, who = b.who, on) => R.post(`/bookings/${b.ref}/payout-account`, who, x, on);
const given = async (b, x) => { const r = await give(b, x); assert.equal(r.status, 200, r.text); return r.json.payout; };
const account = (b) => R.one(w.owner`select a.* from pay.payout_accounts a where a.booking_id = pay.payout_home(${b.id}) order by a.created_at desc limit 1`);
const older = (b, hours = 25) => R.past((tx) => tx`update pay.payout_accounts set created_at = created_at - make_interval(secs => ${hours * 3600}) where booking_id = pay.payout_home(${b.id})`);
const why = { reason: 'ตรวจชื่อและบัญชีแล้ว' }, adm = (path, body, who = a) => w.adm(path, { method: 'POST', token: who.token, body: { ...why, ...body } }), code = (r, c) => assert.equal(r.json?.error, c, r.text);
const item = async (b) => { const s = await send(b); return { id: s.id, amount: Number(s.amount), account: (await account(b))?.id }; };
const yes = async (b, who = a, x) => adm('/approvals', { items: [x ?? await item(b)] }, who);
const ready = async (b, x) => { await given(b, x); await older(b); for (const u of [a, b2]) { const r = await yes(b, u); assert.equal(r.status, 200, r.text); } assert.equal(await state(b), 'transfer'); return b; };
let refs = 0; const newRef = () => `T${Date.now()}${++refs}`;
const done = (b, over = {}, who = a, file = undefined) => sure((more) => done1(b, { ...over, ...more }, who, file));
const done1 = async (b, over = {}, who = a, file = undefined) => {
  if (file === undefined) file = await R.newSlip();
  const i = await item(b), f = new FormData(), { amount = i.amount, ...more } = over; f.set('data', JSON.stringify({ items: [{ send: i.id, amount }], total: amount, account: i.account, bankRef: newRef(), at: new Date().toISOString(), ...why, ...more })); if (file) f.set('file', new File([file], 'slip.png', { type: 'image/png' }));
  const res = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${who.token}` }, body: f }), text = await res.text(); return { status: res.status, text, json: JSON.parse(text) };
};
const list = async (q = '', who = a) => (await w.adm(`/money/transfers${q}`, { token: who.token })).json.items, inList = async (b, q) => (await list(q)).find((x) => x.ref === b.ref);
const work = () => handWork(w.worker), mails = async (b, kind) => (await w.mails(b.id)).filter((m) => m.eventType === `email.booking_payout_${kind}`), mine = async (b) => (await R.get(`/bookings/${b.ref}`, b.who)).json.booking;
const text = (m, lang = 'th') => render(m.eventType, { ...m.payload, lang }, SITE).text;

const opened = async (b, who = a, x = {}, id = null) => { const path = `/money/payout-accounts/${id ?? (await account(b)).id}/open`; return R.answering(() => adm(path, x, who)); }, open = async (...x) => { const r = await opened(...x); assert.equal(r.status, 200, r.text); return r; };
/** as pressed once, and the same after confirming whom it is for, if it is for somebody else (0162) */
const notSent1 = async (b, who = b2, id = null, more = {}) => adm(`/money/payout-accounts/${id ?? (await account(b)).id}/not-sent`, { reason: 'ธนาคารปิดปรับปรุง ยังไม่ได้โอน', ...more }, who), failed1 = async (b, i = null, who = a, more = {}) => { const x = i ?? await item(b); return adm(`/money/transfers/${x.id}/failed`, { account: x.account, ...more }, who); };
const sure = async (go) => { const r = await go({}); return r.json?.error === 'answer_for' ? go({ forOthers: r.json.opened }) : r; };
const notSent = (b, who, id) => sure((more) => notSent1(b, who, id, more)), failed = (b, i, who) => sure((more) => failed1(b, i, who, more));
const back = (b, m) => R.past(async (tx) => { await tx`update pay.hand_openings set created_at = created_at - make_interval(mins => ${m}) where account_id in (select id from pay.payout_accounts where booking_id = pay.payout_home(${b.id}))`; await tx`update pay.payout_accounts set opened_at = opened_at - make_interval(mins => ${m}) where booking_id = pay.payout_home(${b.id})`; await tx`update pay.hand_approvals set created_at = created_at - make_interval(mins => ${m + 1}) where send_id in (select id from pay.fee_refund_sends where booking_id = ${b.id})`; });
const ago = (m) => new Date(Date.now() - m * 60_000).toISOString(), told = async (what, b) => (await w.owner`select payload from sys.outbox where event_type = 'email.staff_hand_transfer' and payload ->> 'what' = ${what} and payload ->> 'ref' = ${b.ref} order by id`).map((x) => x.payload);
const admins = async () => (await w.owner`select u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.archived_at is null`).map((x) => x.email).sort(), twice = async (b) => (await w.adm('/money/transfers', { token: a.token })).json.twice.filter((x) => x.ref === b.ref);
/** what left the bank by the slips, against what is written down of it */
/** the openings of this booking, those with no word first */
const opens = async (b, who = a) => (await w.adm('/money/transfers?opened=1', { token: who.token })).json.items.filter((x) => x.ref === b.ref), unanswered = async () => (await w.adm('/money/transfers', { token: a.token })).json.unanswered;
const written = async (b) => Number((await R.one(w.owner`select coalesce(sum(t.amount), 0) as n from pay.hand_transfers t join pay.payout_accounts x on x.id = t.account_id where x.booking_id = pay.payout_home(${b.id}) and t.status = 'done'`)).n);
/** written down once what has changed was seen */
const doneAll = async (b, over = {}, who = a) => { const r = await done(b, over, who); if (r.json?.error !== 'confirm_needed') return { ...r, why: [] }; const x = await done(b, { ...over, confirmed: r.json.why }, who); return { ...x, why: r.json.why }; };
/** at Beam: refused three times, confirmed, and moved to those the team transfers; and then Beam says that the first one went through after all */
const moved = async () => { const b = await R.paid({ refundEnds: 'fails' }, { extra: at(4) }); await R.cancel(b); for (let i = 0; i < 6; i++) { await R.run(b); await R.hear(); } const s = await send(b); assert.equal((await adm(`/money/sends/${s.id}/cannot`)).status, 200); assert.equal((await adm(`/money/sends/${s.id}/manual`)).status, 200); return b; };
const saysNow = async (b) => { const first = (await R.sends(b))[0], r = mock.refundsOf(b.chargeId).find((x) => x.refundId === first.providerRefundId); await R.send(mock.sign('refund.succeeded', JSON.stringify({ ...r, status: 'SUCCEEDED', failureCode: '' }))); await w.owner`update pay.provider_events set next_attempt_at = clock_timestamp() where processed_at is null and isfinite(next_attempt_at)`; await R.runner.runOnce(); };
const dispute = async (b) => { const c = await R.one(w.owner`select id from pay.fee_charges where charge_id = ${b.chargeId}`); await w.worker`select pay.note_dispute(${c.id}, ${`${b.chargeId}|2026-01-01T00:00:00.000Z|12000`})`; };
const clearWays = () => R.past((tx) => tx`update core.platform_staff set ways_cleared_at = clock_timestamp(), sign_in_ready_at = coalesce(sign_in_ready_at, now() - interval '30 days') where user_id = ${a.id}`);

/* ---------- what came of it ---------- */
T('opened: the list says by whom and when; another who opens it is told so, and may after confirming, which every admin hears; the same one opens it again at once', async () => {
  const b = await owed(); await ready(b); assert.equal((await inList(b)).account.opened, null); await open(b); const x = (await inList(b)).account.opened, y = (await inList(b, '')) && (await list('', b2)).find((z) => z.ref === b.ref).account.opened; assert.deepEqual([x.mine, y.mine, !!x.by, !!x.at], [true, false, true, true]); await open(b);
  const r = await opened(b, b2); assert.deepEqual([r.status, r.json.error, r.json.by, new Date(r.json.at) - new Date(x.at)], [409, 'being_transferred', x.by, 0]); assert.doesNotMatch(r.text, /6578/); assert.deepEqual(await told('opened_again', b), []); await open(b, b2, { again: true }); const m = await told('opened_again', b); assert.deepEqual(m.map((z) => z.to).sort(), await admins()); for (const lang of ['th', 'en']) assert.doesNotMatch(render('email.staff_hand_transfer', { ...m[0], lang }, SITE).text, /undefined|null|6578/);
  const z = (await inList(b)).account.opened; assert.deepEqual([z.mine, z.others.length, !!z.others[0].by, !!z.others[0].at], [true, 1, true, true]); assert.equal((await done(b)).status, 200); assert.deepEqual((await opens(b)).map((o) => o.outcome).sort(), [null, 'sent'], 'for herself alone'); assert.equal((await notSent(b)).status, 200);
});
T('A-0880: two open it at the same moment: one of them, over and over; and it is transferred once, or both transfers are written down', async () => {
  for (let i = 0; i < 8; i++) { const b = await owed(); await ready(b); const rs = await Promise.all([opened(b), opened(b, b2)]); assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]); assert.equal(rs.find((r) => r.status === 409).json.error, 'being_transferred'); }
  const b = await owed(); await ready(b); await open(b); await open(b, b2, { again: true }); const [x, y] = await Promise.all([doneAll(b), doneAll(b, {}, b2)]); for (const r of [x, y]) assert.equal(r.status, 200, r.text); assert.deepEqual([x.why, y.why].map((z) => z.join()).sort(), ['', 'transferred']); assert.equal(await written(b), 24000); const [t] = await twice(b); assert.equal(Number(t.amount), 12000); await work(); await work(); assert.equal((await mails(b, 'done')).length, 1); assert.equal((await mine(b)).payout.done.length, 1); await R.whole();
});
T('not transferred after all: any admin says so and why; the traveller may change it at once, and it goes on', async () => {
  const b = await owed(); await ready(b); code(await notSent(b), 'not_waiting'); await open(b); code(await give(b), 'account_in_use'); code(await notSent(b, sup), 'admin_only'); const r = await notSent(b); assert.equal(r.status, 200, r.text); assert.equal((await inList(b)).account.opened, null); assert.equal((await R.one(w.owner`select reason from sys.audit_log where action = 'payment.payout_not_sent' and entity_id = ${(await account(b)).id}`)).reason, 'ธนาคารปิดปรับปรุง ยังไม่ได้โอน');
  await open(b, b2); assert.equal((await done(b)).status, 200); const c = await owed(); await ready(c); await open(c); await notSent(c); await given(c, { ...KBANK, number: '5555555555' }); assert.equal(await state(c), 'wait'); const d = await owed(); await ready(d); await open(d); await notSent(d); assert.equal((await failed(d)).json.state, 'account');
});
T('an hour with no word of it: every admin is asked, once, however many copies; not once it is said', async () => {
  const b = await owed(), c = await owed(); for (const x of [b, c]) { await ready(x); await open(x); } await work(); assert.deepEqual(await told('no_answer', b), []); await notSent(c); for (const x of [b, c]) await back(x, 61); await Promise.all([work(), work(), work()]); await work(); const m = await told('no_answer', b); assert.deepEqual(m.map((x) => x.to).sort(), await admins()); assert.deepEqual(await told('no_answer', c), []);
  for (const lang of ['th', 'en']) { const t = render('email.staff_hand_transfer', { ...m[0], lang }, SITE).text; assert.match(t, /฿120/); assert.doesNotMatch(t, /undefined|null|6578/); } assert.ok((await inList(b)).account.opened);
});
T('changed by the traveller with no word of the one before: the new number is not opened until it is said, and the list says which', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); await back(b, 61); await given(b, { ...KBANK, number: '5555555555' }); await older(b); for (const u of [a, b2]) await yes(b, u); assert.equal(await state(b), 'transfer'); for (const x of [{}, { again: true }]) { const r = await opened(b, b2, x); assert.deepEqual([r.status, r.json.error, r.json.account], [409, 'answer_first', i.account]); }
  const x = await inList(b); assert.deepEqual([x.before.id, x.before.last4, x.before.opened.mine, x.account.opened], [i.account, '6578', true, null]); assert.equal((await notSent(b, b2, i.account)).status, 200); assert.equal((await inList(b)).before, null); await open(b, b2); assert.equal((await done(b)).status, 200); assert.equal((await mine(b)).payout.done[0].last4, '5555');
});
T('nothing else ends a refund with no word of it: not called off, nor sent another way', async () => {
  const b = await owed(); await ready(b); await open(b); await dispute(b); const s = await send(b), k = await R.one(w.owner`select 1 as x`); assert.ok(k); await assert.rejects(w.owner`update pay.fee_refund_sends set status = 'cancelled' where id = ${s.id}`, /answer_first/); assert.equal((await inList(b)).state, 'held'); assert.equal((await notSent(b)).status, 200); await w.owner.begin(async (tx) => { await tx`update pay.fee_refund_sends set status = 'cancelled' where id = ${s.id}`; throw new Error('back'); }).catch((e) => assert.equal(e.message, 'back'));
});

T('did not go through, says one, when another had transferred it and written it down: that transfer stays, whether the first has it open or not', async () => {
  for (const alsoOpen of [true, false]) { const b = await owed(); await ready(b); const i = await item(b); await open(b); if (alsoOpen) await open(b, b2, { again: true }); assert.equal((await done(b)).status, 200); const r = await failed(b, i, b2); if (alsoOpen) assert.deepEqual([r.status, r.json.state], [200, 'done'], r.text); else code(r, 'not_waiting');
    assert.equal((await send(b)).status, 'transferred'); assert.equal((await account(b)).replacedAt, null); assert.equal(Number((await R.one(w.owner`select count(*) as n from pay.hand_transfers where send_id = ${i.id} and status = 'done' and bounced_at is null`)).n), 1); await work(); assert.equal((await mails(b, 'failed')).length, 0); code(await failed(b, i, b2), 'not_waiting'); await R.whole(); }
});
T('the money of one transfer comes back: that one is named, and it alone; transferred twice, the other is then the refund, and nothing is owed again', async () => {
  const b = await owed(); await ready(b); const i = await item(b), back1 = (transfer, who = a) => adm(`/money/transfers/${i.id}/failed`, { account: i.account, transfer }, who); await open(b); await open(b, b2, { again: true }); const x = await done(b), y = await doneAll(b, {}, b2); assert.equal(y.status, 200, y.text); assert.equal((await twice(b)).length, 1); code(await back1(i.id), 'items_changed');
  const r = await back1(x.json.transfer); assert.deepEqual([r.status, r.json.state], [200, 'done'], r.text); assert.deepEqual([await twice(b), (await account(b)).replacedAt], [[], null]); assert.equal((await inList(b, '?done=1')).transfer.id, y.json.transfer); code(await back1(x.json.transfer), 'items_changed'); assert.equal((await back1(y.json.transfer)).json.state, 'account'); await R.whole();
  const c = await owed(); await ready(c); await open(c); await open(c, b2, { again: true }); const j = await item(c); await done(c); const extra = await doneAll(c, {}, b2); const z = await adm(`/money/transfers/${j.id}/failed`, { account: j.account, transfer: extra.json.transfer }); assert.deepEqual([z.status, z.json.state], [200, 'done'], z.text); assert.deepEqual([await twice(c), (await account(c)).replacedAt], [[], null]);
});
T('transferred twice, Beam says that it went back as well, and then one of the two comes back: they still have it twice, with the number of Beam’s refund', async () => {
  const b = await moved(); await ready(b); const i = await item(b); await open(b); await open(b, b2, { again: true }); const x = await done(b), y = await doneAll(b, {}, b2); assert.equal(y.status, 200, y.text); await saysNow(b); assert.equal((await twice(b)).length, 2); const r = await adm(`/money/transfers/${i.id}/failed`, { account: i.account, transfer: x.json.transfer }); assert.deepEqual([r.status, r.json.state], [200, 'done'], r.text);
  const all = await twice(b), first = (await R.sends(b))[0]; assert.deepEqual(all.map((t) => [t.transfer, t.refund, Number(t.amount)]), [[y.json.transfer, first.providerRefundId, 12000]]); assert.equal((await adm(`/money/transfers/twice/${y.json.transfer}/done`, { amount: 12000 })).status, 200); assert.deepEqual(await twice(b), []); await R.whole();
});
T('transferred twice, the one beyond what was owed seen to by a person, and then the other comes back: they may have nothing left, so another account is asked for and approved anew', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); await open(b, b2, { again: true }); const x = await done(b), y = await doneAll(b, {}, b2); assert.equal(y.status, 200, y.text); assert.equal((await adm(`/money/transfers/twice/${y.json.transfer}/done`, { amount: 12000 })).status, 200); const r = await adm(`/money/transfers/${i.id}/failed`, { account: i.account, transfer: x.json.transfer }); assert.deepEqual([r.status, r.json.state], [200, 'account'], r.text);
  assert.deepEqual([(await send(b)).status, (await account(b)).replacedWhy, await twice(b)], ['manual', 'failed', []]); assert.equal((await R.one(w.owner`select extra from pay.hand_transfers where id = ${y.json.transfer}`)).extra, true); await work(); assert.equal((await mails(b, 'failed')).length, 1); await ready(b, { ...KBANK, number: '5555555555' }); await open(b); assert.equal((await done(b)).status, 200); assert.equal((await mine(b)).payout.done[0].last4, '5555'); await R.whole();
});
T('two have it open, and one answers: for herself alone. The other still has it: a third is told, the traveller cannot change it, and the hour is asked about', async () => {
  for (const how of ['not_sent', 'failed']) {
    const b = await owed(); await ready(b); const i = await item(b); await open(b); await open(b, b2, { again: true }); const r = how === 'failed' ? await failed(b, i) : await notSent(b, a); assert.equal(r.status, 200, r.text); assert.equal(await state(b), 'transfer'); assert.equal((await account(b)).replacedAt, null); const o = (await inList(b)).account.opened; assert.deepEqual([o.mine, o.others], [false, []]);
    const again = how === 'failed' ? await failed(b, i) : await notSent(b, a); code(again, 'not_waiting'); assert.equal((await opened(b, c3)).json.error, 'being_transferred'); code(await give(b), 'account_in_use'); await back(b, 61); await work(); assert.equal((await told('no_answer', b)).length, (await admins()).length);
    assert.equal((await notSent(b)).status, 200); assert.equal((await inList(b)).account?.opened ?? null, null); assert.equal(await state(b), how === 'failed' ? 'account' : 'transfer', 'all have answered: what did not go through is given up now'); if (how === 'failed') { await work(); assert.equal((await mails(b, 'failed')).length, 1); } await R.whole();
  }
});
T('one who has it not open answers for everybody', async () => {
  for (const how of ['not_sent', 'failed']) { const b = await owed(); await ready(b); const i = await item(b); await open(b); await open(b, b2, { again: true }); const r = how === 'failed' ? await failed(b, i, c3) : await notSent(b, c3); assert.equal(r.status, 200, r.text); assert.deepEqual((await opens(b)).map((x) => [x.outcome, !!x.endedBy]), [[how, true], [how, true]]); assert.equal(await state(b), how === 'failed' ? 'account' : 'transfer'); if (how === 'not_sent') assert.equal((await give(b)).status, 200); }
});
T('it did not go through for one, and did for the other: the account is kept, and it is over', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); await open(b, b2, { again: true }); await failed(b, i); const r = await doneAll(b, {}, b2); assert.equal(r.status, 200, r.text); assert.deepEqual([(await send(b)).status, (await account(b)).replacedAt, await twice(b)], ['transferred', null, []]); await work(); assert.deepEqual([(await mails(b, 'done')).length, (await mails(b, 'failed')).length], [1, 0]); await R.whole();
});
T('written down for the new account, whose number nobody opened, with no word of the one before: that is said first', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); await back(b, 61); await given(b, { ...KBANK, number: '5555555555' }); await older(b); for (const u of [a, b2]) await yes(b, u); const r = await done(b); assert.deepEqual([r.status, r.json.error, r.json.account, !!r.json.by, !!r.json.at], [409, 'answer_first', i.account, true, true]); assert.equal(await state(b), 'transfer'); assert.equal((await doneAll(b, { account: i.account })).status, 200, 'the one opened, always'); await R.whole();
});
T('every opening is in a list of its own: answered, or written down, from there, whatever has become of the refund', async () => {
  const n = await unanswered(), b = await owed(); await ready(b); await open(b); await open(b, b2, { again: true }); assert.equal(await unanswered(), n + 2); await done(b); assert.equal(await unanswered(), n + 1); assert.equal((await list()).some((x) => x.ref === b.ref), false); const [x, y] = await opens(b, b2); assert.deepEqual([x.outcome, x.opened.mine, x.state, x.account.last4, x.amount, y.outcome, y.opened.mine, !!y.endedBy], [null, true, 'done', '6578', 12000, 'sent', false, true]); assert.doesNotMatch(JSON.stringify([x, y]), /enc:v1|7314826578/);
  const r = await doneAll(b, { items: [{ send: x.send, amount: x.amount }], total: x.amount, account: x.account.id }, b2); assert.deepEqual([r.status, r.why], [200, ['transferred']], r.text); assert.equal((await twice(b)).length, 1); assert.equal(await written(b), 24000); assert.equal(await unanswered(), n);
  const c = await moved(); await ready(c); await open(c); await saysNow(c); await notSent(c); const [z] = await opens(c); assert.deepEqual([z.outcome, z.state], ['not_sent', 'refunded']); assert.equal((await doneAll(c, { items: [{ send: z.send, amount: z.amount }], total: z.amount, account: z.account.id })).status, 200); assert.equal((await twice(c)).length, 1); assert.equal((await w.adm('/money/transfers?opened=1', { token: sup.token })).status, 403);
  const d = await owed(); await ready(d); await open(d); await back(d, 91 * 24 * 60); assert.equal((await opens(d)).length, 1, 'with no word: for as long as it takes'); await notSent(d); assert.equal((await opens(d)).length, 0); const all = (await w.adm('/money/transfers?opened=1', { token: a.token })).json.items.map((q) => q.outcome === null); assert.deepEqual(all, [...all].sort((p, q) => q - p));
});

/* ---------- answered for somebody else (0162) ---------- */
const WAYS = { not_sent: (b, i, who, more) => notSent1(b, who, i.account, more), failed: (b, i, who, more) => failed1(b, i, who, more), sent: (b, i, who, more) => done1(b, more, who) }, pending = async (b) => (await opens(b)).filter((x) => x.outcome === null).length;
const history = async (b) => w.owner`select actor_user_id, after, reason from sys.audit_log where action = 'payment.answered_for' and after ->> 'booking' = ${b.ref} order by id`;
T('for somebody else: whom it is for is asked first, and nothing has changed; confirmed, it is done, every admin has one email, theirs too, and the history says for whom', async () => {
  const names = Object.fromEntries((await w.owner`select id, coalesce(display_name, email) as n from core.users where id in ${w.owner([a.id, b2.id, c3.id])}`).map((x) => [x.id, x.n]));
  for (const [how, go] of Object.entries(WAYS)) {
    const b = await owed(); await ready(b); const i = await item(b); await open(b); await open(b, b2, { again: true }); const was = await state(b), r = await go(b, i, c3); assert.deepEqual([r.status, r.json.error, r.json.opened.map((o) => o.by), r.json.opened.every((o) => o.at)], [409, 'answer_for', [names[a.id], names[b2.id]], true], r.text); assert.doesNotMatch(r.text, /6578/);
    assert.deepEqual([await pending(b), await state(b), await written(b), (await send(b)).status, (await account(b)).replacedAt, (await told('answered_for', b)).length, (await history(b)).length], [2, was, 0, 'manual', null, 0, 0], how); assert.equal(Number((await R.one(w.owner`select count(*) as n from pay.hand_transfers where send_id = ${i.id}`)).n), 0);
    const x = await go(b, i, c3, { forOthers: r.json.opened }); assert.equal(x.status, 200, x.text); assert.equal(await pending(b), 0); const m = await told('answered_for', b); assert.deepEqual(m.map((z) => z.to).sort(), await admins()); assert.ok(m.some((z) => z.to === a.email));
    const [h, ...more] = await history(b); assert.deepEqual([more.length, h.actorUserId, h.after.outcome, h.after.insteadOf, Number(h.after.amount), !!h.reason], [0, c3.id, how === 'sent' ? 'transferred' : how, [names[a.id], names[b2.id]], 12000, true]);
    for (const lang of ['th', 'en']) { const t = render('email.staff_hand_transfer', { ...m[0], lang }, SITE); for (const y of [names[a.id], names[b2.id], names[c3.id], b.ref, '฿120', { th: { not_sent: 'ตอบว่ายังไม่ได้โอน', failed: 'ตอบว่าโอนไม่สำเร็จ', sent: 'ตอบว่าโอนแล้ว' }, en: { not_sent: 'it was not transferred', failed: 'did not go through', sent: 'it was transferred' } }[lang][how], lang === 'th' ? 'ถ้าโอนไปแล้ว ให้บันทึกที่หน้าโอนคืนเอง มุมมองเปิดเลขไว้ทันที และอย่าโอนซ้ำ' : 'do not transfer it again']) assert.ok(t.text.includes(y), `${how} ${lang}: ${y}\n${t.text}`); assert.doesNotMatch(t.subject + t.text, /undefined|null|6578/); }
    await work(); await R.whole();
  }
});
T('for herself: not asked, and no email; the same when another has it open too, whose opening stays, and when she presses twice', async () => {
  for (const go of Object.values(WAYS)) for (const two of [false, true]) { const b = await owed(); await ready(b); const i = await item(b); await open(b); if (two) await open(b, b2, { again: true }); const r = await go(b, i, a); assert.equal(r.status, 200, r.text); assert.equal(await pending(b), two ? 1 : 0); assert.notEqual((await go(b, i, a)).json.error, 'answer_for'); assert.equal(await pending(b), two ? 1 : 0); assert.deepEqual([(await told('answered_for', b)).length, (await history(b)).length], [0, 0]); }
});
T('answered for herself more than a minute ago, and again for the one who still has it open: that is for somebody else, and is asked', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); await open(b, b2, { again: true }); assert.equal((await notSent1(b, a)).status, 200); await R.past((tx) => tx`update pay.hand_openings set ended_at = ended_at - interval '2 minutes' where account_id = ${i.account} and ended_at is not null`); const r = await notSent1(b, a); code(r, 'answer_for'); assert.equal(r.json.opened.length, 1); assert.equal(await pending(b), 1);
});
T('answered for herself, and then another answer within the minute, while somebody else has it open: that is for them, and is asked; confirmed, every admin hears', async () => {
  for (const [first, then] of [['not_sent', 'sent'], ['failed', 'sent'], ['not_sent', 'failed'], ['failed', 'not_sent']]) {
    const b = await owed(), how = `${first}, ${then}`; await ready(b); const i = await item(b); await open(b); await open(b, b2, { again: true }); assert.equal((await WAYS[first](b, i, a)).status, 200, how); const r = await WAYS[then](b, i, a); code(r, 'answer_for'); assert.equal(r.json.opened.length, 1, how);
    assert.deepEqual([await pending(b), await written(b), (await told('answered_for', b)).length, (await history(b)).length], [1, 0, 0, 0], how); assert.notEqual((await WAYS[first](b, i, a)).json.error, 'answer_for', `${how}: the same one again is not asked`); assert.equal(await pending(b), 1);
    const x = await WAYS[then](b, i, a, { forOthers: r.json.opened }); assert.equal(x.status, 200, `${how}: ${x.text}`); assert.equal(await pending(b), 0); assert.deepEqual((await told('answered_for', b)).map((m) => m.to).sort(), await admins()); assert.equal((await history(b)).length, 1); await R.whole();
  }
});
T('the list has changed since it was seen: asked again, and nothing done; a list of nobody, or of others, is no answer', async () => {
  for (const go of Object.values(WAYS)) {
    const b = await owed(); await ready(b); const i = await item(b); await open(b); const seen = (await go(b, i, c3)).json.opened; assert.equal(seen.length, 1); await open(b, b2, { again: true }); const r = await go(b, i, c3, { forOthers: seen }); code(r, 'answer_for'); assert.equal(r.json.opened.length, 2);
    for (const forOthers of [[r.json.opened[1]], [r.json.opened[0], r.json.opened[0]], r.json.opened.map((o) => ({ ...o, by: 'คนอื่น' })), r.json.opened.map((o) => ({ ...o, at: ago(5) }))]) code(await go(b, i, c3, { forOthers }), 'answer_for'); for (const forOthers of [[], true]) assert.equal((await go(b, i, c3, { forOthers })).status, 422);
    assert.equal(await pending(b), 2); assert.equal((await told('answered_for', b)).length, 0); assert.equal((await go(b, i, c3, { forOthers: [...r.json.opened].reverse() })).status, 200, 'in any order'); assert.equal(await pending(b), 0);
  }
});
T('asked whom it is for before what has changed; and what has changed is asked after', async () => {
  const b = await owed(); await ready(b); await open(b); await dispute(b); const r = await done1(b, {}, c3); code(r, 'answer_for'); const x = await done1(b, { forOthers: r.json.opened }, c3); assert.deepEqual([x.json.error, x.json.why], ['confirm_needed', ['disputed']]); assert.equal(await pending(b), 1); assert.equal((await told('answered_for', b)).length, 0); code(await done1(b, { confirmed: x.json.why }, c3), 'answer_for');
  const y = await done1(b, { forOthers: r.json.opened, confirmed: x.json.why }, c3); assert.equal(y.status, 200, y.text); assert.equal((await told('answered_for', b)).length, (await admins()).length); await R.whole();
});
T('two answer for them at the same moment: once, and one email to each admin', async () => {
  for (const [how, go] of Object.entries(WAYS)) for (let k = 0; k < 3; k++) { const b = await owed(); await ready(b); const i = await item(b); await open(b); const { opened: forOthers } = (await go(b, i, c3)).json, rs = await Promise.all([go(b, i, c3, { forOthers }), go(b, i, b2, { forOthers })]); assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409], `${how}: ${rs.map((r) => r.text)}`); assert.equal((await told('answered_for', b)).length, (await admins()).length); assert.equal((await history(b)).length, 1); }
});
T('past the API: the database asks as well, and the answers of others are ended by nothing else', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); const as = (who, f) => w.owner.begin(async (tx) => { await tx`select set_config('app.user_id', ${who.id}, true)`; return f(tx); });
  assert.equal((await as(c3, (tx) => tx`select pay.answers_for(${i.account}, null, 'not_sent') as x`))[0].x.length, 1); for (const how of ['not_sent', 'failed', 'sent']) await assert.rejects(as(c3, (tx) => tx`select pay.end_openings(${i.account}, null, ${how}, null, 'ทดสอบ')`), /answer_for/);
  for (const on of [w.worker, w.sql, db]) for (const q of [() => on`select pay.end_openings(${i.account}, null, 'not_sent', null, 'ทดสอบ')`, () => on`select pay.answers_for(${i.account}, null, 'not_sent')`]) await assert.rejects(q(), /permission denied/); assert.equal(await pending(b), 1);
});

/* ---------- Beam says it went back meanwhile ---------- */
T('Beam says that it went back while the number is open: it waits for word. Not transferred: over as refunded by Beam. Transferred: written down, and they have it twice', async () => {
  for (const sent of [false, true]) { const b = await moved(); await ready(b); await open(b); await saysNow(b); await saysNow(b); assert.equal((await send(b)).status, 'manual'); assert.equal(await state(b), 'held'); assert.ok((await inList(b)).account.opened); await work(); assert.equal((await send(b)).status, 'manual');
    if (sent) { const r = await doneAll(b); assert.deepEqual([r.status, r.why], [200, ['refunded']], r.text); const [t] = await twice(b); assert.match(t.refund, /^re_/); assert.equal(await written(b), 12000); } else { assert.equal((await notSent(b)).status, 200); assert.ok((await R.states(b)).includes('succeeded')); assert.equal((await send(b)).status, 'cancelled'); assert.deepEqual(await twice(b), []); assert.equal((await mine(b)).feeRefund.sent, 12000); } await R.whole(); }
  const c = await moved(); await ready(c); await open(c); await saysNow(c); assert.equal((await failed(c)).status, 200); assert.ok((await R.states(c)).includes('succeeded'), 'it did not go through at the bank: they have it from Beam'); assert.equal((await send(c)).status, 'cancelled');
});
T('said not to be transferred, over as refunded by Beam, and it had been transferred: written down all the same, over what was owed', async () => {
  const b = await moved(); await ready(b); const i = await item(b); await open(b); await saysNow(b); await notSent(b); const x = { items: [{ send: i.id, amount: i.amount }], total: i.amount, account: i.account }, r = await doneAll(b, x); assert.equal(r.status, 200, r.text); assert.ok(r.why.includes('refunded')); assert.equal(await written(b), 12000); assert.equal((await twice(b)).length, 1); assert.equal((await mine(b)).feeRefund.sent, 12000); await R.whole();
});
T('Beam says it at the moment the number is opened, and at the moment it is written down: either way what left the bank is written down, and nothing is ended without word', async () => {
  for (let i = 0; i < 6; i++) { const b = await moved(); await ready(b); const [o] = await Promise.all([opened(b), saysNow(b)]); if (o.status === 200) { assert.equal((await send(b)).status, 'manual'); assert.equal((await doneAll(b)).status, 200); assert.equal((await twice(b)).length, 1); } else { assert.ok(o.json.error === 'open_after_yes' || (o.json.error === 'refund_stopped' && o.json.items[0].why === 'cancelled'), `before it was asked about, or meanwhile (0165): ${o.text}`); assert.equal((await send(b)).status, 'cancelled'); } }
  for (let i = 0; i < 6; i++) { const b = await moved(); await ready(b); await open(b); const [r] = await Promise.all([doneAll(b), saysNow(b)]); assert.equal(r.status, 200, r.text); await saysNow(b); assert.equal((await twice(b)).length, 1); assert.equal(await written(b), 12000); } await R.whole();
});

/* ---------- money that has left the bank ---------- */
T('disputed after the number was opened, and it had been transferred: written down when confirmed, and they may have it twice', async () => {
  const b = await owed(); await ready(b); await open(b); await dispute(b); code(await done(b), 'confirm_needed'); const r = await doneAll(b); assert.deepEqual([r.status, r.why], [200, ['disputed']], r.text); assert.equal((await twice(b)).length, 1); const m = await told('changed', b); assert.deepEqual(m.map((x) => x.to).sort(), await admins()); for (const lang of ['th', 'en']) { const t = render('email.staff_hand_transfer', { ...m[0], lang }, SITE).text; assert.match(t, lang === 'th' ? /ลูกค้าโต้แย้งกับธนาคาร/ : /the customer disputed/); assert.doesNotMatch(t, /undefined|null/); } await R.whole();
});
T('A-0881: said to have failed when it had gone: written down when confirmed; they hear that it was transferred and where to, and the account they gave since is not used for it', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); const when = new Date().toISOString(); await failed(b); await work(); await given(b, { ...KBANK, number: '5555555555' }); const r = await doneAll(b, { account: i.account, at: when }); assert.deepEqual([r.status, r.why], [200, ['said_failed']], r.text); await work(); const m = await mails(b, 'done'); assert.equal(m.length, 1); assert.match(text(m[0]), /ลงท้าย 6578/);
  const p = (await mine(b)).payout; assert.deepEqual([p.state, p.done.length, p.done[0].last4], ['done', 1, '6578']); assert.deepEqual(await twice(b), []); code(await opened(b), 'open_after_yes'); code(await give(b), 'no_payout_waiting'); await R.whole();
});
T('A-0884: a yes stopped counting, or was given anew, after it was transferred: the time on the slip is taken, and compared with when the number was opened', async () => {
  const was = await R.one(w.owner`select ways_cleared_at as c, sign_in_ready_at as r from core.platform_staff where user_id = ${a.id}`);
  try {
    const b = await owed(); await ready(b); await open(b); await back(b, 30); await clearWays(); assert.equal((await yes(b)).status, 200); assert.equal(await state(b), 'transfer'); code(await done(b, { at: ago(40) }), 'transfer_time'); const r = await doneAll(b, { at: ago(20) }); assert.deepEqual([r.status, r.why], [200, []], r.text);
    const c = await owed(); await ready(c); await open(c); await back(c, 30); await clearWays(); assert.equal(await state(c), 'approve'); const x = await doneAll(c, { at: ago(20) }); assert.deepEqual([x.status, x.why], [200, ['approval_lapsed']], x.text); assert.equal((await R.one(w.owner`select after from sys.audit_log where action = 'payment.transfer_done' and entity_id = ${x.json.transfer}`)).after.approvedBy.length, 2);
    const never = await owed(); await ready(never); await clearWays(); for (const confirmed of [[], ['approval_lapsed']]) code(await done(never, { confirmed }), 'not_approved');
  } finally { await R.past((tx) => tx`update core.platform_staff set ways_cleared_at = ${was.c}, sign_in_ready_at = ${was.r} where user_id = ${a.id}`); }
});
T('several changes at once are all said; one more since they were seen is asked about again; and the wrong slip is still refused', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); await back(b, 61); await given(b, { ...KBANK, number: '5555555555' }); const x = { account: i.account, at: ago(5) }; assert.deepEqual((await done(b, x)).json.why, ['account_changed']); await dispute(b); const r = await done(b, { ...x, confirmed: ['account_changed'] }); assert.deepEqual([r.json.error, r.json.why], ['confirm_needed', ['account_changed', 'disputed']]);
  const all = { ...x, confirmed: r.json.why }; code(await done(b, { ...all, amount: 11900 }), 'items_changed'); code(await done(b, { ...all, total: 11900 }), 'wrong_total'); code(await done(b, all, a, null), 'slip_needed'); code(await done(b, { ...all, at: new Date(Date.now() + 3600_000).toISOString() }), 'transfer_time'); code(await done(b, { ...all, at: ago(70) }), 'transfer_time'); const ref = newRef(), c = await owed(); await ready(c); await open(c); await done(c, { bankRef: ref }); code(await done(b, { ...all, bankRef: ref }), 'bank_ref_used'); assert.equal((await done(b, { ...all, bankRef: 'FT/2026.12-27:01' })).status, 200); assert.equal(await written(b), 12000);
});
T('what comes back of a transfer beyond what was owed is seen to, and the refund itself stays as it was', async () => {
  const b = await owed(); await ready(b); await open(b); await open(b, b2, { again: true }); await done(b); const r = await doneAll(b, {}, b2); assert.equal(r.status, 200, r.text); const [t] = await twice(b); assert.equal((await adm(`/money/transfers/twice/${t.transfer}/done`, { amount: 12000 })).status, 200); assert.deepEqual([(await send(b)).status, await twice(b)], ['transferred', []]); assert.equal((await R.one(w.owner`select coalesce(sum(amount), 0)::int as n from pay.money_back where booking_id = ${b.id}`)).n, 12000, 'the report: what was owed, once');
  const c = await owed(); await ready(c); await open(c); await open(c, b2, { again: true }); await done(c); assert.equal((await doneAll(c, {}, b2)).status, 200); await dispute(c); assert.equal((await R.one(w.owner`select coalesce(sum(amount), 0)::int as n from pay.money_back where booking_id = ${c.id}`)).n, 24000, 'the report: what was owed and what the bank took, and not what the team is asking back');
});

/* ---------- the slip and the bank's number, again (0166) ---------- */
T('the bank’s number of another transfer: refused, whatever marks, spaces and case it is written with; one of its own is kept as it was typed', async () => {
  const b = await owed(), c = await owed(); for (const x of [b, c]) { await ready(x); await open(x); } const n = Date.now(); assert.equal((await done(b, { bankRef: `ft/${n}.12-a` })).status, 200);
  for (const bankRef of [`FT/${n}.12-A`, `FT${n}12A`, `ft ${n} 12 a`, `F-T:${n}(12)+A`]) code(await done(c, { bankRef }), 'bank_ref_used'); assert.equal(await written(c), 0); const r = await done(c, { bankRef: `FT/${n}.12-B` }); assert.equal(r.status, 200, r.text); assert.equal((await R.one(w.owner`select bank_ref from pay.hand_transfers where id = ${r.json.transfer}`)).bankRef, `FT/${n}.12-B`);
});
T('the very file of another transfer’s slip: asked about, and written down when that is confirmed; every admin hears, and the history says so', async () => {
  const slipOf = await R.newSlip(), b = await owed(), c = await owed(); for (const x of [b, c]) { await ready(x); await open(x); } assert.equal((await done(b, {}, a, slipOf)).status, 200); const r = await done(c, {}, a, slipOf); assert.deepEqual([r.status, r.json.error, r.json.why], [409, 'confirm_needed', ['slip_used']]); assert.equal(await written(c), 0); assert.equal(await state(c), 'transfer');
  const y = await done(c, { confirmed: ['slip_used'] }, a, slipOf); assert.equal(y.status, 200, y.text); assert.deepEqual((await R.one(w.owner`select confirmed from pay.hand_transfers where id = ${y.json.transfer}`)).confirmed, ['slip_used']); assert.deepEqual(await twice(c), []); const m = await told('changed', c); assert.deepEqual(m.map((z) => z.to).sort(), await admins());
  for (const [lang, says] of [['th', /สลิปที่เคยใช้แล้ว[\s\S]*สลิปไฟล์นี้เคยใช้กับการโอนครั้งอื่นแล้ว/], ['en', /slip used before[\s\S]*the same slip had been used for another transfer/]]) { const t = render('email.staff_hand_transfer', { ...m[0], lang }, SITE); assert.match(`${t.subject} ${t.text}`, says); assert.doesNotMatch(t.subject + t.text, /undefined|null|เปลี่ยนไป|had changed/); } await R.whole();
});
T('the same file for two bookings at the same moment: one is asked about', async () => {
  for (let i = 0; i < 6; i++) { const slipOf = await R.newSlip(), b = await owed(), c = await owed(); for (const x of [b, c]) { await ready(x); await open(x); } const rs = await Promise.all([done(b, {}, a, slipOf), done(c, {}, b2, slipOf)].map((p) => p)), bad = rs.filter((r) => r.status !== 200); assert.equal(bad.length, 1, rs.map((r) => r.text).join()); assert.ok(['confirm_needed', 'answer_for'].includes(bad[0].json.error)); }
});
T('the connection breaks as it is written down: there after all, it is said to be, with its slip; not there, the slip goes; not known, the slip stays', async () => {
  const files = async (b) => { const { readdirSync, existsSync } = await import('node:fs'), at = join(dir, '.private', 'slips', (await send(b)).id); return existsSync(at) ? readdirSync(at).length : 0; }, lost = () => Object.assign(new Error('write CONNECTION_CLOSED'), { code: 'CONNECTION_CLOSED' });
  const tx = (fn, end) => db.begin(async (t) => { await t`select set_config('app.user_id', ${a.id}, true)`; const r = await fn(t); await end?.(); return r; });
  const site = (first, rest = (fn) => tx(fn)) => { let n = 0; const app = new Hono(); mountTransfers(app, { db, storage: createStorage({ dir }), audit: async () => {}, adminOnly: () => {}, adminRisky: () => {}, as: (_, c, fn) => (n++ ? rest(fn) : first(fn)) }); app.onError((e, c) => c.json({ error: e.code ?? 'other' }, 500)); return app; };
  const post = async (app, b) => { const i = await item(b), f = new FormData(); f.set('data', JSON.stringify({ items: [{ send: i.id, amount: i.amount }], total: i.amount, account: i.account, bankRef: newRef(), at: new Date().toISOString(), ...why })); f.set('file', new File([await R.newSlip()], 'slip.png', { type: 'image/png' })); const r = await app.request('/money/transfers/done', { method: 'POST', body: f }); return { status: r.status, json: await r.json() }; };
  let late; const ways = { 'committed, and its answer lost': [async (fn) => { await tx(fn); throw lost(); }, undefined, 200, 1, 12000], 'still being committed': [async (fn) => { let on; const done1st = new Promise((ok) => { on = ok; }); late = tx(fn, async () => { on(); await new Promise((ok) => { setTimeout(ok, 400); }); }); await done1st; throw lost(); }, undefined, 200, 1, 12000],
    'taken back': [async (fn) => tx(async (t) => { await fn(t); throw lost(); }), undefined, 500, 0, 0], 'nobody can say': [async (fn) => { await tx(fn); throw lost(); }, async () => { throw lost(); }, 500, 1, 12000] };
  for (const [name, [first, rest, status, kept, sum]] of Object.entries(ways)) { const b = await owed(); await ready(b); await open(b); const r = await post(site(first, rest), b); await late; assert.equal(r.status, status, `${name}: ${JSON.stringify(r.json)}`); assert.deepEqual([await files(b), await written(b)], [kept, sum], name); if (status === 200) assert.deepEqual([r.json.state, !!r.json.transfer], ['done', true], name); }
});

/* ---------- moved to another shop ---------- */
T('the difference of new dates waits for them, and the booking moves to another shop: the account, the yeses and the word of it go along', async () => {
  const b = await paid(), q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json, r = await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount: q.totalAmount, due: q.due, freeEnds: q.freeEnds, refund: q.refund } }); assert.equal(r.status, 200, r.text); await R.run(b); await work(); await ready(b); const i = await item(b); await open(b); const asked = (await mails(b, 'ask')).length;
  const other = await R.shopAt(1); assert.equal((await R.R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' })).status, 200); const m = await R.post(`/bookings/${b.ref}/move`, b.who, { shop: other.slug, lines: [{ model: other.model, plan: 'flex', qty: 1 }] }); assert.equal(m.status, 201, m.text); const z = { ...b, shop: other, ref: m.json.booking.refNo, id: m.json.booking.id };
  assert.equal(await state(b), 'transfer'); const p = (await mine(z)).payout; assert.deepEqual([p.account.last4, p.state], ['6578', 'transfer']); await work(); assert.equal((await mails(b, 'ask')).length + (await mails(z, 'ask')).length, asked, 'not asked again'); const x = await done(b, { account: i.account }); assert.equal(x.status, 200, x.text); assert.equal((await mine(z)).payout.done[0].last4, '6578'); await work(); assert.equal((await mails(z, 'done')).length, 1);
});
T('given, or opened, at the moment the booking moves: nothing is left behind on the one before', async () => {
  for (let k = 0; k < 4; k++) {
    const b = await paid(), q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json; await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount: q.totalAmount, due: q.due, freeEnds: q.freeEnds, refund: q.refund } }); await R.run(b); if (k % 2) await ready(b); const other = await R.shopAt(1); await R.R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' });
    const [g, m] = await Promise.all([k % 2 ? opened(b) : give(b), R.post(`/bookings/${b.ref}/move`, b.who, { shop: other.slug, lines: [{ model: other.model, plan: 'flex', qty: 1 }] })]); assert.equal(m.status, 201, m.text); assert.equal(g.status, 200, g.text); assert.equal(Number((await R.one(w.owner`select count(*) as n from pay.payout_accounts where booking_id = ${b.id}`)).n), 0); assert.equal((await account(b)).last4, '6578');
  }
});
T('asked for an account, and the booking moves before they give one: not asked for the same again', async () => {
  const b = await owed(), z = await R.paid({}, { who: b.who, extra: at(4, 60) }); await work(); assert.equal((await mails(b, 'ask')).length, 1); await w.owner`update booking.bookings set moved_to_booking_id = ${z.id} where id = ${b.id}`; await work(); await work(); assert.equal((await mails(z, 'ask')).length, 0); await given(z); assert.equal((await account(b)).bookingId, z.id);
});
T('given while the move is under way and not yet done: it waits, and lands on the booking they have now', async () => {
  const b = await owed(), z = await R.paid({}, { who: b.who, extra: at(4, 60) }); let r; await w.owner.begin(async (tx) => { await tx`update booking.bookings set moved_to_booking_id = ${z.id} where id = ${b.id}`; r = give(b); await new Promise((ok) => { setTimeout(ok, 400); }); }); r = await r; assert.equal(r.status, 200, r.text); assert.deepEqual((await w.owner`select booking_id from pay.payout_accounts where booking_id in (${b.id}, ${z.id})`).map((x) => x.bookingId), [z.id]);
});
T('whatever the order of it all: every transfer that left the bank after the number was opened is written down', async () => {
  const steps = { change: async (b) => { await back(b, 61); await give(b, { ...KBANK, number: '5555555555' }); }, dispute, beam: saysNow, failed: async (b, i) => failed(b, i), notSent: async (b, i) => notSent(b, b2, i.account), lapse: clearWays, other: async (b) => { await opened(b, b2, { again: true }); await doneAll(b, {}, b2); } }, names = Object.keys(steps), was = await R.one(w.owner`select ways_cleared_at as c, sign_in_ready_at as r from core.platform_staff where user_id = ${a.id}`);
  try { for (const pair of [false, true]) for (const one of names) for (const two of names.filter((x) => x !== one)) { const b = await moved(); await ready(b); const i = await item(b); await open(b); if (pair) await open(b, b2, { again: true }); const when = new Date().toISOString(); for (const n of [one, two]) await steps[n](b, i); const before = await written(b), x = { items: [{ send: i.id, amount: i.amount }], total: i.amount, account: i.account, at: when }, r = await doneAll(b, x); assert.equal(r.status, 200, `${one}, ${two}, ${pair}: ${r.text}`); assert.equal(await written(b), before + 12000, `${one}, ${two}, ${pair}`); if (pair) { const y = await doneAll(b, x, b2); assert.equal(y.status, 200, `the other: ${one}, ${two}: ${y.text}`); assert.equal(await written(b), before + 24000); assert.ok((await twice(b)).length > 0); } await work(); assert.equal(Number((await R.one(w.owner`select count(*) as n from pay.hand_transfers where send_id = any(${(await R.sends(b)).map((s) => s.id)}) and status = 'done' and not extra and bounced_at is null`)).n) <= 1, true); } await R.whole(); }
  finally { await R.past((tx) => tx`update core.platform_staff set ways_cleared_at = ${was.c}, sign_in_ready_at = ${was.r} where user_id = ${a.id}`); }
});
T('written past the functions: no openings, answers or money beyond what was owed by anybody else', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); for (const on of [w.worker, w.sql, db]) for (const q of [() => on`insert into pay.hand_openings (account_id, send_id, amount) values (${i.account}, ${i.id}, 12000)`, () => on`update pay.hand_openings set ended_at = now(), outcome = 'not_sent', reason = 'ทดสอบ'`]) await assert.rejects(q(), /permission denied/);
  await assert.rejects(w.owner`delete from pay.hand_openings where send_id = ${i.id}`); await assert.rejects(w.owner`update pay.hand_openings set amount = 1 where send_id = ${i.id}`, /money_row_fixed/); const c = await owed(); await ready(c); const j = await item(c); await assert.rejects(w.owner`insert into pay.hand_transfers (send_id, account_id, amount, status, bank_ref, slip_key, slip_sha256, transferred_at, extra, reason) values (${j.id}, ${j.account}, 12000, 'done', ${newRef()}, ${`private/slips/${j.id}/${j.id}.png`}, ${'a'.repeat(64)}, now(), true, 'ทดสอบ')`, /transfer_not_approved/);
});

/* ---------- a part of it went back by hand at the provider (0163) ---------- */
T('the number of a refund found there is not taken while somebody has the account open and has not said what came of it; the question alone is', async () => {
  const b = await owed(); await ready(b); await open(b); await R.pay.refund({ chargeId: b.chargeId, amount: 3000, refundId: crypto.randomUUID(), key: crypto.randomUUID() }); const [{ refundId: number }] = mock.refundsOf(b.chargeId); mock.finishRefund(number); await R.hear(); await R.runner.runOnce(); const s = await send(b); assert.deepEqual([s.status, s.stopReason], ['manual', 'mismatch']);
  const ask = (body = {}) => adm(`/money/sends/${s.id}/check`, body), asks = async () => (await w.owner`select number from pay.money_checks where send_id = ${s.id} and not for_transfer`).map((k) => k.number), said = async (r) => { assert.equal(r.status, 202, r.text); await R.runner.runOnce(); return (await w.adm(`/money/checks/${r.json.check}`, { token: a.token })).json; };
  const no = await ask({ number }); assert.equal(no.status, 409); code(no, 'answer_first'); assert.deepEqual(await asks(), []); assert.equal((await said(await ask())).status, 'done'); assert.deepEqual(await asks(), [null]);
  assert.equal((await notSent(b)).status, 200); const k = await said(await ask({ number })); assert.deepEqual([k.outcome, k.part.back, k.part.left], ['part', 3000, 9000]); const left = await send(b); assert.deepEqual([left.status, left.stopReason, Number(left.amount), await state(b)], ['manual', 'over_days', 9000, 'approve']); await R.whole();
});
