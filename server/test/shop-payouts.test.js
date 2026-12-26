/* The money we would send to shops, closed for the launch (lib/switches.js SHOP_PAYOUTS; KickRent 3.14 no. 17): travellers
   pay the rent at the shop. A shop opens without an account to be paid to, the back office waits for none, and what shops
   sent stays, with its routes. And how far ahead a bike can be booked (no. 9). Skipped without the three DATABASE_ addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { createAdminApp } from '../admin/app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';
import { payoutsOpen } from '../lib/switches.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);

it('the switch is off unless it says on', () => {
  assert.deepEqual([{}, { SHOP_PAYOUTS: '' }, { SHOP_PAYOUTS: '1' }, { PAYMENTS: 'on' }, { SHOP_PAYOUTS: 'on' }].map((env) => payoutsOpen(env)), [false, false, false, false, true]);
});

describe('no money to send to shops', { skip: !ok && 'set the three DATABASE_ addresses' }, () => {
  let sql, worker, adminDb, owner, auth, app, admin, staff, applicant, shopId;
  const call = async (path, { token, shop, ...init } = {}) => {
    const res = await app.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const adm = async (path, init = {}) => {
    const res = await admin.request(`/api/admin${path}`, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${staff}` }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const open = async (fn) => { process.env.SHOP_PAYOUTS = 'on'; try { return await fn(); } finally { delete process.env.SHOP_PAYOUTS; } };
  const waiting = async () => { const r = (await adm('/shops?business=submitted&limit=100')).json; return { mine: r.shops.some((s) => s.id === shopId), all: r.businessWaiting }; };

  before(async () => {
    delete process.env.SHOP_PAYOUTS;
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    const u = new URL(process.env.DATABASE_URL); u.username = 'postgres'; u.password = '';
    owner = connect(u.href, { max: 1 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    staff = await login('admin@example.com');
    const email = `payouts-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'ทดสอบ ไม่มีบัญชีรับเงิน', 'Pay')`;
    applicant = await login(email);
    const a = await call('/shop-applications', { token: applicant, method: 'POST', body: { shopName: 'ร้านไม่มีบัญชีรับเงิน', city: 'cnx', bikes: 5, phone: '0812345678' } });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    shopId = (await adm(`/applications/${a.json.application.id}`, { method: 'PUT', body: { status: 'approved', note: 'ทดสอบอัตโนมัติ' } })).json.application.shopId;
  });
  after(async () => {
    if (shopId) await owner`update shop.shops set status = 'closed', archived_at = now() where id = ${shopId}`.catch(() => {});
    await sql?.end(); await worker?.end(); await adminDb?.end(); await owner?.end(); await auth?.close();
  });

  it('the pages are told only when it is open', async () => {
    assert.equal('payouts' in (await call('/config')).json, false);
    assert.equal((await open(() => call('/config'))).json.payouts, true);
  });

  it('A-0093 · a shop whose account alone was sent waits for nobody; its tax details still do', async () => {
    const was = await waiting();
    await owner`insert into shop.payout_accounts (shop_id, payout_method, promptpay_id, account_name, book_key, book_name, book_mime, book_size, book_sha256, status, submitted_at)
      values (${shopId}, 'promptpay', '0812345678', 'ทดสอบ บัญชี', ${`private/shops/${shopId}/00000000-0000-4000-8000-000000000001.pdf`}, 'book.pdf', 'application/pdf', 10, repeat('a', 64), 'submitted', now())`;
    assert.deepEqual([was.mine, await waiting()], [false, was]);
    assert.equal((await open(waiting)).mine, true);
    await owner`insert into shop.business_profiles (shop_id, entity_type, legal_name, tax_id, branch_code, registered_address, status, submitted_at)
      values (${shopId}, 'person', 'ทดสอบ ภาษี', '0105556012341', '00000', '1 ถนนทดสอบ', 'submitted', now())`;
    assert.deepEqual(await waiting(), { mine: true, all: was.all + 1 });
  });

  it('what the shop sent stays, and its routes answer as before', async () => {
    const r = await call('/partner/business', { token: applicant, shop: shopId });
    assert.deepEqual([r.status, r.json.payout.promptpayId, r.json.payout.status], [200, '0812345678', 'submitted']);
    assert.equal((await call('/partner/weekly-booking-transfers', { token: applicant, shop: shopId })).status, 200);
    assert.equal((await adm('/weekly-booking-transfers')).status, 200);
    assert.equal((await adm(`/shops/${shopId}/business/review`, { method: 'PUT', body: { part: 'payout', decision: 'approve', note: 'ตรวจแล้ว', version: r.json.payout.rowVersion } })).json.error, 'identity_first');   // A-0155
  });

  it('A-0160 · closed, the team is not sent the account: not on the shop, its paper, a review or the change history; on again, all of it', async () => {
    const no = '4820195736', name = 'สมหมาย บัญชีลับ';
    await owner`update shop.payout_accounts set payout_method = 'bank', bank_code = 'kbank', bank_account_no = ${no}, account_name = ${name}, promptpay_id = '0891112222' where shop_id = ${shopId}`;
    await owner`insert into sys.audit_log (shop_id, action, entity_type, entity_id, risk, before, after, program_name) values (${shopId}, 'business.payout.save', 'shop.payout_accounts', ${shopId}, 'normal', null, ${owner.json({ bankAccountNo: no, accountName: name, promptpayId: '0891112222', status: 'submitted' })}, 'api:partner')`;
    await owner`insert into sys.audit_log (shop_id, action, entity_type, entity_id, risk, before, after, reason, program_name) values (${shopId}, 'business.reject', 'shop.payout_accounts', ${shopId}, 'normal', ${owner.json({ bankAccountNo: no, accountName: name, bankCode: 'kbank', promptpayId: '0891112222', status: 'submitted' })}, ${owner.json({ bankAccountNo: no, accountName: name, status: 'rejected' })}, 'ชื่อบัญชีไม่ตรง', 'api:admin')`;
    const secret = new RegExp(`${no}|${name}|0891112222|kbank`), look = async () => ({ shop: await adm(`/shops/${shopId}/business`), page: await adm(`/shops/${shopId}/page`), log: await adm('/audit?since=today&limit=50'), found: await adm(`/audit?since=today&q=${no}`) });
    const off = await look();
    for (const [k, r] of Object.entries(off)) { assert.equal(r.status, 200, k); assert.doesNotMatch(JSON.stringify(r.json), secret, k); }
    assert.deepEqual([off.shop.json.payout.status, off.shop.json.bankName, off.found.json.total], ['submitted', null, 0]); assert.ok(off.shop.json.identity.legalName);
    const entry = off.log.json.entries.find((e) => e.action === 'business.payout.save' && e.shopId === shopId); assert.deepEqual(entry.after, { status: 'submitted' });   // that it was sent stays
    const step = (r) => r.json.history.find((h) => h.action === 'business.reject'); assert.deepEqual([step(off.page).before, step(off.page).after, step(off.page).text], [{ status: 'submitted' }, { status: 'rejected' }, 'ชื่อบัญชีไม่ตรง']);
    assert.equal((await adm(`/shops/${shopId}/business/payout/book`)).json.error, 'not_found');
    const said = await adm(`/shops/${shopId}/business/review`, { method: 'PUT', body: { part: 'identity', decision: 'reject', note: 'แก้ที่อยู่ให้ครบ', version: off.shop.json.identity.rowVersion } }); assert.equal(said.status, 200, JSON.stringify(said.json)); assert.doesNotMatch(JSON.stringify(said.json), secret);
    /* nothing is gone: the owner's own page has it, and so does the team once it is open */
    const mine = (await call('/partner/business', { token: applicant, shop: shopId })).json.payout; assert.deepEqual([mine.bankAccountNo, mine.accountName], [no, name]);
    const on = await open(look); assert.deepEqual([on.shop.json.payout.bankAccountNo, on.shop.json.payout.accountName, on.shop.json.bankName, on.found.json.total, step(on.page).before.bankAccountNo], [no, name, 'ธนาคารกสิกรไทย', 2, no]);
  });

  it('a new shop opens with no account, and is not asked for one', async () => {
    await owner`delete from shop.payout_accounts where shop_id = ${shopId}`;
    const st = (await adm(`/shops/${shopId}/setup`)).json;
    assert.doesNotMatch(JSON.stringify(st.steps), /payout|bank/);
    const [from] = await owner`select area_name, open_time, close_time from shop.shops where slug = 'nimman-wheels'`;
    await owner`update shop.shops set ${owner(from)}, address = '1 ถนนทดสอบ', name_en = 'No account', phone = '0812345678', open_requested_at = now(),
      location = 'POINT(98.9701 18.8001)' where id = ${shopId}`;
    await owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day, is_on_sale)
      select ${shopId}, bike_model_id, 5, 25000, true from shop.fleet_lines where shop_id = (select id from shop.shops where slug = 'nimman-wheels') and archived_at is null limit 1`;
    const r = await adm(`/shops/${shopId}/open`, { method: 'PUT', body: { reason: 'ทดสอบ เปิดร้านที่ไม่มีบัญชีรับเงิน' } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await owner`select status from shop.shops where id = ${shopId}`)[0].status, 'active');
  });

  it('C-0103 C-0105 · a pick-up 365 days ahead is searched, with a return up to 90 days later; one on day 366 is refused', async () => {
    const ask = async (from, to) => { const r = await call(`/search?city=cnx&from=${day(from)}&to=${day(to)}`); return [r.status, r.json.error]; };
    assert.deepEqual([await ask(365, 366), await ask(365, 455)], [[200, undefined], [200, undefined]]);
    assert.deepEqual([await ask(366, 367), await ask(365, 456)], [[422, 'period_too_long'], [422, 'period_too_long']]);
  });
});
