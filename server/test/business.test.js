/* A shop's business and payout details (0053): the owner fills them in and adds the bank book, sends them to the team,
   the team approves or sends them back; any later change makes them a draft again. Only the owner sees them.
   Against a real database with the demo seed, like api.test.js; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { createStorage } from '../lib/storage.js';
import { ProfileIn, validTaxId } from '../lib/business.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const FULL = {
  entityType: 'company', legalName: 'บริษัท ทดสอบบัญชี จำกัด', taxId: '0105556012341', branchCode: '00000', vatRegistered: true,
  registeredAddress: '12 ถ.นิมมานเหมินท์ ต.สุเทพ อ.เมือง เชียงใหม่ 50200', payoutMethod: 'promptpay', promptpayId: '0105556012341',
  bankCode: 'kbank', bankAccountNo: '123-4-56789-0', accountName: 'บจก. ทดสอบบัญชี',
};

describe('the check digit of a tax ID', () => {
  it('accepts real numbers and refuses a wrong last digit', () => {
    assert.equal(validTaxId('0105556012341'), true);
    assert.equal(validTaxId('1101700230708'), true);
    assert.equal(validTaxId('0105556012342'), false);
    assert.equal(validTaxId('010555601234'), false);
  });
  it('cleans what people type and leaves empty fields empty in a draft', () => {
    const v = ProfileIn.parse({ ...FULL, legalName: '  ', bankAccountNo: '123-4-56789-0', promptpayId: '081 234 5678' });
    assert.deepEqual([v.legalName, v.bankAccountNo, v.promptpayId], [null, '1234567890', '0812345678']);
    assert.equal(ProfileIn.safeParse({ ...FULL, taxId: '0105556012342' }).success, false);
    assert.equal(ProfileIn.safeParse({ ...FULL, bankCode: null }).success, false);   // an account number needs its bank
  });
});

describe('business and payout details', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, storage, dir, staff, owner, manager, shopId;
  const call = async (path, { token, shop = shopId, ...init } = {}) => {
    const res = await app.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const adm = async (path, { token = staff, ...init } = {}) => {
    const res = await admin.request(`/api/admin${path}`, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: init.body && JSON.stringify(init.body) });
    return res;
  };
  const book = async (token, bytes, name = 'book.pdf', type = 'application/pdf') => {
    const fd = new FormData();
    fd.append('file', new Blob([bytes], { type }), name);
    const res = await app.request('/api/partner/business/book', { method: 'POST', body: fd, headers: { authorization: `Bearer ${token}`, 'x-shop-id': shopId } });
    return { status: res.status, json: await res.json() };
  };
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email }, shop: null })).json.token;
  const newUser = async (tag) => {
    const email = `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@example.com`;
    const [u] = await worker`insert into core.users (email, display_name, first_name) values (${email}, ${`ทดสอบบัญชี ${tag}`}, 'Biz') returning id`;
    return { id: u.id, token: await login(email) };
  };
  const files = async () => readdir(join(dir, '.private', 'shops', shopId)).catch(() => []);

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    dir = await mkdtemp(join(tmpdir(), 'cn-biz-'));
    storage = createStorage({ dir });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} }, storage });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} }, storage });
    staff = await login('admin@example.com');
    /* a shop of its own: applied for, approved by the team (its owner is the applicant), with a manager */
    const o = await newUser('biz-owner');
    owner = o.token;
    const a = await call('/shop-applications', { token: owner, shop: null, method: 'POST', body: { shopName: 'ร้านทดสอบบัญชีรับเงิน', city: 'cnx', bikes: 4, phone: '0812345678' } });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    const res = await adm(`/applications/${a.json.application.id}`, { method: 'PUT', body: { status: 'approved', note: 'ทดสอบอัตโนมัติ บัญชีรับเงิน' } });
    shopId = (await res.json()).application.shopId;
    const m = await newUser('biz-manager');
    await worker`insert into shop.shop_members (shop_id, user_id, role) values (${shopId}, ${m.id}, 'manager')`;
    manager = m.token;
  });
  after(async () => {
    if (shopId) await adm(`/shops/${shopId}`, { method: 'DELETE', body: { reason: 'ทดสอบอัตโนมัติ เอาออก' } }).catch(() => {});
    await sql?.end(); await worker?.end(); await adminDb?.end(); await auth?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('is the owner\'s alone: a manager is refused, and so is the database', async () => {
    const empty = await call('/partner/business', { token: owner });
    assert.equal(empty.status, 200);
    assert.equal(empty.json.profile, null);
    assert.deepEqual(empty.json.missing, ['legalName', 'taxId', 'registeredAddress', 'promptpayId', 'accountName', 'book']);
    assert.equal((await call('/partner/business', { token: manager })).json.error, 'owner_only');
    assert.equal((await call('/partner/business', { token: manager, method: 'PUT', body: FULL })).json.error, 'owner_only');
    assert.equal((await book(manager, PDF)).json.error, 'owner_only');
  });

  it('saves a draft, refuses to send it unfinished, then sends it with the bank book', async () => {
    const draft = await call('/partner/business', { token: owner, method: 'PUT', body: { ...FULL, registeredAddress: '' } });
    assert.equal(draft.status, 200, JSON.stringify(draft.json));
    assert.equal(draft.json.profile.status, 'draft');
    assert.equal(draft.json.profile.bankAccountNo, '1234567890');
    assert.deepEqual(draft.json.missing, ['registeredAddress', 'book']);
    const early = await call('/partner/business', { token: owner, method: 'PUT', body: { ...FULL, submit: true } });
    assert.deepEqual([early.status, early.json.error, early.json.missing], [422, 'incomplete', ['book']]);
    assert.equal((await call('/partner/business', { token: owner, method: 'PUT', body: { ...FULL, taxId: '0105556012342' } })).status, 422);

    const photo = await sharp({ create: { width: 800, height: 500, channels: 3, background: '#eee' } }).withExif({ IFD0: { Artist: 'someone' } }).jpeg().toBuffer();
    const up = await book(owner, photo, 'สมุดบัญชี.jpg', 'image/jpeg');
    assert.equal(up.status, 201, JSON.stringify(up.json));
    assert.deepEqual(up.json.profile.book, { name: 'สมุดบัญชี.jpg', mime: 'image/jpeg', size: up.json.profile.book.size });
    assert.equal('bookKey' in up.json.profile, false);                     // the page never learns where the file is kept
    assert.equal((await book(owner, Buffer.from('<html></html>'), 'x.pdf')).json.error, 'not_a_document');
    assert.equal((await book(owner, PDF)).status, 201);                     // a new file replaces the old one
    assert.equal((await files()).length, 1);

    const sent = await call('/partner/business', { token: owner, method: 'PUT', body: { ...FULL, submit: true } });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    assert.equal(sent.json.profile.status, 'submitted');
    assert.deepEqual(sent.json.missing, []);
    const [log] = await adminDb`select action, after from sys.audit_log where entity_type = 'shop.business_profiles' order by id desc limit 1`;
    assert.equal(log.action, 'business.submit');
    assert.equal(log.after.taxId, '0105556012341');
  });

  it('lets the team send it back with a reason, then approve it; a later change needs checking again', async () => {
    const list = await (await adm('/shops?business=submitted')).json();
    assert.ok(list.shops.some((s) => s.id === shopId && s.businessStatus === 'submitted'));
    assert.ok(list.businessWaiting >= 1);
    const seen = await (await adm(`/shops/${shopId}/business`)).json();
    assert.equal(seen.profile.status, 'submitted');
    assert.equal(seen.bankName, 'ธนาคารกสิกรไทย');
    const file = await adm(`/shops/${shopId}/business/book`);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('cache-control'), 'no-store');
    assert.ok(Buffer.from(await file.arrayBuffer()).equals(PDF));
    const [view] = await adminDb`select action from sys.audit_log where shop_id = ${shopId} order by id desc limit 1`;
    assert.equal(view.action, 'business.book.view');

    const noNote = await adm(`/shops/${shopId}/business/review`, { method: 'PUT', body: { decision: 'reject', version: seen.profile.rowVersion } });
    assert.equal(noNote.status, 422);
    const stale = await adm(`/shops/${shopId}/business/review`, { method: 'PUT', body: { decision: 'approve', note: 'ตรวจหน้าสมุดบัญชีแล้ว', version: seen.profile.rowVersion - 1 } });
    assert.equal((await stale.json()).error, 'changed');
    const back = await adm(`/shops/${shopId}/business/review`, { method: 'PUT', body: { decision: 'reject', note: 'ชื่อบัญชีไม่ตรงกับชื่อบริษัท', version: seen.profile.rowVersion } });
    assert.equal(back.status, 200, await back.clone().text());
    const mine = (await call('/partner/business', { token: owner })).json.profile;
    assert.deepEqual([mine.status, mine.reviewNote], ['rejected', 'ชื่อบัญชีไม่ตรงกับชื่อบริษัท']);
    const [mail] = await worker`select event_type from sys.outbox where payload->>'note' = 'ชื่อบัญชีไม่ตรงกับชื่อบริษัท' order by created_at desc limit 1`;
    assert.equal(mail.eventType, 'email.business_returned');

    const again = await call('/partner/business', { token: owner, method: 'PUT', body: { ...FULL, accountName: 'บริษัท ทดสอบบัญชี จำกัด', submit: true } });
    assert.deepEqual([again.json.profile.status, again.json.profile.reviewNote], ['submitted', null]);
    const yes = await adm(`/shops/${shopId}/business/review`, { method: 'PUT', body: { decision: 'approve', note: 'ชื่อบัญชีตรงกับหน้าสมุดบัญชี', version: again.json.profile.rowVersion } });
    assert.equal(yes.status, 200, await yes.clone().text());
    assert.equal((await call('/partner/business', { token: owner })).json.profile.status, 'approved');
    assert.equal((await adm(`/shops/${shopId}/business/review`, { method: 'PUT', body: { decision: 'approve', note: 'ตรวจหน้าสมุดบัญชีแล้ว', version: 0 } })).status, 409);

    /* sending the same again changes nothing; a new account number is a draft until it is sent and checked */
    const same = await call('/partner/business', { token: owner, method: 'PUT', body: { ...FULL, accountName: 'บริษัท ทดสอบบัญชี จำกัด', submit: true } });
    assert.equal(same.json.profile.status, 'approved');
    const moved = await call('/partner/business', { token: owner, method: 'PUT', body: { ...FULL, accountName: 'บริษัท ทดสอบบัญชี จำกัด', bankAccountNo: '9876543210' } });
    assert.equal(moved.json.profile.status, 'draft');
    assert.equal(moved.json.profile.verifiedAt, null);
  });

  it('keeps the owner from approving it themself, even past the API', async () => {
    await assert.rejects(sql.begin(async (tx) => {
      const [{ id: uid }] = await worker`select user_id as id from shop.shop_members where shop_id = ${shopId} and role = 'owner'`;
      await tx`select set_config('app.user_id', ${uid}, true), set_config('app.shop_id', ${shopId}, true)`;
      const rows = await tx`update shop.business_profiles set status = 'approved', verified_by = ${uid}, verified_at = now() where shop_id = ${shopId} returning id`;
      assert.equal(rows.length, 1);
    }), { code: '42501' });
  });
});
