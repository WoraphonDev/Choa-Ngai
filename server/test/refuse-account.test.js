/* The team does not take the bank account a traveller gave for a refund (KickRent spec 3.15; 0166; server/admin/transfers.js): one admin, before anything is transferred
   to it. It is no longer used and no yes to it counts, another is asked for and starts from the beginning, and the traveller is told the kind of reason and no more. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createStorage } from '../lib/storage.js';
import { render } from '../messages.js';
import { handWork } from '../pay/hand.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, db, dir, a, b2, c3, sup, people = 0, refs = 0;
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
const noOwner = () => R.past((tx) => tx`delete from core.platform_owner`);
before(async () => {
  if (SKIP) return;
  dir = mkdtempSync(join(tmpdir(), 'slips-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R); db = (await import('../db.js')).connect(process.env.DATABASE_ADMIN_URL, { max: 4 }); await noOwner();
  const team = async (role) => { const u = await w.newUser('refuse', { name: `ผู้ดูแลที่ ${++people}` }); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, ${role})`; if (role === 'admin') await w.adminFor(u.id, 30); return u; };
  a = await team('admin'); b2 = await team('admin'); c3 = await team('admin'); sup = await team('support');
  await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = 'infinity' where status = 'manual'`);   // what other files left waiting is not this one's
});
after(async () => { if (SKIP) return; await noOwner();
  await R.past((tx) => tx`update pay.fee_refund_sends set status = 'transferred', finished_at = clock_timestamp() where status = 'manual' and manual_at <> 'infinity'`);
  await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id, c3.id, sup.id])}`; await db.end(); await R.close(); rmSync(dir, { recursive: true, force: true }); });
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); mock.always(null); await noOwner(); await fn(); });

const owed = async () => { const b = await R.paid({}, { extra: { from: day(30), to: day(34), pick: '10:00', drop: '10:00' } }); await R.paidDaysAgo(b, 61); await R.cancel(b); await R.run(b); return b; };
const KBANK = { kind: 'thai', name: 'สมชาย ใจดีมาก', bank: 'kbank', number: '731-4-82657-8', accept: true }, OTHER = { ...KBANK, number: '5555555555' }, SECRET = 'ข้อความภายในของทีม 4821';
const give = (b, x = KBANK) => R.post(`/bookings/${b.ref}/payout-account`, b.who, x), given = async (b, x) => { const r = await give(b, x); assert.equal(r.status, 200, r.text); };
const accounts = (b) => w.owner`select * from pay.payout_accounts where booking_id = pay.payout_home(${b.id}) order by created_at`, account = async (b) => (await accounts(b)).at(-1);
const older = (b, hours = 25) => R.past((tx) => tx`update pay.payout_accounts set created_at = created_at - make_interval(secs => ${hours * 3600}) where booking_id = pay.payout_home(${b.id})`);
const adm = (path, body, who = a) => w.adm(path, { method: 'POST', token: who.token, body }), code = (r, c, status = 409) => assert.deepEqual([r.status, r.json?.error], [status, c], r.text);
const send = async (b) => (await R.sends(b)).at(-1), state = async (b) => (await R.one(w.owner`select pay.hand_state(${(await send(b)).id}) as s`)).s, item = async (b) => { const s = await send(b); return { id: s.id, amount: Number(s.amount), account: (await account(b)).id }; };
const yes = async (b, who, x) => adm('/approvals', { items: [x ?? await item(b)], reason: 'ตรวจชื่อและบัญชีแล้ว' }, who);
const approved = async (b) => { for (const u of [a, b2]) { const r = await yes(b, u); assert.equal(r.status, 200, r.text); } assert.equal(await state(b), 'transfer'); };
const ready = async (b, x) => { await given(b, x); await older(b); await approved(b); };
const refuse = async (b, why = 'name', who = a, id = null, reason = SECRET) => adm(`/money/payout-accounts/${id ?? (await account(b)).id}/refuse`, { why, reason }, who);
const opened = async (id, who = a) => R.answering(() => adm(`/money/payout-accounts/${id}/open`, {}, who)), open = async (b, who = a) => { const r = await opened((await account(b)).id, who); assert.equal(r.status, 200, r.text); }, notSent = async (b, who = a) => { const r = await adm(`/money/payout-accounts/${(await account(b)).id}/not-sent`, { reason: 'ยังไม่ได้โอนจริง' }, who); assert.equal(r.status, 200, r.text); };
/** opened first, if nobody has (0165) */
const done = async (b, x, over = {}) => { if (!(await w.owner`select 1 from pay.hand_openings where account_id = ${x.account}`).length) await opened(x.account); const f = new FormData(); f.set('data', JSON.stringify({ items: [{ send: x.id, amount: x.amount }], total: x.amount, account: x.account, bankRef: `RF${Date.now()}${++refs}`, at: new Date().toISOString(), reason: 'โอนแล้วตามสลิป', ...over })); f.set('file', new File([await R.newSlip()], 'slip.png', { type: 'image/png' }));
  const res = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${a.token}` }, body: f }), text = await res.text(); return { status: res.status, text, json: JSON.parse(text) }; };
const mails = async (b, kind) => (await w.mails(b.id)).filter((m) => m.eventType === `email.booking_payout_${kind}`), work = () => handWork(w.worker), mine = async (b) => (await R.get(`/bookings/${b.ref}`, b.who)).json.booking.payout;
const inList = async (b) => (await w.adm('/money/transfers', { token: a.token })).json.items.find((x) => x.ref === b.ref), told = async (b) => (await w.owner`select payload from sys.outbox where event_type = 'email.staff_hand_transfer' and payload ->> 'what' = 'refused' and payload ->> 'ref' = ${b.ref}`).map((x) => x.payload);
const admins = async () => (await w.owner`select u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.archived_at is null`).map((x) => x.email).sort();

T('refused while it waits, while it is approved, and once it is: no longer used, no yes to it counts, and another is taken at once and starts from the beginning', async () => {
  for (const at of ['wait', 'approve', 'one yes', 'transfer']) {
    const b = await owed(); await work(); await given(b); if (at !== 'wait') await older(b); if (at === 'one yes') await yes(b, a); if (at === 'transfer') await approved(b); const old = await item(b), r = await refuse(b); assert.deepEqual([r.status, r.json], [200, { account: old.account, status: 'refused' }], `${at}: ${r.text}`);
    const x = await account(b); assert.deepEqual([x.replacedWhy, x.refusedWhy, !!x.replacedAt, await state(b)], ['refused', 'name', true, 'account'], at); assert.equal((await send(b)).status, 'manual'); code(await yes(b, c3, old), 'not_waiting'); code(await adm(`/money/payout-accounts/${old.account}/open`, {}), 'open_after_yes'); code(await refuse(b, 'name', b2, old.account), 'not_waiting');
    await given(b, OTHER); assert.equal(await state(b), 'wait'); code(await yes(b, c3), 'account_too_new'); await older(b); assert.equal(await state(b), 'approve', 'no yes is carried over'); assert.equal(Number((await inList(b)).by.length), 0); await approved(b); const n = await item(b); assert.equal((await done(b, n)).status, 200); assert.equal((await mine(b)).done[0].last4, '5555'); await R.whole();
  }
});
T('the traveller: one email and one bell, the page says the kind of reason, and never what the team typed; the reminders go on from there', async () => {
  const says = { name: /ชื่อบัญชีไม่ตรงกับชื่อผู้จอง/, not_theirs: /ไม่ได้ใส่บัญชีนี้เอง/, other: null }, en = { name: /does not match the name on the booking/, not_theirs: /you did not add this account yourself/, other: null };
  for (const why of Object.keys(says)) {
    const b = await owed(); await work(); await given(b); const asked = (await mails(b, 'ask')).length; assert.equal((await refuse(b, why)).status, 200); await Promise.all([work(), work()]); const m = await mails(b, 'refused'); assert.equal(m.length, 1); assert.deepEqual([(await mails(b, 'ask')).length, (await mails(b, 'failed')).length], [asked, 0]);
    for (const [lang, all] of [['th', says], ['en', en]]) { const t = render(m[0].eventType, { ...m[0].payload, lang }, SITE), every = t.subject + t.text + t.html; for (const k of Object.keys(all)) if (all[k]) assert.equal(all[k].test(t.text), k === why, `${why}, ${lang}: ${t.text}`); assert.equal(/#\/account\/security/.test(t.text), why === 'not_theirs'); assert.match(t.text, /฿120/); assert.doesNotMatch(every, /4821|ข้อความภายใน|undefined|null|6578/); }
    assert.doesNotMatch(JSON.stringify(m[0].payload), /4821/); const bell = await w.owner`select title, body from core.notifications where user_id = ${b.who.id} and body like ${`${b.ref}%`} order by created_at desc limit 1`; assert.match(bell[0].title, /ขอบัญชีใหม่|another bank account/i); assert.equal((await w.owner`select 1 from core.notifications where user_id = ${a.id} and body like ${`${b.ref}%`}`).length, 0, 'theirs, not the admin’s'); assert.doesNotMatch(bell[0].body, /4821|undefined/);
    const p = await mine(b); assert.deepEqual([p.state, p.refused, p.failed, p.account, p.lockedUntil], ['account', why, false, null, null]); assert.doesNotMatch(JSON.stringify(p), /4821/);
    await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = manual_at - interval '3 days 1 hour' where booking_id = ${b.id} and status = 'manual'`); await work(); assert.equal((await mails(b, 'ask')).length, asked + 1); await given(b, OTHER); const now = await mine(b); assert.deepEqual([now.refused, now.state], [null, 'checking']);
  }
});
T('one they had changed already is not refused, and the one they use now stays', async () => {
  const b = await owed(); await given(b); const old = (await account(b)).id; await given(b, OTHER); code(await refuse(b, 'name', a, old), 'not_waiting'); const [x, y] = await accounts(b); assert.deepEqual([x.replacedWhy, x.refusedWhy, y.replacedAt], ['changed', null, null]); assert.equal(await state(b), 'wait'); assert.equal((await mails(b, 'refused')).length, 0);
});
T('the days until the next reminder are counted from when it was refused, not from when they were first asked', async () => {
  const b = await owed(); await work(); const go = (days) => R.past(async (tx) => { await tx`update pay.fee_refund_sends set manual_at = manual_at - make_interval(secs => ${days * 86400}) where booking_id = ${b.id} and status = 'manual'`; await tx`update pay.payout_nudges set since = since - make_interval(secs => ${days * 86400}) where booking_id = ${b.id}`; }), asks = async () => (await mails(b, 'ask')).length;
  await go(2); await given(b); await refuse(b); const was = await asks(); await go(2); await work(); assert.equal(await asks(), was, '4 days after the first, 2 after this'); await go(1.1); await work(); assert.equal(await asks(), was + 1);
});
T('the team: every admin has one email, the list and the history say who and why', async () => {
  const b = await owed(); await given(b); const id = (await account(b)).id; await refuse(b, 'not_theirs'); const m = await told(b); assert.deepEqual(m.map((x) => x.to).sort(), await admins());
  for (const lang of ['th', 'en']) { const t = render('email.staff_hand_transfer', { ...m[0], lang }, SITE); assert.match(t.text, /4821/); assert.match(t.text, /ผู้ดูแลที่/); assert.doesNotMatch(t.subject + t.text, /undefined|null|6578/); }
  const x = (await inList(b)).refused; assert.deepEqual(x.map((r) => [r.why, r.reason, /ผู้ดูแลที่/.test(r.by), !!r.at]), [['not_theirs', SECRET, true, true]]); const h = await w.owner`select actor_user_id, risk, after, reason from sys.audit_log where action = 'payment.payout_refused' and entity_id = ${id}`; assert.deepEqual(h.map((y) => [y.actorUserId, y.risk, y.after.booking, y.after.refusedWhy, y.reason]), [[a.id, 'risky', b.ref, 'not_theirs', SECRET]]);
  await given(b, OTHER); await refuse(b, 'other', b2); assert.deepEqual((await inList(b)).refused.map((r) => r.why), ['not_theirs', 'other']); assert.deepEqual((await inList(await owed().then(async (o) => { await given(o); return o; }))).refused, []);
});
T('somebody has the number open: what came of it is said first, whoever asks; not transferred, and then it may be refused and another given at once', async () => {
  const b = await owed(); await ready(b); const id = (await account(b)).id; await open(b); for (const who of [a, b2]) { const r = await refuse(b, 'name', who); code(r, 'answer_first'); assert.deepEqual([r.json.account, !!r.json.by, !!r.json.at], [id, true, true]); } assert.equal((await account(b)).replacedAt, null); assert.equal((await mails(b, 'refused')).length, 0); assert.deepEqual(await told(b), []);
  await notSent(b); assert.equal((await refuse(b)).status, 200); await given(b, OTHER);
});
T('found to have been transferred after all, to the account that was refused: written down when that is confirmed', async () => {
  const b = await owed(); await ready(b); const x = await item(b), when = new Date().toISOString(); await open(b); await notSent(b); await refuse(b); const r = await done(b, x, { at: new Date().toISOString() }); code(r, 'confirm_needed'); assert.ok(r.json.why.includes('account_refused') && !r.json.why.includes('account_changed') && when, r.text); const y = await done(b, x, { confirmed: r.json.why }); assert.equal(y.status, 200, y.text); assert.equal((await mine(b)).state, 'done');
  const m = (await w.owner`select payload from sys.outbox where event_type = 'email.staff_hand_transfer' and payload ->> 'what' = 'changed' and payload ->> 'ref' = ${b.ref}`)[0].payload; assert.match(render('email.staff_hand_transfer', { ...m, lang: 'th' }, SITE).text, /ทีมงานไม่รับบัญชีนี้แล้ว/); await R.whole();
});
T('who may, and what: an admin signed in just now, a kind there is, a reason; an account there is, with money still to go to it', async () => {
  const b = await owed(); await given(b); const id = (await account(b)).id; code(await refuse(b, 'name', sup), 'admin_only', 403); for (const [why, reason] of [['because', SECRET], ['name', 'สั้น'], [undefined, SECRET]]) assert.equal((await adm(`/money/payout-accounts/${id}/refuse`, { why, reason })).status, 422); code(await refuse(b, 'name', a, '00000000-0000-4000-8000-000000000000'), 'no_account');
  await w.owner`update auth.session set "createdAt" = now() - interval '11 minutes' where "userId" = ${c3.id}`; code(await refuse(b, 'name', c3), 'reauth_required', 403); assert.equal((await account(b)).replacedAt, null);
  await older(b); await approved(b); const x = await item(b); assert.equal((await done(b, x)).status, 200); code(await refuse(b), 'not_waiting'); for (const on of [w.worker, w.sql]) await assert.rejects(on`select pay.refuse_account(${id}, 'name', 'ทดสอบ')`, /permission denied/);
});
T('one an admin gave for a traveller whose account here is closed: refused as well, and the email sends them to the team', async () => {
  const b = await owed(); await ready(b); const x = await item(b); assert.equal((await done(b, x)).status, 200); const { batchId } = await R.one(w.owner`select batch_id from pay.hand_transfers where send_id = ${x.id}`), gone = await w.api('/me/delete', { method: 'POST', token: b.who.token, body: { confirm: 'DELETE' } }); assert.equal(gone.status, 200, gone.text);
  assert.equal((await adm(`/money/transfers/${x.id}/failed`, { account: x.account, transfer: batchId, reason: 'เงินเด้งกลับมา' })).json.state, 'account'); const enter = () => adm(`/money/transfers/${x.id}/account`, { ...OTHER, reason: 'โทรกลับเบอร์ในการจอง' }); assert.equal((await enter()).status, 200);
  const r = await refuse(b, 'not_theirs', b2); assert.equal(r.status, 200, r.text); const [m] = await mails(b, 'refused'), t = render(m.eventType, { ...m.payload, lang: 'th' }, SITE).text; assert.match(t, /#\/help/); assert.doesNotMatch(t, /#\/account\/security|#\/trips/); assert.equal((await enter()).status, 200, 'another may be given for them');
});
T('refused by two at once, and as it is changed, approved or opened: one of them, and never half', async () => {
  for (let i = 0; i < 4; i++) { const b = await owed(); await given(b); const id = (await account(b)).id, rs = await Promise.all([refuse(b, 'name', a, id), refuse(b, 'other', b2, id)]); assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409], rs.map((r) => r.text).join()); assert.equal((await mails(b, 'refused')).length, 1); assert.equal((await told(b)).length, (await admins()).length); }
  for (let i = 0; i < 4; i++) { const b = await owed(); await given(b); const id = (await account(b)).id, [r, g] = await Promise.all([refuse(b, 'name', a, id), give(b, OTHER)]); assert.equal(g.status, 200, g.text); if (r.status !== 200) code(r, 'not_waiting'); const all = await accounts(b); assert.deepEqual(all.map((x) => x.replacedAt === null), [false, true]); assert.equal(all[0].replacedWhy, r.status === 200 ? 'refused' : 'changed'); }
  for (let i = 0; i < 4; i++) { const b = await owed(); await ready(b); const id = (await account(b)).id, [r, o] = await Promise.all([refuse(b, 'name', a, id), opened(id, b2)]); if (r.status === 200) assert.ok(['open_after_yes', 'no_account'].includes(o.json.error), o.text); else { code(r, 'answer_first'); assert.equal(o.status, 200); } }
});
