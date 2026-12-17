/* ร้านของคุณ › รุ่นรถและราคา › ราคาตามวัน (S6): every model × a run of days in one grid, and one change for many cells.
   The days live in shop.inventory_days (0000): price_per_day (null = the model's usual price), stop_sell, min_rental_days.
   Search and booking already read them (lib/offers.js); this is the page that sets them.

     GET  /rates?from&to   → { from, to, days, lines: [{ model, name, units, basePrice, onSale, cells: [{ day, price, stopSell, minDays, left }] }] }
                             days: [{ day, closed: null | { reason } }]: the shop's own closed days (0056), shown, not changed here
     POST /rates           { from, to, models, price?: { mode: 'base' | 'set' | 'pct', value }, stopSell?, minRentalDays? } → { updated }
                             owner or manager · days without a row get one first (as PUT /inventory) · new bookings only */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, day, parse } from '../lib/http.js';
import { diffDays } from '../lib/pricing.js';
import { closedAt, hoursOf } from '../lib/hours.js';

const MAX_SHOWN = 62, MAX_SET = 366;
const daysBetween = (from, to) => Array.from({ length: diffDays(from, to) + 1 }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10));
/** a price moved by pct percent, to the nearest ten baht (prices are in satang), never under ten baht */
export const movedPrice = (base, pct) => Math.max(1000, Math.round((Number(base) * (100 + pct)) / 100 / 1000) * 1000);

const Range = z.object({ from: day, to: day });
const Price = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('base') }),
  z.object({ mode: z.literal('set'), value: z.number().int().min(1000).max(10_000_000) }),
  z.object({ mode: z.literal('pct'), value: z.number().int().min(-90).max(300).refine((v) => v !== 0, 'zero') }),
]);
const priceOf = (p, l) => (p.mode === 'base' ? null : p.mode === 'set' ? p.value : movedPrice(l.base, p.value));
const RatesIn = Range.extend({ models: z.array(z.string().max(30)).min(1).max(30), price: Price.optional(), stopSell: z.boolean().optional(),
  minRentalDays: z.number().int().min(1).max(60).nullable().optional() });

export function ratesRoutes(r, { asShop, audit, manager }) {
  r.get('/rates', (c) => asShop(c, async (tx) => {
    const q = parse(Range, c.req.query());
    if (diffDays(q.from, q.to) < 0 || diffDays(q.from, q.to) >= MAX_SHOWN) fail(422, 'bad_range');
    const sid = c.get('shopId');
    const [lines, rows, hours] = await Promise.all([
      tx`select f.id, m.code as model, m.name, f.units, f.base_price_per_day as base_price, f.is_on_sale as on_sale
         from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
         where f.shop_id = ${sid} and f.archived_at is null order by f.base_price_per_day, m.name`,
      tx`select fleet_line_id, day::text as day, price_per_day, stop_sell, min_rental_days, (units_total - units_sold - units_blocked)::int as left
         from shop.inventory_days where shop_id = ${sid} and day between ${q.from}::date and ${q.to}::date and archived_at is null`,
      hoursOf(tx, [sid]),
    ]);
    const h = hours.get(sid), days = daysBetween(q.from, q.to);
    const at = new Map(rows.map((x) => [`${x.fleetLineId}|${x.day}`, x]));
    return c.json({
      from: q.from, to: q.to,
      days: days.map((d) => { const shut = closedAt(h, d); return { day: d, closed: shut?.code === 'shop_closed' ? { reason: shut.reason } : null }; }),
      lines: lines.map((l) => ({ model: l.model, name: l.name, units: l.units, basePrice: Number(l.basePrice), onSale: l.onSale,
        cells: days.map((d) => { const x = at.get(`${l.id}|${d}`);
          return { day: d, price: x?.pricePerDay == null ? null : Number(x.pricePerDay), stopSell: !!x?.stopSell, minDays: x?.minRentalDays ?? null, left: x ? Math.max(0, x.left) : l.units }; }) })),
    });
  }));

  r.post('/rates', async (c) => {
    const input = parse(RatesIn, await body(c));
    if (diffDays(input.from, input.to) < 0 || diffDays(input.from, input.to) >= MAX_SET) fail(422, 'bad_range');
    if (input.price === undefined && input.stopSell === undefined && input.minRentalDays === undefined) fail(422, 'nothing_to_change');
    return asShop(c, async (tx) => {
      await manager(tx);   // prices, stop-sell and minimum days: owner or manager
      const sid = c.get('shopId');
      const [{ today }] = await tx`select current_date::text as today`;
      if (input.to < today) fail(422, 'past_date');
      const from = input.from < today ? today : input.from;   // days gone by stay as they were
      const lines = await tx`select f.id, m.code as model, f.units, f.base_price_per_day as base from shop.fleet_lines f join catalog.bike_models m on m.id = f.bike_model_id
                             where f.shop_id = ${sid} and m.code = any(${input.models}) and f.archived_at is null`;
      const missing = input.models.filter((m) => !lines.some((l) => l.model === m));
      if (missing.length) fail(404, 'unknown_model', { models: missing });
      let updated = 0;
      for (const l of lines) {
        await tx`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total)
                 select ${sid}, ${l.id}, d::date, ${l.units} from generate_series(${from}::date, ${input.to}::date, interval '1 day') d
                 on conflict (fleet_line_id, day) do nothing`;
        const set = [];
        if (input.price) set.push(tx`price_per_day = ${priceOf(input.price, l)}`);
        if (input.stopSell !== undefined) set.push(tx`stop_sell = ${input.stopSell}`);
        if (input.minRentalDays !== undefined) set.push(tx`min_rental_days = ${input.minRentalDays}`);
        const rows = await tx`update shop.inventory_days set ${set.reduce((a, b) => tx`${a}, ${b}`)}
                              where fleet_line_id = ${l.id} and day between ${from}::date and ${input.to}::date and archived_at is null returning day`;
        updated += rows.length;
      }
      await audit(tx, c, 'inventory.bulk', 'shop.inventory_days', sid, null,
        { from, to: input.to, models: input.models, price: input.price ?? null, stopSell: input.stopSell ?? null, minRentalDays: input.minRentalDays });
      return c.json({ updated });
    });
  });
}
