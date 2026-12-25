/* Selling more after booking (0025_booking_addons_after.sql): the flight or boat a traveller arrives on with a delivery,
   add-ons added to a confirmed booking until 2 hours before pick-up (paid at the shop, the shop is emailed), and the
   add-ons still to add in the pickup reminder. Its bookings are cancelled at the end. Skipped without DATABASE_URL and
   DATABASE_WORKER_URL. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { addDays } from '../lib/pricing.js';
import { render } from '../messages.js';
import { createReminders } from '../reminders.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL;
const todayTh = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

describe('add-ons after booking', { skip: !ok && 'set DATABASE_URL and DATABASE_WORKER_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, app, auth, demo;
  const refs = [];
  const start = addDays(todayTh(), 70 + Math.floor(Math.random() * 60));   // each booking its own days, so none sells the bikes out for the next
  const guest = { firstName: 'Addon', lastName: 'Test', email: 'addon-test@example.com', phone: '+66800000005', countryCode: 'DE', licenceType: 'idp' };
  const call = paying(async (path, { token, ...init } = {}) => {
    const headers = { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) };
    const res = await app.request(`/api${path}`, { ...init, headers, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json() };
  });
  const book = async (extra = {}) => {
    const from = addDays(start, refs.length * 4), to = addDays(from, 3);
    const b = await call('/bookings', { token: demo, method: 'POST', body: { shop: 'nimman-wheels', from, to, lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }], guest, ...extra } });
    assert.equal(b.status, 201, JSON.stringify(b.json));
    refs.push(b.json.booking.refNo);
    return b.json.booking;
  };

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 3 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'test-secret-'.padEnd(40, 'x'), devLogin: true, log: { info: () => {} } });
    app = createApp({ sql, worker, auth, devLogin: true, siteUrl: 'http://localhost:5192', log: { error: () => {} } });
    demo = (await call('/auth/dev/sign-in', { method: 'POST', body: { email: 'demo@example.com' } })).json.token;
  });
  after(async () => {
    if (worker) for (const ref of refs) await call(`/bookings/${ref}/cancel`, { token: demo, method: 'POST', body: {} });
    await sql?.end(); await worker?.end(); await auth?.close();
  });

  it('keeps the flight or boat with a delivery, and only with one', async () => {
    const b = await book({ addons: ['delivery'], deliveryAddress: 'Sairee Cottage', arrivalNote: 'Lomprayah 08:00 from Chumphon' });
    assert.equal(b.arrivalNote, 'Lomprayah 08:00 from Chumphon');
    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.shop_booking_new' and payload->>'ref' = ${b.refNo} limit 1`;
    assert.equal(mail.payload.arrival, 'Lomprayah 08:00 from Chumphon');
    assert.match(render('email.shop_booking_new', mail.payload).text, /Lomprayah 08:00/);
    const plain = await book({ arrivalNote: 'TG 225' });
    assert.equal(plain.arrivalNote, null, 'no delivery: nothing to arrive for');
  });

  it('FIX-27 · two add-on requests at the same moment both land, and the total has both; the same one twice is added once', async () => {
    const b = await book();
    const add = (code) => call(`/bookings/${b.refNo}/addons`, { token: demo, method: 'POST', body: { addons: [code] } });
    const both = await Promise.all([add('rain'), add('box')]);
    assert.deepEqual(both.map((r) => r.status), [200, 200], JSON.stringify(both.map((r) => r.json)));
    const more = 4000 + 5000 * b.rentalDays;
    const [row] = await worker`select total_amount, addons_amount, (select count(*) from booking.booking_addons a where a.booking_id = bk.id)::int as n
                               from booking.bookings bk where ref_no = ${b.refNo}`;
    assert.deepEqual([Number(row.totalAmount), Number(row.addonsAmount), row.n], [Number(b.totalAmount) + more, Number(b.addonsAmount) + more, 2]);
    const twice = await Promise.all([add('helmet2'), add('helmet2')]);
    assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
    assert.equal(twice.find((r) => r.status === 409).json.error, 'addon_already_booked');
  });

  it('adds add-ons to a confirmed booking, paid at the shop, and tells the shop', async () => {
    const b = await book();
    const r = await call(`/bookings/${b.refNo}/addons`, { token: demo, method: 'POST', body: { addons: ['rain', 'box'] } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const more = 4000 + 5000 * b.rentalDays;   // raincoats once, the top box per day (nimman-wheels' prices, satang)
    assert.equal(r.json.amount, more);
    const nb = r.json.booking;
    assert.deepEqual(nb.addons.map((a) => a.code).sort(), ['box', 'rain']);
    assert.equal(Number(nb.totalAmount), Number(b.totalAmount) + more);
    assert.equal(Number(nb.payAtShopAmount), Number(b.payAtShopAmount) + more);
    assert.equal(Number(nb.payNowAmount), Number(b.payNowAmount), 'nothing more to pay now');
    /* the commission is the shop's and the platform's business: not in the traveller's answer (QA L24), so from the row */
    assert.equal(nb.commissionAmount, undefined);
    const [cm] = await worker`select commission_amount, commission_rate from booking.bookings where id = ${b.id}`;
    assert.equal(Number(cm.commissionAmount), Math.round(Number(nb.totalAmount) * Number(cm.commissionRate)));
    const [ev] = await worker`select kind, amount_change from booking.booking_events where booking_id = ${b.id} and kind = 'addons_added'`;
    assert.equal(Number(ev.amountChange), more);

    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.shop_booking_addons_added' and payload->>'ref' = ${b.refNo} limit 1`;
    assert.ok(mail, 'the shop is emailed');
    assert.equal(mail.payload.addedAmount, more);
    const m = render('email.shop_booking_addons_added', mail.payload);
    assert.match(m.subject, new RegExp(`${b.refNo}`));
    assert.match(m.text, /เสื้อกันฝน/);
    const bell = (await call('/me/notifications', { token: demo })).json.items;
    assert.ok(bell.some((n) => n.link === `#/trips/${b.refNo}` && n.title === 'เพิ่มบริการเสริมแล้ว'));

    /* each once; only the shop's own; delivery needs where to */
    assert.equal((await call(`/bookings/${b.refNo}/addons`, { token: demo, method: 'POST', body: { addons: ['rain'] } })).json.error, 'addon_already_booked');
    assert.equal((await call(`/bookings/${b.refNo}/addons`, { token: demo, method: 'POST', body: { addons: ['jetski'] } })).status, 422);
    assert.equal((await call(`/bookings/${b.refNo}/addons`, { token: demo, method: 'POST', body: { addons: ['delivery'] } })).json.error, 'delivery_address_required');
    const d = await call(`/bookings/${b.refNo}/addons`, { token: demo, method: 'POST', body: { addons: ['delivery'], deliveryAddress: 'Koh Tao Resort', arrivalNote: 'Seatran 09:00' } });
    assert.equal(d.status, 200, JSON.stringify(d.json));
    assert.equal(d.json.booking.deliveryAddress, 'Koh Tao Resort');
    assert.equal(d.json.booking.arrivalNote, 'Seatran 09:00');
  });

  it('stops 2 hours before pick-up, and for a booking that is not confirmed', async () => {
    const b = await book();
    await worker`update booking.bookings set pick_at = now() + interval '90 minutes', return_at = now() + interval '3 days' where id = ${b.id}`;
    assert.equal((await call(`/bookings/${b.refNo}/addons`, { token: demo, method: 'POST', body: { addons: ['rain'] } })).json.error, 'too_late');
    await worker`update booking.bookings set pick_at = ${b.pickAt}, return_at = ${b.returnAt} where id = ${b.id}`;
    await call(`/bookings/${b.refNo}/cancel`, { token: demo, method: 'POST', body: {} });
    assert.equal((await call(`/bookings/${b.refNo}/addons`, { token: demo, method: 'POST', body: { addons: ['rain'] } })).json.error, 'not_changeable');
    assert.equal((await call(`/bookings/${b.refNo}/addons`, { method: 'POST', body: { addons: ['rain'] } })).status, 401);
  });

  it('lists the add-ons still to add in the pickup reminder, with a link that opens them', async () => {
    const b = await book({ addons: ['helmet2'] });
    /* moved to tomorrow by hand: its days go back on sale first, as booking.change_dates would do */
    await worker`update shop.inventory_days d set units_sold = greatest(0, d.units_sold - i.quantity)
      from booking.booking_items i join booking.bookings x on x.id = i.booking_id
      where i.booking_id = ${b.id} and d.fleet_line_id = i.fleet_line_id and d.day in (select booking.rental_dates(x.pick_at, x.rental_days))`;
    await worker`update booking.bookings set pick_at = now() + interval '20 hours', return_at = now() + interval '68 hours', created_at = now() - interval '3 days' where id = ${b.id}`;
    await createReminders({ worker, log: { error: () => {} } }).runOnce();
    const [mail] = await worker`select payload from sys.outbox where event_type = 'email.booking_reminder_pickup' and aggregate_id = ${b.id}`;
    assert.ok(mail, 'the reminder is queued');
    const codes = mail.payload.extras.map((x) => x.name);
    assert.ok(codes.length >= 1 && codes.length <= 3);
    assert.ok(!codes.includes('หมวกกันน็อกใบที่ 2'), 'not one already booked');
    const m = render('email.booking_reminder_pickup', mail.payload);
    assert.match(m.text, /ยังเพิ่มได้ก่อนรับรถ/);
    assert.match(m.html, new RegExp(`#/trips/${b.refNo.replace(/\./g, '\\.')}\\?add=1`));
  });
});
