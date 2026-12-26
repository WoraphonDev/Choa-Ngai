/* The full tax invoice a traveller asks a shop for (0082): only from a shop registered for VAT, with the booking or from
   its page; the shop's owner and managers issue it once they are paid, with our form or their own PDF; an issued one never
   changes; and the buyer's details are read by nobody else.
   Against a real database with the demo seed, like api.test.js; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../app.js';
import { createAdminApp } from '../admin/app.js';
import { connect, withCtx } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createStorage } from '../lib/storage.js';
import { todayTh } from '../lib/http.js';
import { TaxInvoiceIn, clearOldRequests, linesOf, suggestNo } from '../lib/tax-invoice.js';
import { render } from '../messages.js';
import { defaultWants, rowsFor } from '../routes/partner-services.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const ADDRESS = { houseNo: '99', moo: '', building: 'อาคารสยาม', soi: '', road: 'ถนนพระราม 1', province: 'กรุงเทพมหานคร', district: 'ปทุมวัน', subdistrict: 'ปทุมวัน', postcode: '10330' };
const COMPANY = { type: 'company', name: 'บริษัท ผู้ซื้อ จำกัด', taxId: '0-1055-56012-34-1', branchCode: '00000', address: ADDRESS, email: 'accounts@buyer.example' };
const PERSON = { type: 'person', name: 'สมชาย ใจดี', taxId: '', address: ADDRESS, email: 'somchai@example.com' };
const SELLER = { entityType: 'company', legalName: 'บริษัท ร้านทดสอบใบกำกับ จำกัด', taxId: '0105556012341', branchCode: '00000',
  address: { houseNo: '12', moo: '3', building: '', soi: '9', road: 'นิมมานเหมินท์', province: 'เชียงใหม่', district: 'เมืองเชียงใหม่', subdistrict: 'สุเทพ', postcode: '50200' } };
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const issues = (r) => r.error.issues.map((i) => `${i.path.join('.')}:${i.message}`);

describe('what a buyer may be', () => {
  it('a company with its tax ID and branch, a person with or without an ID', () => {
    const c = TaxInvoiceIn.parse(COMPANY), p = TaxInvoiceIn.parse({ ...PERSON, branchCode: '00012' });
    assert.deepEqual([c.taxId, c.branchCode, c.address.road, c.address.moo], ['0105556012341', '00000', 'พระราม 1', null]);
    assert.deepEqual([p.taxId, p.branchCode], [null, '00000']);
    assert.deepEqual(issues(TaxInvoiceIn.safeParse({ ...COMPANY, taxId: '' })), ['taxId:bad_tax_id']);
    assert.deepEqual(issues(TaxInvoiceIn.safeParse({ ...PERSON, taxId: '1101700230709' })), ['taxId:bad_tax_id']);
    assert.deepEqual(issues(TaxInvoiceIn.safeParse({ ...COMPANY, branchCode: '12' })), ['branchCode:bad_branch']);
    assert.deepEqual(issues(TaxInvoiceIn.safeParse({ ...PERSON, email: 'somchai@gmail', name: 'ก <b>' })), ['name:name_not_allowed', 'email:bad_email']);
    assert.deepEqual(issues(TaxInvoiceIn.safeParse({ ...COMPANY, address: { ...ADDRESS, houseNo: '' } })), ['address.houseNo:address_missing']);
  });

  it('the lines add up to what is paid, or there is one line that does', () => {
    const b = { totalAmount: 90000, packageDiscount: 5000, items: [{ modelName: 'Click', quantity: 2, lineAmount: 80000 }], addons: [{ name: 'หมวก', lineAmount: 0 }, { name: 'ส่งรถ', lineAmount: 15000 }] };
    const x = linesOf(b);
    assert.deepEqual([x.items.map((i) => [i.kind, i.qty, i.price, i.amount]), x.discount], [[['bike', 2, 40000, 80000], ['addon', 1, 15000, 15000]], 5000]);
    assert.deepEqual(linesOf({ ...b, totalAmount: 70000 }), { items: [{ kind: 'rent', name: '', qty: 1, price: 70000, amount: 70000 }], discount: 0 });
  });

  it('the shop\'s staff have no setting for it: the owner and managers issue them', () => {
    const has = (role) => rowsFor(role, new Map()).some((x) => x.event === 'tax_invoice');
    assert.deepEqual([has('owner'), has('manager'), has('staff')], [true, true, false]);
    assert.equal(defaultWants('manager', 'tax_invoice', 'email'), true);
  });

  it('the emails', () => {
    const ctx = { siteUrl: 'https://x.test' }, p = { to: 'a@b.co', ref: '2026.111.222', shop: { th: 'ร้านดี', en: 'Good Shop' } };
    const out = render('email.tax_invoice_issued', { ...p, lang: 'en', openToken: 'tok', buyer: '<b>x', docNo: 'A-1', issuedOn: '2026-12-24', total: 100000 }, ctx);
    assert.match(out.text, /https:\/\/x\.test\/#\/tax-invoice\/tok/);
    assert.match(out.text, /24 Dec 2026/);
    assert.ok(!out.html.includes('<b>x'), 'the buyer\'s name is text');
    assert.match(render('email.tax_invoice_fix', { ...p, reason: 'address', name: 'Lin' }, ctx).text, /ที่อยู่ไม่ครบ[\s\S]*#\/trips\/2026\.111\.222/);
    assert.match(render('email.shop_tax_invoice', { ...p, guest: 'Lin W.', bikes: 'Click', total: 1, ready: false }, ctx).text, /หลังลูกค้ารับรถ[\s\S]*partner\/#\/tax-invoices\?ref=/);
  });
});

describe('tax invoices of bookings', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  const SHOP = 'doi-bigbike', env = { ...process.env, BOOKING_ONLINE: 'on', STRIPE_BOOKING_MODE: 'test', STRIPE_BOOKING_CHECKOUT_KEY: 'rk_test_x', STRIPE_BOOKING_SHOPS: JSON.stringify({ [SHOP]: 'acct_test' }) };
  let sql, worker, adminDb, auth, app, admin, storage, dir, staffTeam, shopId, line, owner, manager, staff, traveller, other;
  const users = [];
  const call = paying(async (path, { token, shop, form, ...init } = {}) => {
    const res = await app.request(`/api${path}`, { ...init, headers: { ...(form ? {} : { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: form ?? (init.body && JSON.stringify(init.body)) });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, json: type.includes('json') ? await res.json() : null, bytes: type.includes('json') ? null : Buffer.from(await res.arrayBuffer()), headers: res.headers };
  });
  const guest = (path, init) => call(path, { token: traveller, ...init });
  const shop = (path, init = {}) => call(`/partner${path}`, { token: owner, shop: shopId, ...init });
  const adm = (path, init = {}) => admin.request(`/api/admin${path}`, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${staffTeam}` }, body: init.body && JSON.stringify(init.body) });
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const person = async (tag, role, language = 'th') => {
    const email = `tax-${tag}-${Date.now()}@example.com`;
    const [u] = await worker`insert into core.users (email, display_name, first_name, language) values (${email}, ${`ภาษี ${tag}`}, 'Tax', ${language}) returning id`;
    if (role) await worker`insert into shop.shop_members (shop_id, user_id, role) values (${shopId}, ${u.id}, ${role})`;
    users.push(u.id);
    return login(email);
  };
  const book = async (taxInvoice, more = {}) => {
    let r;
    for (let i = 0; i < 8; i++) {
      const d = 20 + Math.floor(Math.random() * 300);
      r = await guest('/bookings', { method: 'POST', body: { shop: SHOP, from: day(d), to: day(d + 2), lines: [{ model: line, plan: 'flex', qty: 1 }], paymentMode: 'at_shop',
        guest: { firstName: 'Tax', lastName: 'Payer', email: 'traveller@example.com', phone: '+66800000012', countryCode: 'TH', licenceType: 'th' }, ...(taxInvoice && { taxInvoice }), ...more } });
      if (r.json?.error !== 'sold_out' && r.json?.error !== 'shop_closed') break;
    }
    return r;
  };
  const booked = async (...a) => { const r = await book(...a); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json.booking; };
  const pickup = async (b) => { await worker`update booking.bookings set pick_at = now() + interval '1 hour' where ref_no = ${b.refNo}`; const r = await shop(`/bookings/${b.refNo}/pickup`, { method: 'POST', body: {} }); assert.equal(r.status, 200, JSON.stringify(r.json)); };
  const paid = async (b, days = 0) => { await worker`update pay.booking_checkouts p set payment_intent = ${`pi_${b.id.replaceAll('-', '')}`}, paid_at = now() - make_interval(days => ${days}) from booking.bookings b where b.id = p.booking_id and b.ref_no = ${b.refNo}`;
    await worker`update booking.bookings set status = 'confirmed' where ref_no = ${b.refNo}`; };
  const inbox = async (init) => (await shop('/tax-invoices', init)).json;
  const row = async (b) => (await inbox()).items.find((x) => x.refNo === b.refNo);
  const open = async (b) => (await shop(`/tax-invoices/${(await row(b)).id}`)).json;
  const issue = async (t, data, file, init = {}) => {
    const form = new FormData();
    form.append('data', JSON.stringify({ docNo: t.suggestedNo, issuedOn: todayTh(), rowVersion: t.rowVersion, ...data }));
    if (file) form.append('file', new Blob([file], { type: 'application/pdf' }), 'ใบกำกับ.pdf');
    return shop(`/tax-invoices/${t.id}/issue`, { method: 'POST', form, ...init });
  };
  const mails = (ref, event) => worker`select o.payload from sys.outbox o join booking.bookings b on b.id = o.aggregate_id where b.ref_no = ${ref} and o.event_type = ${event} order by o.id`;
  const approve = async (part) => {
    const version = (await (await adm(`/shops/${shopId}/business`)).json())[part].rowVersion;
    assert.equal((await adm(`/shops/${shopId}/business/review`, { method: 'PUT', body: { part, decision: 'approve', note: 'ทดสอบอัตโนมัติ', version } })).status, 200);
  };
  const files = async () => (await readdir(join(dir, '.private', 'shops', shopId)).catch(() => [])).length;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    dir = await mkdtemp(join(tmpdir(), 'cn-tax-'));
    storage = createStorage({ dir });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} }, storage, env });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} }, storage });
    staffTeam = await login('admin@example.com');
    [{ id: shopId }] = await worker`select id from shop.shops where slug = ${SHOP}`;
    [{ code: line }] = await worker`select m.code from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id where f.shop_id = ${shopId} and f.is_on_sale and f.archived_at is null order by f.units desc limit 1`;
    [owner, manager, staff] = [await person('owner', 'owner'), await person('manager', 'manager'), await person('staff', 'staff')];
    [traveller, other] = [await person('traveller', null, 'en'), await person('other')];
  });
  after(async () => {
    await shop('/business/vat', { method: 'DELETE' });
    await worker`update shop.shop_members set archived_at = now() where shop_id = ${shopId} and user_id = any(${users})`;
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end(), auth?.close()]);
    await rm(dir, { recursive: true, force: true });
  });

  it('a shop not registered for VAT gives none', async () => {
    const r = await book(COMPANY);
    assert.deepEqual([r.status, r.json.error], [409, 'tax_invoice_unavailable']);
    const b = await booked();
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: COMPANY })).json.error, 'tax_invoice_unavailable');
    assert.deepEqual(await inbox(), { vat: { registered: false, declared: false }, items: [] });
  });

  it('asked for with the booking: the shop reads it in the email, its owner and managers in the list', async () => {
    const vat = new FormData();
    vat.append('data', JSON.stringify({ registeredOn: '2020-01-01' })); vat.append('file', new Blob([PDF], { type: 'application/pdf' }), 'pp20.pdf');
    assert.equal((await shop('/business/vat', { method: 'PUT', form: vat })).status, 200);
    assert.equal((await shop('/business/identity', { method: 'PUT', body: SELLER })).status, 200);
    assert.deepEqual((await inbox()).vat, { registered: false, declared: true });
    await approve('identity'); await approve('vat');

    const b = await booked(COMPANY);
    assert.equal(b.taxInvoice.status, 'requested');
    assert.ok(!JSON.stringify(b).includes('0105556012341'), 'the booking never carries the buyer\'s tax ID');
    assert.equal((await mails(b.refNo, 'email.shop_booking_new'))[0].payload.tax.asked, true);
    const x = await row(b);
    assert.deepEqual([x.state, x.buyerName, x.paymentMode], ['later', 'บริษัท ผู้ซื้อ จำกัด', 'at_shop']);
    assert.equal((await inbox({ token: manager })).items.length, 1);
    assert.equal((await inbox({ token: staff })).error, 'manager_only');
    assert.equal((await shop(`/bookings/${b.refNo}`, { token: staff })).json.booking.taxInvoice, null);
    assert.equal((await shop(`/bookings/${b.refNo}`)).json.booking.taxInvoice.status, 'requested');
    assert.equal((await call(`/bookings/${b.refNo}/tax-invoice`, { token: other })).status, 404);
    /* the database refuses the staff and other travellers by itself too */
    const seen = async (ctx) => (await withCtx(sql, ctx, (tx) => tx`select count(*)::int as n from booking.tax_invoices`))[0].n;
    assert.deepEqual([await seen({ userId: users[2], shopId }), await seen({ userId: users[4] }), await seen({})], [0, 0, 0]);
    await assert.rejects(adminDb`select buyer_tax_id from booking.tax_invoices`, /permission denied/);
    await assert.rejects(worker`select buyer_name from booking.tax_invoices`, /permission denied/);
    /* a preview: our form without a number, and no seller's details before the shop issues it */
    const mine = (await guest(`/bookings/${b.refNo}/tax-invoice`)).json;
    assert.deepEqual([mine.request.state, mine.request.buyer.taxId, mine.doc.issued, mine.doc.seller, mine.doc.docNo], ['later', '0105556012341', false, null, null]);
    assert.equal(mine.doc.base + mine.doc.vat, b.totalAmount);
    assert.equal((await issue({ id: x.id, rowVersion: 1, suggestedNo: 'A-1' })).json.error, 'tax_invoice_not_open');
  });

  it('issued with our form once the bike is out, and it never changes after that', async () => {
    const b = await booked(COMPANY);
    await pickup(b);
    /* a shop from before 0079 has its address in one line only: it fills in the fields first */
    await withCtx(sql, { userId: users[0], shopId }, (tx) => tx`update shop.business_profiles set house_no = null, moo = null, soi = null, road = null, subdistrict = null, district = null,
      province = null, postcode = null, registered_address = '12 ถนนเก่า', status = 'submitted', submitted_at = now(), verified_by = null, verified_at = null where shop_id = ${shopId}`);
    let t = await open(b);
    assert.deepEqual([t.state, t.sellerReady, t.mayIssue, t.minOn, t.maxOn], ['todo', false, true, todayTh(), todayTh()]);
    assert.match(t.suggestedNo, /^DB-25\d\d-0001$/);
    assert.equal((await issue(t)).json.error, 'seller_incomplete');   // the shop has not said who it is
    assert.equal((await shop('/business/identity', { method: 'PUT', body: SELLER })).status, 200);
    assert.equal((await issue(t, { issuedOn: day(1) })).json.error, 'after_today');
    assert.deepEqual((await issue(t, { issuedOn: day(-1) })).json, { error: 'before_payment', from: todayTh() });
    assert.equal((await issue(t, { docNo: ' ' })).status, 422);
    assert.equal((await issue(t, {}, null, { token: staff })).json.error, 'manager_only');

    /* the traveller corrects the buyer while the shop looks at the old one */
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: { ...COMPANY, branchCode: '00002' } })).json.request.buyer.branchCode, '00002');
    assert.equal((await issue(t)).json.error, 'changed');
    t = await open(b);
    const done = await issue(t, {}, null, { token: manager });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.deepEqual([done.json.state, done.json.doc.seller.name, done.json.doc.total], ['done', SELLER.legalName, b.totalAmount]);

    /* the shop moves: the paper keeps the old address */
    assert.equal((await shop('/business/identity', { method: 'PUT', body: { ...SELLER, address: { ...SELLER.address, houseNo: '77' }, branchCode: '00001' } })).status, 200);
    const mine = (await guest(`/bookings/${b.refNo}/tax-invoice`)).json;
    assert.deepEqual([mine.doc.seller.address.houseNo, mine.doc.seller.branchCode, mine.doc.docNo, mine.doc.buyer.branchCode], ['12', '00000', t.suggestedNo, '00002']);
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: PERSON })).json.error, 'tax_invoice_issued');
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'DELETE' })).json.error, 'tax_invoice_issued');
    assert.equal((await issue({ ...t, rowVersion: done.json.rowVersion }, { docNo: 'X-9' })).json.error, 'tax_invoice_not_open');
    const [log] = await worker`select after from sys.audit_log where action = 'tax_invoice.issue' and entity_id = ${t.id}`;
    assert.equal(log.after.docNo, t.suggestedNo);
    assert.ok(!JSON.stringify(log.after).includes('0105556012341'), 'the history has no tax ID');

    /* the link in the email opens it without an account; another code does not */
    const [{ payload }] = await mails(b.refNo, 'email.tax_invoice_issued');
    assert.equal(payload.to, COMPANY.email);
    const link = await call('/tax-invoice/open', { method: 'POST', body: { token: payload.openToken } });
    assert.deepEqual([link.status, link.json.doc.docNo, link.headers.get('cache-control')], [200, t.suggestedNo, 'no-store']);
    assert.equal((await call('/tax-invoice/open', { method: 'POST', body: { token: 'x'.repeat(43) } })).json.error, 'unknown_link');
    const [{ openTokenHash }] = await withCtx(sql, { userId: users[3] }, (tx) => tx`select open_token_hash from booking.tax_invoices where id = ${t.id}`);
    assert.notEqual(openTokenHash, payload.openToken);

    /* the next number is offered, and one already used is refused in any case */
    const c = await booked(PERSON);
    await pickup(c);
    const n = await open(c);
    assert.match(n.suggestedNo, /-0002$/);
    assert.equal((await issue(n, { docNo: t.suggestedNo.toLowerCase() })).json.error, 'doc_no_taken');
  });

  it('issued with the shop\'s own PDF, which only the people it is for can open', async () => {
    const b = await booked(PERSON);
    await pickup(b);
    const t = await open(b), before = await files();
    assert.equal((await issue(t, {}, Buffer.from('not a pdf at all'))).json.error, 'pdf_only');
    assert.equal((await issue(t, { docNo: 'x'.repeat(31) }, PDF)).status, 422);
    assert.equal((await issue({ ...t, rowVersion: 99 }, {}, PDF)).json.error, 'changed');
    assert.equal(await files(), before);   // a refused one leaves no file behind
    const big = Buffer.concat([PDF.subarray(0, 9), Buffer.alloc(2 * 1024 * 1024, '%\n'), PDF.subarray(9)]);   // a scan, past the limit of a JSON request (lib/guard.js UPLOADS)
    const r = await issue(t, { docNo: 'SHOP/001' }, big);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([r.json.doc.source, r.json.doc.file.name, await files()], ['file', 'ใบกำกับ.pdf', before + 1]);
    const [{ payload }] = await mails(b.refNo, 'email.tax_invoice_issued');
    for (const x of [await guest(`/bookings/${b.refNo}/tax-invoice/file`), await shop(`/tax-invoices/${t.id}/file`), await call('/tax-invoice/file', { method: 'POST', body: { token: payload.openToken } })]) {
      assert.equal(x.status, 200);
      assert.ok(x.bytes.equals(big));
      assert.match(x.headers.get('content-security-policy'), /sandbox/);
    }
    assert.equal((await call(`/bookings/${b.refNo}/tax-invoice/file`, { token: other })).status, 404);
    assert.equal((await shop(`/tax-invoices/${t.id}/file`, { token: staff })).status, 403);
  });

  it('sent back to be corrected, and the shop hears when it is', async () => {
    const b = await booked();
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: COMPANY })).json.request.status, 'requested');
    const asked = await mails(b.refNo, 'email.shop_tax_invoice');
    assert.ok(asked.length >= 2, 'the owner and the manager');   // and the shop's own address
    assert.equal(asked[0].payload.corrected, false);
    assert.ok(!JSON.stringify(asked).includes('0105556012341'));
    const t = await open(b);
    assert.equal((await shop(`/tax-invoices/${t.id}/fix`, { method: 'POST', body: { reason: 'other', rowVersion: t.rowVersion } })).status, 422);
    const r = await shop(`/tax-invoices/${t.id}/fix`, { method: 'POST', body: { reason: 'tax_id', rowVersion: t.rowVersion } });
    assert.deepEqual([r.json.state, r.json.fixReason], ['fix', 'tax_id']);
    assert.equal((await mails(b.refNo, 'email.tax_invoice_fix'))[0].payload.to, 'traveller@example.com');
    const [bell] = await worker`select title, link from core.notifications where user_id = ${users[3]} order by created_at desc limit 1`;
    assert.match(bell.title, /asks you to fix your tax invoice details/);   // this account reads English (ลค-10)
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: PERSON })).json.request.state, 'later');
    assert.equal((await mails(b.refNo, 'email.shop_tax_invoice')).at(-1).payload.corrected, true);
    /* the traveller reads both emails in their own language, though the shop sends them and cannot see their account */
    assert.equal((await mails(b.refNo, 'email.tax_invoice_fix'))[0].payload.lang, 'en');
    assert.equal('customerLanguage' in (await shop(`/bookings/${b.refNo}`)).json.booking, false);
    /* changed again while it waits: no second email */
    const n = (await mails(b.refNo, 'email.shop_tax_invoice')).length;
    await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: { ...PERSON, name: 'สมหญิง ใจดี' } });
    assert.equal((await mails(b.refNo, 'email.shop_tax_invoice')).length, n);
    /* the shop cannot write the buyer itself, whatever it sends the database */
    await assert.rejects(withCtx(sql, { userId: users[0], shopId }, (tx) => tx`update booking.tax_invoices set status = 'fix', fix_reason = 'name', buyer_name = 'คนอื่น' where id = ${t.id}`), /tax_buyer_locked/);
  });

  it('not wanted any more: the buyer\'s details are gone, and it can be asked for again', async () => {
    const b = await booked(COMPANY);
    assert.deepEqual((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'DELETE' })).json, { request: null, doc: null });
    assert.equal(await row(b), undefined);
    const [gone] = await withCtx(sql, { userId: users[3] }, (tx) => tx`select buyer_name, buyer_tax_id, house_no, email, archived_at from booking.tax_invoices where booking_id = ${b.id}`);
    assert.deepEqual([gone.buyerName, gone.buyerTaxId, gone.houseNo, gone.email, !!gone.archivedAt], [null, null, null, null, true]);
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: PERSON })).status, 200);
    /* dropped and asked again, over and over: the shop's list has it, its mailbox stops at three a day */
    const told = async () => (await mails(b.refNo, 'email.shop_tax_invoice')).length, each = await told();
    assert.ok(each > 0);
    for (let i = 0; i < 4; i++) {
      await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'DELETE' });
      assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: PERSON })).status, 200);
    }
    assert.equal(await told(), each * 2);   // the one with the booking (in its own email), then two more
    assert.equal((await row(b)).state, 'later');
  });

  it('paid online: hidden until it is paid, issued from that day, and a cancelled one says so', async () => {
    const r = await book(COMPANY, { paymentMode: 'pay_now' });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const b = r.json.booking;
    assert.equal(await row(b), undefined);
    await paid(b, 2);
    const t = await open(b);
    assert.deepEqual([t.state, t.minOn, t.booking.paidOn], ['todo', day(-2), day(-2)]);
    const done = await issue(t, { docNo: 'ON-1', issuedOn: day(-1) });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.deepEqual([done.json.doc.issuedOn, done.json.doc.paid.by], [day(-1), 'online']);
    await worker`update booking.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'guest', cancel_fee = 0 where ref_no = ${b.refNo}`;
    assert.equal((await row(b)).state, 'credit');
  });

  it('paid while the shop was not registered for VAT: it leaves the list to issue, and nobody can ask for it', async () => {
    const todo = async () => (await shop('/overview')).json.taxTodo, n = await todo();
    const r = await book(COMPANY, { paymentMode: 'pay_now' }), b = r.json.booking;
    await paid(b);
    assert.equal(await todo(), n + 1);
    await paid(b, 9000);
    assert.equal(await todo(), n);
    assert.equal((await row(b)).state, 'unable');
    const t = await open(b);
    assert.deepEqual([t.state, t.suggestedNo, t.mayIssue], ['unable', undefined, undefined]);
    assert.equal((await issue(t, { docNo: 'X-1', issuedOn: day(0) })).json.error, 'not_vat_registered');
    /* the traveller reads why, may take the details out, and cannot send them again */
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`)).json.request.state, 'unable');
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: PERSON })).json.error, 'tax_invoice_unable');
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'DELETE' })).json.request, null);
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: PERSON })).json.error, 'tax_invoice_unable');
    assert.equal((await guest(`/bookings/${b.refNo}`)).json.booking.taxCan, 'no');
  });

  it('our team is checking the registration again: the request waits, it is not turned down', async () => {
    const b = await booked(COMPANY);
    await pickup(b);
    assert.equal((await shop('/business/identity', { method: 'PUT', body: { ...SELLER, legalName: `${SELLER.legalName} (ใหม่)` } })).status, 200);   // a new name: both are checked again
    let t = await open(b);
    assert.deepEqual([t.state, t.mayIssue], ['todo', false]);
    assert.equal((await issue(t, { docNo: 'X-2' })).json.error, 'not_vat_registered');
    assert.equal((await shop('/business/identity', { method: 'PUT', body: SELLER })).status, 200);
    await approve('identity'); await approve('vat');
    t = await open(b);
    assert.equal(t.mayIssue, true);
  });

  it('the number to start from: the year begins again at 1, and one already used is passed over', async () => {
    const next = (year) => withCtx(sql, { userId: users[0], shopId }, (tx) => suggestNo(tx, { id: shopId, slug: SHOP }, year));
    const b = await booked(PERSON), year = Number(todayTh().slice(0, 4));
    await pickup(b);
    assert.equal((await issue(await open(b), { docNo: `ZZ-${year + 543}-0043` })).status, 200);
    assert.equal(await next(year), `ZZ-${year + 543}-0044`);
    assert.equal(await next(year + 1), `ZZ-${year + 544}-0001`);
  });

  it('cancelled long ago and never issued: the details are cleared', async () => {
    const b = await booked(COMPANY), mail = (await open(b)).buyer.email;
    assert.ok(mail);
    assert.equal((await guest(`/bookings/${b.refNo}/cancel`, { method: 'POST', body: {} })).status, 200);
    assert.ok(!JSON.stringify(await open(b)).includes(mail), 'no way to reach the traveller of a cancelled booking (0096)');
    assert.equal((await row(b)).state, 'gone');
    assert.equal((await guest(`/bookings/${b.refNo}/tax-invoice`, { method: 'PUT', body: PERSON })).json.error, 'tax_invoice_closed');
    await worker.begin((tx) => clearOldRequests(tx));
    assert.equal((await row(b)).state, 'gone');
    await worker`update booking.bookings set cancelled_at = now() - interval '91 days' where ref_no = ${b.refNo}`;
    await worker.begin((tx) => clearOldRequests(tx));
    assert.equal(await row(b), undefined);
  });

  it('the bikes came back long ago and the shop never issued it: the details are cleared too', async () => {
    const waiting = await booked(COMPANY), issued = await booked(PERSON);
    await pickup(waiting); await pickup(issued);
    assert.equal((await issue(await open(issued), { docNo: 'KEEP-1' })).status, 200);
    const back = (days) => worker`update booking.bookings set status = 'returned', returned_at = now() - make_interval(days => ${days}) where ref_no in (${waiting.refNo}, ${issued.refNo})`;
    await back(89);
    await worker.begin((tx) => clearOldRequests(tx));
    assert.equal((await row(waiting)).state, 'todo');
    await back(91);
    await worker.begin((tx) => clearOldRequests(tx));
    assert.equal(await row(waiting), undefined);
    const [gone] = await withCtx(sql, { userId: users[3] }, (tx) => tx`select num_nonnulls(buyer_name, buyer_tax_id, house_no, email)::int as kept from booking.tax_invoices where booking_id = ${waiting.id}`);
    assert.equal(gone.kept, 0);
    assert.equal((await row(issued)).docNo, 'KEEP-1');   // a document stays as long as its booking
  });

  it('is in the traveller\'s own data', async () => {
    const mine = (await guest('/me/export')).json;
    assert.ok(mine.taxInvoices.some((x) => x.docNo === 'SHOP/001' && x.buyerName === PERSON.name));
  });
});
