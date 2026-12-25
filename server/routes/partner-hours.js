/* เวลาเปิดปิดรายวัน วันหยุดพิเศษ และส่วนเสริม (/partner/#/details), 0056, lib/hours.js.
     GET    /partner/hours                 the week, the upcoming closures, every add-on (on or off)
     PUT    /partner/hours                 the whole week (owner or manager) → also the bookings that now pick up or return when closed
     POST   /partner/closures              a closure { from, to, reason } (owner or manager) → and the bookings that pick up or return in it
     DELETE /partner/closures/:id          take a closure away
     POST   /partner/addons                a shop's own add-on (owner or manager)
     PUT    /partner/addons/:code          change an add-on: on/off, names, price, per day or per rental, free from n days, note
     DELETE /partner/addons/:code          take a shop's own add-on away (the standard ones are switched off instead)
   Every answer lists the bookings still to pick up or return when the shop is now closed (conflicts): saving never
   cancels a booking, the shop talks to those travellers. */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, day, parse, uuid } from '../lib/http.js';
import { closedFor, hoursOf } from '../lib/hours.js';
import { hideContacts } from '../lib/shop-text.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');
const DayIn = z.object({ open: z.boolean(), from: hhmm.nullish(), to: hhmm.nullish() })
  .refine((d) => !d.open || (d.from && d.to && d.to > d.from), { message: 'close_before_open', path: ['to'] });
const WeekIn = z.object({ week: z.array(DayIn).length(7).refine((w) => w.some((d) => d.open), { message: 'never_open' }) });
const ClosureIn = z.object({ from: day, to: day, reason: z.string().trim().min(2).max(120) })
  .refine((v) => v.to >= v.from, { message: 'to_before_from', path: ['to'] });
const text = (n) => z.string().trim().max(n).nullish().transform((x) => x || null);
const AddonIn = z.object({
  active: z.boolean().default(true),
  nameTh: z.string().trim().min(2).max(100), nameEn: z.string().trim().min(2).max(100),
  price: z.number().int().min(0).max(10_000_000),            // satang
  chargePer: z.enum(['day', 'rental']),
  freeFromDays: z.number().int().min(1).max(60).nullish().transform((x) => x ?? null),
  noteTh: text(200), noteEn: text(200),
});
const code = z.string().regex(/^[a-z0-9-]{2,30}$/);

/** The shop's bookings still to pick up or return that this week and these closures would not allow */
async function conflicts(tx, shopId) {
  const h = (await hoursOf(tx, [shopId])).get(shopId);
  const rows = await tx`
    select b.ref_no, b.status, to_char(b.pick_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as pick_day, to_char(b.pick_at at time zone 'Asia/Bangkok', 'HH24:MI') as pick_time,
           to_char(b.return_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as return_day, to_char(b.return_at at time zone 'Asia/Bangkok', 'HH24:MI') as return_time,
           coalesce(g.rider_first_name || ' ' || g.rider_last_name, g.first_name || ' ' || g.last_name) as guest
    from booking.bookings b left join booking.booking_guests g on g.booking_id = b.id and g.archived_at is null
    where b.shop_id = ${shopId} and b.archived_at is null and b.return_at > now() and not b.unconfirmed and b.rental_id is null
      and b.status in ('awaiting_payment', 'confirmed', 'picked_up')
    order by b.pick_at limit 500`;
  /* and the ones being paid for right now (0088): no booking number, and the name of the chat */
  const held = await tx`select status, customer as guest, to_char(pick_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as pick_day, to_char(pick_at at time zone 'Asia/Bangkok', 'HH24:MI') as pick_time,
           to_char(return_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as return_day, to_char(return_at at time zone 'Asia/Bangkok', 'HH24:MI') as return_time
    from booking.shop_holds() where status = 'awaiting_payment'`;
  return [...rows, ...held.map((h) => ({ ...h, guest: hideContacts(h.guest, 'guest') }))].flatMap((b) => {
    const out = b.status === 'picked_up';   // a bike already out only has its return left
    const why = closedFor(h, { from: out ? b.returnDay : b.pickDay, to: b.returnDay, pick: out ? b.returnTime : b.pickTime, drop: b.returnTime });
    if (!why) return [];
    const at = out ? 'drop' : why.at;
    return [{ ref: b.refNo ?? null, guest: b.guest, at, day: why.day, time: at === 'pick' ? b.pickTime : b.returnTime, code: why.code }];
  });
}

