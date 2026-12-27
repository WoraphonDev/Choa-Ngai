/* Refunds the team transfers itself (KickRent spec 3.3, 3.15; 0148; server/routes/payout.js, server/admin/transfers.js, server/pay/hand.js), with the pretend
   Beam. An account is given by its owner alone, waits 24 hours, is approved with its amount, and is paid to once; nothing goes by two ways. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { createStorage } from '../lib/storage.js';
import { AccountIn, ibanOk, nameCheck } from '../lib/payout.js';
import { render } from '../messages.js';
import { handWork } from '../pay/hand.js';
import { createRefunds } from '../pay/refunds.js';
import { openAccount, payoutKey, sealAccount } from '../pay/payout-secret.js';
import { SKIP, day } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock, db, dir, a, b2, sup, slip;
const SITE = { siteUrl: 'https://example.test', partnerUrl: 'https://example.test/partner/', shopUrl: 'https://example.test/partner/' };
before(async () => {
  if (SKIP) return;
  dir = mkdtempSync(join(tmpdir(), 'slips-')); R = await refundWorld({ storage: createStorage({ dir }) }); ({ w, mock } = R); db = (await import('../db.js')).connect(process.env.DATABASE_ADMIN_URL, { max: 4 }); await noOwner();
  const team = async (role) => { const u = await w.newUser('hand'); await w.owner`insert into core.platform_staff (user_id, role) values (${u.id}, ${role})`; if (role === 'admin') await w.adminFor(u.id, 30); return u; };
  a = await team('admin'); b2 = await team('admin'); sup = await team('support'); slip = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#fff' } }).png().toBuffer();
  /* what other files left waiting is not this one's */
  await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = 'infinity' where status = 'manual'`);
});
after(async () => { if (SKIP) return; await noOwner();
  /* what is left waiting here would fill the back office's list, which other files read: over, as if transferred */
  await R.past((tx) => tx`update pay.fee_refund_sends set status = 'transferred', finished_at = clock_timestamp() where status = 'manual' and manual_at <> 'infinity'`);
  await w.owner`update core.platform_staff set archived_at = now() where user_id in ${w.owner([a.id, b2.id, sup.id])}`; await db.end(); await R.close(); rmSync(dir, { recursive: true, force: true }); });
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
const ABROAD = { kind: 'foreign', name: 'Somchai Jaideemak', bank: 'Deutsche Bank', country: 'DE', swift: 'DEUTDEFF', number: 'DE89 3704 0044 0532 0130 00', address: '1 Main Street, Berlin', accept: true };
const give = (b, x = KBANK, who = b.who, on) => R.post(`/bookings/${b.ref}/payout-account`, who, x, on);
const given = async (b, x) => { const r = await give(b, x); assert.equal(r.status, 200, r.text); return r.json.payout; };
const account = (b) => R.one(w.owner`select a.* from pay.payout_accounts a where a.booking_id = pay.payout_home(${b.id}) order by a.created_at desc limit 1`);
/** the transfer written down for a refund: what is named when its money comes back */
const batchOf = async (id) => (await R.one(w.owner`select batch_id as id from pay.hand_transfers where send_id = ${id} and status = 'done' and bounced_at is null`)).id;
const older = (b, hours = 25) => R.past((tx) => tx`update pay.payout_accounts set created_at = created_at - make_interval(secs => ${hours * 3600}) where booking_id = pay.payout_home(${b.id})`);
const why = { reason: 'ตรวจชื่อและบัญชีแล้ว' }, adm = (path, body, who = a) => w.adm(path, { method: 'POST', token: who.token, body: { ...why, ...body } }), code = (r, c) => assert.equal(r.json?.error, c, r.text);
const item = async (b) => { const s = await send(b); return { id: s.id, amount: Number(s.amount), account: (await account(b))?.id }; };
const yes = async (b, who = a, x) => adm('/approvals', { items: [x ?? await item(b)] }, who);
const ready = async (b, x) => { await given(b, x); await older(b); for (const u of [a, b2]) { const r = await yes(b, u); assert.equal(r.status, 200, r.text); } assert.equal(await state(b), 'transfer'); return b; };
let refs = 0; const newRef = () => `T${Date.now()}${++refs}`;
/** the number is opened before anything is transferred to it (0165): the first time it is written down here, by the one who does */
const openFirst = async (b, who) => { const x = await account(b); if (x && await state(b) === 'transfer' && !(await w.owner`select 1 from pay.hand_openings where account_id = ${x.id}`).length) await R.answering(() => adm(`/money/payout-accounts/${x.id}/open`, {}, who)); };
const done = async (b, over = {}, who = a, file = undefined) => {
  if (file === undefined) file = await R.newSlip();
  await openFirst(b, who);
  const i = await item(b), f = new FormData(), { amount = i.amount, ...more } = over; f.set('data', JSON.stringify({ items: [{ send: i.id, amount }], total: amount, account: i.account, bankRef: newRef(), at: new Date().toISOString(), ...why, ...more })); if (file) f.set('file', new File([file], 'slip.png', { type: 'image/png' }));
  const res = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${who.token}` }, body: f }), text = await res.text(); return { status: res.status, text, json: JSON.parse(text) };
};
const list = async (q = '', who = a) => (await w.adm(`/money/transfers${q}`, { token: who.token })).json.items, inList = async (b, q) => (await list(q)).find((x) => x.ref === b.ref);
const work = () => handWork(w.worker), mails = async (b, kind) => (await w.mails(b.id)).filter((m) => m.eventType === `email.booking_payout_${kind}`), mine = async (b) => (await R.get(`/bookings/${b.ref}`, b.who)).json.booking;
const text = (m, lang = 'th') => render(m.eventType, { ...m.payload, lang }, SITE).text;
const SAME_WAY = /เข้าช่องทางที่จ่าย|เข้าช่องทางเดิม|เข้าบัตร|the way you paid|to your card/;

/* ---------- what may be given ---------- */
test('the name: case, title, marks and order do not matter; another language is for a person to compare; another name is refused', () => {
  for (const [x, y] of [['MALI JAIDEE', 'Mali Jaidee'], ['นางสาวมะลิ ใจดี', 'มะลิ ใจดี'], ['นาย สมชาย รักดี', 'รักดี สมชาย'], ['Jaidee, Mrs. Mali', 'Mali Jaidee'], ['José  Müller', 'Jose Muller'], ["Anne O'Brien", 'Anne OBrien'], ['Jean-Pierre Lang', 'LANG Jean Pierre'], ['นางนวล ใจดี', 'นางนวล ใจดี']]) assert.equal(nameCheck(x, y), 'same', `${x} · ${y}`);
  for (const [x, y] of [['มะลิ ใจดี', 'Mali Jaidee'], ['Mali Jaidee', 'มะลิ ใจดี'], ['王伟', 'Wang Wei']]) assert.equal(nameCheck(x, y), 'other_script', `${x} · ${y}`);
  for (const [x, ...y] of [['John Michael Smith', 'John', 'Smith'], ['John Smith', 'John Michael', 'Smith'], ['J Smith', 'John', 'Smith'], ['MR J. SMITH', 'John', 'Smith'], ['J.M. Smith', 'John Michael', 'Smith'], ['SMITH JOHN M', 'John Michael', 'Smith'], ['John Smith', 'J', 'Smith'], ['J van der Berg', 'Jan', 'van der Berg'], ['Mali Jaidee Smith', 'Mali', 'Jaidee'], ['ส. ใจดี', 'สมชาย', 'ใจดี']]) assert.equal(nameCheck(x, ...y), 'near', `${x} · ${y}`);
  for (const [x, ...y] of [['K Smith', 'John', 'Smith'], ['J Smyth', 'John', 'Smith'], ['John S', 'John', 'Smith'], ['J S', 'John', 'Smith'], ['Smith', 'John', 'Smith'], ['M Smith', 'John Michael', 'Smith'], ['Jo Smith', 'John', 'Smith'], ['Mary Smith', 'John', 'Smith'], ['John Paul Smith', 'John Michael', 'Smith'], ['J Berg', 'Jan', 'van der Berg'], ['', 'John', 'Smith'], ['John Smith', '', '']]) assert.equal(nameCheck(x, ...y), 'other', `${x} · ${y}`);
  for (const [x, y] of [['สมชาย รักดี', 'มะลิ ใจดี'], ['Mali', 'Mali Jaidee'], ['123', 'Mali Jaidee'], ['Mali Jaidee', ''], ['มะลิ Smith', 'Mali Jaidee']]) assert.equal(nameCheck(x, y), 'other', `${x} · ${y}`);
});
test('the account: a Thai number, or a SWIFT code and an IBAN whose check digits agree; accepted by hand', () => {
  const ok = (x) => AccountIn.safeParse(x), no = (x, word) => { const r = ok(x); assert.equal(r.success, false, JSON.stringify(x)); if (word) assert.ok(r.error.issues.some((i) => i.message === word), JSON.stringify(r.error.issues)); };
  assert.equal(ok(KBANK).data.number, '7314826578'); assert.equal(ok(ABROAD).data.number, 'DE89370400440532013000'); assert.equal(ok({ ...ABROAD, country: 'US', number: '000123456789' }).success, true); assert.equal(ibanOk('GB29NWBK60161331926819'), true);
  no({ ...KBANK, number: '12345' }, 'bad_account'); no({ ...ABROAD, number: 'DE89 3704 0044 0532 0130 01' }, 'bad_iban'); no({ ...ABROAD, swift: 'DEUT' }, 'bad_swift'); no({ ...ABROAD, country: 'TH' }, 'bad_country'); no({ ...ABROAD, country: 'ZZ' }, 'bad_country'); no({ ...ABROAD, address: '' }); no({ ...KBANK, accept: false }); no({ ...KBANK, name: '<b>' });
});
test('the key: one of its own, none in production until it is set, and what is sealed opens with it alone', () => {
  const env = { NODE_ENV: 'production', PMS_SECRET_KEY: Buffer.alloc(32, 1).toString('base64') }, key = payoutKey({ ...env, PAYOUT_SECRET_KEY: Buffer.alloc(32, 2).toString('base64') });
  assert.equal(payoutKey(env), null); assert.throws(() => payoutKey({ ...env, PAYOUT_SECRET_KEY: 'short' }), /PAYOUT_SECRET_KEY must be 32 bytes/); const s = sealAccount({ number: '1234567890' }, key); assert.doesNotMatch(s, /1234567890/); assert.deepEqual(openAccount(s, key), { number: '1234567890', swift: null, address: null }); assert.throws(() => openAccount(s, Buffer.alloc(32, 1)));
});

