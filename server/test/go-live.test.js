/* หลังบ้าน › ก่อนเปิดใช้จริง (server/admin/go-live.js, 0069) and saving several settings with one reason (PUT /settings in
   server/admin/master.js): the page reads every item from the data, and the company's details are saved all or none.
   Puts the company's settings and legal.reviewed back as they were. Skipped without DATABASE_URL, DATABASE_WORKER_URL
   and DATABASE_ADMIN_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { forgetSettings } from '../lib/settings.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const KEYS = ['company.name', 'company.reg_no', 'company.address', 'company.email', 'company.phone', 'company.dpo_email', 'legal.reviewed'];

describe('ก่อนเปิดใช้จริง', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, app, admin, staff, support, before0;
  const call = async (a, path, { token, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { ...(init.body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const adm = (path, init = {}) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await call(app, '/api/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const live = async () => (await adm('/go-live')).json;
  const versions = async () => Object.fromEntries((await adminDb`select key, row_version from sys.settings where key = any(${KEYS})`).map((s) => [s.key, s.rowVersion]));

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    const auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    staff = await login('admin@example.com');
    const [sup] = await adminDb`select u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'support' and p.archived_at is null limit 1`;
    support = sup ? await login(sup.email) : null;
    before0 = Object.fromEntries((await adminDb`select key, value from sys.settings where key = any(${KEYS})`).map((s) => [s.key, s.value]));
  });
  after(async () => {
    if (before0) for (const [k, v] of Object.entries(before0)) await sql`update sys.settings set value = ${sql.json(v)} where key = ${k}`.catch(() => {});
    forgetSettings();
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
  });

  it('reads every item from the data, and never the email payloads', async () => {
    const d = await live();
    assert.deepEqual(d.company.map((s) => s.key), KEYS.slice(0, 6));
    for (const s of d.company) assert.ok(Number.isInteger(s.rowVersion) && 'value' in s);
    assert.equal(typeof d.legal.reviewed.value, 'boolean');
    for (const k of ['sent', 'failed', 'stuck', 'queued']) assert.ok(Number.isInteger(d.mail[k]), k);
    assert.equal(d.mail.days, 7);
    const [{ n }] = await adminDb`select count(*)::int as n from core.users where archived_at is null and email::text ~* '@example\\.(com|org|net)$'`;
    assert.ok(d.accounts.count >= n && d.accounts.count >= 1, 'the sample accounts count as test accounts');
    assert.ok(d.accounts.rows.every((u) => /@(example\.(com|org|net)|[^@]+\.(test|invalid|localhost))$/i.test(u.email)));
    assert.equal(d.shopText.shops, (await adm('/shop-text')).json.shops.length, 'the shops of the list with text to fix');
    assert.ok(Number.isInteger(d.faq.published) && Number.isInteger(d.faq.missingLang));
    assert.ok(d.guides.cities.length >= 1 && d.guides.cities.every((c) => typeof c.nameTh === 'string' && Number.isInteger(c.published)));
    assert.ok(d.trips.withoutPhotos <= d.trips.published && d.trips.rows.length === d.trips.withoutPhotos);
    /* the back office may read whether an email went out, not what it said or to whom (0069) */
    await assert.rejects(adminDb.begin((tx) => tx`select payload from sys.outbox limit 1`), { code: '42501' });
    if (support) assert.equal((await call(admin, '/api/admin/go-live', { token: support })).status, 200, 'support sees the page too');
  });

  it('saves the company details with one reason, all or none, and the page follows', async () => {
    const v = await versions();
    const bad = await adm('/settings', { method: 'PUT', body: { reason: 'ทดสอบข้อมูลบริษัท', changes: [
      { key: 'company.name', value: 'บริษัท ทดสอบ จำกัด', rowVersion: v['company.name'] },
      { key: 'company.email', value: 'not-an-email', rowVersion: v['company.email'] }] } });
    assert.equal(bad.status, 422);
    assert.deepEqual(await versions(), v, 'nothing saved when one value is wrong');
    const stale = await adm('/settings', { method: 'PUT', body: { reason: 'ทดสอบข้อมูลบริษัท', changes: [
      { key: 'company.name', value: 'บริษัท ทดสอบ จำกัด', rowVersion: v['company.name'] }, { key: 'company.phone', value: '02 123 4567', rowVersion: v['company.phone'] + 1 }] } });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.key, 'company.phone');
    assert.equal((await adm('/settings', { method: 'PUT', body: { reason: 'สั้น', changes: [{ key: 'company.name', value: 'x', rowVersion: v['company.name'] }] } })).status, 422, 'a reason is required');
    if (support) assert.equal((await call(admin, '/api/admin/settings', { token: support, method: 'PUT', body: { reason: 'ทดสอบข้อมูลบริษัท', changes: [{ key: 'company.name', value: 'x', rowVersion: v['company.name'] }] } })).status, 403);

    const values = { 'company.name': 'บริษัท ทดสอบ จำกัด', 'company.reg_no': '0105500000000', 'company.address': '1 ถนนทดสอบ กรุงเทพฯ 10110',
      'company.email': 'hello@easyrent.test', 'company.phone': '02 123 4567', 'company.dpo_email': 'dpo@easyrent.test', 'legal.reviewed': true };
    const saved = await adm('/settings', { method: 'PUT', body: { reason: 'ทดสอบข้อมูลบริษัท', changes: Object.entries(values).map(([key, value]) => ({ key, value, rowVersion: v[key] })) } });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.settings.length, 7);
    const d = await live();
    assert.ok(d.company.every((s) => s.value === values[s.key]));
    assert.equal(d.legal.reviewed.value, true);
    const logged = await adminDb`select entity_id, reason from sys.audit_log where action = 'setting.change' and entity_id = any(${KEYS}) and reason = 'ทดสอบข้อมูลบริษัท' and created_at > now() - interval '1 minute'`;
    assert.equal(logged.length, 7, 'each change in the change history with the one reason');
    /* the same values again: nothing to save */
    const again = await adm('/settings', { method: 'PUT', body: { reason: 'ทดสอบข้อมูลบริษัท', changes: [{ key: 'company.name', value: values['company.name'], rowVersion: v['company.name'] + 1 }] } });
    assert.equal(again.status, 422);
    assert.equal(again.json.error, 'unchanged');
  });
});
