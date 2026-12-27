/* เช่าหน้าร้าน (/partner/#/calendar, 0160, lib/walk-ins.js): the whole team's work, staff too.
     GET    /partner/walk-ins                 those booked, out, or back in the last week; one past its return time says whom it clashes with
     GET    /partner/walk-ins/free?from&to    bikes free of each model on each day
     POST   /partner/walk-ins                 { model, quantity, from, to, note, key }: written down · key: the same press sent again gives the same one,
                                              or 409 walk_in_saved_already { walkIn } when it asks for something else than the one saved
     GET    /partner/walk-ins/:id             with its hand-over, photos and returns, and the bikes that can go out
     PATCH  /partner/walk-ins/:id             { from, to } before it is out
     POST   /partner/walk-ins/:id/out         { handover } as a booking's, without a PIN
     POST   /partner/walk-ins/:id/extend      { to }
     POST   /partner/walk-ins/:id/return      { handover }: the bikes that came back
     POST   /partner/walk-ins/:id/cancel      until it is out
     POST | GET /partner/walk-ins/:id/photos  lib/handover-photos.js
   Not enough bikes on a day: 409 walk_in_short { days: [{ day, left }], clash }, and nothing is saved */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, day, note, parse, uuid } from '../lib/http.js';
import { PickupIn, bikesOf, handoverLog, handoverOf, notReady, photosOf } from '../lib/handover.js';
import { photoRoutes } from '../lib/handover-photos.js';
import { WalkInBack, clashOf, freeOf, handOut, returnsOf, takeBack, walkInsOf } from '../lib/walk-ins.js';

const MAX_DAYS = 90;
const DaysIn = z.object({ from: day, to: day }).refine((v) => v.to > v.from && Date.parse(v.to) - Date.parse(v.from) <= MAX_DAYS * 864e5, 'bad_period');
const AddIn = z.object({ model: z.string().max(30), quantity: z.number().int().min(1).max(50), from: day, to: day, note: note(200).nullish(), key: uuid.nullish() });

