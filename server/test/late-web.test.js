/* A booking made on the site whose bike is late (KickRent spec 3.16, 0161): the shop has not recorded the return, so the bike is not back. It holds today and
   tomorrow, by the same count as a rental at the counter (shop.late_units), until the return is recorded; the days after stay on sale.
   Against a real database, each shop of its own; skipped without one. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SKIP, day, world } from './hold-world.js';
import { rides } from './riding.js';

let w, R, next;
before(async () => { if (SKIP) return; w = await world(); R = rides(w); next = await w.newUser('next'); });
after(() => w?.close());
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const free = async (s, days) => (await w.owner`select shop.units_free(i) as n from shop.inventory_days i where fleet_line_id = ${s.line} and day = any(${days.map(day)}::date[]) order by day`).map((x) => x.n);
const book = (s, from, to) => w.book(s, next, { from: day(from), to: day(to), pick: '23:50', drop: '23:50' });

T('its return time gone by and no return recorded: nobody else can book the bike for tomorrow', async () => {
  const b = await R.riding({ back: -1 });
  assert.equal((await R.row(b)).status, 'picked_up');
  assert.deepEqual(await free(b.shop, [0, 1, 2]), [0, 0, 1]);
  const r = await book(b.shop, 1, 2); assert.deepEqual([r.status, r.json.error], [409, 'sold_out'], r.text);
});
