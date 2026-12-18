/* The content and ad pages of the back office (server/admin/content.js, 0063) and what the site reads of them
   (server/routes/public.js /faqs /sponsors /sponsors/events /area-texts). Against the local database with the
   migrations (and the demo seed, for a city and the staff); every row it makes it archives, every value it changes it
   puts back, so it can run again on the same database. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const stamp = Date.now().toString(36);

describe('content and ad pages', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL' }, () => {
  let sql, worker, adminDb, app, admin, staff, support;
  const call = async (a, path, { token, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9', ...(token && { authorization: `Bearer ${token}` }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const adm = (path, init) => call(admin, `/api/admin${path}`, init);
  const login = async (email) => (await call(app, '/api/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;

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

  it('a question goes from draft to published, the help page sees only published ones, links are checked', async () => {
    const code = `t_${stamp}`;
    const base = { groupCode: 'booking', questionTh: 'คำถามทดสอบ?', answerTh: 'ดู [ลงทะเบียน](partner:join) ภายใน {booking.free_cancel_hours} ชม.', publish: false, reason: 'ทดสอบระบบคำถาม' };
    assert.equal((await adm('/faqs', { token: staff, method: 'POST', body: { ...base, code, reason: 'สั้น' } })).status, 422);
    assert.equal((await adm('/faqs', { token: staff, method: 'POST', body: { ...base, code, answerTh: 'ดู [x](javascript:alert(1))' } })).json.issues?.[0]?.message, 'link');
    assert.equal((await adm('/faqs', { token: staff, method: 'POST', body: { ...base, code, questionEn: 'Test?' } })).json.issues?.[0]?.message, 'pair');
    assert.equal((await adm('/faqs', { token: staff, method: 'POST', body: { ...base, code, groupCode: 'nope' } })).json.error, 'invalid_choice');
    const made = await adm('/faqs', { token: support || staff, method: 'POST', body: { ...base, code } });   // the content team writes them too
    assert.equal(made.status, 201);
    assert.equal((await adm('/faqs', { token: staff, method: 'POST', body: { ...base, code } })).json.error, 'code_taken');
    const id = made.json.faq.id;
    const pub = async () => (await call(app, '/api/faqs')).json.faqs.some((f) => f.code === code);
    assert.equal(await pub(), false);

    const list = (await adm('/faqs', { token: staff })).json;
    assert.ok(list.groups.some((g) => g.code === 'booking' && g.name));
    const row = list.faqs.find((f) => f.id === id);
    assert.equal((await adm(`/faqs/${id}`, { token: staff, method: 'PUT', body: { ...base, publish: true, rowVersion: row.rowVersion + 5 } })).json.error, 'changed');
    assert.equal((await adm(`/faqs/${id}`, { token: staff, method: 'PUT', body: { ...base, rowVersion: row.rowVersion } })).json.error, 'unchanged');
    assert.equal((await adm(`/faqs/${id}`, { token: staff, method: 'PUT', body: { ...base, publish: true, rowVersion: row.rowVersion } })).status, 200);
    assert.equal(await pub(), true);
    const [log] = await adminDb`select action, reason from sys.audit_log where entity_type = 'content.faqs' and entity_id = ${id} order by created_at desc limit 1`;
    assert.equal(log.action, 'faq.publish');

    /* order inside the group: every live question of it, or nothing */
    const ids = (await adm('/faqs', { token: staff })).json.faqs.filter((f) => f.groupCode === 'booking' && !f.archivedAt).map((f) => f.id);
    assert.equal((await adm('/faqs/order', { token: staff, method: 'PUT', body: { group: 'booking', ids: ids.slice(1) } })).json.error, 'changed');
    const moved = [id, ...ids.filter((x) => x !== id)];
    assert.equal((await adm('/faqs/order', { token: staff, method: 'PUT', body: { group: 'booking', ids: moved } })).status, 200);
    assert.equal((await call(app, '/api/faqs')).json.faqs.find((f) => f.groupCode === 'booking').code, code);
    await adm('/faqs/order', { token: staff, method: 'PUT', body: { group: 'booking', ids: [...ids.filter((x) => x !== id), id] } });

    assert.equal((await adm(`/faqs/${id}/archived`, { token: staff, method: 'PUT', body: { archived: true, reason: 'ทดสอบเสร็จแล้ว' } })).status, 200);
    assert.equal(await pub(), false);
  });

  it('a destination text is published only when the team says so, and only then reaches the site', async () => {
    const [city] = await adminDb`select id, code from catalog.cities where archived_at is null order by sort_order limit 1`;
    const was = await adminDb`select * from content.area_contents where city_id = ${city.id} and section_code = 'fuel' and language = 'zh'`;
    const v = { cityId: city.id, sectionCode: 'fuel', language: 'zh', title: '加油测试标题', body: `${'测试内容'.repeat(6)} ${stamp}`, status: 'draft', reason: 'ทดสอบคู่มือจุดหมาย', rowVersion: was[0]?.rowVersion ?? null };
    assert.equal((await adm('/area-contents', { token: staff, method: 'PUT', body: { ...v, sectionCode: 'nope' } })).status, 422);
    const a = await adm('/area-contents', { token: support || staff, method: 'PUT', body: v });
    assert.equal(a.status, 200);
    const seen = async () => (await call(app, `/api/area-texts/${city.code}`)).json.texts.some((t) => t.language === 'zh' && t.sectionCode === 'fuel' && t.title === v.title);
    assert.equal(await seen(), false);
    assert.equal((await adm('/area-contents', { token: staff, method: 'PUT', body: { ...v, status: 'published', rowVersion: 999 } })).json.error, 'changed');
    const b = await adm('/area-contents', { token: staff, method: 'PUT', body: { ...v, status: 'published', rowVersion: a.json.content.rowVersion } });
    assert.equal(b.status, 200);
    assert.equal(await seen(), true);
    const [row] = await adminDb`select verified_by, verified_at, published_at from content.area_contents where id = ${b.json.content.id}`;
    assert.ok(row.verifiedBy && row.verifiedAt && row.publishedAt);
    const grid = (await adm('/area-contents', { token: staff })).json;
    assert.ok(grid.cities.length && grid.sections.includes('fuel') && grid.rows.some((r) => r.id === b.json.content.id));
    /* put it back: the row archived (none was there), or its old text */
    if (!was.length) await adminDb`update content.area_contents set archived_at = now(), status = 'draft' where id = ${b.json.content.id}`;
    else await adminDb`update content.area_contents set title = ${was[0].title}, body = ${was[0].body}, status = ${was[0].status}, published_at = ${was[0].publishedAt},
      archived_at = ${was[0].archivedAt} where id = ${was[0].id}`;
  });

  it('only admins change sponsors; the site shows live ones and counts views once per tab', async () => {
    const code = `t-${stamp}`;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
    const v = { code, name: 'Test Brand', tier: 'gold', categoryCode: 'net', icon: 'globe', color: '#123456', taglineTh: 'แบรนด์ทดสอบ', offerTh: 'ส่วนลดทดสอบ 10%',
      ctaTh: 'รับสิทธิ์', placements: ['feed'], adTitleTh: 'โฆษณาทดสอบ', adTextTh: 'ข้อความโฆษณาทดสอบ', cityId: null, startsOn: today, endsOn: null, reason: 'ทดสอบผู้สนับสนุน' };
    if (support) assert.equal((await adm('/sponsors', { token: support, method: 'POST', body: v })).status, 403);
    assert.equal((await adm('/sponsors', { token: staff, method: 'POST', body: { ...v, adTitleTh: null, adTextTh: null } })).json.issues?.[0]?.message, 'ad_needed');
    assert.equal((await adm('/sponsors', { token: staff, method: 'POST', body: { ...v, url: 'http://x.example' } })).status, 422);
    assert.equal((await adm('/sponsors', { token: staff, method: 'POST', body: { ...v, endsOn: '2020-01-01' } })).json.issues?.[0]?.message, 'period');
    const made = await adm('/sponsors', { token: staff, method: 'POST', body: v });
    assert.equal(made.status, 201);
    const id = made.json.sponsor.id;
    const live = async () => (await call(app, '/api/sponsors')).json.sponsors.find((s) => s.code === code);
    assert.equal((await live())?.name, 'Test Brand');

    const session = `sess${stamp}`.padEnd(20, 'x');
    const ev = (kind, placement = 'bar') => call(app, '/api/sponsors/events', { method: 'POST', body: { sponsor: code, kind, placement, session } });
    assert.equal((await ev('view')).json.ok, true);
    assert.equal((await ev('view')).json.ok, false);   // the same tab, within the hour
    assert.equal((await ev('click')).json.ok, true);
    assert.equal((await call(app, '/api/sponsors/events', { method: 'POST', body: { sponsor: code, kind: 'stare', placement: 'bar', session } })).status, 422);
    await assert.rejects(sql`insert into ads.sponsor_events (sponsor_id, kind, placement) values (${id}, 'view', 'bar')`, { code: '42501' });   // only through the function

    const row = (await adm('/sponsors?days=30', { token: staff })).json.sponsors.find((s) => s.id === id);
    assert.deepEqual([row.views, row.clicks, row.state], [1, 1, 'live']);
    assert.equal((await adm(`/sponsors/${id}`, { token: staff, method: 'PUT', body: { ...v, code: undefined, offerTh: 'ส่วนลดใหม่ 15%', rowVersion: row.rowVersion } })).status, 200);
    assert.equal((await live()).offerTh, 'ส่วนลดใหม่ 15%');
    assert.equal((await adm(`/sponsors/${id}/paused`, { token: staff, method: 'PUT', body: { paused: true, reason: 'แบรนด์ขอพัก' } })).status, 200);
    assert.equal(await live(), undefined);
    assert.equal((await ev('click', 'page')).json.ok, false);   // a paused sponsor counts nothing
    assert.equal((await adm(`/sponsors/${id}/paused`, { token: staff, method: 'PUT', body: { paused: true, reason: 'แบรนด์ขอพัก' } })).json.error, 'unchanged');
    assert.equal((await adm(`/sponsors/${id}/archived`, { token: staff, method: 'PUT', body: { archived: true, reason: 'ทดสอบเสร็จแล้ว' } })).status, 200);
  });

  it('the shop ads page adds up the shops’ clicks without changing anything', async () => {
    for (const period of ['7', '30', 'month']) {
      const r = await adm(`/shop-ads?period=${period}`, { token: support || staff });
      assert.equal(r.status, 200);
      assert.equal(r.json.kpis.clicks, r.json.shops.reduce((n, s) => n + s.clicks, 0));
      assert.ok(r.json.kpis.shops >= r.json.kpis.running);
    }
    assert.equal((await adm('/shop-ads?period=9', { token: staff })).status, 422);
  });
});
