/* A rental under way, for the tests of days past the free ones: its bikes out, its return some days ahead, and the calls the
   pages make. w: world() of hold-world.js. Every shop has one line of one model unless it says otherwise. */
import assert from 'node:assert/strict';
import { day } from './hold-world.js';

export function rides(w) {
  const post = (path, who, body = {}, init = {}) => w.api(path, { token: who.token, method: 'POST', body, ...init });
  const shopAt = async (units = 1, baht = 250) => { const s = await w.newShop({ units }); await w.owner`update shop.fleet_lines set base_price_per_day = ${baht * 100} where id = ${s.line}`; return s; };
  const step = (b, name, body = {}, init = {}) => w.shopApi(b.shop, `/bookings/${b.ref}/${name}`, { method: 'POST', body, ...init });
  /** days booked, back in `back` days at 10:00. free: false: the free days are used up already (its cap is 0) */
  const riding = async ({ shop, who, days = 3, units = 1, qty = 1, back = 1, extra = {}, free = true } = {}) => {
    shop ??= await shopAt(units); who ??= await w.newUser('part');
    const h = await w.hold(shop, who, { from: day(40), to: day(40 + days), lines: [{ model: shop.model, plan: 'flex', qty }], ...extra }), r = await w.pay(h.refNo, who); assert.equal(r.status, 200, r.text);
    const b = { shop, who, ref: h.refNo, id: h.id }, end = `${day(back)} 10:00:00+07`;
    await w.owner.begin(async (tx) => {
      const move = (k) => tx`update shop.inventory_days d set units_sold = units_sold + ${k * qty}::int from booking.bookings x where x.id = ${b.id} and d.fleet_line_id = ${shop.line} and d.day in (select booking.rental_dates(x.pick_at, x.rental_days))`;
      await move(-1); await tx`update booking.bookings set pick_at = ${end}::timestamptz - make_interval(days => rental_days), return_at = ${end}::timestamptz ${free ? tx`` : tx`, extend_free_times = 0`} where id = ${b.id}`; await move(1);
    });
    const p = await step(b, 'pickup'); assert.equal(p.status, 200, p.text);
    return { ...b, back };
  };
  /** the return `n` days after the one it was booked with */
  const at = (b, n, drop = '10:00') => ({ to: day(b.back + n), drop });
  const look = async (b, to) => (await w.api(`/bookings/${b.ref}/extension${to ? `?${new URLSearchParams(to)}` : ''}`, { token: b.who.token })).json;
  const answer = (b, id, yes = true, init) => step(b, `extension/${yes ? 'accept' : 'decline'}`, { id }, init);
  /** asked in one request, free days and past them, as the page does */
  const ask = async (b, to) => { const p = await look(b, to), f = p.free ?? p; return post(`/bookings/${b.ref}/extension`, b.who, { ...to, expected: { days: f.days, totalAmount: f.totalAmount, ...(p.over && { over: { days: p.over.days } }) } }); };
  /** "pay": the part is booked and held */
  const press = async (b, to, init) => { const { over: o } = await look(b, to); return post(`/bookings/${b.ref}/parts`, b.who, { ...to, expected: o ? { days: o.days, totalAmount: o.totalAmount, bookingFee: o.bookingFee.amount } : { days: 1, totalAmount: 25000, bookingFee: 3000 } }, init); };
  const held = async (b, n, drop) => { const r = await press(b, at(b, n, drop)); assert.equal(r.status, 201, r.text); return { ...b, first: b.ref, firstId: b.id, ref: r.json.booking.refNo, id: r.json.booking.id, booking: r.json.booking }; };
  const paid = async (b, n, drop) => { const p = await held(b, n, drop), r = await w.pay(p.ref, b.who); assert.equal(r.status, 200, r.text); return p; };
  const read = (b) => w.read(b.ref, b.who);
  const row = async (b) => (await w.owner`select * from booking.bookings where id = ${b.id}`)[0];
  const th = (t) => new Date(new Date(t).getTime() + 7 * 36e5).toISOString().slice(0, 16), is = (b, n, clock = '10:00') => `${day(b.back + n)}T${clock}`;
  const back = async (b) => th((await row(b)).returnAt);
  const out = async (shop, n = 7) => { const o = []; for (let i = 1; i <= n; i++) o.push(await w.sold(shop, day(i))); return o.join(''); };
  /** the calendar says what the live bookings hold, every day from tomorrow */
  const stock = async (shop) => {
    const off = await w.owner`select d.day::text, d.units_sold as sold, x.held from shop.inventory_days d,
        lateral (select coalesce(sum(b.bike_count), 0)::int as held from booking.bookings b where b.shop_id = ${shop.id} and b.status in ('awaiting_payment', 'confirmed', 'picked_up') and d.day in (select booking.held_dates(b.id))) x
      where d.fleet_line_id = ${shop.line} and d.day > ${day(0)}::date and d.units_sold <> x.held`;
    assert.deepEqual([...off], []);
  };
  /** the whole rental `secs` from the start of part p (or, with none, from its return). Days in the calendar stay as they are */
  const startsIn = (b, secs) => w.owner.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`with s as (select clock_timestamp() + make_interval(secs => ${secs}) - coalesce((select min(pick_at) from booking.bookings where rental_id = ${b.firstId ?? b.id} and status in ('awaiting_payment', 'confirmed')), (select return_at from booking.bookings where id = ${b.firstId ?? b.id})) as by)
      update booking.bookings x set pick_at = x.pick_at + s.by, return_at = x.return_at + s.by from s where x.id = ${b.firstId ?? b.id} or x.rental_id = ${b.firstId ?? b.id}`;
  });
  const mails = async (b, type) => (await w.mails(b.firstId ?? b.id)).filter((m) => m.eventType === type);
  const holding = async (id) => { let go; const gate = new Promise((r) => { go = r; }); let locked; const got = new Promise((r) => { locked = r; });
    const done = w.owner.begin(async (tx) => { await tx`select 1 from booking.bookings where id = ${id} for update`; locked(); await gate; }); await got; return async () => { go(); await done; }; };
  /** all of them waiting for the first booking's row at the same moment, in the order given: each is let into the queue before the next */
  const race = async (id, ...jobs) => { const release = await holding(id), all = []; for (const j of jobs) { all.push(j()); await new Promise((r) => setTimeout(r, 90)); } await release(); return Promise.all(all); };
  const code = (r, status, error) => assert.deepEqual([r.status, r.json?.error], [status, error], r.text);
  return { th, post, shopAt, step, riding, at, look, answer, ask, press, held, paid, read, row, back, is, out, stock, startsIn, mails, holding, race, code };
}
