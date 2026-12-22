/* The re-check after PR #25, text and names: what the back office and travellers may type, and that it stays text.
   Skipped without DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createAdminApp } from '../admin/app.js';
import { createApp } from '../app.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';

const SECRET = 'verify-text-secret-'.padEnd(40, 'x');
const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;

describe('names and free text', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, staff;
  const quiet = { info: () => {}, error: () => {} };
  const callOn = async (on, path, { token, headers = {}, ...init } = {}) => {
    const res = await on.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const call = (path, init) => callOn(app, path, init);
  const adm = (path, init) => callOn(admin, `/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: quiet });
    app = createApp({ sql, worker, auth, devLogin: true, log: quiet });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: quiet });
    staff = await login('admin@example.com');
  });
  after(async () => { await auth?.close?.(); await sql?.end(); await worker?.end(); await adminDb?.end(); });

  describe('FIX-25 · names every page shows, set in the back office', () => {
    const MARKUP = '<b class=xssm>cat</b>';
    it('a city, a bike type, a bike model and a service refuse < >, whichever name field it is in', async () => {
      for (const [kind, fields] of [['cities', ['nameTh', 'nameEn', 'nameZh', 'centreNameTh', 'centreNameEn']], ['bike-types', ['nameTh', 'nameEn']], ['bike-models', ['name']], ['facilities', ['nameTh', 'nameEn']]]) {
        const list = await adm(`/catalog/${kind}`);
        assert.equal(list.status, 200, kind);
        const row = (list.json.rows || list.json.items || list.json[kind]).find((r) => !r.archivedAt);
        for (const f of fields) {
          const r = await adm(`/catalog/${kind}/${row.id}`, { method: 'PUT', body: { [f]: MARKUP, rowVersion: row.rowVersion } });
          assert.equal(r.status, 422, `${kind}.${f} ${JSON.stringify(r.json)}`);
          assert.ok(r.json.issues.some((i) => i.path === f && i.message === 'name_not_allowed'), JSON.stringify(r.json.issues));
        }
      }
    });

    it('a kind of trip and the other lists refuse it too, and lose invisible and direction marks', async () => {
      const list = await adm('/choices');
      assert.equal(list.status, 200);
      const row = list.json.lists.tour_category.find((r) => !r.archivedAt);
      const put = (body) => adm(`/choices/tour_category/${row.id}`, { method: 'PUT', body: { rowVersion: row.rowVersion, reason: 'ทดสอบชื่อ', ...body } });
      for (const f of ['nameTh', 'nameEn', 'nameZh', 'detailTh', 'detailEn']) assert.equal((await put({ nameTh: row.nameTh, nameEn: row.nameEn, [f]: MARKUP })).status, 422, f);
      const good = await put({ nameTh: row.nameTh, nameEn: `${row.nameEn}\u202e \u200b & more` });
      assert.equal(good.status, 200, JSON.stringify(good.json));
      const [now] = await worker`select name_en from catalog.choices where id = ${row.id}`;
      assert.equal(now.nameEn, `${row.nameEn} & more`);
      await adminDb`update catalog.choices set name_en = ${row.nameEn} where id = ${row.id}`;
    });
  });
});
