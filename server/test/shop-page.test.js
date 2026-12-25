/* หลังบ้าน › หน้าร้าน ค่าคอม และผลตรวจใบสมัคร (0058, admin/shop-page.js): the shop's page with its numbers and history,
   the team's contact notes, the base commission and a promo for some days (new bookings take it, older ones keep
   theirs), and an application sent back with what to fix (the applicant sends it again) or turned down with reasons.
   Against a real database with the demo seed, like api.test.js; skipped without one. Leaves nimman-wheels' rate as it found it. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createAdminApp } from '../admin/app.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);

describe('the shop page, commission and application review', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, staff, support, owner, traveller, applicant, shopId, baseRate, email;
  const made = [];
  const call = async (a, path, { token, shop, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null };
  };
  const api = paying((path, init) => call(app, `/api${path}`, init));
  const adm = (path, init) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (who) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email: who } })).json.token;
  const newUser = async (tag) => {
    const e = `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${e}, ${`${tag} T.`}, ${tag})`;
    return { email: e, token: await login(e) };
  };
  const book = async () => {
    const n = 60 + Math.floor(Math.random() * 300);
    const r = await api('/bookings', { token: traveller, method: 'POST', body: {
      shop: 'nimman-wheels', from: day(n), to: day(n + 1), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Rate', lastName: 'Tester', email, phone: '+66800000015', countryCode: 'AU', licenceType: 'idp' },
    } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    made.push(r.json.booking.refNo);
    return (await worker`select commission_rate from booking.bookings where ref_no = ${r.json.booking.refNo}`)[0].commissionRate;
  };
  const mails = (event, to) => worker`select payload from sys.outbox where event_type = ${event} and payload->>'to' = ${to} order by created_at`;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    staff = await login('admin@example.com');
    support = await login('support@example.com');
    owner = await login('demo@example.com');
    shopId = (await api('/me', { token: owner })).json.shops.find((s) => s.slug === 'nimman-wheels').shopId;
    baseRate = Number((await worker`select commission_rate from shop.shops where id = ${shopId}`)[0].commissionRate);
    ({ email, token: traveller } = await newUser('rate'));
  });
  after(async () => {
    if (admin) {
      const p = await adm(`/shops/${shopId}/page`);
      for (const d of p.json?.commission.deals.filter((x) => !x.archivedAt && x.endsOn >= p.json.commission.today) || []) {
        await adm(`/shops/${shopId}/commission-deals/${d.id}`, { method: 'DELETE', body: { reason: 'test cleanup' } });
      }
      if (Math.round(Number(p.json?.shop.commissionRate) * 10000) !== Math.round(baseRate * 10000)) {
        await adm(`/shops/${shopId}/commission`, { method: 'PUT', body: { rate: Math.round(baseRate * 10000) / 100, reason: 'test cleanup', notify: false } });
      }
    }
    for (const ref of made) await api(`/bookings/${ref}/cancel`, { token: traveller, method: 'POST', body: { reason: 'test' } }).catch(() => {});
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
    await auth?.close();
  });

  it('shows the shop in full, and keeps the team\'s contact notes', async () => {
    const r = await adm(`/shops/${shopId}/page`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.shop.slug, 'nimman-wheels');
    assert.ok(r.json.owners.some((o) => o.role === 'owner'));
    for (const k of ['bookings', 'sales', 'commission', 'shopCancels', 'upcoming']) assert.equal(typeof Number(r.json.kpi[k]), 'number');
    assert.ok(Array.isArray(r.json.complaints) && Array.isArray(r.json.expiring) && Array.isArray(r.json.history));
    assert.equal(r.json.commission.now, baseRate);

    assert.equal((await adm(`/shops/${shopId}/notes`, { method: 'POST', body: { channel: 'sms', body: 'x' } })).status, 422);
    const n = await adm(`/shops/${shopId}/notes`, { token: support, method: 'POST', body: { channel: 'call', body: 'โทรแจ้งเรื่องรูปตอนรับคืน ร้านรับทราบ' } });
    assert.equal(n.status, 201, JSON.stringify(n.json));
    assert.equal(n.json.history[0].type, 'note');
    assert.equal(n.json.history[0].action, 'call');
    assert.match(n.json.history[0].text, /รูปตอนรับคืน/);
    assert.equal((await adm('/shops/00000000-0000-7000-8000-000000000000/page')).status, 404);
  });

  it('changes the base rate with a reason, for new bookings only', async () => {
    const before = await book();
    assert.equal((await adm(`/shops/${shopId}/commission`, { token: support, method: 'PUT', body: { rate: 11.5, reason: 'ยอดจองเกิน 40 ต่อเดือน' } })).json.error, 'admin_only');
    assert.equal((await adm(`/shops/${shopId}/commission`, { method: 'PUT', body: { rate: 11.5, reason: 'x' } })).status, 422);
    assert.equal((await adm(`/shops/${shopId}/commission`, { method: 'PUT', body: { rate: 60, reason: 'ยอดดีต่อเนื่อง' } })).status, 422);
    for (const rate of [1.123, 11.505, -0.01, 50.01]) assert.equal((await adm(`/shops/${shopId}/commission`, { method: 'PUT', body: { rate, reason: 'ละเอียดเกินหรือนอกช่วง' } })).status, 422, String(rate));
    const r = await adm(`/shops/${shopId}/commission`, { method: 'PUT', body: { rate: 11.5, reason: 'ยอดจองเกิน 40 ต่อเดือน', notify: true } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.commission.now, 0.115);
    assert.equal(r.json.commission.changes[0].after.rate, 11.5);
    assert.equal(Number(await book()), 0.115);
    assert.equal(Number((await worker`select commission_rate from booking.bookings where ref_no = ${made[0]}`)[0].commissionRate), Number(before));   // kept
    const [mail] = (await mails('email.shop_commission_changed', 'demo@example.com')).slice(-1);
    assert.equal(mail.payload.kind, 'base');
    assert.equal(mail.payload.rate, 11.5);
    assert.equal((await adm(`/shops/${shopId}/commission`, { method: 'PUT', body: { rate: 11.5, reason: 'ซ้ำ ไม่เปลี่ยน' } })).json.error, 'same_rate');
  });

  it('runs a promo rate for some days, then the base rate comes back', async () => {
    const later = await adm(`/shops/${shopId}/commission-deals`, { method: 'POST', body: { rate: 8, startsOn: day(400), endsOn: day(430), reason: 'โปรช่วงโลว์ซีซั่น' } });
    assert.equal(later.status, 201, JSON.stringify(later.json));
    assert.equal(later.json.commission.now, 0.115);   // not started: today is still the base rate
    const own = async (init) => (await api('/partner/promote', { token: owner, shop: shopId, ...init })).json;
    assert.deepEqual([(await own()).commissionRate, (await own()).baseRate], [0.115, 0.115]);
    const clash = await adm(`/shops/${shopId}/commission-deals`, { method: 'POST', body: { rate: 9, startsOn: day(420), endsOn: day(440), reason: 'ทับกับโปรเดิม' } });
    assert.equal(clash.json.error, 'deal_overlap');
    assert.equal((await adm(`/shops/${shopId}/commission-deals`, { method: 'POST', body: { rate: 9, startsOn: day(-3), endsOn: day(2), reason: 'ย้อนหลังไม่ได้' } })).json.error, 'starts_in_past');
    assert.equal((await adm(`/shops/${shopId}/commission-deals`, { method: 'POST', body: { rate: 9, startsOn: day(5), endsOn: day(4), reason: 'วันจบก่อนวันเริ่ม' } })).json.error, 'bad_range');

    const now = await adm(`/shops/${shopId}/commission-deals`, { method: 'POST', body: { rate: 10, startsOn: day(0), endsOn: day(30), reason: 'โปรร้านใหม่เดือนแรก' } });
    assert.equal(now.status, 201, JSON.stringify(now.json));
    assert.equal(now.json.commission.now, 0.1);
    assert.equal(Number(await book()), 0.1);                    // a booking during the promo keeps 10%
    /* the shop's own pages count with the same rate (partner-share.js); the history keeps the base rate, which is what the shop's choices move */
    const during = await own();
    assert.deepEqual([during.commissionRate, during.baseRate], [0.1, 0.115]);
    assert.equal((await own({ method: 'PUT', body: { ads: during.ads } })).commissionRate, 0.1);
    const [promo] = await worker`select after from sys.audit_log where shop_id = ${shopId} and action = 'shop.promote' order by created_at desc limit 1`;
    assert.equal(promo.after.commissionRate, 0.115);
    const deal = now.json.commission.deals.find((d) => d.startsOn === day(0));
    const off = await adm(`/shops/${shopId}/commission-deals/${deal.id}`, { method: 'DELETE', body: { reason: 'ร้านขอยกเลิกโปร' } });
    assert.equal(off.status, 200, JSON.stringify(off.json));
    assert.equal(off.json.commission.now, 0.115);
    assert.ok(off.json.commission.deals.find((d) => d.id === deal.id).archivedAt);   // not started before today: gone
    assert.equal(Number(await book()), 0.115);
    assert.equal((await own()).commissionRate, 0.115);
    const kinds = (await mails('email.shop_commission_changed', 'demo@example.com')).map((m) => m.payload.kind);
    assert.ok(kinds.includes('deal') && kinds.includes('deal_cancelled'));
    const logged = await worker`select action from sys.audit_log where shop_id = ${shopId} and action like 'shop.commission%' and created_at > now() - interval '1 minute'`;
    assert.ok(['shop.commission', 'shop.commission_deal', 'shop.commission_deal_cancel'].every((a) => logged.some((l) => l.action === a)));
  });

  describe('an application, sent back or turned down', () => {
    const input = { shopName: 'ร้านทดสอบตรวจใบสมัคร', city: 'cnx', bikes: 3, phone: '0812345679' };
    let mine, appId;
    before(async () => {
      ({ email: applicant, token: mine } = await newUser('apply'));
      const r = await api('/shop-applications', { token: mine, method: 'POST', body: input });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      appId = r.json.application.id;
    });

    it('sends it back with what to fix, and the applicant sends it again', async () => {
      assert.equal((await adm(`/applications/${appId}/review`, { method: 'POST', body: { outcome: 'fix', items: [], dueDays: 14 } })).status, 422);
      assert.equal((await adm(`/applications/${appId}/review`, { method: 'POST', body: { outcome: 'fix', items: ['แนบทะเบียนพาณิชย์'], dueDays: 7 } })).status, 422);
      const r = await adm(`/applications/${appId}/review`, { method: 'POST', body: {
        outcome: 'fix', items: ['แนบทะเบียนพาณิชย์', 'เพิ่มรถให้ครบ 5 คัน'], message: 'ส่งได้ทาง LINE ด้วย', dueDays: 14, note: 'โทรแล้ว ร้านรับปาก' } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.application.status, 'needs_fix');
      const [mail] = await mails('email.shop_application_needs_fix', applicant);
      assert.deepEqual(mail.payload.items, ['แนบทะเบียนพาณิชย์', 'เพิ่มรถให้ครบ 5 คัน']);

      const seen = (await api('/me/shop-applications', { token: mine })).json.applications[0];
      assert.equal(seen.status, 'needs_fix');
      assert.equal(seen.expired, false);
      assert.equal(seen.reviewMessage, 'ส่งได้ทาง LINE ด้วย');
      assert.ok(new Date(seen.fixDueAt) > new Date(Date.now() + 13 * 864e5));
      assert.equal((await api(`/me/shop-applications/${appId}/documents`, { token: mine })).json.open, true);   // papers may still change
      assert.equal((await api('/shop-applications', { token: mine, method: 'POST', body: input })).json.error, 'already_applied');
      assert.equal((await adm(`/applications/${appId}/review`, { method: 'POST', body: { outcome: 'reject', reasons: ['docs'] } })).json.error, 'not_open');

      const back = await api(`/me/shop-applications/${appId}/resend`, { token: mine, method: 'POST', body: { bikes: 6, phone: '0812345679' } });
      assert.equal(back.status, 200, JSON.stringify(back.json));
      const again = (await api('/me/shop-applications', { token: mine })).json.applications[0];
      assert.equal(again.status, 'new');
      assert.equal(again.bikeCount, 6);
      assert.ok(again.resentAt);
      assert.equal((await api(`/me/shop-applications/${appId}/resend`, { token: mine, method: 'POST', body: { bikes: 6, phone: '0812345679' } })).json.error, 'not_needs_fix');
      assert.equal((await api(`/me/shop-applications/${appId}/resend`, { token: traveller, method: 'POST', body: { bikes: 6, phone: '0812345679' } })).status, 404);
    });

    it('turns it down with reasons the applicant reads', async () => {
      assert.equal((await adm(`/applications/${appId}/review`, { method: 'POST', body: { outcome: 'reject', reasons: ['other'] } })).json.error, 'message_required');
      assert.equal((await adm(`/applications/${appId}/review`, { method: 'POST', body: { outcome: 'reject', reasons: ['nope'] } })).status, 422);
      const r = await adm(`/applications/${appId}/review`, { method: 'POST', body: { outcome: 'reject', reasons: ['fleet', 'insurance'], message: 'สมัครใหม่ได้เมื่อมีรถครบ' } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.application.status, 'rejected');
      const [mail] = await mails('email.shop_application_rejected', applicant);
      assert.equal(mail.payload.reasons.length, 2);
      assert.match(mail.payload.reasons[0], /รถน้อยกว่าเกณฑ์/);
      const seen = (await api('/me/shop-applications', { token: mine })).json.applications[0];
      assert.equal(seen.status, 'rejected');
      assert.match(seen.rejectReasons[1], /ประกัน/);
      const list = await adm('/applications?status=rejected');
      assert.ok(list.json.applications.some((a) => a.id === appId && a.rejectReasons.includes('fleet')));
    });

    it('closes by itself once the date to fix has passed', async () => {
      const { token: late } = await newUser('late');
      const id = (await api('/shop-applications', { token: late, method: 'POST', body: { ...input, shopName: 'ร้านส่งช้า' } })).json.application.id;
      await adm(`/applications/${id}/review`, { method: 'POST', body: { outcome: 'fix', items: ['ส่งบัตรประชาชนใหม่'], dueDays: 14 } });
      await adminDb`update shop.applications set fix_due_at = now() - interval '1 minute' where id = ${id}`;
      const seen = (await api('/me/shop-applications', { token: late })).json.applications[0];
      assert.equal(seen.expired, true);
      assert.equal((await api(`/me/shop-applications/${id}/resend`, { token: late, method: 'POST', body: { bikes: 5, phone: '0812345679' } })).json.error, 'fix_expired');
      assert.equal((await api('/shop-applications', { token: late, method: 'POST', body: { ...input, shopName: 'ร้านส่งช้า รอบสอง' } })).status, 201);   // may apply again
    });
  });

  it('รล-07 · takes every rate of two decimals: 1.1 and 2.3 were refused, as 1.1 × 100 is 110.00000000000001', async () => {
    for (const [rate, kept] of [[1.1, 0.011], [2.3, 0.023], [0.55, 0.0055]]) {
      const r = await adm(`/shops/${shopId}/commission`, { method: 'PUT', body: { rate, reason: 'ทดสอบอัตราทศนิยม', notify: false } });
      assert.deepEqual([rate, r.status, r.json.commission?.now], [rate, 200, kept]);
    }
    const deal = await adm(`/shops/${shopId}/commission-deals`, { method: 'POST', body: { rate: 2.3, startsOn: day(300), endsOn: day(301), reason: 'ทดสอบโปรทศนิยม', notify: false } });
    assert.equal(deal.status, 201, JSON.stringify(deal.json));
    await adm(`/shops/${shopId}/commission-deals/${deal.json.commission.deals.find((d) => d.startsOn === day(300) && !d.archivedAt).id}`, { method: 'DELETE', body: { reason: 'test cleanup' } });
    await adm(`/shops/${shopId}/commission`, { method: 'PUT', body: { rate: Math.round(baseRate * 10000) / 100, reason: 'test cleanup', notify: false } });
  });
});