/* ---------- which way it goes ---------- */
T('C-1118, C-1391: paid 61 days ago and cancelled in time: nothing is asked of Beam, 120 waits for the team; email, bell and page say a transfer, never the way they paid', async () => {
  const b = await paid(), before = (await mine(b)).cancelNow; assert.deepEqual([before.refund, before.hand], [12000, 12000]); await R.cancel(b);
  const now = await mine(b); assert.deepEqual([now.feeRefund.hand, now.feeRefund.going, now.feeRefund.held], [12000, 0, 0], 'from the first moment, before it is planned'); await R.run(b);
  assert.deepEqual([R.asked(b).length, await state(b), (await send(b)).stopReason], [0, 'account', 'over_days']); const z = await mine(b); assert.deepEqual([z.feeRefund.hand, z.feeRefund.held, z.payout.amount, z.payout.state, z.payout.account], [12000, 0, 12000, 'account', null]);
  const c = (await w.mails(b.id)).find((m) => m.eventType === 'email.booking_cancelled'); for (const lang of ['th', 'en']) { const t = text(c, lang); assert.match(t, lang === 'th' ? /฿120 \(ทีมงานโอนเข้าบัญชีที่คุณใส่ในหน้าการจอง\)/ : /฿120 \(our team transfers it to the bank account/); assert.doesNotMatch(t, SAME_WAY); }
  const bell = (await R.bells(b)).filter((x) => x.startsWith('ยกเลิกการจองแล้ว')); assert.match(bell[0], /ทีมงานจะโอนคืนค่าจอง ฿120 เข้าบัญชีที่คุณใส่/); assert.doesNotMatch(bell.join(), SAME_WAY); await R.whole();
});
T('C-1119: 120 paid 61 days ago and 30 ten days ago: 30 through Beam, 120 by the team, each said by itself', async () => {
  const b = await paid(0), q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(5))}`, b.who)).json, r = await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(5), expected: { totalAmount: q.totalAmount, due: q.due, freeEnds: q.freeEnds } }); assert.equal(r.status, 202, r.text);
  const d = { ...b, change: r.json.booking.dateChange.id }, late = mock.pay(await R.opened(d)); await R.WAYS.message(d); await R.paidDaysAgo(b, 61); assert.deepEqual([(await mine(b)).cancelNow.refund, (await mine(b)).cancelNow.hand], [15000, 12000]);
  await R.cancel(b); for (let i = 0; i < 3; i++) { await R.run(b); await R.end({ chargeId: late }); } assert.deepEqual([await R.out(b.chargeId), await R.out(late)], [0, 3000]); const z = await mine(b); assert.deepEqual([z.feeRefund.sent, z.feeRefund.hand, z.payout.amount], [3000, 12000, 12000]);
  const c = text((await w.mails(b.id)).find((m) => m.eventType === 'email.booking_cancelled')); assert.match(c, /฿30 \(กำลังคืนเข้าช่องทางที่จ่าย\) · ฿120 \(ทีมงานโอนเข้าบัญชี/); await R.whole();
});
T('C-1360: paid 61 days ago and cancelled too late: nothing goes back either way, and no account is taken', async () => {
  const b = await paid(); await w.owner`update booking.bookings set free_cancel_until = now() - interval '1 hour' where id = ${b.id}`; await R.cancel(b); await R.run(b); assert.deepEqual([await R.states(b), R.asked(b).length, (await mine(b)).payout], [[], 0, undefined]); code(await give(b), 'no_payout_waiting');
});
T('C-1392: the fee pretended and the difference real: two amounts, and nothing calls all of it pretended', async () => {
  const d = await R.dates(), c = mock.pay(await R.opened(d)); await R.WAYS.message(d); const n = (await mine(d)).cancelNow; assert.deepEqual([n.pretend, n.refund - n.pretend, n.hand], [n.refund - d.due, d.due, 0]); await R.cancel(d);
  const m = (await w.mails(d.id)).find((x) => x.eventType === 'email.booking_cancelled'), t = text(m), baht = (x) => `฿${x / 100}`; assert.equal(m.payload.feePretend, undefined); assert.ok(t.includes(`${baht(d.due)} (กำลังคืนเข้าช่องทางที่จ่าย) · ${baht(n.pretend)} (จำลอง ไม่มีเงินจริง)`), t);
  const z = (await mine(d)).feeRefund; assert.deepEqual([z.going, z.pretend], [d.due, n.pretend]); await R.run(d); await R.end({ chargeId: c }); await R.run(d); assert.equal((await mine(d)).feeRefund.pretend, n.pretend);
});
T('new dates that cost less, paid 61 days ago: said before they press, and the 30 waits for an account as the rest would', async () => {
  const b = await paid(), q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json; assert.deepEqual([q.refund, q.refundByHand], [3000, 3000]);
  const r = await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount: q.totalAmount, due: q.due, freeEnds: q.freeEnds, refund: q.refund } }); assert.equal(r.status, 200, r.text); await R.run(b); assert.equal((await mine(b)).payout.amount, 3000);
  const m = text((await w.mails(b.id)).find((x) => x.eventType === 'email.booking_dates_changed')); assert.match(m, /ทีมงานจะโอนคืน ฿30 เข้าบัญชีที่คุณใส่/); assert.doesNotMatch(m, SAME_WAY); assert.ok(!(await R.bells(b)).some((x) => SAME_WAY.test(x)));
  await R.cancel(b); await R.run(b); assert.equal((await mine(b)).payout.amount, 12000, 'one account for both'); await ready2(b);
});
/** every one of them approved, for the same account */
const ready2 = async (b) => { await given(b); await older(b); const all = (await R.sends(b)).filter((s) => s.status === 'manual'), id = (await account(b)).id, items = all.map((s) => ({ id: s.id, amount: Number(s.amount), account: id })); for (const u of [a, b2]) { const r = await adm('/approvals', { items }, u); assert.equal(r.status, 200, r.text); } assert.equal((await mine(b)).payout.state, 'transfer'); };

/* ---------- the account ---------- */
T('C-1362: its owner gives it: saved, the last 4 alone on the page, an email and a bell; the number is in no table, history or answer', async () => {
  const b = await owed(), p = await given(b); assert.deepEqual([p.state, p.account.last4, p.account.bank, p.account.name], ['checking', '6578', 'ธนาคารกสิกรไทย', 'สมชาย ใจดีมาก']); const r = await R.get(`/bookings/${b.ref}`, b.who); assert.doesNotMatch(r.text, /7314826578|731-4-82657|enc:v1|sealed/);
  const [m] = await mails(b, 'account'); assert.match(text(m), /ถ้าไม่ใช่คุณ ให้เปลี่ยนบัญชีในหน้าการจองทันที แล้วแจ้งทีมงาน/); assert.match(text(m), /ธนาคารกสิกรไทย ลงท้าย 6578/); assert.equal(m.payload.bankCode, undefined); assert.ok((await R.bells(b)).some((x) => x.startsWith('บันทึกบัญชีรับเงินคืนแล้ว')));
  const x = await account(b); assert.equal(openAccount(x.sealed, payoutKey()).number, '7314826578'); const tables = await w.owner`select (select count(*) from sys.audit_log t where t::text like '%7314826578%') + (select count(*) from sys.outbox t where t::text like '%7314826578%') + (select count(*) from pay.payout_accounts t where t::text like '%7314826578%') + (select count(*) from core.notifications t where t::text like '%7314826578%') as n`; assert.equal(Number(tables[0].n), 0);
  /* the last 4 are looked for in the history of this booking and this account, ids apart: an id may end in the same 4 */
  const past = await w.owner`select regexp_replace(t::text, '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', '', 'g') as t from sys.audit_log t where t::text like ${`%${b.id}%`} or t::text like ${`%${x.id}%`}`; assert.ok(past.length); for (const h of past) assert.doesNotMatch(h.t, /6578"/);
  const mineData = (await w.api('/me/export', { token: b.who.token })); assert.deepEqual(mineData.json.payoutAccounts.map((y) => y.last4), ['6578']); assert.doesNotMatch(mineData.text, /7314826578|enc:v1/);
});
T('C-1363: not another traveller, not the shop, not signed in, not signed in long ago; nothing is saved, and the shop reads nothing of it', async () => {
  const b = await owed(), other = await R.person(); assert.equal((await give(b, KBANK, other)).status, 404); assert.equal((await w.call(R.app, `/api/bookings/${b.ref}/payout-account`, { method: 'POST', body: KBANK })).status, 401);
  assert.notEqual((await w.shopApi(b.shop, `/bookings/${b.ref}/payout-account`, { method: 'POST', body: KBANK })).status, 200); assert.equal((await give(b, KBANK, w.boss)).status, 404);
  await w.owner`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${b.who.token.split('.')[0]}`; code(await give(b), 'reauth_required'); assert.equal(await account(b), undefined);
  const shop = await w.shopApi(b.shop, `/bookings/${b.ref}`); assert.doesNotMatch(shop.text, /payout|feeRefund/);
  await w.sql.begin(async (tx) => { await tx`select set_config('app.user_id', ${b.who.id ?? ''}, true)`; await assert.rejects(tx.savepoint((sp) => sp`select * from pay.payout_accounts`), /permission denied/); });
  await db.begin(async (tx) => { await assert.rejects(tx.savepoint((sp) => sp`select sealed from pay.payout_accounts`), /permission denied/); await assert.rejects(tx.savepoint((sp) => sp`select pay.open_payout_account(gen_random_uuid(), false)`), /forbidden/); });
});
T('C-1364: another name is refused and said why; in another language it is taken, and the team is told to compare; with no key nothing is taken', async () => {
  const b = await owed(), r = await give(b, { ...KBANK, name: 'มะลิ รักดี' }); assert.deepEqual([r.status, r.json.error], [422, 'name_mismatch']); assert.equal(await account(b), undefined); await given(b, ABROAD); assert.equal((await inList(b)).account.nameMatch, false); assert.equal((await inList(b)).bookedName, 'สมชาย ใจดีมาก');
  await given(b, { ...KBANK, name: 'นาย ใจดีมาก สมชาย' }); assert.equal((await inList(b)).account.nameMatch, true); const all = await w.owner`select replaced_why, last4 from pay.payout_accounts where booking_id = ${b.id} order by created_at`; assert.deepEqual(all.map((x) => [x.replacedWhy, x.last4]), [['changed', '3000'], [null, '6578']], 'the one before is kept');
  code(await give(b, KBANK, b.who, R.appWith(R.runner, {})) && await w.call(w.make({ FEE_PAYMENTS: 'beam-mock', NODE_ENV: 'production', PAYOUT_SECRET_KEY: '', PUBLIC_URL: 'https://example.test' }, {}), `/api/bookings/${b.ref}/payout-account`, { token: b.who.token, method: 'POST', body: KBANK }), 'payout_off');
});
T('changed ten times in a day: enough', async () => { const b = await owed(); for (let i = 0; i < 10; i++) await given(b, { ...KBANK, number: `100000000${i}` }); code(await give(b), 'too_many_accounts'); assert.equal((await account(b)).last4, '0009'); });
T('someone else in the traveller’s account puts in theirs: the traveller has an email, and for 24 hours nobody can approve it; changed back, it starts again', async () => {
  const b = await owed(); await ready(b); assert.equal((await mine(b)).payout.state, 'transfer'); const was = await item(b); await given(b, { ...KBANK, number: '9999999999' });
  assert.match(text((await mails(b, 'account')).at(-1)), /เปลี่ยนบัญชีรับเงินคืนแล้ว/); assert.equal(await state(b), 'wait'); code(await yes(b), 'account_too_new'); code(await yes(b, a, was), 'account_too_new'); code(await done(b), 'not_approved'); await older(b, 23.9); code(await yes(b), 'account_too_new'); await older(b, 0.2); assert.equal((await yes(b)).status, 200); assert.equal(await state(b), 'approve', 'what was said of the one before does not count');
});

/* ---------- approving and paying ---------- */
T('A-0708, A-0709, A-0710: one is not enough; two and a slip: done, one email of the whole 120, and who and what is in the history', async () => {
  const b = await owed(); await given(b); await older(b); assert.equal((await yes(b)).json.items[0].status, 'approve'); code(await yes(b), 'already_approved'); code(await done(b), 'not_approved'); assert.equal((await inList(b)).by.length, 1); code(await yes(b, sup), 'admin_only'); assert.equal((await yes(b, b2)).json.items[0].status, 'transfer');
  code(await done(b, {}, a, null), 'slip_needed'); code(await done(b, {}, a, Buffer.from('not a picture')), 'not_a_document'); assert.equal((await done(b, { bankRef: '' })).status, 422); code(await done(b, { amount: 11900 }), 'items_changed'); code(await done(b, { at: new Date(Date.now() - 3600_000).toISOString() }), 'transfer_time'); code(await done(b, { at: new Date(Date.now() + 3600_000).toISOString() }), 'transfer_time'); code(await done(b, {}, sup), 'admin_only'); assert.equal(await state(b), 'transfer');
  const ref = newRef(), r = await done(b, { bankRef: ` ${ref.toLowerCase()} ` }); assert.deepEqual([r.status, r.json.state], [200, 'done'], r.text); assert.equal((await send(b)).status, 'transferred'); await Promise.all([work(), work(), R.run(b)]); await work();
  const m = await mails(b, 'done'); assert.equal(m.length, 1); assert.match(text(m[0]), /เต็มจำนวน ฿120/); assert.match(text(m[0]), /เราออกค่าโอน/); assert.doesNotMatch(text(m[0]), SAME_WAY); assert.equal((await R.told(b)).length, 0);
  const z = await mine(b); assert.deepEqual([z.feeRefund.handed, z.feeRefund.sent, z.payout.state, z.payout.done[0].amount], [12000, 0, 'done', 12000]); code(await give(b), 'no_payout_waiting');
  const log = await R.one(w.owner`select * from sys.audit_log where action = 'payment.transfer_done' and entity_id = ${r.json.transfer}`); assert.deepEqual([log.after.approvedBy.length, log.after.bankRef, log.after.alone, /^[0-9a-f]{64}$/.test(log.after.slip)], [2, ref, false, true]); assert.equal((await inList(b, '?done=1')).transfer.bankRef, ref);
  const file = await w.admin.request(`/api/admin/money/transfers/slips/${r.json.transfer}`, { headers: { authorization: `Bearer ${a.token}` } }); assert.deepEqual([file.status, file.headers.get('content-type'), file.headers.get('cache-control')], [200, 'image/png', 'private, no-store']); assert.equal((await w.adm(`/money/transfers/slips/${r.json.transfer}`, { token: sup.token })).status, 403); await R.whole();
  const c = await owed(); await ready(c); code(await done(c, { bankRef: ref }), 'bank_ref_used'); assert.equal(await state(c), 'transfer');
});
T('who approves money going out by hand is held to the same as any other: not in the first week, not in the first day of a new way in, not by a backup code', async () => {
  const b = await owed(); await given(b); await older(b); const i = await item(b), way = (at) => w.owner`insert into core.newest_ways (user_id, added_at) values (${a.id}, ${at}) on conflict (user_id) do update set added_at = excluded.added_at`;
  await w.adminFor(a.id, 6); code(await yes(b), 'approver_too_new'); await w.adminFor(a.id, 30); await way(new Date()); code(await yes(b), 'approver_waits'); await way(new Date(Date.now() - 25 * 3600_000));
  const token = a.token.split('.')[0], [{ was }] = await w.owner`select "signInMethod" as was from auth.session where token = ${token}`; await w.owner`update auth.session set "signInMethod" = 'backup_code' where token = ${token}`; code(await yes(b), 'proof_sign_in_required');
  await assert.rejects(db.begin(async (tx) => { await tx`select set_config('app.user_id', ${a.id}, true), set_config('app.sign_in', 'backup_code', true)`; await tx`select pay.approve_transfer(${i.id}, ${i.account}, ${i.amount}, 'ตรวจแล้ว คืนได้')`; }), /proof_sign_in_required/);
  await w.owner`update auth.session set "signInMethod" = ${was} where token = ${token}`; assert.equal((await inList(b)).by.length, 0); assert.equal((await yes(b)).status, 200);
});
T('A-0803: the owner alone, signed in anew for it; what was approved is that account and that amount', async () => {
  const b = await owed(); await given(b); await older(b); await w.owner`select core.set_platform_owner(${a.email}, false)`; await R.past((tx) => tx`update core.platform_owner set owner_since = now() - interval '2 days'`);
  const signIn = async () => { const token = (await w.api('/auth/dev/sign-in', { method: 'POST', body: { email: a.email } })).json.token; await w.owner`update auth.session set "signInMethod" = 'passkey' where token = ${token.split('.')[0]}`; return { token }; };
  code(await yes(b), 'owner_needs_proof'); const i = await item(b), seen = await signIn(); code(await adm('/approvals/ask', { items: [{ ...i, account: b.id }] }, seen), 'items_changed'); const ask = await adm('/approvals/ask', { items: [i] }, seen); assert.equal(ask.status, 201, ask.text);
  code(await adm('/approvals/alone', { ask: ask.json.ask }, seen), 'fresh_sign_in_required'); const r = await adm('/approvals/alone', { ask: ask.json.ask }, await signIn()); assert.deepEqual([r.status, r.json.count], [200, 1], r.text); assert.equal(await state(b), 'transfer');
  const x = await done(b); assert.equal(x.status, 200, x.text); assert.equal((await R.one(w.owner`select after from sys.audit_log where action = 'payment.transfer_done' and entity_id = ${x.json.transfer}`)).after.alone, true);
});
T('the owner asked, and the account was changed before they said yes: nothing is approved', async () => {
  const b = await owed(); await given(b); await older(b); await w.owner`select core.set_platform_owner(${a.email}, false)`; await R.past((tx) => tx`update core.platform_owner set owner_since = now() - interval '2 days'`); const i = await item(b), ask = await adm('/approvals/ask', { items: [i] }); await given(b, { ...KBANK, number: '5555555555' }); await older(b);
  const token = (await w.api('/auth/dev/sign-in', { method: 'POST', body: { email: a.email } })).json.token; await w.owner`update auth.session set "signInMethod" = 'passkey' where token = ${token.split('.')[0]}`; code(await adm('/approvals/alone', { ask: ask.json.ask }, { token }), 'items_changed'); assert.equal(await state(b), 'approve');
});
T('A-0711, A-0727, A-0780: ten days old, whatever became of it at Beam: not by hand, whoever asks and however', async () => {
  const no = async (b) => { const s = await send(b), i = { id: s.id, amount: Number(s.amount) }; code(await give(b), 'no_payout_waiting'); code(await adm(`/money/sends/${s.id}/manual`), 'not_waiting'); const f = new FormData(); f.set('data', JSON.stringify({ items: [{ send: i.id, amount: i.amount }], total: i.amount, account: s.id, bankRef: newRef(), at: new Date().toISOString(), ...why })); f.set('file', new File([slip], 's.png'));
    const r = await w.admin.request('/api/admin/money/transfers/done', { method: 'POST', headers: { authorization: `Bearer ${a.token}` }, body: f }); assert.equal((await r.json()).error, 'not_waiting'); await assert.rejects(w.owner`update pay.fee_refund_sends set status = 'transferred' where id = ${s.id}`, /money_status_order/); };
  const b = await R.paid({}, { extra: at(4) }); await R.cancel(b); await w.worker`select pay.plan_refunds()`; await no(b); await R.run(b); await no(b); await R.end(b); await R.run(b); assert.equal(await R.out(b.chargeId), 12000); await no(b);
  await R.clear(); const lost = await R.paid({}, { extra: at(4) }); await R.cancel(lost); mock.trouble('before', { on: 'refunds' }); await R.run(lost); await R.hoursLater(lost, 13); await R.run(lost); assert.equal((await send(lost)).status, 'unknown'); await no(lost);
  await R.clear(); const refused = await R.paid({ refundEnds: 'not_allowed' }, { extra: at(4) }); await R.cancel(refused); await R.run(refused); assert.equal((await R.states(refused)).length, 2); await no(refused);
});
T('A-0660: refused three times and confirmed with Beam: then by hand, as any other, and never through Beam again', async () => {
  const b = await R.paid({ refundEnds: 'not_allowed' }, { extra: at(4) }); await R.cancel(b); for (let i = 0; i < 6; i++) await R.run(b); const s = await send(b); assert.equal(s.stopReason, 'cannot'); code(await adm(`/money/sends/${s.id}/manual`), 'confirm_first'); assert.equal((await adm(`/money/sends/${s.id}/cannot`)).status, 200); assert.equal((await adm(`/money/sends/${s.id}/manual`)).status, 200);
  const n = R.asked(b).length; await ready(b); assert.equal((await done(b)).status, 200); for (let i = 0; i < 3; i++) await R.run(b); assert.deepEqual([R.asked(b).length, await R.out(b.chargeId)], [n, 0]); await R.whole();
});
/** refused three times, confirmed, and moved to those the team transfers; the first of the three went through at Beam after all */
const moved = async () => { const b = await R.paid({ refundEnds: 'fails' }, { extra: at(4) }); await R.cancel(b); for (let i = 0; i < 6; i++) { await R.run(b); await R.hear(); } const s = await send(b); assert.equal(s.stopReason, 'failed_three'); assert.equal((await adm(`/money/sends/${s.id}/cannot`)).status, 200); assert.equal((await adm(`/money/sends/${s.id}/manual`)).status, 200); return b; };
/** Beam says this of the refund it had called failed · how: 'message', or 'books': no message, seen in its list a day later */
const saysNow = async (b, status = 'SUCCEEDED') => { const first = (await R.sends(b))[0], r = mock.refundsOf(b.chargeId).find((x) => x.refundId === first.providerRefundId); await R.send(mock.sign(status === 'FAILED' ? 'refund.failed' : 'refund.succeeded', JSON.stringify({ ...r, status, failureCode: '' }))); await w.owner`update pay.provider_events set next_attempt_at = clock_timestamp() where processed_at is null and isfinite(next_attempt_at)`; await R.runner.runOnce(); };
const alerts = async (b, what) => (await w.owner`select * from pay.team_alerts where booking_ref = ${b.ref} and what = ${what}`).length;
T('A-0845: Beam says that it went through after it was moved to the team, and approved: over as refunded by Beam, no transfer can be written down, the team hears, 120 in all', async () => {
  const b = await moved(); await ready(b); const i = await item(b); await saysNow(b, 'SUCCEEDED'); assert.deepEqual((await R.states(b)).sort(), ['cancelled', 'failed', 'failed', 'succeeded']); assert.equal(await alerts(b, 'refund_conflict'), 1);
  code(await done(b, { items: [{ send: i.id, amount: i.amount }] }), 'not_waiting');
  await R.run(b); await R.runner.runOnce(); const z = await mine(b); assert.deepEqual([z.feeRefund.sent, z.feeRefund.hand, z.payout], [12000, undefined, undefined]); assert.equal((await R.told(b)).length, 1); await saysNow(b, 'SUCCEEDED'); assert.equal((await R.told(b)).length, 1); await R.whole();
});
T('the same after it was transferred: nothing is changed by itself, every admin hears that they may have it twice, and a person closes it', async () => {
  const b = await moved(); await ready(b); assert.equal((await done(b)).status, 200); await saysNow(b, 'SUCCEEDED'); await saysNow(b, 'SUCCEEDED'); assert.equal((await send(b)).status, 'transferred'); assert.equal(await alerts(b, 'refund_twice'), 1); const all = async () => (await w.adm('/money/transfers', { token: a.token })).json.twice.filter((x) => x.ref === b.ref), [t] = await all(); assert.equal(t.amount, 12000); assert.match(t.refund, /^re_/);
  code(await adm(`/money/transfers/twice/${t.transfer}/done`, { amount: 12000 }, sup), 'admin_only'); assert.equal((await adm(`/money/transfers/twice/${t.transfer}/done`, { amount: 12000 })).status, 200); assert.deepEqual(await all(), []); code(await adm(`/money/transfers/twice/${t.transfer}/done`, { amount: 12000 }), 'not_waiting'); assert.equal((await R.told(b)).length, 0); await R.whole();
});
T('Beam says it at the same moment as the transfer is written down: refunded once, or said to be twice; and with its message lost, its own list says it', async () => {
  for (let i = 0; i < 4; i++) { const b = await moved(); await ready(b); const [r] = await Promise.all([done(b), saysNow(b, 'SUCCEEDED')]); await saysNow(b, 'SUCCEEDED'); if (r.json.error === 'confirm_needed') assert.equal((await done(b, { confirmed: r.json.why })).status, 200, 'heard while the number was open'); if (r.status === 200 || r.json.error === 'confirm_needed') assert.equal(await alerts(b, 'refund_twice'), 1); else { code(r, 'not_waiting'); assert.ok((await R.states(b)).includes('succeeded')); } }
  const c = await moved(), first = (await R.sends(c))[0], [run] = await R.past((tx) => tx`insert into pay.book_runs (provider, mode, day, status, finished_at) values ('beam', 'mock', '1999-01-01', 'done', now()) on conflict do nothing returning id`); await R.past((tx) => tx`insert into pay.book_diffs (provider, mode, kind, about, type, ours, theirs, fee_charge_id, send_id, last_run_id) values ('beam', 'mock', 'state', ${first.providerRefundId}, 'REFUND', 12000, 12000, ${first.feeChargeId}, ${first.id}, ${run.id})`);
  await work(); assert.ok((await R.states(c)).includes('succeeded')); assert.equal((await send(c)).status, 'cancelled'); await R.past((tx) => tx`update pay.book_diffs set resolved_at = now() where send_id = ${first.id}`);
});
T('on its way at Beam after all, and no end yet: held, neither approved nor paid; failed again, it waits for the team as before', async () => {
  const b = await moved(); await ready(b); const first = (await R.sends(b))[0], hears = (status) => createRefunds({ worker: w.worker, pay: R.pay }).hear({ id: null, resourceId: first.providerRefundId, resourceStatus: status, sourceId: b.chargeId, amount: 12000, referenceId: first.id }, false); await hears('PENDING'); assert.equal(await state(b), 'held'); code(await done(b), 'not_waiting'); await hears('FAILED'); assert.equal(await state(b), 'transfer'); assert.equal((await done(b)).status, 200);
});
T('the list of what is owed has no button that is refused: one the team transfers has none of them, and says at which step it is', async () => {
  const of = async (b) => (await w.adm('/refunds', { token: a.token })).json.items.find((x) => x.ref === b.ref), b = await moved(), x = await of(b); assert.deepEqual([x.reason, x.hand, x.can], ['cannot', 'account', []]); for (const what of ['retry', 'cannot', 'manual']) code(await adm(`/money/sends/${x.id}/${what}`), 'not_waiting'); const c = await owed(), y = await of(c); assert.deepEqual([y.reason, y.hand, y.can], ['over_days', 'account', []]);
});
T('A-0838, A-0839: the same bank reference for two of them at once: one; the same one written down by two at once, over and over: once, and one email', async () => {
  const [x, y] = [await owed(), await owed()]; await ready(x); await ready(y); const ref = newRef(), rs = await Promise.all([done(x, { bankRef: ref }), done(y, { bankRef: ref }, b2)]); assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]); assert.equal(rs.find((r) => r.status === 409).json.error, 'bank_ref_used'); assert.deepEqual([await state(x), await state(y)].sort(), ['done', 'transfer']);
  for (let i = 0; i < 20; i++) { const b = await owed(); await ready(b); await open(b); const two = await Promise.all([done(b), done(b, {}, b2)]); assert.equal(two.filter((r) => r.status === 200).length, 1); await Promise.all([work(), work()]); assert.equal((await mails(b, 'done')).length, 1); }
});
T('A-0713: in the queue on day 59, and two days pass: it moves to those the team transfers, whoever says yes', async () => {
  const cap = await R.set('money.refund_day_cap', 0); try { const b = await paid(59); await R.cancel(b); await R.run(b); assert.equal((await send(b)).status, 'needs_approval'); await R.paidDaysAgo(b, 61); const s = await send(b); await adm('/approvals', { items: [{ id: s.id, amount: 12000 }] }, a); await adm('/approvals', { items: [{ id: s.id, amount: 12000 }] }, b2); await R.run(b); await R.run(b); assert.deepEqual([await state(b), R.asked(b).length], ['account', 0]); } finally { await w.set('money.refund_day_cap', cap); }
});
T('A-0712: done once: twice at once by two people with two slips, sent through Beam as well: 120 in all', async () => {
  const b = await owed(); await ready(b); await open(b); const rs = await Promise.all([done(b), done(b, {}, b2), done(b), R.run(b)]); assert.equal(rs.slice(0, 3).filter((r) => r.status === 200).length, 1, rs.slice(0, 3).map((r) => r.text).join()); assert.ok(rs.slice(0, 3).every((r) => r.status === 200 || ['confirm_needed', 'answer_for'].includes(r.json.error)));
  code(await done(b), 'confirm_needed'); await assert.rejects(w.owner`update pay.fee_refund_sends set status = 'ready' where id = ${(await send(b)).id}`, /money_status_order/); for (let i = 0; i < 3; i++) await R.run(b); assert.deepEqual([await R.out(b.chargeId), R.asked(b).length, (await w.owner`select 1 from pay.hand_transfers where send_id = ${(await send(b)).id}`).length], [0, 0, 1]);
  const { readdirSync } = await import('node:fs'); assert.equal(readdirSync(join(dir, '.private', 'slips', (await send(b)).id)).length, 1, 'the slips of those refused are not kept');
});
T('the account changed at the same moment as the second yes, and as the transfer is written down: one or the other, never a transfer to what nobody approved', async () => {
  for (let i = 0; i < 6; i++) { const b = await owed(); await given(b); await older(b); await yes(b); const x = await item(b), rs = await Promise.all(i % 2 ? [give(b, { ...KBANK, number: '5555555555' }), yes(b, b2, x)] : [yes(b, b2, x), give(b, { ...KBANK, number: '5555555555' })]); assert.ok(rs.every((r) => [200, 409].includes(r.status)), rs.map((r) => r.text).join()); assert.equal(await state(b), 'wait'); code(await done(b), 'not_approved'); }
  const c = await owed(); await ready(c); const i = await item(c); assert.equal((await open(c)).status, 200); await unlock(c); const before = new Date().toISOString(); await given(c, { ...KBANK, number: '5555555555' }); code(await done(c, { account: i.account, at: before }), 'confirm_needed'); const r = await done(c, { account: i.account, at: before, confirmed: ['account_changed'] }); assert.equal(r.status, 200, `the money had gone out before the change: ${r.text}`); assert.equal((await mine(c)).payout.done[0].last4, '6578');
});
T('it does not go through, or comes back later: asked for another account by one email, and all of it is approved again', async () => {
  const b = await owed(); await work(); await ready(b); const i = await item(b), r = await adm(`/money/transfers/${i.id}/failed`, { account: i.account }); assert.deepEqual([r.status, r.json.state], [200, 'account'], r.text); await work(); await work(); assert.equal((await mails(b, 'failed')).length, 1); assert.match(text((await mails(b, 'failed'))[0]), /ธนาคารไม่รับการโอน/); assert.equal((await mine(b)).payout.failed, true); for (const confirmed of [[], ['said_failed']]) code(await done(b, { account: i.account, confirmed }), 'never_opened');
  await ready(b, { ...KBANK, number: '2222222222' }); const j = await item(b); assert.equal((await done(b)).status, 200); await work(); code(await adm(`/money/transfers/${j.id}/failed`, { account: j.account }), 'not_waiting'); assert.equal((await adm(`/money/transfers/${j.id}/failed`, { account: j.account, transfer: await batchOf(j.id) })).json.state, 'account'); assert.deepEqual([(await send(b)).status, (await send(b)).finishedAt], ['manual', null]); await work(); assert.equal((await mails(b, 'failed')).length, 2); assert.equal((await inList(b)).failed.length, 2);
  code(await adm(`/money/transfers/${j.id}/failed`, { account: j.account }), 'not_waiting'); await ready(b, { ...KBANK, number: '3333333333' }); assert.equal((await done(b)).status, 200); await work(); assert.equal((await mails(b, 'done')).length, 2); await R.whole();
});
T('the number is opened by an admin signed in lately, and each time is in the history; support never; not after it is cleared', async () => {
  const b = await owed(); await given(b, ABROAD); const x = await account(b), open = (who) => R.answering(() => adm(`/money/payout-accounts/${x.id}/open`, {}, who)); code(await open(sup), 'admin_only'); code(await open(a), 'open_after_yes'); await older(b); code(await open(a), 'open_after_yes'); await yes(b); code(await open(a), 'open_after_yes'); await yes(b, b2); const r = await open(a); assert.deepEqual([r.json.number, r.json.swift, r.json.address, r.json.country], ['DE89370400440532013000', 'DEUTDEFF', '1 Main Street, Berlin', 'DE']); assert.equal((await open(b2)).json.error, 'being_transferred'); assert.equal((await adm(`/money/payout-accounts/${x.id}/open`, { again: true }, b2)).status, 200);
  const log = await w.owner`select actor_user_id, after from sys.audit_log where action = 'payment.payout_opened' and entity_id = ${x.id} order by created_at`; assert.deepEqual(log.map((l) => l.actorUserId), [a.id, b2.id]); assert.doesNotMatch(JSON.stringify([...log]), /3000|DE89/); const l = await w.adm('/money/transfers', { token: a.token }); assert.doesNotMatch(l.text, /DE89|enc:v1/); assert.equal((await w.adm('/money/transfers', { token: sup.token })).status, 403);
  await w.owner`update auth.session set "createdAt" = now() - interval '11 minutes' where token = ${b2.token.split('.')[0]}`; code(await open(b2), 'reauth_required'); await w.owner`update auth.session set "createdAt" = now() where token = ${b2.token.split('.')[0]}`;
});
T('disputed with their bank while it waits: held, not approved and not paid; and the team’s way out of it is the same as for any other', async () => {
  const b = await owed(); await ready(b); const [c] = await w.owner`select id from pay.fee_charges where charge_id = ${b.chargeId}`; await w.worker`select pay.note_dispute(${c.id}, 'ch_x|2026-01-01T00:00:00.000Z|12000')`; assert.equal(await state(b), 'held'); code(await done(b), 'not_waiting'); code(await yes(b), 'not_waiting'); assert.equal((await mine(b)).payout, undefined); assert.equal((await mine(b)).feeRefund.held, 12000); await R.whole();
});

/* ---------- with nobody waiting ---------- */
T('asked at once, then after 3, 7, 14 and 30 days, and no more; each once, however many copies; none once it is given', async () => {
  const b = await owed(); await Promise.all([work(), work(), work()]); assert.deepEqual((await mails(b, 'ask')).map((m) => m.payload.step), [0]); assert.match(text((await mails(b, 'ask'))[0]), /เราไม่ขอเลขบัญชีทางแชต LINE หรืออีเมล/);
  const later = (days) => R.past(async (tx) => { await tx`update pay.fee_refund_sends set manual_at = manual_at - make_interval(days => ${days}) where booking_id = ${b.id}`; await tx`update pay.payout_nudges set since = since - make_interval(days => ${days}) where booking_id = ${b.id}`; });
  for (const [days, steps] of [[2, [0]], [1, [0, 3]], [12, [0, 3, 14]], [20, [0, 3, 14, 30]], [100, [0, 3, 14, 30]]]) { await later(days); await work(); await work(); assert.deepEqual((await mails(b, 'ask')).map((m) => m.payload.step), steps); } assert.equal(await state(b), 'account', 'still owed'); assert.ok((await R.bells(b)).some((x) => x.startsWith('ใส่บัญชีรับเงินคืน')));
  const c = await owed(); await given(c); await R.past((tx) => tx`update pay.fee_refund_sends set manual_at = manual_at - interval '8 days' where booking_id = ${c.id}`); await work(); assert.ok(!(await mails(c, 'ask')).some((m) => m.payload.step > 0));
});
T('the full number goes 180 days after the transfer, and of one no longer used 180 days after that; not while it waits', async () => {
  const b = await owed(); await given(b, { ...KBANK, number: '1111111111' }); await ready(b); assert.equal((await done(b)).status, 200); const clear = () => w.worker`select pay.clear_payout_accounts()`, kept = async (x) => (await w.owner`select sealed is not null as k from pay.payout_accounts where booking_id = ${x.id} order by created_at`).map((y) => y.k);
  const c = await owed(); await given(c); const ago = (days) => R.past(async (tx) => { const t = tx`make_interval(days => ${days})`; await tx`update pay.payout_accounts set created_at = created_at - ${t}, replaced_at = replaced_at - ${t} where booking_id in ${tx([b.id, c.id])}`; await tx`update pay.hand_transfers set created_at = created_at - ${t} where send_id in (select id from pay.fee_refund_sends where booking_id = ${b.id})`; });
  await ago(178); await clear(); assert.deepEqual([await kept(b), await kept(c)], [[true, true], [true]]); await ago(3); await clear(); assert.deepEqual([await kept(b), await kept(c)], [[false, false], [true]]); assert.equal((await account(b)).last4, '6578'); code(await adm(`/money/payout-accounts/${(await account(b)).id}/open`), 'account_cleared');
});
/* ---------- one transfer for several, and what is out of the ordinary ---------- */
/** two refunds of one booking: 30 for new dates that cost less, and the 120 · approved for one account */
const both = async (b = null) => { b ??= await paid(); const q = (await R.get(`/bookings/${b.ref}/change-dates?${new URLSearchParams(at(3))}`, b.who)).json, r = await R.post(`/bookings/${b.ref}/change-dates`, b.who, { ...at(3), expected: { totalAmount: q.totalAmount, due: q.due, freeEnds: q.freeEnds, refund: q.refund } }); assert.equal(r.status, 200, r.text); await R.run(b); await R.cancel(b); await R.run(b); await ready2(b); return b; };
const are = async (b) => (await R.sends(b)).map((x) => x.status), items = async (b) => (await R.sends(b)).filter((s) => ['manual', 'transferred'].includes(s.status)).map((s) => ({ send: s.id, amount: Number(s.amount) })), open = async (b, who = a) => { const path = `/money/payout-accounts/${(await account(b)).id}/open`; return R.answering(() => adm(path, {}, who)); };
/** the hour in which the traveller cannot change it is over */
const unlock = (b) => R.past((tx) => tx`update pay.payout_accounts set opened_at = opened_at - interval '61 minutes' where booking_id = pay.payout_home(${b.id})`);
const close = (b) => w.api('/me/delete', { method: 'POST', token: b.who.token, body: { confirm: 'DELETE' } }), told = async (what, b) => (await w.owner`select payload from sys.outbox where event_type = 'email.staff_hand_transfer' and payload ->> 'what' = ${what} and payload ->> 'ref' = ${b.ref}`).map((x) => x.payload), admins = async () => (await w.owner`select u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.archived_at is null`).map((x) => x.email).sort();
T('one transfer at the bank for both refunds of a booking: one slip, one reference and one email of 120; all or none; and that reference never again', async () => {
  const b = await both(), all = await items(b), ref = newRef(); assert.deepEqual(all.map((x) => x.amount).sort((x, y) => x - y), [3000, 9000]); const total = 12000;
  for (const [over, c] of [[{ items: all, total: 11900 }, 'wrong_total'], [{ items: all, total: 12100 }, 'wrong_total'], [{ items: [all[0], { ...all[1], amount: all[1].amount - 100 }], total: total - 100 }, 'items_changed']]) code(await done(b, over), c); assert.equal((await done(b, { items: [all[0], all[0]], total })).status, 422);
  const other = await owed(); await ready(other); const o = await item(other); code(await done(b, { items: [...all, { send: o.id, amount: o.amount }], total: total + o.amount }), 'items_changed'); assert.deepEqual([await are(b), (await w.owner`select 1 from pay.hand_transfers where bank_ref = ${ref}`).length], [['manual', 'manual'], 0]);
  await open(b); const rs = await Promise.all([done(b, { items: all, total, bankRef: ref }), done(b, { items: [...all].reverse(), total }, b2)]); assert.equal(rs.filter((r) => r.status === 200).length, 1, rs.map((r) => r.text).join()); assert.deepEqual(await are(b), ['transferred', 'transferred']); const r = rs.find((x) => x.status === 200);
  await Promise.all([work(), work()]); const m = await mails(b, 'done'); assert.equal(m.length, 1); assert.match(text(m[0]), /เต็มจำนวน ฿120 /); const p = (await mine(b)).payout; assert.deepEqual([p.state, p.done.length, p.done[0].amount], ['done', 1, 12000]);
  const rows = (await list('?done=1')).filter((x) => x.ref === b.ref); assert.deepEqual([rows.length, new Set(rows.map((x) => x.transfer.batch)).size, Number(rows[0].transfer.total)], [2, 1, 12000]); const log = await R.one(w.owner`select after from sys.audit_log where action = 'payment.transfer_done' and entity_id = ${r.json.transfer}`); assert.deepEqual([log.after.amount, log.after.items, log.after.approvedBy.length], [12000, 2, 2]);
  const used = rows[0].transfer.bankRef; code(await done(other, { bankRef: used }), 'bank_ref_used'); await R.whole();
});
T('one of them not approved: none is written down; and the same reference for the second refund of the same account by itself is refused', async () => {
  const b = await both(), all = await items(b), ref = newRef(); assert.equal((await done(b, { items: [all[0]], total: all[0].amount, bankRef: ref })).status, 200); code(await done(b, { items: [all[1]], total: all[1].amount, bankRef: ref }), 'bank_ref_used'); code(await done(b, { items: all, total: 12000 }), 'confirm_needed'); assert.equal((await done(b, { items: [all[1]], total: all[1].amount })).status, 200);
  const c = await paid(), q = (await R.get(`/bookings/${c.ref}/change-dates?${new URLSearchParams(at(3))}`, c.who)).json; await R.post(`/bookings/${c.ref}/change-dates`, c.who, { ...at(3), expected: { totalAmount: q.totalAmount, due: q.due, freeEnds: q.freeEnds, refund: q.refund } }); await R.run(c); await ready(c); await R.cancel(c); await R.run(c); const two = await items(c); assert.equal(two.length, 2); code(await done(c, { items: two, total: 12000 }), 'not_approved'); assert.deepEqual(await are(c), ['manual', 'manual']);
});
T('the one transfer comes back: both refunds wait again, for another account and new approvals, and they are asked by one email for the whole', async () => {
  const b = await both(), all = await items(b); assert.equal((await done(b, { items: all, total: 12000 })).status, 200); await work(); const r = await adm(`/money/transfers/${all[0].send}/failed`, { account: (await account(b)).id, transfer: await batchOf(all[0].send) }); assert.deepEqual([r.status, r.json.state], [200, 'account'], r.text); assert.deepEqual(await are(b), ['manual', 'manual']);
  assert.equal((await w.owner`select 1 from pay.hand_transfers where send_id = any(${all.map((x) => x.send)}) and bounced_at is not null`).length, 2); await work(); await work(); const m = await mails(b, 'failed'); assert.deepEqual([m.length, m[0].payload.amount], [1, 12000]); await ready2(b); assert.equal((await done(b, { items: all, total: 12000 })).status, 200); await R.whole();
});
T('transferred, Beam says that it went back as well, and then the transfer comes back: they have it from Beam, and it is not transferred again', async () => {
  const b = await moved(); await ready(b); const i = await item(b); assert.equal((await done(b)).status, 200); await saysNow(b, 'SUCCEEDED'); assert.equal((await adm(`/money/transfers/${i.id}/failed`, { account: i.account, transfer: await batchOf(i.id) })).status, 200); assert.ok((await R.states(b)).includes('succeeded')); assert.equal((await send(b)).status, 'cancelled'); code(await done(b, { items: [{ send: i.id, amount: i.amount }], account: i.account }), 'confirm_needed'); assert.deepEqual((await w.adm('/money/transfers', { token: a.token })).json.twice.filter((x) => x.ref === b.ref), []); await R.whole();
});
T('the ways in of one who approved were cleared: their yes is not counted and not shown; they may say it again, and are still one person', async () => {
  const b = await owed(); await given(b); await older(b); await yes(b); const clear = () => R.past((tx) => tx`update core.platform_staff set ways_cleared_at = clock_timestamp(), sign_in_ready_at = coalesce(sign_in_ready_at, now() - interval '30 days') where user_id = ${a.id}`), was = await R.one(w.owner`select ways_cleared_at as at from core.platform_staff where user_id = ${a.id}`);
  try {
    await clear(); assert.deepEqual([(await inList(b)).by.length, (await inList(b)).mine], [0, false]); assert.equal((await yes(b, b2)).json.items[0].status, 'approve'); assert.equal((await yes(b)).json.items[0].status, 'transfer'); code(await yes(b), 'not_waiting'); assert.deepEqual([(await inList(b)).by.length, (await inList(b)).mine], [2, true]);
    const c = await owed(); await given(c); await older(c); await yes(c); await clear(); assert.equal((await yes(c)).json.items[0].status, 'approve', 'one person twice is one'); code(await yes(c), 'already_approved'); assert.equal((await inList(c)).by.length, 1); assert.equal(await state(b), 'approve'); code(await done(b), 'not_approved');
    assert.equal((await yes(b)).json.items[0].status, 'transfer'); const r = await done(b); assert.equal(r.status, 200, r.text); assert.equal((await R.one(w.owner`select after from sys.audit_log where action = 'payment.transfer_done' and entity_id = ${r.json.transfer}`)).after.approvedBy.length, 2);
  } finally { await R.past((tx) => tx`update core.platform_staff set ways_cleared_at = ${was.at} where user_id = ${a.id}`); }
});
T('the number was opened to transfer: for an hour the traveller cannot change the account, and the page says until when; after that they can', async () => {
  const b = await owed(); await ready(b); assert.equal((await mine(b)).payout.lockedUntil, null); assert.equal((await open(b)).status, 200); const p = (await mine(b)).payout, left = new Date(p.lockedUntil) - Date.now(); assert.ok(left > 59 * 60_000 && left <= 3600_000, p.lockedUntil);
  const r = await give(b); assert.deepEqual([r.status, r.json.error, new Date(r.json.until) - new Date(p.lockedUntil)], [409, 'account_in_use', 0]); assert.equal(await state(b), 'transfer'); await R.past((tx) => tx`update pay.payout_accounts set opened_at = opened_at - interval '61 minutes' where booking_id = ${b.id}`); assert.equal((await mine(b)).payout.lockedUntil, null); await given(b); assert.equal(await state(b), 'wait');
  for (let i = 0; i < 6; i++) { const c = await owed(); await ready(c); const rs = await Promise.all(i % 2 ? [open(c), give(c)] : [give(c), open(c)]), [o, g] = i % 2 ? rs : [rs[1], rs[0]]; assert.equal([o, g].filter((x) => x.status === 200).length, 1, `${o.text} ${g.text}`); code(o.status === 200 ? g : o, o.status === 200 ? 'account_in_use' : 'open_after_yes'); }
  const d = await owed(); await ready(d); await open(d); const i = await item(d); assert.equal((await adm(`/money/transfers/${i.id}/failed`, { account: i.account })).status, 200); assert.equal((await give(d)).status, 200, 'it did not go through: another may be given at once');
});
T('it went to the account they had before they changed it: written down as it was only when confirmed, every admin hears, and they see which account', async () => {
  const b = await owed(); await ready(b); const i = await item(b); await open(b); await unlock(b); await given(b, { ...KBANK, number: '5555555555' }); const asked = await done(b, { account: i.account }); assert.deepEqual([asked.status, asked.json.error, asked.json.why], [409, 'confirm_needed', ['account_changed']]); assert.deepEqual(await told('changed', b), []); const r = await done(b, { account: i.account, confirmed: asked.json.why }); assert.equal(r.status, 200, r.text);
  const m = await told('changed', b); assert.deepEqual(m.map((x) => x.to).sort(), await admins()); for (const lang of ['th', 'en']) { const t = render('email.staff_hand_transfer', { ...m[0], lang }, SITE); assert.match(t.text, /฿120/); assert.ok(t.text.includes(b.ref)); assert.doesNotMatch(t.subject + t.text, /undefined|null|6578|5555/); }
  await work(); assert.match(text((await mails(b, 'done'))[0]), /ลงท้าย 6578/); assert.equal((await mine(b)).payout.done[0].last4, '6578'); assert.equal((await inList(b, '?done=1')).transfer.oldAccount, true); const c = await owed(); await ready(c); await done(c, { confirmed: ['account_changed'] }); assert.equal((await inList(c, '?done=1')).transfer.oldAccount, false); assert.deepEqual(await told('changed', c), []);
});
T('a middle name or an initial: taken, and the team is told to compare', async () => { const b = await owed(); await given(b, { ...KBANK, name: 'นาย ส. ใจดีมาก' }); assert.equal((await inList(b)).account.nameMatch, false); code(await give(b, { ...KBANK, name: 'ก. ใจดีมาก' }), 'name_mismatch'); });
T('the traveller closes their account: not while the team has money to transfer, and how much is said, account given or not; transferred, they can', async () => {
  const b = await owed(), r = await close(b); assert.deepEqual([r.status, r.json.error, r.json.amount], [409, 'refund_waiting', 12000]); await ready(b); code(await close(b), 'refund_waiting'); assert.equal((await done(b)).status, 200); assert.equal((await close(b)).status, 200); await work(); const [m] = await mails(b, 'done'); assert.ok(m.payload.to.includes('@') && !m.payload.to.startsWith('deleted-')); assert.match(text(m), /#\/help/);
});
T('it comes back after they closed their account: an admin gives the account they tell, says how they were known, and is not one of the two; nobody else’s account can be given so', async () => {
  const enter = (id, x = {}, who = a) => adm(`/money/transfers/${id}/account`, { ...KBANK, number: '8888888888', reason: 'โทรกลับเบอร์ในการจองและถามเลขการจอง', ...x }, who), open1 = await owed(), j = await item(open1); code(await enter(j.id), 'customer_gives_it'); await ready(open1); await adm(`/money/transfers/${j.id}/failed`, { account: (await account(open1)).id }); code(await enter(j.id), 'customer_gives_it');
  const b = await owed(); await ready(b); const i = await item(b); assert.equal((await done(b)).status, 200); assert.equal((await close(b)).status, 200); code(await enter(i.id), 'not_waiting'); assert.equal((await adm(`/money/transfers/${i.id}/failed`, { account: i.account, transfer: await batchOf(i.id) })).json.state, 'account'); await work(); const f = text((await mails(b, 'failed'))[0]); assert.match(f, /บัญชีเว็บของคุณปิดไปแล้ว/); assert.match(f, /#\/help/); assert.doesNotMatch(f, /#\/trips/); assert.equal((await inList(b)).canEnter, true);
  code(await enter(i.id, {}, sup), 'admin_only'); assert.equal((await enter(i.id, { reason: '' })).status, 422); code(await enter(i.id, { name: 'มะลิ รักดี' }), 'name_mismatch'); const r = await enter(i.id); assert.deepEqual([r.status, r.json.state], [200, 'wait'], r.text);
  const m = await told('entered', b); assert.deepEqual(m.map((x) => x.to).sort(), await admins()); assert.match(render('email.staff_hand_transfer', { ...m[0], lang: 'th' }, SITE).text, /ยืนยันตัวลูกค้าโดย: โทรกลับเบอร์ในการจอง/); assert.match(text((await mails(b, 'account')).at(-1)), /ทีมงานจึงบันทึกบัญชีธนาคารนี้ให้/); const log = await R.one(w.owner`select * from sys.audit_log where action = 'payment.payout_entered' and actor_user_id = ${a.id} order by id desc limit 1`); assert.match(log.reason, /โทรกลับเบอร์/); assert.doesNotMatch(JSON.stringify(log), /8888/);
  code(await yes(b, b2), 'account_too_new'); await older(b); code(await yes(b), 'you_entered_it'); assert.equal((await yes(b, b2)).json.items[0].status, 'approve'); const x = (await inList(b)).account; assert.deepEqual([x.mayApprove, !!x.enteredBy, x.enteredReason.length > 5], [false, true, true]); code(await done(b), 'not_approved');
  const c3 = await w.newUser('hand'); await w.owner`insert into core.platform_staff (user_id, role) values (${c3.id}, 'admin')`; await w.adminFor(c3.id, 30); try { assert.equal((await yes(b, c3)).json.items[0].status, 'transfer'); assert.equal((await done(b)).status, 200); await R.whole(); } finally { await w.owner`update core.platform_staff set archived_at = now() where user_id = ${c3.id}`; }
});
T('closed while it was still going back through Beam, and then it could not: an admin may give the account, though none came back; and in place of an old one of theirs', async () => {
  const enter = (id, x = {}) => adm(`/money/transfers/${id}/account`, { ...KBANK, number: '8888888888', reason: 'โทรกลับเบอร์ในการจองและถามเลขการจอง', ...x }), b = await R.paid({ refundEnds: 'not_allowed' }, { extra: at(4) }); await R.cancel(b); await R.run(b); assert.equal((await close(b)).status, 200, 'nothing waits for the team yet');
  for (let i = 0; i < 6; i++) await R.run(b); const s = await send(b); assert.equal((await adm(`/money/sends/${s.id}/cannot`)).status, 200); assert.equal((await adm(`/money/sends/${s.id}/manual`)).status, 200); await work(); assert.match(text((await mails(b, 'ask'))[0]), /#\/help/); assert.equal((await inList(b)).canEnter, true); assert.equal((await enter(s.id)).json.state, 'wait');
  await R.past((tx) => tx`update pay.payout_accounts set entered_by = null, entered_reason = null where booking_id = ${b.id}`); assert.equal((await enter(s.id, { number: '7777777777' })).json.state, 'wait'); await older(b); code(await yes(b), 'you_entered_it'); assert.equal((await told('entered', b)).length, 2 * (await admins()).length); assert.equal((await account(b)).last4, '7777');
});
T('moved to another shop: the account is given on the booking they have now, whichever it is asked by', async () => {
  const b = await paid(), other = await R.shopAt(1); assert.equal((await R.R.step(b, 'cannot-supply', { reason: 'รถเสียก่อนวันรับ' })).status, 200); const m = await R.post(`/bookings/${b.ref}/move`, b.who, { shop: other.slug, lines: [{ model: other.model, plan: 'flex', qty: 1 }] }); assert.equal(m.status, 201, m.text); const z = { ...b, shop: other, ref: m.json.booking.refNo, id: m.json.booking.id };
  await R.cancel(z); await R.run(z); assert.equal((await mine(z)).payout.amount, 12000); await given(b); assert.equal((await mine(z)).payout.account.last4, '6578'); await older(z); for (const u of [a, b2]) assert.equal((await yes(z, u)).status, 200); assert.equal((await done(z)).status, 200);
});
T('written past the functions: no transfer without a yes, a slip, the right amount or the right account; no row is taken away; the worker and the site cannot write', async () => {
  const b = await owed(); await given(b); const i = await item(b), row = (over = {}) => ({ send_id: i.id, account_id: i.account, amount: 12000, status: 'done', bank_ref: newRef(), slip_key: `private/slips/${i.id}/${i.id}.png`, slip_sha256: 'a'.repeat(64), transferred_at: new Date(), reason: 'ทดสอบ', ...over }), put = (o, on = w.owner) => on`insert into pay.hand_transfers ${on(row(o))}`;
  await assert.rejects(put(), /transfer_not_approved/); await assert.rejects(w.owner`update pay.fee_refund_sends set status = 'transferred' where id = ${i.id}`, /transfer_first/); await older(b); for (const u of [a, b2]) await yes(b, u); await assert.rejects(put(), /transfer_not_approved/, 'approved, and its number never opened'); assert.equal((await open(b)).status, 200); await assert.rejects(put({ slip_key: null }), /hand_transfers_proof/); await assert.rejects(put({ bank_ref: null }), /hand_transfers_proof/); await assert.rejects(put({ amount: 11000 }), /transfer_other/);
  for (const on of [w.worker, w.sql, db]) for (const q of [() => put({}, on), () => on`insert into pay.hand_approvals (send_id, account_id, amount) values (${i.id}, ${i.account}, 12000)`, () => on`update pay.payout_accounts set last4 = '0000'`]) await assert.rejects(q(), /permission denied/);
  await assert.rejects(w.owner`delete from pay.payout_accounts where id = ${i.account}`); await assert.rejects(w.owner`update pay.payout_accounts set holder_name = 'x' where id = ${i.account}`, /money_row_fixed/);
});
T('more wait than are shown: the oldest first, how many are left out is said, and all of them can be asked for', async () => {
  for (let i = 0; i < 3; i++) await owed(); const get = async (q) => (await w.adm(`/money/transfers${q}`, { token: a.token })).json, all = await get('?limit=5000'), few = await get('?limit=2'); assert.equal(all.more, 0); assert.ok(all.items.length >= 3);
  assert.deepEqual([few.items.map((x) => x.send), few.more], [all.items.slice(0, 2).map((x) => x.send), all.items.length - 2]); assert.deepEqual(few.total, all.total); assert.equal(few.items[0].n, undefined); for (const bad of ['0', '5001', 'x']) assert.equal((await w.adm(`/money/transfers?limit=${bad}`, { token: a.token })).status, 422, bad);
});
T('answered as transferred, and the money of that transfer came back: said beside that answer, with when and why; of a later transfer that holds, and of any other answer, nothing', async () => {
  const b = await owed(); await ready(b); const i = await item(b), rows = async () => (await list('?opened=1')).filter((x) => x.ref === b.ref); assert.equal((await open(b)).status, 200); assert.equal((await rows())[0].bounced, null);
  assert.equal((await done(b)).status, 200); assert.deepEqual((await rows()).map((x) => [x.outcome, x.bounced]), [['sent', null]]); const r = await adm(`/money/transfers/${i.id}/failed`, { account: i.account, transfer: await batchOf(i.id), reason: 'ธนาคารคืนเงินกลับมา' }); assert.equal(r.status, 200, r.text);
  const [x] = await rows(); assert.deepEqual([x.outcome, x.bounced.reason, x.state], ['sent', 'ธนาคารคืนเงินกลับมา', 'account']); assert.ok(new Date(x.bounced.at) >= new Date(x.endedAt));
  await ready(b, { ...KBANK, number: '5555555555' }); assert.equal((await open(b)).status, 200); assert.equal((await done(b)).status, 200); const all = await rows(); assert.deepEqual(all.map((y) => [y.account.last4, !!y.bounced]).sort(), [['5555', false], ['6578', true]]);
  const c = await owed(); await ready(c); const k = await item(c); assert.equal((await open(c)).status, 200); assert.equal((await adm(`/money/payout-accounts/${k.account}/not-sent`)).status, 200); assert.equal((await list('?opened=1')).find((y) => y.ref === c.ref).bounced, null);
});
T('every opening: those with no word yet first, the longest first; then those answered, the latest answer first, whenever they were opened', async () => {
  const x = [], no = async (b) => adm(`/money/payout-accounts/${(await account(b)).id}/not-sent`); for (let i = 0; i < 4; i++) { const b = await owed(); await ready(b); assert.equal((await open(b)).status, 200); x.push(b); }
  for (const i of [2, 0]) assert.equal((await no(x[i])).status, 200); const refs = x.map((b) => b.ref), all = await list('?opened=1'), at0 = (l) => l.filter((r) => refs.includes(r.ref)).map((r) => refs.indexOf(r.ref)); assert.deepEqual(at0(all), [1, 3, 0, 2]);
  const said = all.filter((r) => r.outcome).map((r) => +new Date(r.endedAt)); assert.deepEqual(said, [...said].sort((a1, b1) => b1 - a1)); assert.ok(all.findIndex((r) => r.outcome) >= all.filter((r) => !r.outcome).length); for (const i of [1, 3]) await no(x[i]);
});
