/* What tells people: the bell about a bike's papers, a request for the ad rate card, a change of the account shops pay to.
   Skipped without the three database addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { render } from '../messages.js';
import { bikePaperReminders } from '../reminders.js';
import { SKIP, world } from './hold-world.js';

describe('แจ้งให้ถึงคน', { skip: SKIP }, () => {
  let w; const old = {};
  before(async () => { w = await world(); for (const s of await w.owner`select key, value from sys.settings where key in ('company.email', 'billing.account_no', 'billing.bank_name', 'billing.account_name')`) old[s.key] = s.value; });
  after(async () => { if (!w) return; for (const [k, v] of Object.entries(old)) await w.owner`update sys.settings set value = ${w.owner.json(v)} where key = ${k}`; await w.close(); });
  const soon = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);

  it('a bike’s papers: the bell and the email each go by the person’s own settings, once', async () => {
    const shop = await w.newShop(), [both, bell, mail, none] = await Promise.all(['both', 'bell', 'mail', 'none'].map((x) => w.newUser(x)));
    for (const [u, b, e] of [[both, true, true], [bell, true, false], [mail, false, true], [none, false, false]]) {
      await w.owner`insert into shop.shop_members (shop_id, user_id, role) values (${shop.id}, ${u.id}, 'staff')`;
      const r = await w.api('/partner/notify', { token: u.token, shop: shop.id, method: 'PUT', body: { prefs: [{ event: 'bike_papers', bell: b, email: e }] } }); assert.equal(r.status, 200, r.text);
    }
    await w.owner`insert into shop.bikes (shop_id, fleet_line_id, plate_no, plate_province, insurance_expires_on, tax_expires_on) values (${shop.id}, ${shop.line}, '1กก 77', 'เชียงใหม่', ${soon(9)}, ${soon(300)})`;
    for (let i = 0; i < 3; i++) await w.worker.begin((tx) => bikePaperReminders(tx, 1000));
    const rang = async (u) => (await w.owner`select title, body, link, event from core.notifications where user_id = ${u.id} and shop_id = ${shop.id}`), sent = async (u) => (await w.owner`select 1 from sys.outbox where aggregate_id = ${shop.id} and payload->>'to' = ${u.email}`).length;
    for (const [u, b, e] of [[both, 1, 1], [bell, 1, 0], [mail, 0, 1], [none, 0, 0]]) assert.deepEqual([(await rang(u)).length, await sent(u)], [b, e], u.email);
    const [n] = await rang(bell);
    assert.equal(n.event, 'bike_papers'); assert.match(`${n.title} ${n.body}`, /พ\.ร\.บ\..*1กก 77/s); assert.equal(n.link, '/partner/#/fleet?tab=bikes');
    /* and it is in the bell of the shop's site */
    const seen = await w.api('/partner/notifications', { token: bell.token, shop: shop.id }); assert.equal(seen.json.items[0].title, n.title);
  });

  const card = (over = {}, init) => w.api('/ad-requests', { method: 'POST', body: { brand: 'กาแฟดอย', name: 'สมหญิง ใจดี', email: `ads-${crypto.randomUUID().slice(0, 8)}@example.com`, phone: '0812345678', message: 'อยากลงหน้าแรก', ...over }, ...init });
  const cards = (email) => w.owner`select payload from sys.outbox where event_type = 'email.rate_card_request' and payload->>'email' = ${email}`;
  it('the ad rate card: kept, and sent to the team’s address', async () => {
    await w.owner`update sys.settings set value = '"team@example.com"' where key = 'company.email'`;
    const email = `ads-${Date.now()}@example.com`, r = await card({ email }); assert.equal(r.status, 201, r.text);
    const [row] = await w.owner`select brand, contact_name, email, phone, message from ads.rate_card_requests where email = ${email}`;
    assert.deepEqual({ ...row }, { brand: 'กาแฟดอย', contactName: 'สมหญิง ใจดี', email, phone: '0812345678', message: 'อยากลงหน้าแรก' });
    const sent = await cards(email); assert.deepEqual(sent.map((x) => x.payload.to), ['team@example.com']);
    const m = render('email.rate_card_request', sent[0].payload, { siteUrl: 'https://example.test' }); for (const t of ['กาแฟดอย', 'สมหญิง ใจดี', email, '0812345678', 'อยากลงหน้าแรก']) assert.ok(m.text.includes(t), t);
    /* pressed again and again: the same request */
    const again = await Promise.all([card({ email }), card({ email: email.toUpperCase() }), card({ email })]);
    assert.deepEqual(again.map((x) => [x.status, x.json.already]), [[200, true], [200, true], [200, true]]); assert.equal((await cards(email)).length, 1);
  });
  it('with no team address it goes to the admins, and with nobody to send to it says so and keeps nothing', async () => {
    await w.owner`update sys.settings set value = '""' where key = 'company.email'`;
    const email = `ads-a${Date.now()}@example.com`; assert.equal((await card({ email })).status, 201);
    const admins = (await w.owner`select u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.archived_at is null and u.email is not null order by 1`).map((x) => x.email);
    assert.deepEqual((await cards(email)).map((x) => x.payload.to).sort(), admins.sort()); assert.ok(admins.length);
    const nobody = `ads-n${Date.now()}@example.com`;
    await w.owner`update core.platform_staff set role = 'support' where role = 'admin' and archived_at is null`;
    try { const r = await card({ email: nobody }); assert.deepEqual([r.status, r.json.error], [503, 'team_unreachable']); }
    finally { await w.owner`update core.platform_staff p set role = 'admin' from core.users u where u.id = p.user_id and u.email::text = any(${admins})`; }
    assert.equal((await w.owner`select 1 from ads.rate_card_requests where email = ${nobody}`).length, 0);
  });
  it('refuses what is not a request, and too many of them', async () => {
    for (const bad of [{ email: 'x' }, { brand: '' }, { name: '' }, { message: 'x'.repeat(1001) }, { phone: 'abc' }]) assert.equal((await card(bad)).status, 422, JSON.stringify(bad));
    const got = []; for (let i = 0; i < 12; i++) got.push((await card()).status);
    assert.ok(got.includes(429), got.join()); assert.equal((await card()).json.error, 'too_many_requests');
  });

  it('the account shops pay to: every admin hears who changed it, when, and the last four digits', async () => {
    const extra = await w.newUser('admin2', { language: 'en' }); await w.owner`insert into core.platform_staff (user_id, role) values (${extra.id}, 'admin')`;
    const support = await w.newUser('support2'); await w.owner`insert into core.platform_staff (user_id, role) values (${support.id}, 'support')`;
    const admins = (await w.owner`select u.email from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.email is not null`).map((x) => x.email).sort();
    const version = async (key) => (await w.owner`select row_version from sys.settings where key = ${key}`)[0].rowVersion, last = async () => (await w.owner`select coalesce(max(id), 0)::int as id from sys.outbox`)[0].id;
    const since = (id) => w.owner`select payload from sys.outbox where id > ${id} and event_type = 'email.billing_account_changed'`;
    try {
      await w.owner`update sys.settings set value = '"123-4-56789-0"' where key = 'billing.account_no'`;
      let at = await last();
      const one = await w.adm('/settings/billing.account_no', { method: 'PUT', body: { value: '987-6-54321-0', reason: 'ย้ายธนาคาร', rowVersion: await version('billing.account_no') } }); assert.equal(one.status, 200, one.text);
      let sent = await since(at); assert.deepEqual(sent.map((x) => x.payload.to).sort(), admins);
      for (const { payload } of sent) {
        assert.doesNotMatch(JSON.stringify(payload), /56789|54321/, 'never the whole number');
        const m = render('email.billing_account_changed', payload, { siteUrl: 'https://example.test' });
        assert.match(m.text, /7890/); assert.match(m.text, /3210/); assert.match(m.text, /ย้ายธนาคาร/); assert.ok(m.text.includes(payload.by)); assert.match(m.text, /\d{1,2}:\d{2}/);
      }
      assert.ok(sent.some((x) => x.payload.lang === 'en') && sent.some((x) => x.payload.lang === 'th'));
      /* several in one go: one email each; a setting that is not the account: none */
      at = await last();
      const bulk = await w.adm('/settings', { method: 'PUT', body: { reason: 'เปลี่ยนบัญชี', changes: [{ key: 'billing.account_no', value: '111-1-11111-1', rowVersion: await version('billing.account_no') }, { key: 'billing.bank_name', value: `ธนาคาร ${Date.now()}`, rowVersion: await version('billing.bank_name') }] } }); assert.equal(bulk.status, 200, bulk.text);
      sent = await since(at); assert.deepEqual(sent.map((x) => x.payload.to).sort(), admins);
      at = await last(); await w.adm('/settings/company.email', { method: 'PUT', body: { value: `t${Date.now()}@example.com`, reason: 'ทดสอบ อีเมล', rowVersion: await version('company.email') } }); assert.equal((await since(at)).length, 0);
      /* another number with the same end is a change all the same */
      await w.owner`update sys.settings set value = '"500-1-23333-4"' where key = 'billing.account_no'`; at = await last();
      assert.equal((await w.adm('/settings/billing.account_no', { method: 'PUT', body: { value: '600-1-23333-4', reason: 'เปลี่ยนเป็น 600-1-23333-4', rowVersion: await version('billing.account_no') } })).status, 200);
      for (const { payload } of await since(at)) { const { text } = render('email.billing_account_changed', payload, { siteUrl: 'https://example.test' }); assert.match(text, /3334 → .*3334/); assert.doesNotMatch(text, /600-1|60012/); }
      at = await last();
      /* a change that is refused tells nobody */
      assert.equal((await w.adm('/settings/billing.account_no', { method: 'PUT', body: { value: '222-2-22222-2', reason: 'ไม่ผ่าน', rowVersion: 1 } })).status, 409); assert.equal((await since(at)).length, 0);
    } finally { await w.owner`delete from core.platform_staff where user_id in (${extra.id}, ${support.id})`; }
  });
});