export function walkInRoutes(r, { asShop, audit, storage }) {
  /* the database refuses with the days that have too few; who is waiting for a bike on them is read after it has taken everything back */
  const change = async (c, lineOf, fn) => {
    try { return await asShop(c, fn); } catch (e) {
      if (e?.hint !== 'walk_in_short') throw e;
      const days = JSON.parse(e.detail);
      const clash = await asShop(c, async (tx) => { const line = await lineOf(tx); return line && clashOf(tx, c.get('shopId'), line, days.map((d) => d.day)); });
      return fail(409, 'walk_in_short', { days, bookings: clash?.bookings ?? [] });
    }
  };
  const idOf = (c) => parse(uuid, c.req.param('id'));
  const lineOfWalkIn = (c) => async (tx) => (await tx`select fleet_line_id from shop.walk_ins where id = ${idOf(c)} and shop_id = ${c.get('shopId')}`)[0]?.fleetLineId;
  /** the rental, held until this request ends; 409 when it is not in this state */
  const mine = async (tx, c, status = null) => {
    if (!(await lineOfWalkIn(c)(tx))) fail(404, 'unknown_walk_in');   // another shop's looks like none at all
    const [w] = await tx`select * from shop.walk_in_mine(${idOf(c)})`;
    if (status && w.status !== status) fail(409, 'wrong_status', { status: w.status });
    return w;
  };
  const one = async (tx, c, id) => (await walkInsOf(tx, c.get('shopId'), tx`w.id = ${id}`))[0] ?? fail(404, 'unknown_walk_in');
  const kept = (w) => ({ status: w.status, quantity: w.quantity, from: w.fromDay, to: w.toDay });
  /** do it, keep who did what (sys.audit_log), and answer with the rental as it is now */
  const step = (name, from, work, schema = null) => async (c) => {
    const input = schema ? parse(schema, await body(c)) : null;
    return change(c, lineOfWalkIn(c), async (tx) => {
      const w = await mine(tx, c, from), was = await one(tx, c, w.id);
      const more = await work(tx, w, input, c);
      const now = await one(tx, c, w.id);
      await audit(tx, c, `walk_in.${name}`, 'shop.walk_ins', w.id, kept(was), { ...kept(now), ...(more ?? {}) });
      return c.json({ walkIn: now });
    });
  };

  r.get('/walk-ins', (c) => asShop(c, async (tx) => c.json({ walkIns: await walkInsOf(tx, c.get('shopId')) })));
  r.get('/walk-ins/free', (c) => {
    const q = parse(DaysIn, c.req.query());
    return asShop(c, async (tx) => c.json({ models: await freeOf(tx, c.get('shopId'), q.from, q.to) }));
  });
  r.post('/walk-ins', async (c) => {
    const v = parse(AddIn, await body(c));
    const line = async (tx) => (await tx`select f.id from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id where f.shop_id = ${c.get('shopId')} and m.code = ${v.model} and f.archived_at is null`)[0]?.id;
    return change(c, line, async (tx) => {
      const id = await line(tx);
      if (!id) fail(404, 'unknown_model');
      const [made] = await tx`select shop.walk_in_add(${id}, ${v.quantity}, ${v.from}, ${v.to}, ${v.note ?? null}, ${v.key ?? null}) as id`;
      const now = await one(tx, c, made.id), [{ fresh }] = await tx`select created_at = now() as fresh from shop.walk_ins where id = ${made.id}`;
      /* saved by an earlier press whose answer never came. Asked for something else since: that first one is what is written down, and the shop is told so */
      const asked = { model: v.model, quantity: v.quantity, fromDay: v.from, toDay: v.to, note: v.note || null };
      if (!fresh && Object.keys(asked).some((k) => now[k] !== asked[k])) return c.json({ error: 'walk_in_saved_already', walkIn: now }, 409);
      if (fresh) await audit(tx, c, 'walk_in.add', 'shop.walk_ins', made.id, null, { model: v.model, ...kept(now) });
      return c.json({ walkIn: now }, fresh ? 201 : 200);
    });
  });
  r.get('/walk-ins/:id', (c) => asShop(c, async (tx) => {
    const w = await one(tx, c, idOf(c));
    const [handover, photos, returns, bikes, [line]] = await Promise.all([handoverOf(tx, w.id, 'walk_in_id'), photosOf(tx, w.id, 'walk_in_id'), returnsOf(tx, w.id),
      w.status === 'booked' ? bikesOf(tx, c.get('shopId'), tx`m.code = ${w.model}`) : [],
      tx`select f.base_price_per_day, s.deposit_per_bike from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id join shop.shops s on s.id = f.shop_id where f.shop_id = ${c.get('shopId')} and m.code = ${w.model}`]);
    return c.json({ walkIn: w, handover, photos, returns, perDay: Number(line.basePricePerDay), deposit: Number(line.depositPerBike) * w.quantity, bikes: bikes.map((k) => ({ ...k, why: notReady(k) })) });
  }));
  r.patch('/walk-ins/:id', step('dates', 'booked', async (tx, w, v) => { await tx`select shop.walk_in_dates(${w.id}, ${v.from}, ${v.to})`; }, DaysIn));
  r.post('/walk-ins/:id/out', step('out', 'booked', async (tx, w, v, c) => handoverLog(await handOut(tx, c.get('shopId'), w, v.handover), 'picked_up'), z.object({ handover: PickupIn })));
  r.post('/walk-ins/:id/extend', step('extend', 'out', async (tx, w, v) => { await tx`select shop.walk_in_extend(${w.id}, ${v.to})`; }, z.object({ to: day })));
  r.post('/walk-ins/:id/return', step('return', 'out', async (tx, w, { handover: v }) => {
    await takeBack(tx, w, v);
    return { charges: [v.fuelCharge, v.lateCharge, v.damageCharge], depositReturned: v.depositReturned, bikes: v.bikes.map((x) => [x.slot + 1, x.odometerKm, x.fuel, x.damage]) };
  }, z.object({ handover: WalkInBack })));
  r.post('/walk-ins/:id/cancel', step('cancel', 'booked', async (tx, w) => { await tx`select shop.walk_in_cancel(${w.id})`; }));
  photoRoutes(r, { asShop, storage, base: '/walk-ins/:id', of: 'walk_in_id', owner: async (tx, c) => {
    const [w] = await tx`select id, status, quantity from shop.walk_ins where id = ${idOf(c)} and shop_id = ${c.get('shopId')}`;
    if (!w) fail(404, 'unknown_walk_in');
    return { id: w.id, status: w.status, bikes: w.quantity, stage: { booked: 'out', out: 'in' }[w.status] };
  } });
}
