/* The days a bike can be booked on (shop.inventory_days) reach CALENDAR_DAYS ahead: the furthest pick-up allowed
   plus the longest rental (lib/http.js). A line got its days once when it was added, and nothing added more, so the
   calendar shrank by a day every day and after a year a shop sold nothing (FIX-02). This tops each line up to the
   horizon: only the days past its last one, so a normal run adds one day per line. Lines kept in step by a PMS get
   their days from it (server/pms/engine.js), with the same horizon. */
import { CALENDAR_DAYS } from './http.js';

/** → how many days were added */
export async function topUpCalendar(tx) {
  const rows = await tx`
    insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total)
    select f.shop_id, f.id, d::date, f.units
      from shop.fleet_lines f
      cross join lateral (select max(i.day) as last from shop.inventory_days i where i.fleet_line_id = f.id) l
      cross join lateral generate_series(greatest(current_date, coalesce(l.last + 1, current_date)), current_date + ${CALENDAR_DAYS}::int, interval '1 day') d
     where f.archived_at is null and f.source <> 'pms'
    on conflict (fleet_line_id, day) do nothing
    returning 1`;
  return rows.length;
}
