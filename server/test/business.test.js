/* A shop's business details in three parts (0053, 0079): who the shop is, its VAT registration, its payout account. The
   owner sends each on its own, the team approves it or sends it back, and a change to one leaves the others as they are,
   except a new registered name or tax ID, which the other two were checked against. Only the owner sees them.
   Against a real database with the demo seed, like api.test.js; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { createStorage } from '../lib/storage.js';
import { IdentityIn, PayoutIn, VatIn, validTaxId } from '../lib/business.js';
import { todayTh } from '../lib/http.js';
import { render } from '../messages.js';
import { ADDRESS_MAX, PROVINCES, addressLine, districtsOf, postcodesOf, subdistrictsOf } from '../../src/data/address.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const ADDRESS = { houseNo: '12', moo: 'หมู่ที่ 3', building: '', soi: 'ซอย 9', road: 'ถนนนิมมานเหมินท์', province: 'เชียงใหม่', district: 'เมืองเชียงใหม่', subdistrict: 'สุเทพ', postcode: '50200' };
const WHO = { entityType: 'company', legalName: 'บริษัท ทดสอบบัญชี จำกัด', taxId: '0-1055-56012-34-1', branchCode: '00000', address: ADDRESS };
const PAY = { payoutMethod: 'promptpay', promptpayId: '0105556012341', bankCode: 'kbank', bankAccountNo: '123-4-56789-0', accountName: 'บจก. ทดสอบบัญชี' };
const issues = (r) => r.error.issues.map((i) => `${i.path.join('.')}:${i.message}`);

describe('what the owner may send', () => {
  it('a tax ID with its check digit', () => {
    assert.equal(validTaxId('0105556012341'), true);
    assert.equal(validTaxId('1101700230708'), true);
    assert.equal(validTaxId('0105556012342'), false);
    assert.equal(validTaxId('010555601234'), false);
  });

  it('an address one value per field, cleaned of the words that are added when it is shown', () => {
    const v = IdentityIn.parse(WHO);
    assert.deepEqual([v.taxId, v.address.moo, v.address.soi, v.address.road, v.address.building], ['0105556012341', '3', '9', 'นิมมานเหมินท์', null]);
    assert.equal(addressLine(v.address), '12 หมู่ที่ 3 ซอย 9 ถนนนิมมานเหมินท์ ตำบลสุเทพ อำเภอเมืองเชียงใหม่ จังหวัดเชียงใหม่ 50200');
    assert.equal(addressLine({ houseNo: '99', province: 'กรุงเทพมหานคร', district: 'บางกะปิ', subdistrict: 'คลองจั่น', postcode: '10240' }), '99 แขวงคลองจั่น เขตบางกะปิ กรุงเทพมหานคร 10240');
    assert.equal(addressLine(null), '');
    const bad = (a) => issues(IdentityIn.safeParse({ ...WHO, address: { ...ADDRESS, ...a } }));
    assert.deepEqual(bad({ houseNo: ' ' }), ['address.houseNo:address_missing']);
    assert.deepEqual(bad({ subdistrict: 'คลองจั่น' }), ['address.subdistrict:bad_place']);   // a real place, in another province
    assert.deepEqual(bad({ postcode: '5020' }), ['address.postcode:bad_postcode']);
    assert.equal(IdentityIn.parse({ ...WHO, entityType: 'person', branchCode: '00012' }).branchCode, '00012');   // registered for VAT, with branches
    assert.equal(IdentityIn.parse({ ...WHO, entityType: 'person', branchCode: undefined }).branchCode, '00000');
  });

  it('a place from the list: every district has subdistricts, and each a five-digit postcode', () => {
    const places = JSON.parse(readFileSync(new URL('../../src/data/thai-places.json', import.meta.url), 'utf8'));
    assert.deepEqual(Object.keys(places).sort(), [...PROVINCES].sort());
    let n = 0;
    for (const province of PROVINCES) for (const district of districtsOf(places, { province })) {
      const subs = subdistrictsOf(places, { province, district });
      assert.ok(subs.length, `${province} ${district}`);
      for (const { name, codes } of subs) {
        n += 1;
        assert.ok(codes.length && codes.every((c) => /^[1-9]\d{4}$/.test(c)) && name.length <= ADDRESS_MAX.subdistrict, `${province} ${district} ${name}`);
      }
      assert.deepEqual(postcodesOf(places, { province, district, subdistrict: subs[0].name }), subs[0].codes);
    }
    assert.ok(n > 7000, String(n));
  });

  it('an account with what its method needs, and a VAT day that has come', () => {
    assert.deepEqual(PayoutIn.parse({ ...PAY, promptpayId: '081 234 5678' }), { ...PAY, promptpayId: '0812345678', bankAccountNo: '1234567890' });
    assert.equal(PayoutIn.parse({ ...PAY, payoutMethod: 'bank' }).promptpayId, null);
    const bad = (a) => issues(PayoutIn.safeParse({ ...PAY, ...a }));
    assert.deepEqual(bad({ bankCode: null }), ['bankAccountNo:bank_pair']);
    assert.deepEqual(bad({ payoutMethod: 'bank', bankCode: null, bankAccountNo: '' }), ['bankAccountNo:bad_account']);
    assert.deepEqual(bad({ promptpayId: '' }), ['promptpayId:bad_promptpay']);
    assert.deepEqual(bad({ promptpayId: '12' }), ['promptpayId:bad_promptpay']);
    assert.equal(VatIn.safeParse({ registeredOn: todayTh() }).success, true);
    const later = new Date(Date.now() + 7 * 36e5 + 3 * 864e5).toISOString().slice(0, 10);
    for (const d of [later, '1991-12-31', '2026-02-30', '']) assert.equal(VatIn.safeParse({ registeredOn: d }).success, false, d);
  });

  it('the emails say which part, and an old one without a part is about the account', () => {
    const say = (event, p) => render(event, { to: 'a@b.co', shopName: 'ร้านทดสอบ', ...p }, { siteUrl: 'https://x.test' }).subject;
    assert.deepEqual(['identity', 'vat', 'payout', undefined].map((part) => say('email.business_approved', { part })),
      ['ร้านทดสอบ: ข้อมูลผู้ประกอบการผ่านการตรวจแล้ว', 'ร้านทดสอบ: ทะเบียน VAT ผ่านการตรวจแล้ว', 'ร้านทดสอบ: บัญชีรับเงินผ่านการตรวจแล้ว', 'ร้านทดสอบ: บัญชีรับเงินผ่านการตรวจแล้ว']);
    assert.equal(say('email.business_returned', { part: 'vat', lang: 'en', note: 'x' }), 'ร้านทดสอบ: please check your VAT registration');
  });
});

describe('the three parts of a shop\'s business details', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, storage, dir, staff, owner, manager, shopId;
  const call = async (path, { token, shop = shopId, ...init } = {}) => {
    const res = await app.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const adm = async (path, { token = staff, ...init } = {}) =>
    admin.request(`/api/admin${path}`, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: init.body && JSON.stringify(init.body) });
  /** a part with its paper: the fields as JSON beside the file, as the page sends them */
  const send = async (part, data, file, { token = owner, shop = shopId, name = 'paper.pdf', type = 'application/pdf' } = {}) => {
    const fd = new FormData();
    fd.append('data', JSON.stringify(data));
    if (file) fd.append('file', new Blob([file], { type }), name);
    const res = await app.request(`/api/partner/business/${part}`, { method: 'PUT', body: fd, headers: { authorization: `Bearer ${token}`, 'x-shop-id': shop } });
    return { status: res.status, json: await res.json() };
  };
  const mine = async () => (await call('/partner/business', { token: owner })).json;
  const states = async () => { const b = await mine(); return [b.identity?.status, b.vat?.status, b.payout?.status].map((x) => x ?? null); };
  const review = async (part, decision, note = 'ตรวจกับเอกสารแล้ว ตรงกัน', version) =>
    adm(`/shops/${shopId}/business/review`, { method: 'PUT', body: { part, decision, note, version: version ?? (await (await adm(`/shops/${shopId}/business`)).json())[part].rowVersion } });
  const approve = async (part) => { const r = await review(part, 'approve'); assert.equal(r.status, 200, await r.clone().text()); };
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email }, shop: null })).json.token;
  const newUser = async (tag) => {
    const email = `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@example.com`;
    const [u] = await worker`insert into core.users (email, display_name, first_name) values (${email}, ${`ทดสอบบัญชี ${tag}`}, 'Biz') returning id`;
    return { id: u.id, token: await login(email) };
  };
  /** what the prices say of the shop (0081): to anyone, and to its own team */
  const vatWords = async () => ({ public: (await sql`select shop.vat_registered(${shopId}) as yes`)[0].yes, team: (await call('/partner/fleet', { token: manager })).json.vatDeclared });
  const files = async () => (await readdir(join(dir, '.private', 'shops', shopId)).catch(() => [])).length;
  const asOwner = (fn) => sql.begin(async (tx) => {
    const [{ id: uid }] = await worker`select user_id as id from shop.shop_members where shop_id = ${shopId} and role = 'owner'`;
    await tx`select set_config('app.user_id', ${uid}, true), set_config('app.shop_id', ${shopId}, true)`;
    return fn(tx, uid);
  });

  /** the owner's `change` is made but not yet committed while `act` runs; it commits once `act` waits for it (or is done) */
  const during = async (change, act) => {
    let commit, made;
    const go = new Promise((r) => { commit = r; }), ready = new Promise((r) => { made = r; });
    const hold = asOwner(async (tx) => { await change(tx); made(); await go; });
    await Promise.race([ready, hold]);
    let done = false;
    const p = act().finally(() => { done = true; });
    for (let i = 0; i < 100 && !done; i++) {
      const [{ n }] = await worker`select count(*)::int as n from pg_locks l join pg_stat_activity a using (pid) where not l.granted and a.datname = current_database()`;
      if (n) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    commit(); await hold;
    return p;
  };

  before(async () => {
    process.env.SHOP_PAYOUTS = 'on';   // the account is one of the three parts here; closed, the team is not sent it (shop-payouts.test.js)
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
    delete process.env.SHOP_PAYOUTS;
    if (shopId) await adm(`/shops/${shopId}`, { method: 'DELETE', body: { reason: 'ทดสอบอัตโนมัติ เอาออก' } }).catch(() => {});
    await sql?.end(); await worker?.end(); await adminDb?.end(); await auth?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('are the owner\'s alone', async () => {
    assert.deepEqual(await mine(), { identity: null, vat: null, payout: null });
    const m = { token: manager };
    assert.equal((await call('/partner/business', m)).json.error, 'owner_only');
    assert.equal((await call('/partner/business/identity', { ...m, method: 'PUT', body: WHO })).json.error, 'owner_only');
    assert.equal((await call('/partner/business/vat', { ...m, method: 'DELETE' })).json.error, 'owner_only');
    assert.equal((await send('payout', PAY, PDF, m)).json.error, 'owner_only');
    assert.equal((await send('vat', { registeredOn: '2024-01-01' }, PDF, m)).json.error, 'owner_only');
    assert.equal(await files(), 0);
  });

  it('go to the team one by one, each with its paper', async () => {
    const who = await call('/partner/business/identity', { token: owner, method: 'PUT', body: WHO });
    assert.equal(who.status, 200, JSON.stringify(who.json));
    assert.deepEqual([who.json.identity.status, who.json.identity.address.road, who.json.identity.oldAddress], ['submitted', 'นิมมานเหมินท์', null]);
    assert.deepEqual(await states(), ['submitted', null, null]);

    assert.deepEqual((await send('payout', PAY)).json, { error: 'incomplete', missing: ['book'] });
    assert.equal((await send('payout', PAY, Buffer.from('<html></html>'))).json.error, 'not_a_document');
    const photo = await sharp({ create: { width: 800, height: 500, channels: 3, background: '#eee' } }).withExif({ IFD0: { Artist: 'someone' } }).jpeg().toBuffer();
    const pay = await send('payout', PAY, photo, { name: 'สมุดบัญชี.jpg', type: 'image/jpeg' });
    assert.equal(pay.status, 200, JSON.stringify(pay.json));
    assert.deepEqual(pay.json.payout.book, { name: 'สมุดบัญชี.jpg', mime: 'image/jpeg', size: pay.json.payout.book.size });
    assert.equal(JSON.stringify(pay.json).includes('private/'), false);   // the page never learns where a file is kept
    assert.equal((await send('payout', PAY, PDF)).status, 200);           // a new file replaces the old one
    assert.equal(await files(), 1);
    assert.equal((await send('payout', { ...PAY, bankCode: 'nobank' }, PDF)).status, 422);
    assert.equal(await files(), 1);                                       // a refused change leaves no file behind

    assert.deepEqual((await send('vat', { registeredOn: '2024-01-15' })).json, { error: 'incomplete', missing: ['doc'] });
    const vat = await send('vat', { registeredOn: '2024-01-15' }, PDF, { name: 'ภพ20.pdf' });
    assert.deepEqual([vat.json.vat.status, vat.json.vat.registeredOn, vat.json.vat.doc.name, vat.json.vat.stillInForce], ['submitted', '2024-01-15', 'ภพ20.pdf', false]);
    assert.deepEqual(await states(), ['submitted', 'submitted', 'submitted']);
    assert.deepEqual(await vatWords(), { public: false, team: true });   // not checked yet: customers are told nothing, the shop's own sums count it
    const [log] = await adminDb`select action, entity_type, after from sys.audit_log where shop_id = ${shopId} and action = 'business.identity.save'`;
    assert.deepEqual([log.entityType, log.after.taxId, log.after.postcode], ['shop.business_profiles', '0105556012341', '50200']);
  });

  it('are checked one by one: who the shop is first, and a part sent back waits alone', async () => {
    const list = await (await adm('/shops?business=submitted')).json();
    const row = list.shops.find((s) => s.id === shopId);
    assert.deepEqual([row.identityStatus, row.vatStatus, row.payoutStatus], ['submitted', 'submitted', 'submitted']);
    assert.ok(list.businessWaiting >= 1);
    const seen = await (await adm(`/shops/${shopId}/business`)).json();
    assert.equal(seen.bankName, 'ธนาคารกสิกรไทย');
    assert.deepEqual(seen.history.map((h) => h.action).sort(), ['business.identity.save', 'business.payout.save', 'business.payout.save', 'business.vat.save']);
    for (const [path, action] of [['payout/book', 'business.book.view'], ['vat/doc', 'business.vat.view']]) {
      const file = await adm(`/shops/${shopId}/business/${path}`);
      assert.equal(file.status, 200);
      assert.equal(file.headers.get('cache-control'), 'no-store');
      assert.ok(Buffer.from(await file.arrayBuffer()).equals(PDF));
      const [view] = await adminDb`select action from sys.audit_log where shop_id = ${shopId} order by id desc limit 1`;
      assert.equal(view.action, action);
    }

    assert.equal((await (await review('payout', 'approve')).json()).error, 'identity_first');
    assert.equal((await (await review('vat', 'approve')).json()).error, 'identity_first');
    assert.equal((await review('identity', 'reject', '')).status, 422);
    assert.equal((await (await review('identity', 'approve', undefined, seen.identity.rowVersion - 1)).json()).error, 'changed');
    await approve('identity');
    assert.equal((await (await review('identity', 'approve')).json()).error, 'not_submitted');
    await approve('payout');
    const back = await review('vat', 'reject', 'รูปไม่ชัด อ่านเลขทะเบียนไม่ออก');
    assert.equal(back.status, 200, await back.clone().text());
    assert.deepEqual(await states(), ['approved', 'rejected', 'approved']);
    assert.equal((await mine()).vat.reviewNote, 'รูปไม่ชัด อ่านเลขทะเบียนไม่ออก');
    const mails = await worker`select event_type, payload->>'part' as part from sys.outbox where payload->>'shopName' = 'ร้านทดสอบบัญชีรับเงิน' and event_type like 'email.business_%' order by created_at, id`;
    assert.deepEqual(mails.map((m) => [m.eventType, m.part]), [['email.business_approved', 'identity'], ['email.business_approved', 'payout'], ['email.business_returned', 'vat']]);
  });

  it('a new ภ.พ.20 or address never stops the payouts, and the approved ภ.พ.20 counts until the new one does', async () => {
    assert.equal((await send('vat', { registeredOn: '2024-01-15' }, PDF)).json.vat.reviewNote, null);
    assert.deepEqual(await states(), ['approved', 'submitted', 'approved']);
    await approve('vat');
    const before = await files();
    /* the same again: nothing happens · another date alone: the paper goes along as a copy, the approved one stays */
    assert.equal((await send('vat', { registeredOn: '2024-01-15' })).json.vat.status, 'approved');
    const moved = (await send('vat', { registeredOn: '2024-02-01' })).json.vat;
    assert.deepEqual([moved.status, moved.registeredOn, moved.stillInForce, moved.doc.name], ['submitted', '2024-02-01', true, 'paper.pdf']);
    assert.deepEqual(await vatWords(), { public: true, team: true });
    assert.equal(await files(), before + 1);
    await approve('vat');
    const rows = await adminDb`select registered_on::text, status, archived_at is null as used from shop.vat_registrations where shop_id = ${shopId} order by registered_on`;
    assert.deepEqual(rows.map((x) => [x.registeredOn, x.status, x.used]), [['2024-01-15', 'approved', false], ['2024-02-01', 'approved', true]]);

    const road = await call('/partner/business/identity', { token: owner, method: 'PUT', body: { ...WHO, address: { ...ADDRESS, road: 'สุเทพ' } } });
    assert.equal(road.json.identity.address.road, 'สุเทพ');
    assert.deepEqual(await states(), ['submitted', 'approved', 'approved']);
    await approve('identity');
    assert.equal((await call('/partner/business/identity', { token: owner, method: 'PUT', body: { ...WHO, address: { ...ADDRESS, road: 'สุเทพ' } } })).json.identity.status, 'approved');
    assert.equal((await send('payout', PAY)).json.payout.status, 'approved');
    assert.equal((await send('payout', { ...PAY, bankAccountNo: '9876543210' })).json.payout.status, 'submitted');
    assert.deepEqual(await states(), ['approved', 'approved', 'submitted']);
    await approve('payout');
  });

  it('another registered name sends the account and the ภ.พ.20 back to be checked', async () => {
    const renamed = { ...WHO, legalName: 'บริษัท ชื่อใหม่ จำกัด', address: { ...ADDRESS, road: 'สุเทพ' } };
    assert.equal((await call('/partner/business/identity', { token: owner, method: 'PUT', body: renamed })).status, 200);
    assert.deepEqual(await states(), ['submitted', 'submitted', 'submitted']);
    const logs = await adminDb`select action from sys.audit_log where shop_id = ${shopId} and action like '%.recheck' order by action`;
    assert.deepEqual(logs.map((x) => x.action), ['business.payout.recheck', 'business.vat.recheck']);
    for (const p of ['identity', 'vat', 'payout']) await approve(p);
    /* with a new ภ.พ.20 already waiting, only that one is left to check */
    await send('vat', { registeredOn: '2024-03-01' }, PDF);
    await call('/partner/business/identity', { token: owner, method: 'PUT', body: { ...renamed, legalName: 'บริษัท ชื่อใหม่กว่า จำกัด' } });
    const vat = (await mine()).vat;
    assert.deepEqual([vat.status, vat.registeredOn, vat.stillInForce], ['submitted', '2024-03-01', false]);
    for (const p of ['identity', 'vat', 'payout']) await approve(p);
  });

  it('another registered name while the newer ภ.พ.20 is sent back: that one closes, and the approved one is checked again', async () => {
    assert.equal((await send('vat', { registeredOn: '2024-04-01' }, PDF)).json.vat.stillInForce, true);
    assert.equal((await review('vat', 'reject', 'แนบผิดใบ ขอใบล่าสุด')).status, 200);
    assert.deepEqual([(await mine()).vat.status, (await mine()).vat.stillInForce], ['rejected', true]);
    assert.equal((await call('/partner/business/identity', { token: owner, method: 'PUT', body: { ...WHO, legalName: 'บริษัท แก้คำผิด จำกัด', address: { ...ADDRESS, road: 'สุเทพ' } } })).status, 200);
    const vat = (await mine()).vat;
    assert.deepEqual([vat.status, vat.registeredOn, vat.reviewNote, vat.stillInForce], ['submitted', '2024-03-01', null, false]);
    const row = (await (await adm('/shops?business=submitted')).json()).shops.find((s) => s.id === shopId);
    assert.equal(row.vatStatus, 'submitted');                             // the team has it on its list
    const rows = await adminDb`select registered_on::text, archived_at is null as used from shop.vat_registrations where shop_id = ${shopId} and registered_on >= '2024-03-01' order by registered_on`;
    assert.deepEqual(rows.map((x) => [x.registeredOn, x.used]), [['2024-03-01', true], ['2024-04-01', false]]);
    for (const p of ['identity', 'vat', 'payout']) await approve(p);
  });

  it('an approval never lands on details changed at the same moment', async () => {
    /* the owner's change is under way, not yet saved, when the team presses approve on what it saw */
    await send('payout', { ...PAY, bankAccountNo: '1112223334' });
    const seen = (await mine()).payout;
    const late = await during((tx) => tx`update shop.payout_accounts set bank_account_no = '9998887776', submitted_at = now() where shop_id = ${shopId} and archived_at is null`,
      () => review('payout', 'approve', undefined, seen.rowVersion));
    assert.deepEqual([late.status, (await late.json()).error], [409, 'changed']);
    assert.deepEqual([(await mine()).payout.status, (await mine()).payout.bankAccountNo], ['submitted', '9998887776']);

    /* the name the account is checked against changes at the same moment */
    const again = (await mine()).payout;
    const named = await during((tx) => tx`update shop.business_profiles set legal_name = 'บริษัท ชื่ออื่น จำกัด', status = 'submitted', submitted_at = now(), verified_by = null, verified_at = null
      where shop_id = ${shopId} and archived_at is null`, () => review('payout', 'approve', undefined, again.rowVersion));
    assert.deepEqual([named.status, (await named.json()).error], [409, 'identity_first']);
    assert.deepEqual(await states(), ['submitted', 'submitted', 'submitted']);
    for (const p of ['identity', 'vat', 'payout']) await approve(p);
  });

  it('not registered for VAT any more: closed, not deleted, and the payouts go on', async () => {
    const r = await call('/partner/business/vat', { token: owner, method: 'DELETE' });
    assert.equal(r.json.vat, null);
    assert.deepEqual(await states(), ['approved', null, 'approved']);
    const [{ n }] = await adminDb`select count(*)::int as n from shop.vat_registrations where shop_id = ${shopId}`;
    assert.ok(n >= 3);
    assert.equal((await adm(`/shops/${shopId}/business/vat/doc`)).status, 404);
    assert.deepEqual(await vatWords(), { public: false, team: false });
  });

  it('prices say whether a shop is registered for VAT, and nothing else of its paper (0081)', async () => {
    const [nimman] = await worker`select id from shop.shops where slug = 'nimman-wheels'`, demo = await login('demo@example.com'), day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
    const words = async () => {
      const list = (await call('/shops', { shop: null })).json.shops, found = (await call(`/search?city=cnx&from=${day(20)}&to=${day(23)}&pick=10:00&drop=10:00`, { shop: null })).json.results;
      assert.ok(list.length > 1 && [...list, ...found].every((s) => typeof s.vatRegistered === 'boolean'));
      return [list, found, [(await call('/shops/nimman-wheels', { shop: null })).json.shop]].map((l) => l.find((s) => s.slug === 'nimman-wheels').vatRegistered);
    };
    const own = (token, shop) => call('/partner/fleet', { token, shop }).then((r) => r.json.vatDeclared);
    assert.deepEqual(await words(), [false, false, false]);
    assert.equal((await send('vat', { registeredOn: '2025-01-01' }, PDF, { token: demo, shop: nimman.id })).status, 200);
    assert.deepEqual([await words(), await own(demo, nimman.id)], [[false, false, false], true]);
    await adminDb`update shop.vat_registrations set status = 'approved', verified_at = now(), verified_by = (select id from core.users where email = 'admin@example.com') where shop_id = ${nimman.id} and archived_at is null`;
    assert.deepEqual([await words(), await own(demo, nimman.id)], [[true, true, true], true]);
    /* only yes or no: another shop's team cannot ask what is waiting, and nobody but the owner reads the row */
    const [other] = await asOwner((tx) => tx`select shop.vat_declared(${nimman.id}) as yes, (select count(*)::int from shop.vat_registrations where shop_id = ${nimman.id}) as rows`);
    assert.deepEqual([other.yes, other.rows], [false, 0]);
    assert.equal(JSON.stringify((await call('/shops', { shop: null })).json).includes('2025-01-01'), false);
    assert.equal((await call('/partner/business/vat', { token: demo, shop: nimman.id, method: 'DELETE' })).status, 200);
    assert.deepEqual([await words(), await own(demo, nimman.id)], [[false, false, false], false]);
  });

  it('the owner cannot approve a part themself, even past the API', async () => {
    await send('vat', { registeredOn: '2024-01-15' }, PDF);
    for (const table of ['shop.business_profiles', 'shop.payout_accounts', 'shop.vat_registrations']) {
      await assert.rejects(asOwner(async (tx, uid) => {
        const rows = await tx`update ${tx(table)} set status = 'approved', verified_by = ${uid}, verified_at = now() where shop_id = ${shopId} and archived_at is null returning id`;
        assert.equal(rows.length, 1);
      }), { code: '42501' }, table);
    }
    await assert.rejects(asOwner((tx) => tx`insert into shop.vat_registrations (shop_id, registered_on, status) values (${shopId}, '2024-01-01', 'approved')`), { code: '42501' });
  });

  it('an address written on one line before 0079 stays until the fields are filled in', async () => {
    await asOwner((tx) => tx`update shop.business_profiles set registered_address = '12 ถ.นิมมานเหมินท์ เชียงใหม่ 50200', house_no = null, moo = null, building = null, soi = null, road = null,
      subdistrict = null, district = null, province = null, postcode = null, status = 'submitted', verified_by = null, verified_at = null where shop_id = ${shopId}`);
    const old = (await mine()).identity;
    assert.deepEqual([old.address, old.oldAddress], [null, '12 ถ.นิมมานเหมินท์ เชียงใหม่ 50200']);
    const now = (await call('/partner/business/identity', { token: owner, method: 'PUT', body: WHO })).json.identity;
    assert.deepEqual([now.oldAddress, now.address.houseNo], [null, '12']);
  });
});
