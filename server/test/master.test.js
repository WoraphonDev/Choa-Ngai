/* Settings and the catalog: the back office changes them (server/admin/master.js), the API uses them
   (server/lib/settings.js). Against the local database with the demo seed, as api.test.js; every value it changes it
   puts back, and the catalog rows it makes it archives, so it can run again on the same database. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { forgetSettings, settingsOf } from '../lib/settings.js';
import { insurancePerDay, quote } from '../lib/pricing.js';
import { SETTINGS } from '../../src/config.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');

describe('pricing with settings', () => {
  it('prices insurance from the settings, the defaults without them', () => {
    assert.equal(insurancePerDay(125), SETTINGS['insurance.small_per_day']);
    assert.equal(insurancePerDay(300, { ...SETTINGS, 'insurance.mid_per_day': 12000 }), 12000);
    const q = quote({ basePricePerDay: 30000, engineCc: 500 }, { includesInsurance: true }, [null, null], [], { ...SETTINGS, 'insurance.big_per_day': 20000 });
    assert.equal(q.insurancePerDay, 20000);
    assert.equal(q.total, 2 * 50000);
  });
});

describe('settings and catalog', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, app, admin, staff, support;
  const call = async (a, path, { token, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const adm = (path, init) => call(admin, `/api/admin${path}`, init);
  const login = async (email) => (await call(app, '/api/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const setting = async (key) => (await adm('/settings', { token: staff })).json.settings.find((s) => s.key === key);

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
  });
  after(async () => { await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]); });

  it('anyone reads the settings; the API keeps nothing secret there', async () => {
    const r = await call(app, '/api/settings');
    assert.equal(r.status, 200);
    for (const k of Object.keys(SETTINGS)) assert.equal(typeof r.json.settings[k], typeof SETTINGS[k], k);
    await assert.rejects(sql`update sys.settings set value = '1' where key = 'review.days'`, { code: '42501' });   // the app role reads only
  });

  it('an admin changes a value with a reason; the change is in the audit log and the API uses it', async () => {
    const s = await setting('review.days');
    const was = s.value;
    assert.equal((await adm('/settings/review.days', { token: staff, method: 'PUT', body: { value: was + 1, rowVersion: s.rowVersion } })).status, 422);   // no reason
    assert.equal((await adm('/settings/review.days', { token: staff, method: 'PUT', body: { value: 999, reason: 'ทดสอบช่วงค่า', rowVersion: s.rowVersion } })).json.error, 'out_of_range');
    assert.equal((await adm('/settings/review.days', { token: staff, method: 'PUT', body: { value: 7.5, reason: 'ทดสอบจำนวนเต็ม', rowVersion: s.rowVersion } })).status, 422);
    const r = await adm('/settings/review.days', { token: staff, method: 'PUT', body: { value: was + 1, reason: 'ทดสอบการแก้ค่า', rowVersion: s.rowVersion } });
    assert.equal(r.status, 200);
    assert.equal(r.json.setting.value, was + 1);
    // saved by someone else in between: refused
    assert.equal((await adm('/settings/review.days', { token: staff, method: 'PUT', body: { value: was, reason: 'ทดสอบบันทึกทับ', rowVersion: s.rowVersion } })).json.error, 'changed');
    const [log] = await adminDb`select action, risk, before, after, reason from sys.audit_log where entity_type = 'sys.settings' and entity_id = 'review.days' order by id desc limit 1`;
    assert.deepEqual([log.action, log.risk, log.before.value, log.after.value, log.reason], ['setting.change', 'risky', was, was + 1, 'ทดสอบการแก้ค่า']);
    forgetSettings();
    assert.equal((await settingsOf(sql))['review.days'], was + 1);
    const back = await adm('/settings/review.days', { token: staff, method: 'PUT', body: { value: was, reason: 'คืนค่าหลังทดสอบ', rowVersion: r.json.setting.rowVersion } });
    assert.equal(back.status, 200);
    forgetSettings();
  });

  it('support staff read but do not change', async (t) => {
    if (!support) return t.skip('no support account in the seed');   // decided here: the option above would be read before before() signs in
    assert.equal((await adm('/settings', { token: support })).status, 200);
    const s = await setting('seo.index_min');
    assert.equal((await adm('/settings/seo.index_min', { token: support, method: 'PUT', body: { value: 5, reason: 'ไม่ควรทำได้', rowVersion: s.rowVersion } })).json.error, 'admin_only');
  });

  it('an admin adds, edits, archives and brings back a facility; the code stays', async () => {
    const code = `t_${Date.now().toString(36)}`;
    const made = await adm('/catalog/facilities', { token: staff, method: 'POST', body: { code, nameTh: 'ทดสอบ', nameEn: 'Test', reason: 'ทดสอบเพิ่มบริการ' } });
    assert.equal(made.status, 201);
    const id = made.json.row.id;
    assert.equal((await adm('/catalog/facilities', { token: staff, method: 'POST', body: { code, nameTh: 'ซ้ำ', nameEn: 'Dup', reason: 'ทดสอบรหัสซ้ำ' } })).json.error, 'conflict');
    const ed = await adm(`/catalog/facilities/${id}`, { token: staff, method: 'PUT', body: { code: 'other', nameTh: 'ทดสอบแก้', nameEn: 'Test 2', isPopularFilter: true, reason: 'ทดสอบแก้ชื่อ', rowVersion: made.json.row.rowVersion } });
    assert.equal(ed.status, 200);
    const row = (await adm('/catalog/facilities', { token: staff })).json.rows.find((x) => x.id === id);
    assert.deepEqual([row.code, row.nameTh, row.isPopularFilter], [code, 'ทดสอบแก้', true]);   // code not changed
    assert.equal((await adm(`/catalog/facilities/${id}/archived`, { token: staff, method: 'PUT', body: { archived: true, reason: 'ทดสอบปิดใช้งาน' } })).status, 200);
    assert.equal((await adm(`/catalog/facilities/${id}/archived`, { token: staff, method: 'PUT', body: { archived: false, reason: 'ทดสอบเปิดกลับ' } })).status, 200);
    assert.equal((await adm(`/catalog/facilities/${id}/archived`, { token: staff, method: 'PUT', body: { archived: true, reason: 'เก็บหลังทดสอบ' } })).status, 200);
    const logs = await adminDb`select action from sys.audit_log where entity_type = 'catalog.facilities' and entity_id = ${id} order by id`;
    assert.deepEqual(logs.map((l) => l.action), ['catalog.create', 'catalog.update', 'catalog.archive', 'catalog.restore', 'catalog.archive']);
  });

  it('a city or bike model shops use cannot be archived', async () => {
    const cities = (await adm('/catalog/cities', { token: staff })).json.rows;
    const used = cities.find((c) => c.used > 0);
    assert.ok(used && typeof used.lat === 'number');
    const r = await adm(`/catalog/cities/${used.id}/archived`, { token: staff, method: 'PUT', body: { archived: true, reason: 'ไม่ควรทำได้' } });
    assert.deepEqual([r.status, r.json.error], [409, 'in_use']);
    const model = (await adm('/catalog/bike-models', { token: staff })).json.rows.find((m) => m.used > 0);
    assert.equal((await adm(`/catalog/bike-models/${model.id}/archived`, { token: staff, method: 'PUT', body: { archived: true, reason: 'ไม่ควรทำได้' } })).json.error, 'in_use');
    assert.equal((await adm('/catalog/nothing', { token: staff })).status, 404);
  });
});
