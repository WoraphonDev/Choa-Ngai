/* ลูกค้าและเรื่องร้องเรียนในหลังบ้าน (0055, server/admin/customers.js): the team finds a customer, blocks them (no new
   bookings, the old ones stay), writes notes, and works a complaint from opening to the outcome, with the traveller
   and the shop told by email. Against a real database with the demo seed, like api.test.js; skipped without one. */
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

describe('customers and complaints in the back office', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, auth, app, admin, staff, traveller, customerId, email, bookingRef;
  const made = [];   // this run's bookings, cancelled at the end so their bikes go back
  const call = async (a, path, { token, ...init } = {}) => {
    const res = await a.request(path, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: init.body && JSON.stringify(init.body) });
    const text = await res.text();
    return { status: res.status, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null };
  };
  const api = paying((path, init) => call(app, `/api${path}`, init));
  const adm = (path, init) => call(admin, `/api/admin${path}`, { token: staff, ...init });
  const login = async (who) => (await api('/auth/dev/sign-in', { method: 'POST', body: { email: who } })).json.token;
  const book = async () => {
    const n = 40 + Math.floor(Math.random() * 300);
    const r = await api('/bookings', { token: traveller, method: 'POST', body: {
      shop: 'nimman-wheels', from: day(n), to: day(n + 2), lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'Case', lastName: 'Tester', email, phone: '+66800000012', countryCode: 'AU', licenceType: 'idp' },
    } });
    if (r.status === 201) made.push(r.json.booking.refNo);
    return r;
  };
  const mails = (to) => worker`select payload from sys.outbox where event_type = 'email.complaint_update' and payload->>'to' = ${to} order by created_at`;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    staff = await login('admin@example.com');
    email = `case-${Date.now()}@example.com`;
    [{ id: customerId }] = await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Case T.', 'Case') returning id`;
    traveller = await login(email);
    const r = await book();
    assert.equal(r.status, 201, JSON.stringify(r.json));
    bookingRef = r.json.booking.refNo;
  });
  after(async () => {
    for (const ref of made) await api(`/bookings/${ref}/cancel`, { token: traveller, method: 'POST', body: { reason: 'test' } }).catch(() => {});
    await Promise.all([sql?.end(), worker?.end(), adminDb?.end()]);
    await auth?.close();
  });

  it('finds a customer by email or booking number, with their numbers', async () => {
    const byEmail = await adm(`/customers?q=${encodeURIComponent(email)}`);
    assert.equal(byEmail.status, 200);
    assert.equal(byEmail.json.customers.length, 1);
    assert.equal(byEmail.json.customers[0].bookings, 1);
    assert.ok(byEmail.json.kpi.customers > 0);
    assert.equal((await adm(`/customers?q=${bookingRef}`)).json.customers[0]?.id, customerId);
    assert.equal((await adm('/customers', { token: traveller })).status, 403);   // not on the team
  });

  it('blocks a customer from new bookings, keeps the old ones, and lifts it', async () => {
    assert.equal((await adm(`/customers/${customerId}/block`, { method: 'POST', body: { reason: 'สั้น' } })).status, 422);
    assert.equal((await adm(`/customers/${customerId}/block`, { method: 'POST', body: { reason: 'ไม่มารับรถ 3 ครั้งใน 60 วัน' } })).status, 201);
    assert.equal((await adm(`/customers/${customerId}/block`, { method: 'POST', body: { reason: 'ซ้ำอีกครั้งหนึ่ง' } })).json.error, 'already_blocked');
    const refused = await book();
    assert.equal(refused.status, 403);
    assert.equal(refused.json.error, 'customer_blocked');
    /* QA M7: no trips either */
    const trip = (await api('/tours?city=cnx')).json.tours.find((t) => t.id === 'chiang-mai-mon-jam-ride');
    const day3 = new Date(Date.now() + 7 * 36e5 + 3 * 864e5).toISOString().slice(0, 10);
    const tour = await api('/tour-bookings', { token: traveller, method: 'POST', body: { city: 'cnx', trip: trip.id, departureId: trip.departures[0].id, day: day3, adults: 1, children: 0,
      guest: { firstName: 'Case', lastName: 'Tester', email, phone: '+66800000012', countryCode: 'AU' } } });
    assert.deepEqual([tour.status, tour.json.error], [403, 'customer_blocked'], JSON.stringify(tour.json));
    const one = await adm(`/customers/${customerId}`);
    assert.equal(one.json.bookings.length, 1);   // the booking made before stays
    assert.equal(one.json.blocks[0].liftedAt, null);
    assert.ok((await adm(`/customers?filter=blocked&q=${encodeURIComponent(email)}`)).json.customers.some((x) => x.blocked));
    assert.equal((await adm(`/customers/${customerId}/notes`, { method: 'POST', body: { body: 'โทรคุยแล้ว ลูกค้ารับทราบ' } })).status, 201);
    assert.equal((await adm(`/customers/${customerId}/unblock`, { method: 'POST', body: { reason: 'ลูกค้าอธิบายแล้ว ให้โอกาสอีกครั้ง' } })).status, 200);
    assert.equal((await book()).status, 201);
    const after = await adm(`/customers/${customerId}`);
    assert.equal(after.json.notes[0].body, 'โทรคุยแล้ว ลูกค้ารับทราบ');
    assert.ok(after.json.blocks[0].liftedAt);
    const [log] = await worker`select action, reason from sys.audit_log where entity_id = ${customerId} and action = 'customer.block' order by created_at desc limit 1`;
    assert.equal(log.reason, 'ไม่มารับรถ 3 ครั้งใน 60 วัน');
  });

  it('works a complaint from opening to the outcome, telling both sides', async () => {
    const opened = await adm('/complaints', { method: 'POST', body: { bookingRef, raisedBy: 'customer', kind: 'deposit', title: 'หักมัดจำค่ารอยขีดข่วน',
      detail: 'รอยนี้มีอยู่แล้วตอนรับรถ แต่ร้านหักมัดจำ', amount: 150000 } });
    assert.equal(opened.status, 201, JSON.stringify(opened.json));
    const ref = opened.json.complaint.refNo;
    assert.match(ref, /^C-\d+$/);
    let x = (await adm(`/complaints/${ref}`)).json;
    assert.equal(x.complaint.status, 'in_review');
    assert.equal(x.complaint.amount, 150000);
    assert.equal(x.events[0].kind, 'opened');
    assert.ok((await adm('/complaints?filter=mine')).json.complaints.some((k) => k.refNo === ref));

    assert.equal((await adm(`/complaints/${ref}`, { method: 'PUT', body: { status: 'waiting_shop', rowVersion: x.complaint.rowVersion - 1 } })).json.error, 'changed_by_someone_else');
    assert.equal((await adm(`/complaints/${ref}`, { method: 'PUT', body: { status: 'waiting_shop', rowVersion: x.complaint.rowVersion } })).status, 200);
    assert.equal((await adm(`/complaints/${ref}/events`, { method: 'POST', body: { kind: 'message', audience: 'customer', body: 'ขอรูปตอนรับรถเพิ่มได้ไหมคะ' } })).status, 201);
    assert.equal((await adm(`/complaints/${ref}/events`, { method: 'POST', body: { kind: 'note', audience: 'customer', body: 'บันทึกต้องเป็นของทีม' } })).status, 422);
    assert.equal((await mails(email)).at(-1).payload.message, 'ขอรูปตอนรับรถเพิ่มได้ไหมคะ');

    assert.equal((await adm(`/complaints/${ref}/close`, { method: 'POST', body: { outcome: 'partial_refund', outcomeNote: 'แบ่งกันคนละครึ่ง' } })).status, 422);   // the amount
    assert.equal((await adm(`/complaints/${ref}/close`, { method: 'POST', body: { outcome: 'partial_refund', outcomeAmount: 75000, outcomeNote: 'รูปแยกรอยเดิมกับรอยใหม่ไม่ชัด แบ่งกันคนละครึ่ง' } })).status, 200);
    x = (await adm(`/complaints/${ref}`)).json;
    assert.equal(x.complaint.status, 'closed');
    assert.equal(x.complaint.outcomeAmount, 75000);
    assert.equal(x.events[0].kind, 'closed');
    const closedMail = (await mails(email)).at(-1).payload;
    assert.equal(closedMail.kind, 'closed');
    assert.equal(closedMail.outcome, 'partial_refund');
    const [shopMail] = await worker`select 1 from sys.outbox where event_type = 'email.complaint_update' and payload->>'ref' = ${ref} and payload->>'audience' = 'shop'`;
    assert.ok(shopMail);
    assert.equal((await adm(`/complaints/${ref}/close`, { method: 'POST', body: { outcome: 'withdrawn', outcomeNote: 'ปิดซ้ำไม่ได้' } })).json.error, 'closed');

    assert.equal((await adm(`/complaints/${ref}/reopen`, { method: 'POST', body: { reason: 'ร้านส่งรูปใหม่มา' } })).status, 200);
    assert.equal((await adm(`/complaints/${ref}`)).json.complaint.status, 'in_review');
    assert.ok((await adm(`/customers/${customerId}`)).json.complaints.some((k) => k.refNo === ref));
    assert.equal((await adm('/complaints', { method: 'POST', body: { bookingRef: '0000.000.000', raisedBy: 'shop', kind: 'other', title: 'ไม่มีการจองนี้', detail: 'ทดสอบการจองที่ไม่มี' } })).status, 404);
  });
});
