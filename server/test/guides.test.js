/* The guide below a destination (0020_area_guides.sql): its districts and places, and the tips shops write
   (server/routes/guides.js) that the team checks in the back office (server/admin/guides.js) before they show on the
   guide pages (server/seo.js and the web app). Against the local database with the demo seed, as api.test.js; the
   tips it writes end withdrawn or taken down, so the pages look the same after a run and it can run again. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect, withCtx } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { TIP_PENDING_MAX } from '../../src/data/guides.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const TEMPLATE = () => '<!doctype html><html lang="th"><head><title>KickRent</title></head><body><div id="app"></div></body></html>';

describe('area guides and tips', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, auth, app, admin, demo, other, staff, nimman, demoId;
  const made = [];   // every tip this run wrote, withdrawn or taken down at the end
  const call = async (a, path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await a.request(path, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null, text };
  };
  const api = (path, init) => call(app, `/api${path}`, init);
  const adm = (path, init) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (email) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const write = async (body, token = demo) => {
    const r = await api('/partner/guides/tips', { token, shop: nimman, method: 'POST', body });
    if (r.status === 201) made.push(r.json.tip.id);
    return r;
  };
  const tip = (extra = {}) => ({ section: 'roads', scope: 'district', area: 'nimmanhaemin', body: `ทดสอบ ${Date.now()} ถนนในย่านนี้เป็นทางเดียวหลายสาย ดูป้ายก่อนเลี้ยว`, ...extra });

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} }, template: TEMPLATE });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    demo = await login('demo@example.com');
    other = await login('reviewer1@example.com');
    staff = await login('admin@example.com');
    [{ id: nimman }] = await adminDb`select id from shop.shops where slug = 'nimman-wheels'`;
    [{ id: demoId }] = await adminDb`select id from core.users where email = 'demo@example.com'`;
  });
  after(async () => {
    /* leave nothing waiting or published from this run */
    for (const id of made) {
      await api(`/partner/guides/tips/${id}`, { token: demo, shop: nimman, method: 'DELETE' }).catch(() => {});
    }
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
    await auth?.close();
  });

  it('anyone reads a destination\'s districts, places and published tips', async () => {
    const r = await api('/guides/chiang-mai');
    assert.equal(r.status, 200);
    assert.equal(r.json.city.code, 'cnx');
    assert.ok(r.json.districts.some((d) => d.slug === 'nimmanhaemin' && d.nameTh === 'นิมมานเหมินท์' && d.lat > 18));
    const airport = r.json.places.find((p) => p.slug === 'chiang-mai-airport');
    assert.equal(airport.kind, 'airport');
    assert.equal(airport.code, 'CNX');
    assert.ok(r.json.tips.length >= 2);
    for (const t of r.json.tips) {
      assert.ok(t.shopSlug && t.reviewedAt);
      assert.equal(t.reviewNote, undefined);   // the team's note is for the shop only
      assert.equal(t.status, undefined);
    }
    assert.ok(r.json.tips.find((t) => t.section === 'documents').sourceUrl.startsWith('https://'));
    assert.equal((await api('/guides/atlantis')).status, 404);
  });

  it('a slug is used by a district or a place, never both, in a destination', async () => {
    const [cnx] = await adminDb`select id from catalog.cities where code = 'cnx'`;
    const err = await sql.begin(async (tx) => tx`insert into catalog.districts (city_id, slug, name_th, name_en, centre_point) values (${cnx.id}, 'chiang-mai-airport', 'x', 'x', 'POINT(98.9 18.7)')`).catch((e) => e);
    assert.ok(err instanceof Error);   // the API role writes no catalog rows at all
    assert.equal(err.code, '42501');
  });

  it('only a member of the shop sees and writes its tips', async () => {
    assert.equal((await api('/partner/guides', { shop: nimman })).status, 401);
    assert.equal((await api('/partner/guides', { token: other, shop: nimman })).status, 403);
    const r = await api('/partner/guides', { token: demo, shop: nimman });
    assert.equal(r.status, 200);
    assert.equal(r.json.city.code, 'cnx');
    assert.ok(r.json.districts.length >= 3 && r.json.places.length >= 3);
    assert.ok(r.json.counts.published >= 2);
    assert.ok(r.json.tips.every((t) => t.shopSlug === 'nimman-wheels'));
  });

  it('a tip on the law needs a source; a tip is long enough and about the shop\'s own destination', async () => {
    assert.equal((await write(tip({ section: 'documents' }))).json.error, 'source_required');
    assert.equal((await write(tip({ section: 'documents', scope: 'city', area: undefined, sourceUrl: 'https://some-blog.example/licence' }))).json.error, 'source_not_official');
    assert.equal((await write(tip({ body: 'สั้นไป' }))).status, 422);
    assert.equal((await write(tip({ area: 'patong' }))).json.error, 'unknown_area');   // Phuket: not the shop's destination
    assert.equal((await write(tip({ scope: 'place', area: 'nimmanhaemin' }))).json.error, 'unknown_area');
    assert.equal((await write(tip({ sourceUrl: 'javascript:alert(1)' }))).status, 422);
    assert.equal((await write(tip(), other)).status, 403);
    const r = await write(tip({ section: 'documents', scope: 'city', area: undefined, sourceUrl: 'https://www.dlt.go.th/th/' }));
    assert.equal(r.status, 201);
    assert.equal(r.json.tip.status, 'pending');
    assert.equal(r.json.tip.scope, 'city');
  });

  it('the database keeps a shop from publishing its own tip', async () => {
    const id = made.at(-1);
    const err = await withCtx(sql, { userId: demoId, shopId: nimman }, (tx) => tx`update content.area_tips set status = 'published' where id = ${id}`).catch((e) => e);
    assert.ok(err instanceof Error, 'a shop cannot publish');
    const [row] = await adminDb`select status from content.area_tips where id = ${id}`;
    assert.equal(row.status, 'pending');
  });

  it('the team publishes a tip (audited, the shop hears); then it shows on the guide pages', async () => {
    const body = `ทดสอบ ${Date.now()} ช่วงสงกรานต์ถนนนิมมานปิดบางช่วง ควรวนออกทางถนนห้วยแก้ว`;
    const r = await write(tip({ section: 'seasons', body }));
    const id = r.json.tip.id;
    const list = await adm('/tips?status=pending&limit=100');
    assert.equal(list.status, 200);
    const row = list.json.tips.find((t) => t.id === id);
    assert.equal(row.shop, 'นิมมาน วีลส์');
    assert.equal(row.areaName, 'นิมมานเหมินท์');
    assert.ok(list.json.pending >= 1);
    assert.equal((await api('/guides/chiang-mai')).json.tips.some((t) => t.id === id), false);   // not before the team says so

    assert.equal((await adm(`/tips/${id}`, { method: 'PUT', body: { decision: 'rejected' } })).json.error, 'note_required');
    const pub = await adm(`/tips/${id}`, { method: 'PUT', body: { decision: 'published' } });
    assert.equal(pub.status, 200);
    assert.equal(pub.json.tip.status, 'published');
    assert.equal((await adm(`/tips/${id}`, { method: 'PUT', body: { decision: 'published' } })).status, 409);

    const [log] = await adminDb`select action, program_name, before, after from sys.audit_log where entity_type = 'content.area_tips' and entity_id = ${id} and action = 'tip.publish'`;
    assert.equal(log.programName, 'api:admin');
    assert.deepEqual([log.before.status, log.after.status], ['pending', 'published']);
    const [bell] = await withCtx(sql, { userId: demoId }, (tx) => tx`select title, link from core.notifications where user_id = ${demoId} and link = '/partner/#/guides' order by created_at desc limit 1`);   // the owner's own bell
    assert.match(bell.title, /ขึ้นในคู่มือจุดหมายแล้ว/);

    const shown = (await api('/guides/chiang-mai')).json.tips.find((t) => t.id === id);
    assert.equal(shown.scope, 'district');
    assert.equal(shown.area, 'nimmanhaemin');
    const page = await call(app, '/th/rent/chiang-mai/nimmanhaemin');
    assert.ok(page.text.includes(body), 'the tip is on the district page');
    assert.ok(!(await call(app, '/en/rent/chiang-mai/nimmanhaemin')).text.includes(body), 'a Thai tip stays on the Thai page');

    /* taken down again, with a word to the shop */
    assert.equal((await adm(`/tips/${id}`, { method: 'PUT', body: { decision: 'rejected', note: 'ทดสอบ: เอาออก' } })).status, 200);
    assert.ok(!(await call(app, '/th/rent/chiang-mai/nimmanhaemin')).text.includes(body));
    const mine = (await api('/partner/guides', { token: demo, shop: nimman })).json.tips.find((t) => t.id === id);
    assert.equal(mine.status, 'rejected');
    assert.equal(mine.reviewNote, 'ทดสอบ: เอาออก');
  });

  it('a shop withdraws its own tip, and may have only a few waiting', async () => {
    const r = await write(tip());
    const id = r.json.tip.id;
    assert.equal((await api(`/partner/guides/tips/${id}`, { token: other, shop: nimman, method: 'DELETE' })).status, 403);
    assert.equal((await api(`/partner/guides/tips/${id}`, { token: demo, shop: nimman, method: 'DELETE' })).status, 200);
    assert.equal((await api(`/partner/guides/tips/${id}`, { token: demo, shop: nimman, method: 'DELETE' })).status, 404);
    const [{ n }] = await adminDb`select count(*)::int as n from content.area_tips where shop_id = ${nimman} and status = 'pending'`;
    for (let i = n; i < TIP_PENDING_MAX; i++) assert.equal((await write(tip())).status, 201);
    const full = await write(tip());
    assert.equal(full.status, 409);
    assert.equal(full.json.error, 'too_many_pending');
  });
});
