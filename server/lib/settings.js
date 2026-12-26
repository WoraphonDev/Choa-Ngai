/* The platform's settings (sys.settings, db/migrations/0016_settings.sql): commission, insurance prices, how long a
   rental can be reviewed... The back office changes them; every server reads them through a cache of one minute, so a
   change reaches the customer and shop API (another process) within a minute without a restart. A key the table lacks
   takes its default from src/config.js. */
import { SETTINGS } from '../../src/config.js';

const TTL = 60_000;
let cache = null, at = 0;

/** { key: value } of every setting. `db` may be a transaction: a failed read fails it, as any other query would. */
export async function settingsOf(db) {
  if (cache && Date.now() - at < TTL) return cache;
  const rows = await db`select key, case when next_at <= clock_timestamp() then next_value else value end as value from sys.settings where archived_at is null`;   // a raised money setting counts from its time on (0123)
  cache = { ...SETTINGS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  at = Date.now();
  return cache;
}

/** after the back office changed a value (the same process only, as in the tests): read the table again next time */
export const forgetSettings = () => { cache = null; };

/** a setting where the code cannot wait for the database (a plain function deep in a response): the copy the last
    settingsOf read, or src/config.js's default before any read. A route that needs it fresh calls settingsOf first. */
export const settingNow = (key) => (cache || SETTINGS)[key];
