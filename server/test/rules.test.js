/* กฎและแพ็กเกจของร้าน and คำตอบสำเร็จรูป (0064_shop_rules.sql, server/routes/partner-rules.js): the shop sets its rules
   and packages in one save and the shop page reads them; card and English stay in step with บริการของร้าน; the inbox's
   ready answers are kept per shop. Every run puts nimman-wheels back as it found it.
   Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';

process.env.SELL_PLANS = 'full,nonref';   // closed for the launch (lib/switches.js): these tests turn plans on and off
const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;
const STAFF = 'rules-staff@example.test';

describe('กฎและแพ็กเกจของร้าน', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo, staff, nimman, start, services0;
  const made = [];
  const call = async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const signIn = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const as = (token) => (path, init = {}) => call(path, { token, shop: nimman, ...init });
  const save = async (token, patch) => {
    const cur = (await as(token)('/partner/rules')).json;
    return as(token)('/partner/rules', { method: 'PUT', body: { ...cur.rules, plans: { full: cur.plans.full, nonref: cur.plans.nonref, nonrefPct: cur.plans.nonrefPct }, ...patch } });
  };
  const leaveTeam = async () => {
    const t = (await as(demo)('/partner/team')).json;
    for (const m of t.members.filter((x) => x.email === STAFF)) await as(demo)(`/partner/team/members/${m.id}`, { method: 'DELETE' });
    for (const i of t.invites.filter((x) => x.email === STAFF)) await as(demo)(`/partner/team/invites/${i.id}`, { method: 'DELETE' });
  };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 3 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    await worker`insert into core.users (email, display_name) select ${STAFF}, 'ทดสอบ กฎร้าน' where not exists (select 1 from core.users where email = ${STAFF})`;
    demo = await signIn('demo@example.com');
    staff = await signIn(STAFF);
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    await leaveTeam();
    assert.equal((await as(demo)('/partner/team/invites', { method: 'POST', body: { email: STAFF, role: 'staff' } })).status, 201);
    const inv = (await call('/me', { token: staff })).json.invites.find((i) => i.shopId === nimman);
    assert.equal((await call(`/me/invites/${inv.id}/accept`, { token: staff, method: 'POST', body: {} })).status, 200);
    start = (await as(demo)('/partner/rules')).json;
    services0 = (await as(demo)('/partner/services')).json.chosen;
  });
  after(async () => {
    if (app && nimman && start) {
      if (services0) await as(demo)('/partner/services', { method: 'PUT', body: { items: services0 } }).catch(() => {});
      const { rowVersion, ...rules } = start.rules;   // saved over the current version (the test changed it)
      const back = await save(demo, { ...rules, plans: { full: start.plans.full, nonref: start.plans.nonref, nonrefPct: start.plans.nonrefPct } }).catch((e) => ({ status: e.message }));
      if (back.status !== 200) console.error('rules not restored', back.status, back.json);
      for (const id of made) await as(demo)(`/partner/quick-replies/${id}`, { method: 'DELETE' }).catch(() => {});
      await leaveTeam().catch(() => {});
    }
    await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('reads the rules and packages; only the owner or a manager may change them', async () => {
    const r = await as(staff)('/partner/rules');
    assert.equal(r.status, 200);
    assert.equal(r.json.canEdit, false);
    assert.equal(r.json.plans.flex, true);
    assert.deepEqual(r.json.pctRange, [5, 30]);
    assert.ok(['full', 'same', 'none'].includes(r.json.rules.fuelPolicy));
    assert.equal((await save(staff, { minAge: 19 })).status, 403);
    assert.equal((await as(demo)('/partner/rules')).json.canEdit, true);
  });

  it('saves the rules, the shop page shows them, and card / English follow into the services', async () => {
    const r = await save(demo, { fuelPolicy: 'same', fuelPricePerQuarter: 4000, kmPerDay: 250, mayLeaveProvince: false, minAge: 19, minAgeBigBike: 22,
      lateGraceMinutes: 30, lateFeePerHour: 5000, lateFullDayHours: 4, payMethods: ['wallet', 'cash', 'card'], languages: ['zh', 'th', 'en'] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.rules.payMethods, ['cash', 'card', 'wallet']);   // kept in the list's own order
    assert.deepEqual(r.json.rules.languages, ['th', 'en', 'zh']);
    assert.equal(r.json.rules.rowVersion > (start.rules.rowVersion ?? 0), true);
    const page = (await call('/shops/nimman-wheels')).json.shop;
    assert.equal(page.rules.fuelPolicy, 'same');
    assert.equal(page.rules.fuelPricePerQuarter, 4000);
    assert.equal(page.rules.kmPerDay, 250);
    assert.equal(page.rules.lateFullDayHours, 4);
    const codes = () => as(demo)('/partner/services').then((x) => x.json.chosen.map((c) => c.code));
    assert.ok((await codes()).includes('card'));
    assert.ok((await codes()).includes('english'));
    assert.equal((await save(demo, { payMethods: ['cash'], languages: ['th'] })).status, 200);
    assert.ok(!(await codes()).includes('card'));
    assert.ok(!(await codes()).includes('english'));
    /* and the other way round: ticking card in the services adds it to the rules */
    const items = (await as(demo)('/partner/services')).json.chosen;
    assert.equal((await as(demo)('/partner/services', { method: 'PUT', body: { items: [...items, { code: 'card', note: null }] } })).status, 200);
    assert.deepEqual((await as(demo)('/partner/rules')).json.rules.payMethods, ['cash', 'card']);
    const [log] = await worker`select before, after from sys.audit_log where shop_id = ${nimman} and action = 'shop.rules' order by created_at desc limit 1`;
    assert.deepEqual(log.after.rules.payMethods, ['cash']);
  });

  it('refuses a stale save and rules that do not fit together', async () => {
    const cur = (await as(demo)('/partner/rules')).json;
    const body = { ...cur.rules, plans: { full: cur.plans.full, nonref: cur.plans.nonref, nonrefPct: cur.plans.nonrefPct } };
    assert.equal((await as(demo)('/partner/rules', { method: 'PUT', body: { ...body, rowVersion: cur.rules.rowVersion - 1 } })).json.error, 'changed');
    assert.equal((await as(demo)('/partner/rules', { method: 'PUT', body: { ...body, minAge: 21, minAgeBigBike: 20 } })).json.error, 'age_order');
    assert.equal((await as(demo)('/partner/rules', { method: 'PUT', body: { ...body, lateFeePerHour: null, lateFullDayHours: 4 } })).json.error, 'late_day_needs_hourly');
    assert.equal((await as(demo)('/partner/rules', { method: 'PUT', body: { ...body, payMethods: [] } })).status, 422);
    assert.equal((await as(demo)('/partner/rules', { method: 'PUT', body: { ...body, plans: { ...body.plans, nonrefPct: 50 } } })).status, 422);
  });

  it('turns packages on and off and sets the non-refundable discount', async () => {
    let r = await save(demo, { plans: { full: false, nonref: true, nonrefPct: 15 } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.plans, { flex: true, full: false, nonref: true, nonrefPct: 15 });
    const [p] = await worker`select discount_pct from shop.rate_plans where shop_id = ${nimman} and code = 'nonref' and archived_at is null`;
    assert.equal(Number(p.discountPct), 15);
    const lines = (await call('/shops/nimman-wheels')).json.lines;
    assert.ok(lines.every((l) => !l.plans.some((x) => x.code === 'full')));   // the page sells it no more
    r = await save(demo, { plans: { full: true, nonref: true, nonrefPct: 15 } });
    assert.equal(r.json.plans.full, true);
  });

  it('keeps the inbox’s ready answers: add, change, order, remove (the owner or a manager; staff only use them, QA LM1)', async () => {
    const list0 = (await as(staff)('/partner/quick-replies')).json.replies;
    assert.ok(list0.length >= 4);
    assert.ok(list0.some((x) => x.body.includes('{มัดจำ}')));
    const tried = await as(staff)('/partner/quick-replies', { method: 'POST', body: { title: 'พนักงาน', body: 'x' } });
    assert.deepEqual([tried.status, tried.json?.error], [403, 'owner_only']);
    let r = await as(demo)('/partner/quick-replies', { method: 'POST', body: { title: '  ทดสอบ  ', body: 'ทดสอบ {เวลาเปิด}' } });
    assert.equal(r.status, 201);
    const mine = r.json.replies.at(-1); made.push(mine.id);
    assert.equal(mine.title, 'ทดสอบ');
    r = await as(demo)(`/partner/quick-replies/${mine.id}`, { method: 'PUT', body: { title: 'ทดสอบ 2', body: 'แก้แล้ว', rowVersion: mine.rowVersion } });
    assert.equal(r.status, 200);
    assert.equal((await as(demo)(`/partner/quick-replies/${mine.id}`, { method: 'PUT', body: { title: 'x', body: 'x', rowVersion: mine.rowVersion } })).json.error, 'changed');
    const ids = r.json.replies.map((x) => x.id);
    r = await as(demo)('/partner/quick-replies/order', { method: 'PUT', body: { ids: [mine.id, ...ids.filter((x) => x !== mine.id)] } });
    assert.equal(r.json.replies[0].id, mine.id);
    assert.equal((await as(demo)('/partner/quick-replies/order', { method: 'PUT', body: { ids: [mine.id] } })).json.error, 'changed');
    await as(demo)('/partner/quick-replies/order', { method: 'PUT', body: { ids } });   // back to the order it had
    assert.equal((await as(demo)('/partner/quick-replies', { method: 'POST', body: { title: '', body: 'x' } })).status, 422);
    r = await as(demo)(`/partner/quick-replies/${mine.id}`, { method: 'DELETE' });
    assert.equal(r.status, 200);
    assert.ok(!r.json.replies.some((x) => x.id === mine.id));
    assert.equal((await as(demo)(`/partner/quick-replies/${mine.id}`, { method: 'DELETE' })).json.error, 'unknown_reply');
    const logs = await worker`select action from sys.audit_log where entity_id = ${mine.id} order by created_at`;
    assert.deepEqual(logs.map((x) => x.action), ['reply.create', 'reply.update', 'reply.archive']);
  });

  it('gives a new shop the starting answers once', async () => {
    const [{ n }] = await worker`select count(*)::int as n from msg.quick_replies where shop_id = ${nimman} and archived_at is null`;
    await worker`select shop.seed_quick_replies(${nimman})`;   // the shop has some: nothing added
    const [{ m }] = await worker`select count(*)::int as m from msg.quick_replies where shop_id = ${nimman} and archived_at is null`;
    assert.equal(m, n);
  });
});