export function hoursRoutes(r, { asShop, audit, manager }) {
  const addonsOf = (tx, sid) => tx`
    select code, name_th, name_en, price, charge_per, is_active as active, is_custom as custom, free_from_days, note_th, note_en
    from shop.addons where shop_id = ${sid} and archived_at is null order by is_custom, code = 'delivery', price, code`;
  const state = async (tx, sid) => {
    const h = (await hoursOf(tx, [sid])).get(sid);
    return { week: h.week, custom: h.custom, closures: h.closures, addons: await addonsOf(tx, sid), conflicts: await conflicts(tx, sid) };
  };

  r.get('/hours', (c) => asShop(c, async (tx) => c.json(await state(tx, c.get('shopId')))));

  r.put('/hours', async (c) => {
    const v = parse(WeekIn, await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId');
      const before = (await hoursOf(tx, [sid])).get(sid).week;
      for (const [i, d] of v.week.entries()) {
        const row = { is_open: d.open, open_time: d.open ? d.from : null, close_time: d.open ? d.to : null };
        const [had] = await tx`update shop.opening_hours set ${tx(row)} where shop_id = ${sid} and weekday = ${i + 1} and archived_at is null returning id`;
        if (!had) await tx`insert into shop.opening_hours ${tx({ shop_id: sid, weekday: i + 1, ...row })}`;
      }
      /* the one pair of times older pages, SEO and the setup page still show: the earliest opening and the latest closing */
      const open = v.week.filter((d) => d.open);
      await tx`update shop.shops set open_time = ${open.map((d) => d.from).sort()[0]}, close_time = ${open.map((d) => d.to).sort().at(-1)} where id = ${sid}`;
      await audit(tx, c, 'shop.hours', 'shop.shops', sid, { week: before }, { week: v.week });
      return c.json(await state(tx, sid));
    });
  });

  r.post('/closures', async (c) => {
    const v = parse(ClosureIn, await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId');
      const [{ today }] = await tx`select (now() at time zone 'Asia/Bangkok')::date::text as today`;
      if (v.to < today) fail(422, 'past_date');
      if ((Date.parse(v.to) - Date.parse(v.from)) / 864e5 > 60) fail(422, 'closure_too_long');
      /* one closure per day: a second over the same days would show twice and take away one of them half (QA L11) */
      const [over] = await tx`select starts_on::text as from, ends_on::text as to from shop.closures
                              where shop_id = ${sid} and archived_at is null and starts_on <= ${v.to}::date and ends_on >= ${v.from}::date limit 1`;
      if (over) fail(409, 'closure_overlap', { from: over.from, to: over.to });
      const [k] = await tx`insert into shop.closures ${tx({ shop_id: sid, starts_on: v.from, ends_on: v.to, reason: v.reason })} returning id`;
      await audit(tx, c, 'shop.closure_add', 'shop.closures', k.id, null, v);
      return c.json(await state(tx, sid));
    });
  });

  r.delete('/closures/:id', (c) => asShop(c, async (tx) => {
    await manager(tx);
    const sid = c.get('shopId'), id = parse(uuid, c.req.param('id'));
    const [k] = await tx`update shop.closures set archived_at = now() where id = ${id} and shop_id = ${sid} and archived_at is null
                         returning starts_on::text as from, ends_on::text as to, reason`;
    if (!k) fail(404, 'unknown_closure');
    await audit(tx, c, 'shop.closure_remove', 'shop.closures', id, k, null);
    return c.json(await state(tx, sid));
  }));

  const row = (v) => ({ name_th: v.nameTh, name_en: v.nameEn, price: v.price, charge_per: v.chargePer, is_active: v.active,
    free_from_days: v.freeFromDays, note_th: v.noteTh, note_en: v.noteEn });

  r.post('/addons', async (c) => {
    const v = parse(AddonIn, await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId');
      const [{ n }] = await tx`select count(*)::int as n from shop.addons where shop_id = ${sid} and is_custom and archived_at is null`;
      if (n >= 20) fail(422, 'too_many_addons');
      const k = `x-${randomBytes(4).toString('hex')}`;
      await tx`insert into shop.addons ${tx({ shop_id: sid, code: k, is_custom: true, ...row(v) })}`;
      await audit(tx, c, 'shop.addon_add', 'shop.addons', k, null, v);
      return c.json({ ...(await state(tx, sid)), code: k }, 201);
    });
  });

  r.put('/addons/:code', async (c) => {
    const k = parse(code, c.req.param('code')), v = parse(AddonIn, await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId');
      const [before] = await tx`select name_th, name_en, price, charge_per, is_active, free_from_days, note_th, note_en from shop.addons
                                where shop_id = ${sid} and code = ${k} and archived_at is null`;
      if (!before) fail(404, 'unknown_addon');
      await tx`update shop.addons set ${tx(row(v))} where shop_id = ${sid} and code = ${k} and archived_at is null`;
      await audit(tx, c, 'shop.addon', 'shop.addons', k, before, v);
      return c.json(await state(tx, sid));
    });
  });

  r.delete('/addons/:code', (c) => asShop(c, async (tx) => {
    await manager(tx);
    const sid = c.get('shopId'), k = parse(code, c.req.param('code'));
    const [a] = await tx`select is_custom, name_th from shop.addons where shop_id = ${sid} and code = ${k} and archived_at is null`;
    if (!a) fail(404, 'unknown_addon');
    if (!a.isCustom) fail(422, 'standard_addon');   // switch it off instead
    await tx`update shop.addons set archived_at = now(), is_active = false where shop_id = ${sid} and code = ${k}`;
    await audit(tx, c, 'shop.addon_remove', 'shop.addons', k, { nameTh: a.nameTh }, null);
    return c.json(await state(tx, sid));
  }));
}
