/* บริการของร้าน and การแจ้งเตือน (0060_shop_services_notify.sql, server/routes/partner-services.js): the shop ticks its
   services with a short note the shop page shows; each person on the team chooses, event by event, what comes by email and
   what rings the bell, and shop.mail_to / shop.notify_team follow it. Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { render } from '../messages.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;
const STAFF = 'notify-staff@example.test', ASKER = 'notify-asker@example.test';   // the asker: its own account, so other tests' questions do not reach the rate limit

describe('บริการและการแจ้งเตือนของร้าน', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo, guest, asker, staff, nimman, services0;
  const questions = [];
  const call = async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const signIn = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const as = (token) => (path, init = {}) => call(path, { token, shop: nimman, ...init });
  const setPrefs = (token, prefs) => as(token)('/partner/notify', { method: 'PUT', body: { prefs } });
  const mailTo = async (event) => (await worker`select email::text as email from shop.mail_to(${nimman}, ${event})`).map((r) => r.email);
  const leaveTeam = async () => {
    const t = (await as(demo)('/partner/team')).json;
    for (const m of t.members.filter((x) => x.email === STAFF)) await as(demo)(`/partner/team/members/${m.id}`, { method: 'DELETE' });
    for (const i of t.invites.filter((x) => x.email === STAFF)) await as(demo)(`/partner/team/invites/${i.id}`, { method: 'DELETE' });
  };
  const DEFAULTS = [
    { event: 'booking_new', email: true, bell: true }, { event: 'question', email: false, bell: true }, { event: 'review', email: false, bell: true },
  ];

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 3 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    for (const [email, name] of [[STAFF, 'ทดสอบ แจ้งเตือน'], [ASKER, 'ทดสอบ ถามร้าน']]) {   // dev sign-in needs an account that exists
      await worker`insert into core.users (email, display_name) select ${email}, ${name} where not exists (select 1 from core.users where email = ${email})`;
    }
    demo = await signIn('demo@example.com');
    guest = await signIn('reviewer1@example.com');
    staff = await signIn(STAFF);
    asker = await signIn(ASKER);
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    await leaveTeam();
    /* the test account joins as staff */
    assert.equal((await as(demo)('/partner/team/invites', { method: 'POST', body: { email: STAFF, role: 'staff' } })).status, 201);
    const inv = (await call('/me', { token: staff })).json.invites.find((i) => i.shopId === nimman);
    assert.equal((await call(`/me/invites/${inv.id}/accept`, { token: staff, method: 'POST', body: {} })).status, 200);
    services0 = (await as(demo)('/partner/services')).json.chosen;
    /* start from the settings a new member has (a run that stopped halfway may have left others) */
    await setPrefs(demo, DEFAULTS);
    await setPrefs(staff, [{ event: 'booking_new', email: false, bell: true }, { event: 'question', email: false, bell: true }]);
  });
  after(async () => {
    if (app && nimman) {
      if (services0) await as(demo)('/partner/services', { method: 'PUT', body: { items: services0 } }).catch(() => {});
      await setPrefs(demo, DEFAULTS).catch(() => {});
      for (const id of questions) await as(demo)(`/partner/questions/${id}/answer`, { method: 'PUT', body: { hide: true } }).catch(() => {});
      await leaveTeam().catch(() => {});
    }
    await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('saves the services with their notes, and the shop page shows the notes', async () => {
    const items = [...services0.filter((s) => s.code !== 'english'), { code: 'english', note: '  พูดอังกฤษได้ทุกคน  ' }, { code: 'luggage', note: '' }];
    const r = await as(demo)('/partner/services', { method: 'PUT', body: { items } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.chosen.find((s) => s.code === 'english'), { code: 'english', note: 'พูดอังกฤษได้ทุกคน' });
    assert.deepEqual(r.json.chosen.find((s) => s.code === 'luggage'), { code: 'luggage', note: null });
    assert.equal(r.json.canEdit, true);
    const page = (await call('/shops/nimman-wheels')).json;
    assert.equal(page.facilities.find((f) => f.code === 'english').note, 'พูดอังกฤษได้ทุกคน');
    /* taking one off archives it; putting it back brings the same row back */
    const less = await as(demo)('/partner/services', { method: 'PUT', body: { items: items.filter((s) => s.code !== 'luggage') } });
    assert.ok(!less.json.chosen.some((s) => s.code === 'luggage'));
    const [a] = await worker`select before, after from sys.audit_log where shop_id = ${nimman} and action = 'shop.services' order by created_at desc limit 1`;
    assert.ok(a.before.services.some((s) => s.code === 'luggage'));
    assert.ok(!a.after.services.some((s) => s.code === 'luggage'));
  });

  it('refuses unknown or repeated services, long notes, and staff', async () => {
    const put = (token, items) => as(token)('/partner/services', { method: 'PUT', body: { items } });
    assert.equal((await put(demo, [{ code: 'jetpack' }])).json.error, 'unknown_service');
    assert.equal((await put(demo, [{ code: 'card' }, { code: 'card' }])).json.error, 'duplicate_service');
    assert.equal((await put(demo, [{ code: 'card', note: 'ก'.repeat(81) }])).status, 422);
    assert.equal((await put(staff, [{ code: 'card' }])).status, 403);
    assert.equal((await as(staff)('/partner/services')).json.canEdit, false);
    assert.equal((await as(guest)('/partner/services')).status, 403);
  });

  it('gives each role its rows, defaults and locks', async () => {
    const own = (await as(demo)('/partner/notify')).json;
    assert.equal(own.me.role, 'owner');
    assert.equal(own.canSetLanguage, true);
    const row = (r, e) => r.rows.find((x) => x.event === e);
    assert.equal(own.rows.length, 16);   // return_overdue is the 15th (0087), booking_extension the 16th (0099)
    assert.deepEqual(row(own, 'overbooking'), { event: 'overbooking', email: true, bell: true, lockEmail: 'required', lockBell: 'required' });
    assert.equal(row(own, 'question').email, false);
    assert.equal(typeof own.counts, 'object');
    const st = (await as(staff)('/partner/notify')).json;
    assert.equal(st.me.role, 'staff');
    assert.equal(st.canSetLanguage, false);
    assert.equal(row(st, 'change_result'), undefined, 'only the owner gets the review of a change');
    assert.equal(row(st, 'team_notice').lockEmail, 'owner_only');
    assert.equal(row(st, 'team_notice').email, false);
    assert.equal(row(st, 'booking_new').email, false, 'staff get no emails until they choose');
    assert.equal(row(st, 'overbooking').lockEmail, null, 'staff may take the overbooking email or not');
    assert.equal((await as(guest)('/partner/notify')).status, 403);
  });

  it('keeps the locks when saving, and audits only what changed', async () => {
    const r = await setPrefs(demo, [{ event: 'overbooking', email: false, bell: false }, { event: 'question', email: true, bell: true }]);
    assert.equal(r.status, 200);
    const ob = r.json.rows.find((x) => x.event === 'overbooking');
    assert.deepEqual([ob.email, ob.bell], [true, true]);
    assert.equal(r.json.rows.find((x) => x.event === 'question').email, true);
    const [a] = await worker`select before, after from sys.audit_log where shop_id = ${nimman} and action = 'shop.notify_prefs' order by created_at desc limit 1`;
    assert.deepEqual(Object.keys(a.after), ['question']);
    const st = await setPrefs(staff, [{ event: 'change_result', email: true, bell: true }, { event: 'team_notice', email: true, bell: false }]);
    assert.equal(st.status, 200);
    assert.deepEqual((({ email, bell }) => [email, bell])(st.json.rows.find((x) => x.event === 'team_notice')), [false, true]);
    assert.equal((await setPrefs(staff, [{ event: 'party', email: true, bell: true }])).status, 422);
    await setPrefs(demo, DEFAULTS);
  });

  it('sends the shop emails to whoever chose them', async () => {
    assert.ok((await mailTo('booking_new')).includes('demo@example.com'), 'the owner by default');
    assert.ok(!(await mailTo('booking_new')).includes(STAFF), 'not staff by default');
    await setPrefs(staff, [{ event: 'booking_new', email: true, bell: true }]);
    await setPrefs(demo, [{ event: 'booking_new', email: false, bell: true }]);
    const to = await mailTo('booking_new');
    assert.ok(to.includes(STAFF));
    assert.ok(!to.includes('demo@example.com'));
    assert.ok((await mailTo('overbooking')).includes('demo@example.com'), 'the owner always gets an overbooking');
    const [{ e }] = await worker`select shop.notify_event('email.shop_booking_new') as e`;
    assert.equal(e, 'booking_new');
    await setPrefs(demo, DEFAULTS);
    await setPrefs(staff, [{ event: 'booking_new', email: false, bell: true }]);
  });

  it('rings the bell and sends the email of a question as each one chose', async () => {
    await setPrefs(staff, [{ event: 'question', email: true, bell: false }]);
    const body = `มีที่ฝากกระเป๋าไหม ${Date.now()}`;
    const q = await call('/shops/nimman-wheels/questions', { token: asker, method: 'POST', body: { body, language: 'th' } });
    assert.equal(q.status, 201);
    questions.push(q.json.question.id);
    const bell = async (token) => (await as(token)('/partner/notifications?limit=100')).json.items.filter((n) => n.body === body);
    assert.equal((await bell(demo)).length, 1, 'the owner keeps the bell');
    assert.equal((await bell(staff)).length, 0, 'staff turned the bell off');
    const [row] = await worker`select event from core.notifications where shop_id = ${nimman} and body = ${body} limit 1`;
    assert.equal(row.event, 'question');
    const mails = await worker`select payload from sys.outbox where event_type = 'email.shop_bell' and aggregate_id = ${nimman} and payload->>'body' = ${body}`;
    assert.deepEqual(mails.map((m) => m.payload.to), [STAFF], 'only the one who asked for the email');
    const m = render('email.shop_bell', mails[0].payload, { siteUrl: 'http://localhost:5192' });
    assert.match(m.subject, /นิมมาน|Nimman/);
    assert.match(m.text, /\/partner\/#\/questions/);
    const counts = (await as(demo)('/partner/notify')).json.counts;
    assert.ok(counts.question >= 1);
  });

  it('sends a test email to the person themselves', async () => {
    const r = await as(staff)('/partner/notify/test', { method: 'POST' });
    assert.equal(r.status, 200);
    assert.equal(r.json.to, STAFF);
    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.shop_bell' and aggregate_id = ${nimman} order by id desc limit 1`;
    assert.equal(mail.payload.to, STAFF);
    assert.equal(mail.payload.test, true);
    assert.match(render('email.shop_bell', mail.payload, { siteUrl: 'http://localhost:5192' }).text, /\/partner\/#\/notify/);
  });
});
