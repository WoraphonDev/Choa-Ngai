/* Codex: Bangkok calendar weeks run Monday through Sunday. */
import { z } from 'zod';
import { fail } from './errors.js';
import { parse } from './http.js';

export function bangkokWeek(now = new Date()) {
  const clock = new Date(now.getTime() + 7 * 3600000);
  clock.setUTCDate(clock.getUTCDate() - ((clock.getUTCDay() + 6) % 7));
  return clock.toISOString().slice(0, 10);
}

const query = z.object({
  week: z.iso.date().refine((date) => date >= '2000-01-01' && date <= '2099-12-31').optional(),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
});

export async function weeklyBookingTransfers(tx, input) {
  const { week = bangkokWeek(), offset } = parse(query, input);
  const monday = new Date(week + 'T00:00:00Z');
  if (monday.getUTCDay() !== 1) fail(422, 'week_must_start_monday');
  const last = new Date(monday.getTime() + 6 * 86400000).toISOString().slice(0, 10);
  const [totals, rows] = await Promise.all([
    tx`select shop_id, shop_name, count(*)::int as bookings, sum(gross)::bigint as gross,
      sum(commission)::bigint as commission, sum(net)::bigint as net,
      sum(transferred)::bigint as transferred, sum(reversed)::bigint as reversed
      from pay.weekly_booking_transfers(${week}::date) group by shop_id, shop_name order by shop_name, shop_id`,
    tx`select shop_name, booking_ref, return_day::text, gross, commission, net, transferred, reversed, state
      from pay.weekly_booking_transfers(${week}::date) order by return_day, booking_ref limit 51 offset ${offset}`,
  ]);
  return { week, through: last, totals, rows: rows.slice(0, 50), hasMore: rows.length > 50 };
}
