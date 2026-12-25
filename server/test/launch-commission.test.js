/* deploy/launch-commission.sh, the launch day's command: every shop's commission to 0%. Rehearsed (nothing kept), done,
   done again, undone, against the test database, through the script itself (psql). What a shop, a promo or a setting was
   comes back exactly; what someone changed in between stays. Bookings made before keep their rate (SRV-3.1-14).
   Skipped without DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL; only ever a database on this machine. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { connect } from '../db.js';

const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL
  && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.DATABASE_URL).hostname);
const SCRIPT = fileURLToPath(new URL('../../deploy/launch-commission.sh', import.meta.url));

describe('the launch day command: 0% commission', { skip: !ok && 'set the three DATABASE_ addresses, on this machine' }, () => {
  let owner, url, me, a, b, c;
  const run = (...args) => {
    const r = spawnSync('sh', [SCRIPT, ...args], { env: { ...process.env, DATABASE_OWNER_URL: url }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
  /* everything the command may touch, and every booking whole */
  const state = async () => ({
    shops: await owner`select id, commission_rate, is_preferred from shop.shops order by id`,
    promos: await owner`select shop_id, preferred_enabled, preferred_since, ads_enabled, bid_per_click from ads.shop_promotions order by shop_id`,
    deals: await owner`select id, rate, starts_on::text, ends_on::text, archived_at from shop.commission_deals order by id`,
    settings: await owner`select key, value from sys.settings order by key`,
  });
  const bookings = async () => (await owner`select md5(string_agg(to_jsonb(b)::text, '' order by b.id)) as sum, count(*)::int as n from booking.bookings b`)[0];
  const log = async () => (await owner`select count(*)::int as n from sys.audit_log`)[0].n;
  const deal = (shop, rate, from, to) => owner`insert into shop.commission_deals (shop_id, rate, starts_on, ends_on, reason) values (${shop.id}, ${rate}, ${day(from)}, ${day(to)}, 'ทดสอบวันเปิดใช้จริง') returning id`.then(([x]) => x.id);
  let first, running, coming, over, before0, booked0;

  before(async () => {
    const u = new URL(process.env.DATABASE_URL); u.username = 'postgres'; u.password = ''; url = u.href;
    owner = connect(url, { max: 1 });
    await owner`select set_config('timezone', 'Asia/Bangkok', false)`;
    [{ id: me }] = await owner`select id from core.users where email = 'demo@example.com'`;
    first = await state();
    [a, b, c] = await owner`select id, slug from shop.shops where status = 'active' and archived_at is null order by slug limit 3`;
    await owner`update shop.shops set commission_rate = 0.12, is_preferred = false where id = ${a.id}`;
    await owner`update shop.shops set commission_rate = 0.15, is_preferred = true where id = ${b.id}`;
    await owner`update shop.shops set commission_rate = 0.1105 where id = ${c.id}`;
    await owner`insert into ads.shop_promotions (shop_id, preferred_enabled, preferred_since, bid_per_click) values (${b.id}, true, '2026-01-02 03:04:05.678901+07', 400)
      on conflict (shop_id) do update set preferred_enabled = true, preferred_since = excluded.preferred_since`;
    running = await deal(a, 0.08, -5, 20); coming = await deal(c, 0.05, 10, 30); over = await deal(b, 0.09, -30, -10);
    before0 = await state(); booked0 = await bookings();
  });
  after(async () => {
    if (!owner) return;
    for (const s of first.shops) await owner`update shop.shops set commission_rate = ${s.commissionRate}, is_preferred = ${s.isPreferred} where id = ${s.id} and (commission_rate <> ${s.commissionRate} or is_preferred <> ${s.isPreferred})`;
    for (const p of first.promos) await owner`update ads.shop_promotions set preferred_enabled = ${p.preferredEnabled}, preferred_since = ${p.preferredSince} where shop_id = ${p.shopId}`;
    await owner`update shop.commission_deals set archived_at = now() where id = any(${[running, coming, over]}::uuid[]) and archived_at is null`;
    for (const s of first.settings.filter((x) => x.key.startsWith('commission.'))) await owner`update sys.settings set value = ${owner.json(s.value)} where key = ${s.key}`;
    await owner.end();
  });

  it('rehearses by default: says what would change, and keeps nothing', async () => {
    const n = await log(), out = run();
    assert.match(out, /ซ้อม: \d+ รายการ ยังไม่ได้บันทึกอะไร/);
    for (const words of [/11\.05%\s*\|\s*0%/, /15%\s*\|\s*0%/, /โปรค่าคอม/, /commission\.preferred_rate/, /โปรแกรมร้านแนะนำเดิม/]) assert.match(out, words);
    assert.deepEqual(await state(), before0);
    assert.deepEqual([await log(), await bookings()], [n, booked0]);
  });

  it('SRV-3.1-14, 15 · does it: every shop, running and coming promos, the platform\'s rates, out of the old programme; no booking', async () => {
    assert.match(run('--apply'), /ทำจริงแล้ว: \d+ รายการ/);
    const s = await state();
    assert.ok(s.shops.length >= 16 && s.shops.every((x) => x.commissionRate === 0 && !x.isPreferred));
    assert.ok(s.promos.every((p) => !p.preferredEnabled));
    const [now] = await owner`select bool_and(shop.commission_now(id) = 0) as zero from shop.shops`;   // what a booking made now is charged, promos and all
    assert.equal(now.zero, true);
    const at = (id) => s.deals.find((d) => d.id === id);
    assert.deepEqual([at(running).endsOn, !!at(running).archivedAt, !!at(coming).archivedAt, at(over).endsOn], [day(-1), false, true, day(-10)]);
    const val = Object.fromEntries(s.settings.map((x) => [x.key, x.value]));
    assert.deepEqual([val['commission.rate'], val['commission.preferred_rate'], val['booking_fee.rate']], [0, 0, 0.12]);
    assert.deepEqual(await bookings(), booked0);
    /* a shop leaving (or joining) the old programme afterwards is not put back on 12% or 15% */
    await owner.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${me}, true), set_config('app.shop_id', (select id::text from shop.shops where slug = 'nimman-wheels'), true)`;
      assert.equal((await tx`select ads.set_preferred(false) as rate`)[0].rate, 0);
    });
  });

  it('SRV-3.1-14 · a booking from before is billed at its rate, one made after at nothing', async () => {
    await owner.begin(async (tx) => {
      const month = (await tx`select (date_trunc('month', now()) - interval '1 month')::date::text as m`)[0].m;
      await tx`update booking.bookings set archived_at = now() where shop_id = any(${[a.id, b.id]}::uuid[]) and status = 'returned'`;   // only these four below
      const add = (shop, rate) => tx`insert into booking.bookings (shop_id, customer_id, ref_no, pin_hash, status, pick_at, return_at, rental_days, bike_count, rent_amount, addons_amount, discount_amount, total_amount,
          pay_now_amount, pay_at_shop_amount, deposit_amount, payment_mode, commission_rate, commission_amount, picked_up_at, returned_at)
        values (${shop.id}, ${me}, ${String(Math.random()).slice(2, 14)}, 'x', 'returned', ${month}::date + 1, ${month}::date + 2, 1, 1, 75000, 0, 0, 75000, 0, 75000, 0, 'at_shop', ${rate}, round(75000 * ${rate}::numeric), ${month}::date + 1, ${month}::date + 2)`;
      for (const [shop, was, due] of [[a, 0.12, 9000], [b, 0.15, 11250]]) {
        await add(shop, was);
        const [{ rate }] = await tx`select shop.commission_now(${shop.id}) as rate`;
        await add(shop, rate);
        const [{ id }] = await tx`select pay.create_shop_charge_draft(${shop.id}, ${month}::date, ${me}) as id`;
        const [d] = await tx`select commission, booking_count from pay.shop_charge_drafts where id = ${id}`;
        assert.deepEqual([d.commission, d.bookingCount], [due, 2]);
      }
      throw new Error('undo');   // nothing of this is kept
    }).catch((e) => { if (e.message !== 'undo') throw e; });
  });

  it('done again before it is undone, it stops and says when it was done: a rate the team set since is not put back to 0%', async () => {
    await owner`update shop.shops set commission_rate = 0.07 where id = ${a.id}`;
    const s = await state(), n = await log();
    for (const args of [['--apply'], []]) {
      const r = spawnSync('sh', [SCRIPT, ...args], { env: { ...process.env, DATABASE_OWNER_URL: url }, encoding: 'utf8' });
      assert.notEqual(r.status, 0); assert.match(r.stderr, /หยุด: ทำจริงไปแล้วเมื่อ \d{4}-\d\d-\d\d/);
    }
    assert.deepEqual([await state(), await log()], [s, n]);
    await owner`update shop.shops set commission_rate = 0 where id = ${a.id}`;
  });

  it('is undone, rehearsed first: all as it was, once', async () => {
    const s = await state();
    assert.match(run('--undo'), /ซ้อม: \d+ รายการ/);
    assert.deepEqual(await state(), s);
    run('--undo', '--apply');
    assert.deepEqual(await state(), before0);
    assert.deepEqual(await bookings(), booked0);
    assert.match(run('--undo', '--apply'), /ทำจริงแล้ว: 0 รายการ/);
    assert.deepEqual(await state(), before0);
  });

  it('undone after someone changed a rate or set a promo: theirs stays, and it says so', async () => {
    run('--apply');
    await owner`update shop.shops set commission_rate = 0.03 where id = ${a.id}`;
    const newer = await deal(c, 0.02, 12, 15);
    const out = run('--undo', '--apply');
    assert.match(out, /ข้าม: มีคนแก้อัตราหลังจากนั้น/); assert.match(out, /ข้าม: โปรถูกแก้หรือมีโปรใหม่ทับ/);
    const s = await state(), rate = (x) => s.shops.find((y) => y.id === x.id).commissionRate;
    assert.deepEqual([rate(a), rate(b), rate(c)], [0.03, 0.15, 0.1105]);
    assert.deepEqual([!!s.deals.find((d) => d.id === coming).archivedAt, s.deals.find((d) => d.id === running).endsOn], [true, day(20)]);
    await owner`update shop.commission_deals set archived_at = now() where id = ${newer}`;
  });

  it('refuses words it does not know, before touching anything', () => {
    assert.equal(spawnSync('sh', [SCRIPT, '--aply'], { env: { ...process.env, DATABASE_OWNER_URL: url } }).status, 2);
  });
});
