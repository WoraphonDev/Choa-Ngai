/* Extending a rental with free days (KickRent spec 3.1; 0099_extensions.sql). A traveller who has the bikes asks for a later
   return; the shop says yes and the return time moves at once, with nothing to pay on the site.
     free days   the days it was booked for × the cap kept with the booking, over all its extensions
     the money   the booked price per day × bikes × added days, and its add-ons by the day: paid at the shop, kept in
                 booking.extensions. The booking's own days, amounts, commission and booking fee never move
     the bikes   not held while the shop is asked; all of them for every day, or none, when it says yes
     no answer   the request is over at the return time it was made with (booking.expire_due, before every request)
   Everything is decided in the database, with the booking's row locked first. Routes: routes/extensions.js */
import { closedAt, hoursOf } from './hours.js';
import { settingNow } from './cancel.js';

export const extendOpen = (tx) => settingNow(tx, 'booking.extend_open', true);
/** what extending to `at` ('YYYY-MM-DD HH:MM:00+07', or null: just how far it could go) would be → booking.extension_plan */
export const planOf = async (tx, bookingId, at = null) => (await tx`select booking.extension_plan(${bookingId}, ${at}::timestamptz) as plan`)[0].plan;
/** what stops a rental's added days besides the bikes (0110) → { part: why no days past the free ones may be booked, last: the
    latest day the bikes may come back to a shop closing for good }, each null when nothing does */
export const stopOf = async (tx, bookingId) => { const [x] = await tx`select part, last_day::text as last from booking.extend_stop(${bookingId})`; return { part: x?.part ?? null, last: x?.last ?? null }; };
/** why the shop cannot take the bikes back then (lib/hours.js closedAt), or null */
export const shopClosed = async (tx, shopId, at) => {
  const [{ d, t }] = await tx`select to_char(${at}::timestamptz at time zone 'Asia/Bangkok', 'YYYY-MM-DD') as d, to_char(${at}::timestamptz at time zone 'Asia/Bangkok', 'HH24:MI') as t`;
  return closedAt((await hoursOf(tx, [shopId])).get(shopId), d, t);
};
