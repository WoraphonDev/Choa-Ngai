/* เวลาเปิดปิดรายวันและวันหยุดพิเศษของร้าน (0056): shop.opening_hours, shop.closures.
   A shop with no opening_hours rows is open every day at shops.open_time–close_time, as it was set when it joined.
   A traveller cannot pick up or return a bike on a day the shop is closed, or outside that day's hours; the days in
   between may be closed (the bike stays with them). */

/** ISO weekday of a YYYY-MM-DD day: 1 Monday … 7 Sunday */
export const weekdayOf = (d) => { const n = new Date(`${d}T00:00:00Z`).getUTCDay(); return n === 0 ? 7 : n; };
const hm = (t) => (t ? String(t).slice(0, 5) : null);

/** The week, the upcoming closures, of these shops: Map shopId → { week: [7 × { weekday, open, from, to }], closures: [{ id, from, to, reason }] } */
export async function hoursOf(tx, shopIds) {
  if (!shopIds.length) return new Map();
  const [shops, rows, closures] = await Promise.all([
    tx`select id, to_char(open_time, 'HH24:MI') as open_time, to_char(close_time, 'HH24:MI') as close_time from shop.shops where id = any(${shopIds}::uuid[])`,
    tx`select shop_id, weekday, is_open, to_char(open_time, 'HH24:MI') as open_time, to_char(close_time, 'HH24:MI') as close_time
       from shop.opening_hours where shop_id = any(${shopIds}::uuid[]) and archived_at is null`,
    tx`select id, shop_id, starts_on::text as starts_on, ends_on::text as ends_on, reason from shop.closures
       where shop_id = any(${shopIds}::uuid[]) and archived_at is null and ends_on >= (now() at time zone 'Asia/Bangkok')::date
       order by starts_on`,
  ]);
  return new Map(shops.map((s) => {
    const own = rows.filter((r) => r.shopId === s.id);
    const week = [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
      const r = own.find((x) => x.weekday === weekday);
      if (!own.length) return { weekday, open: true, from: hm(s.openTime), to: hm(s.closeTime) };
      return r?.isOpen ? { weekday, open: true, from: r.openTime, to: r.closeTime } : { weekday, open: false, from: null, to: null };
    });
    return [s.id, { week, custom: own.length > 0, closures: closures.filter((c) => c.shopId === s.id).map((c) => ({ id: c.id, from: c.startsOn, to: c.endsOn, reason: c.reason })) }];
  }));
}

/** Why a shop cannot hand over or take back a bike on day d at time t: null when it can.
    → { code: 'shop_closed', day, reason } (a closure or a weekday it never opens) | { code: 'outside_hours', day, open, close } */
export function closedAt(h, d, t) {
  const c = h.closures.find((x) => d >= x.from && d <= x.to);
  if (c) return { code: 'shop_closed', day: d, reason: c.reason };
  const w = h.week[weekdayOf(d) - 1];
  if (!w.open) return { code: 'shop_closed', day: d, reason: null };
  if (t && (t < w.from || t > w.to)) return { code: 'outside_hours', day: d, open: w.from, close: w.to };
  return null;
}

/** The pick-up or the return that the shop cannot do, for a search or a booking: null when both are fine */
export function closedFor(h, { from, to, pick, drop }) {
  if (!h) return null;
  const a = closedAt(h, from, pick);
  if (a) return { ...a, at: 'pick' };
  const b = closedAt(h, to, drop);
  return b ? { ...b, at: 'drop' } : null;
}

/** For a booking: fail with the reason (422 shop_closed | outside_hours) */
export async function checkOpen(tx, shopId, p, fail) {
  const why = closedFor((await hoursOf(tx, [shopId])).get(shopId), p);
  if (why) fail(422, why.code, why);
}
