/* The days a bike can be booked on (shop.inventory_days) reach CALENDAR_DAYS ahead: the furthest pick-up allowed
   plus the longest rental (lib/http.js). A line got its days once when it was added, and nothing added more, so the
   calendar shrank by a day every day and after a year a shop sold nothing (FIX-02). This tops each line up to the
   horizon: only the days it misses, so a normal run adds one day per line. Lines kept in step by a PMS get
   their days from it (server/pms/engine.js), with the same horizon; while PMS links are closed
   (lib/switches.js) those lines are topped up here too. */
import { CALENDAR_DAYS } from './http.js';
import { pmsOpen } from './switches.js';

/** → how many days were added */
export async function topUpCalendar(tx) {
  /* every missing day from today to the horizon, for the lines that miss any: a line may have a day far ahead already
     (a price set for next year makes its row), so "after its last day" would leave the days in between out */
  const rows = await tx`
    insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total)
    select f.shop_id, f.id, d::date, f.units
      from shop.fleet_lines f
      cross join generate_series(current_date, current_date + ${CALENDAR_DAYS}::int, interval '1 day') d
     where f.archived_at is null and (f.source <> 'pms' or not ${pmsOpen()}::boolean)
       and (select count(*) from shop.inventory_days i where i.fleet_line_id = f.id and i.day between current_date and current_date + ${CALENDAR_DAYS}::int) < ${CALENDAR_DAYS}::int + 1
    on conflict (fleet_line_id, day) do nothing
    returning 1`;
  return rows.length;
}
