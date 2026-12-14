/* The shop's bell (0037_shop_bell.sql, server/lib/shop-bell.js): what a traveller does reaches every member of the shop
   as a row with shop_id, in the bell of the shop's site and not in their own; messages fold into one row per conversation;
   the one who did it is left out; the function keeps links inside the shop's site.
   Skipped without DATABASE_URL and DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect, withCtx } from '../db.js';
import { createAuth } from '../better-auth.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;

describe('กระดิ่งของร้าน', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo, guest, nimman, demoId;
  const made = { questions: [], threads: [] };
  const call = async (path, { token, shop, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  };
  const signIn = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email } })).json.token;
  const shopBell = () => call('/partner/notifications?limit=100', { token: demo, shop: nimman });

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 3 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    demo = await signIn('demo@example.com');
    guest = await signIn('reviewer1@example.com');
    [{ id: nimman }] = await worker`select id from shop.shops where slug = 'nimman-wheels'`;
    [{ id: demoId }] = await worker`select id from core.users where email = 'demo@example.com'`;
  });
  after(async () => {
    for (const id of made.questions) await call(`/partner/questions/${id}/answer`, { token: demo, shop: nimman, method: 'PUT', body: { hide: true } }).catch(() => {});
    for (const id of made.threads) await call(`/partner/threads/${id}/read`, { token: demo, shop: nimman, method: 'POST' }).catch(() => {});
    if (demo && nimman) await call('/partner/notifications/read', { token: demo, shop: nimman, method: 'POST', body: {} }).catch(() => {});
    await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('a question reaches the shop bell, not the member’s own bell, and is read there', async () => {
    const before = (await shopBell()).json.unread;
    const q = await call('/shops/nimman-wheels/questions', { token: guest, method: 'POST', body: { body: 'มีหมวกกันน็อกเด็กให้เช่าไหมคะ', language: 'th' } });
    assert.equal(q.status, 201);
    made.questions.push(q.json.question.id);
    const bell = (await shopBell()).json;
    const row = bell.items.find((n) => n.kind === 'question' && n.body === 'มีหมวกกันน็อกเด็กให้เช่าไหมคะ');
    assert.ok(row, 'the question is in the shop bell');
    assert.equal(row.link, '/partner/#/questions');
    assert.equal(bell.unread, before + 1);
    const own = (await call('/me/notifications?limit=100', { token: demo })).json;
    assert.ok(!own.items.some((n) => n.id === row.id), 'not in the personal bell of the customer site');
    const r = await call('/partner/notifications/read', { token: demo, shop: nimman, method: 'POST', body: { ids: [row.id] } });
    assert.equal(r.json.marked, 1);
    assert.equal((await shopBell()).json.unread, before);
  });

  it('messages of one conversation fold into one unread row', async () => {
    const one = await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'ขอรับรถ 8 โมงได้ไหมครับ' } });
    assert.equal(one.status, 201);
    made.threads.push(one.json.threadId);
    await call('/me/threads', { token: guest, method: 'POST', body: { shop: 'nimman-wheels', body: 'หรือ 9 โมงก็ได้ครับ' } });
    const rows = (await shopBell()).json.items.filter((n) => n.link === `/partner/#/inbox?t=${one.json.threadId}` && !n.readAt);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].body, 'หรือ 9 โมงก็ได้ครับ');
    assert.match(rows[0].title, /^ข้อความจาก /);
  });

  it('only members read the shop bell', async () => {
    assert.equal((await call('/partner/notifications', { token: guest, shop: nimman })).status, 403);
  });

  it('leaves out the member who did it, and keeps links inside the shop site', async () => {
    const [{ n }] = await worker`select count(*)::int as n from shop.shop_members m join core.users u on u.id = m.user_id
                                 where m.shop_id = ${nimman} and m.archived_at is null and u.archived_at is null`;
    const sent = await withCtx(sql, { userId: demoId }, async (tx) => {
      const [{ notifyTeam }] = await tx`select shop.notify_team(${nimman}, 'system', 'ทดสอบ', null, '/partner/#/team', false)`;
      return notifyTeam;
    });
    assert.equal(sent, n - 1);
    await assert.rejects(withCtx(sql, { userId: demoId }, (tx) => tx`select shop.notify_team(${nimman}, 'system', 'ทดสอบ', null, 'https://example.com/', false)`), /bad_link/);
    await assert.rejects(withCtx(sql, { userId: demoId }, (tx) => tx`select shop.notify_team(${nimman}, 'chat', 'ทดสอบ', null, null, false)`), /bad_kind/);
  });
});
