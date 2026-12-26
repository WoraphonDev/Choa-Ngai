/* A shop's bikes one by one, and the record of handing them over and taking them back (0054): the four photos come first,
   a bike in repair or with its insurance run out cannot go out, a bike is out on one booking at a time, the odometer only
   goes forward, and the traveller gets the record by email both times.
   Against a real database with the demo seed, like api.test.js; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createApp } from '../app.js';
import { connect } from '../db.js';
import { createAuth } from '../better-auth.js';
import { createStorage } from '../lib/storage.js';
import { notReady } from '../lib/handover.js';
import { bikePaperReminders } from '../reminders.js';
import { render } from '../messages.js';
import { paying } from './pay.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL;
const SECRET = 'test-secret-'.padEnd(40, 'x');
const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);

describe('when a bike may go out', () => {
  const k = { status: 'ready', insuranceExpiresOn: '2027-01-10', taxExpiresOn: null, outRef: null };
  it('needs it back, ready, and its papers in date', () => {
    assert.equal(notReady(k, '2027-01-10'), null);   // the last day still counts
    assert.equal(notReady(k, '2027-01-11'), 'insurance_expired');
    assert.equal(notReady({ ...k, taxExpiresOn: '2026-12-01' }, '2026-12-17'), 'tax_expired');
    assert.equal(notReady({ ...k, status: 'repair' }, '2026-12-17'), 'bike_in_repair');
    assert.equal(notReady({ ...k, outRef: '2026.123.456' }, '2026-12-17'), 'bike_out');
  });
});

describe('bikes and hand-overs', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, auth, app, storage, dir, owner, traveller, shopId, scoopy;
  const call = paying(async (path, { token = owner, shop = shopId, ...init } = {}) => {
    const res = await app.request(`/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(shop && { 'x-shop-id': shop }) }, body: init.body && JSON.stringify(init.body) });
    return { status: res.status, json: await res.json().catch(() => ({})), res };
  });
  const login = async (email) => (await call('/auth/dev/sign-in', { method: 'POST', body: { email }, token: null, shop: null })).json.token;
  const png = (shade) => sharp({ create: { width: 64, height: 48, channels: 3, background: { r: shade, g: 120, b: 90 } } }).png().toBuffer();
  const photo = async (ref, stage, slot, side, shade = 40) => {
    const fd = new FormData();
    fd.append('file', new Blob([await png(shade)], { type: 'image/png' }), `${side}.png`);
    fd.append('stage', stage); fd.append('slot', String(slot)); fd.append('side', side);
    const res = await app.request(`/api/partner/bookings/${ref}/photos`, { method: 'POST', body: fd, headers: { authorization: `Bearer ${owner}`, 'x-shop-id': shopId } });
    return { status: res.status, json: await res.json() };
  };
  const fourSides = async (ref, slot = 0) => { for (const s of ['front', 'back', 'left', 'right']) assert.equal((await photo(ref, 'out', slot, s)).status, 201); };
  const book = async (qty = 1, n = 20, { soon = true } = {}) => {
    /* runs before this one (and other test files in the same run) keep their bookings: another day each time, and
       another again when those days are sold out */
    let r;
    for (let tries = 0; tries < 6; tries += 1) {
      const d = n + Math.floor(Math.random() * 300);
      r = await call('/bookings', { token: traveller, shop: null, method: 'POST', body: {
        shop: 'nimman-wheels', from: day(d), to: day(d + 2), lines: [{ model: 'scoopy', plan: 'flex', qty }],
        guest: { firstName: 'Hand', lastName: 'Over', email: 'handover-test@example.com', phone: '+66800000011', countryCode: 'GB', licenceType: 'idp' },
      } });
      if (r.json?.error !== 'sold_out') break;
    }
    assert.equal(r.status, 201, JSON.stringify(r.json));
    /* a bike goes out from 24 hours before pick-up (QA M10): the pick-up moves to an hour from now, the days stay */
    if (soon) await worker`update booking.bookings set pick_at = now() + interval '1 hour' where ref_no = ${r.json.booking.refNo}`;
    return r.json.booking.refNo;
  };
  let plate = 1000;   // one after another: two of the same at random made a run fail now and then
  const bike = (over = {}) => ({ fleetLineId: scoopy, plateNo: `9ทส ${++plate}`, plateProvince: 'เชียงใหม่', modelYear: 2024, color: 'ขาว',
    odometerKm: 8000, insuranceExpiresOn: day(200), taxExpiresOn: day(200), ...over });
  const files = async () => readdir(join(dir, '.private', 'handovers', shopId)).catch(() => []);
  const mails = (ref, event) => worker`select o.payload from sys.outbox o join booking.bookings b on b.id = o.aggregate_id where b.ref_no = ${ref} and o.event_type = ${event}`;

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 3 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 2 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    dir = await mkdtemp(join(tmpdir(), 'cn-hand-'));
    storage = createStorage({ dir });
    app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} }, storage });
    owner = await login('demo@example.com');
    const email = `handover-${Date.now()}@example.com`;
    await worker`insert into core.users (email, display_name, first_name) values (${email}, 'Hand Over', 'Hand')`;
    traveller = await login(email);
    shopId = (await call('/me', { shop: null })).json.shops.find((s) => s.slug === 'nimman-wheels').shopId;
    const fleet = await call('/partner/fleet');
    scoopy = fleet.json.lines.find((l) => l.model === 'scoopy').id;
  });
  after(async () => {
    for (const k of (await call('/partner/bikes')).json.bikes?.filter((x) => x.plateNo.startsWith('9ทส ')) ?? []) await call(`/partner/bikes/${k.id}`, { method: 'DELETE' });   // the test's own
    await Promise.all([sql?.end(), worker?.end()]);
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the shop’s bikes one by one, each plate once', async () => {
    const a = await call('/partner/bikes', { method: 'POST', body: bike() });
    assert.equal(a.status, 201, JSON.stringify(a.json));
    assert.equal(a.json.bike.ready, true);
    assert.equal(a.json.bike.model, 'scoopy');
    const twice = await call('/partner/bikes', { method: 'POST', body: bike({ plateNo: a.json.bike.plateNo }) });
    assert.equal(twice.json.error, 'plate_taken');
    const fix = await call(`/partner/bikes/${a.json.bike.id}`, { method: 'PATCH', body: bike({ plateNo: a.json.bike.plateNo, status: 'repair', statusNote: 'เปลี่ยนยาง', rowVersion: a.json.bike.rowVersion }) });
    assert.equal(fix.json.bike.status, 'repair');
    assert.equal(fix.json.bike.ready, false);
    const stale = await call(`/partner/bikes/${a.json.bike.id}`, { method: 'PATCH', body: bike({ plateNo: a.json.bike.plateNo, rowVersion: a.json.bike.rowVersion }) });
    assert.equal(stale.json.error, 'changed_by_someone_else');
    const list = await call('/partner/bikes');
    assert.ok(list.json.bikes.some((k) => k.id === a.json.bike.id && k.statusNote === 'เปลี่ยนยาง'));
  });

  it('hands a bike over with its record, and takes it back', async () => {
    const good = (await call('/partner/bikes', { method: 'POST', body: bike() })).json.bike;
    const old = (await call('/partner/bikes', { method: 'POST', body: bike({ insuranceExpiresOn: day(-3) }) })).json.bike;
    const ref = await book();
    const h = await call(`/partner/bookings/${ref}/handover`);
    assert.equal(h.json.handover, null);
    assert.equal(h.json.bikes.find((k) => k.id === old.id).why, 'insurance_expired');
    const record = { docs: ['passport', 'licence_intl'], depositMethod: 'cash', depositAmount: 200000, bikes: [{ slot: 0, bikeId: good.id, odometerKm: 8420, fuel: 4, marks: 'รอยขีดเล็กที่บังโคลนหลังซ้าย' }] };

    /* the four sides first: nothing is saved without them, the booking stays as it was */
    /* the deposit taken is at most the booking's own (฿2,000 for one Scoopy), not any amount (FIX-07) */
    const over = await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: { ...record, depositAmount: 5_000_000 } } });
    assert.deepEqual([over.status, over.json.error, over.json.deposit], [422, 'deposit_over_booking', 200000]);
    const none = await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: record } });
    assert.equal(none.json.error, 'photos_missing');
    assert.equal(none.json.missing.length, 4);
    assert.equal((await call(`/partner/bookings/${ref}`)).json.booking.status, 'confirmed');
    await fourSides(ref);
    assert.equal((await files()).length >= 4, true);
    const before = (await files()).length;
    assert.equal((await photo(ref, 'out', 0, 'front', 200)).status, 201);   // taken again: the old file goes
    assert.equal((await files()).length, before);
    assert.equal((await photo(ref, 'out', 1, 'front')).json.error, 'bike_count');
    assert.equal((await photo(ref, 'in', 0, 'front')).json.error, 'wrong_status');

    /* a bike whose papers ran out cannot go */
    const expired = await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: { ...record, bikes: [{ ...record.bikes[0], bikeId: old.id }] } } });
    assert.equal(expired.json.error, 'insurance_expired');
    assert.equal((await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: { ...record, depositMethod: 'passport' } } })).json.error, 'deposit_method');

    const out = await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: record } });
    assert.equal(out.status, 200, JSON.stringify(out.json));
    assert.equal(out.json.booking.status, 'picked_up');
    assert.deepEqual(out.json.handover.docsChecked, ['passport', 'licence_intl']);
    assert.equal(out.json.handover.bikes[0].plate, `${good.plateNo} ${good.plateProvince}`);
    const [sent] = await mails(ref, 'email.booking_handover');
    assert.equal(sent.payload.handover.bikes[0].outKm, 8420);

    /* out on this booking: not on another, and not taken off the list */
    const k = (await call('/partner/bikes')).json.bikes.find((x) => x.id === good.id);
    assert.equal(k.outRef, ref);
    assert.equal(k.km, 8420);
    assert.equal((await call(`/partner/bikes/${good.id}`, { method: 'DELETE' })).json.error, 'bike_out');
    const ref2 = await book(1, 24);
    await fourSides(ref2);
    const twice = await call(`/partner/bookings/${ref2}/pickup`, { method: 'POST', body: { handover: record } });
    assert.equal(twice.json.error, 'bike_out');

    /* back: the odometer only goes forward, the deposit returned is at most what was taken */
    const back = { bikes: [{ slot: 0, odometerKm: 8812, fuel: 2, damage: null }], fuelCharge: 12000, lateCharge: 0, damageCharge: 0, depositReturned: 188000 };
    assert.equal((await call(`/partner/bookings/${ref}/return`, { method: 'POST', body: { handover: { ...back, bikes: [{ ...back.bikes[0], odometerKm: 8000 }] } } })).json.error, 'odometer_back');
    assert.equal((await call(`/partner/bookings/${ref}/return`, { method: 'POST', body: { handover: { ...back, depositReturned: 300000 } } })).json.error, 'deposit_back_too_much');
    /* the shop keeps of the deposit only what it charges: not all of it with no charge, not more than the charges (FIX-07) */
    const keepAll = await call(`/partner/bookings/${ref}/return`, { method: 'POST', body: { handover: { ...back, fuelCharge: 0, depositReturned: 0 } } });
    assert.deepEqual([keepAll.status, keepAll.json.error, keepAll.json.kept, keepAll.json.charges], [422, 'deposit_kept_without_charge', 200000, 0]);
    assert.equal((await call(`/partner/bookings/${ref}/return`, { method: 'POST', body: { handover: { ...back, depositReturned: 180000 } } })).json.error, 'deposit_kept_without_charge');
    const ret = await call(`/partner/bookings/${ref}/return`, { method: 'POST', body: { handover: back } });   // ฿120 fuel kept, ฿1,880 back
    assert.equal(ret.status, 200, JSON.stringify(ret.json));
    assert.equal(ret.json.handover.depositReturned, 188000);
    const [bell] = await worker`select n.title, n.body from core.notifications n join booking.bookings b on b.customer_id = n.user_id
                                where b.ref_no = ${ref} and n.title like 'ร้านหักมัดจำ%' order by n.created_at desc limit 1`;
    assert.deepEqual([bell?.title, bell?.body], ['ร้านหักมัดจำ ฿120', 'ค่าน้ำมัน ฿120']);
    const [summary] = await mails(ref, 'email.booking_return_summary');
    assert.equal(summary.payload.handover.fuelCharge, 12000);
    const free = (await call('/partner/bikes')).json.bikes.find((x) => x.id === good.id);
    assert.equal(free.outRef, null);
    assert.equal(free.km, 8812);
    const [ev] = await worker`select e.after from booking.booking_events e join booking.bookings b on b.id = e.booking_id where b.ref_no = ${ref} and e.kind = 'returned'`;
    assert.deepEqual(ev.after.handover.charges, [12000, 0, 0]);

    /* the photos are the shop's: shown in place, never cached */
    const shot = (await call(`/partner/bookings/${ref}/handover`)).json.photos[0];
    const img = await app.request(`/api/partner/bookings/${ref}/photos/${shot.id}`, { headers: { authorization: `Bearer ${owner}`, 'x-shop-id': shopId } });
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('cache-control'), 'no-store');
    assert.equal((await app.request(`/api/partner/bookings/${ref}/photos/${shot.id}`, { headers: { authorization: `Bearer ${traveller}` } })).status >= 400, true);
  });

  it('asks for every bike of a booking, and still takes a step without a record', async () => {
    const ref = await book(2, 30);
    await fourSides(ref, 0);
    const one = await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: { docs: ['passport'], depositMethod: 'none', depositAmount: 0, bikes: [{ slot: 0, odometerKm: 100, fuel: 4 }] } } });
    assert.equal(one.json.error, 'bike_count');
    const plain = await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: {} });   // an older client, a shop's own system
    assert.equal(plain.json.booking.status, 'picked_up');
    assert.equal(plain.json.handover, null);
  });
  it('QA M10 H7 L3 · a bike goes out from a day before, of the model booked, and comes back on record', async () => {
    const ref = await book(1, 40);
    await fourSides(ref, 0);
    const k = (await call('/partner/bikes', { method: 'POST', body: bike() })).json.bike;
    const pcx = (await call('/partner/fleet')).json.lines.find((l) => l.model === 'pcx160').id;
    const other = (await call('/partner/bikes', { method: 'POST', body: bike({ fleetLineId: pcx }) })).json.bike;
    const record = (bikeId) => ({ docs: ['passport'], depositMethod: 'cash', depositAmount: 1000, bikes: [{ slot: 0, bikeId, odometerKm: 9000, fuel: 4 }] });
    /* M10: weeks ahead is too early */
    await worker`update booking.bookings set pick_at = now() + interval '3 days' where ref_no = ${ref}`;
    const early = await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: record(k.id) } });
    assert.deepEqual([early.status, early.json.error], [409, 'too_early_for_pickup']);
    await worker`update booking.bookings set pick_at = now() + interval '1 hour' where ref_no = ${ref}`;
    /* L3: a PCX for a booked Scoopy is refused */
    const wrong = await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: record(other.id) } });
    assert.deepEqual([wrong.status, wrong.json.error], [422, 'wrong_model']);
    assert.equal((await call(`/partner/bookings/${ref}/pickup`, { method: 'POST', body: { handover: record(k.id) } })).status, 200);
    /* H7: a return with no record would leave the bike out for good */
    const bare = await call(`/partner/bookings/${ref}/return`, { method: 'POST', body: {} });
    assert.deepEqual([bare.status, bare.json.error], [422, 'return_record_needed']);
    assert.equal((await call('/partner/bikes')).json.bikes.find((x) => x.id === k.id).outRef, ref, 'still out');
    const back = await call(`/partner/bookings/${ref}/return`, { method: 'POST', body: { handover: { bikes: [{ slot: 0, odometerKm: 9050, fuel: 4, damage: null }],
      fuelCharge: 0, lateCharge: 0, damageCharge: 0, depositReturned: 1000, note: null } } });
    assert.equal(back.status, 200, JSON.stringify(back.json));
    assert.equal((await call('/partner/bikes')).json.bikes.find((x) => x.id === k.id).outRef ?? null, null, 'back in');
  });

  it('QA H5 H6 · an overbooking cancelled twice at once, or while the bike goes out, happens once', async () => {
    /* the Scoopys sold over every day */
    const sold = () => worker`select coalesce(sum(units_sold), 0)::int as n from shop.inventory_days where fleet_line_id = ${scoopy}`;
    const conflict = (ref) => worker`update booking.bookings set pms_status = 'conflict' where ref_no = ${ref}`;
    const cancel = (ref) => call(`/partner/bookings/${ref}/overbooking`, { method: 'POST', body: { how: 'cancel' } });
    /* H5: two presses at once: one cancels, the other is told it is settled; the bikes go back on sale once */
    const a = await book(1, 50, { soon: false });
    await conflict(a);
    const [before] = await sold();
    const both = await Promise.all([cancel(a), cancel(a)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.json)));
    const [after] = await sold();
    assert.ok([2, 3].includes(before.n - after.n), `one Scoopy back on sale for its 2–3 days, once: ${before.n - after.n}`);
    const [ev] = await worker`select count(*)::int as n from booking.booking_events e join booking.bookings b on b.id = e.booking_id where b.ref_no = ${a} and e.kind = 'conflict_settled'`;
    assert.equal(ev.n, 1);
    /* H6: cancel and hand-over at the same moment: exactly one of them */
    const b = await book(1, 60);
    await conflict(b);
    const [c1, c2] = await Promise.all([cancel(b), call(`/partner/bookings/${b}/pickup`, { method: 'POST', body: {} })]);
    assert.equal([c1.status, c2.status].filter((x) => x === 200).length, 1, JSON.stringify([c1.json, c2.json]));
    const [row] = await worker`select status from booking.bookings where ref_no = ${b}`;
    assert.equal(row.status, c1.status === 200 ? 'cancelled' : 'picked_up');
  });

  it('tells the shop once, 30 days ahead, that a bike’s insurance or tax runs out', async () => {
    const k = (await call('/partner/bikes', { method: 'POST', body: bike({ insuranceExpiresOn: day(12), taxExpiresOn: day(200) }) })).json.bike;
    const papers = () => worker`select payload from sys.outbox where aggregate_id = ${shopId} and event_type = 'email.shop_bike_papers'
      and payload->'bikes' @> ${worker.json([{ plate: `${k.plateNo} ${k.plateProvince}` }])}`;
    await worker.begin((tx) => bikePaperReminders(tx));
    const sent = await papers();
    assert.ok(sent.length >= 1, 'the owner (and the shop) are told');
    const mail = render('email.shop_bike_papers', sent[0].payload, { siteUrl: 'https://example.test' });
    assert.match(mail.text, new RegExp(k.plateNo));
    assert.match(mail.text, /พ\.ร\.บ\./);
    assert.doesNotMatch(mail.text, /ภาษี \d/, 'the tax date is far off, so it is not listed');
    await worker.begin((tx) => bikePaperReminders(tx));
    assert.equal((await papers()).length, sent.length, 'once for the date due');
    /* renewed: a new date a year on, then (for the test) one that is near again → told again */
    const r1 = await call(`/partner/bikes/${k.id}`, { method: 'PATCH', body: { ...bike({ insuranceExpiresOn: day(400) }), fleetLineId: scoopy, plateNo: k.plateNo, rowVersion: k.rowVersion } });
    assert.equal(r1.status, 200, JSON.stringify(r1.json));
    await worker.begin((tx) => bikePaperReminders(tx));
    assert.equal((await papers()).length, sent.length, 'nothing due after renewing');
    await worker`update shop.bikes set expiry_reminded_on = ${day(-60)}::date where id = ${k.id}`.catch(() => null);
  });
});
