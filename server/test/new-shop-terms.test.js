/* A-0068: a shop our team lets in starts with the free cancellation of หลังบ้าน › ค่าตั้งค่ากลาง › ค่าเริ่มต้นร้านใหม่, and its page,
   its own site and a booking made there all say the same hours. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { day, SKIP, world } from './hold-world.js';

let w, was;
const KEY = 'new_shop.free_cancel_hours';
before(async () => { if (SKIP) return; w = await world(); was = await w.set(KEY, 24); });
after(async () => { if (!w) return; await w.set(KEY, was); await w.close(); });

test('A-0068: the hours on the shop\'s page, on its own site and in a booking are the ones set for a new shop', { skip: SKIP }, async () => {
  for (const [hours, policy] of [[0, 'free'], [24, 'flex24'], [48, 'mod48'], [168, 'strict7'], [36, 'custom']]) {
    await w.set(KEY, hours);
    const boss = await w.newUser('newshop'), a = await w.api('/shop-applications', { token: boss.token, method: 'POST', body: { shopName: `ร้านใหม่ ${hours}`, city: 'cnx', bikes: 5, phone: '0812345678' } }); assert.equal(a.status, 201, a.text);
    const done = await w.adm(`/applications/${a.json.application.id}`, { method: 'PUT', body: { status: 'approved', note: 'ทดสอบอัตโนมัติ' } }); assert.equal(done.status, 200, done.text);
    const id = done.json.application.shopId, [shop] = await w.owner`update shop.shops set status = 'active', open_time = '00:00', close_time = '23:59' where id = ${id} returning slug`;
    const [{ id: line }] = await w.owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day, is_on_sale) select ${id}, id, 5, 25000, true from catalog.bike_models where code = 'scoopy' returning id`;
    await w.owner`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total) select ${id}, ${line}, d::date, 5 from generate_series(current_date, current_date + 40, interval '1 day') d`;
    const seen = (await w.api(`/shops/${shop.slug}?from=${day(30)}&to=${day(31)}&pick=10:00&drop=10:00`)).json, own = await w.api('/partner/policy', { token: boss.token, shop: id });
    const b = await w.hold({ slug: shop.slug, model: 'scoopy' }, await w.newUser('books'));
    assert.deepEqual({ page: [seen.shop.cancelPolicy, seen.shop.cancelNoticeHours], plan: seen.lines[0].plans[0].freeCancelHours, own: [own.json.policy, own.json.hours], booking: (new Date(b.pickAt) - new Date(b.freeCancelUntil)) / 36e5 },
      { page: [policy, hours], plan: hours, own: [policy, hours], booking: hours });
    await w.owner`update shop.shops set status = 'closed', closed_at = now() where id = ${id}`;
  }
});
