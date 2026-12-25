/* How far ahead a bike can be picked up, and the longest rental: one place for the calendars (src/rental-calendar.js) and
   the server that refuses the rest (server/lib/http.js checkPeriod). */
export const BOOK_AHEAD_DAYS = 365, MAX_RENTAL_DAYS = 90;

const plus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const lastPickUp = (today) => plus(today, BOOK_AHEAD_DAYS);
export const lastReturn = (today) => plus(today, BOOK_AHEAD_DAYS + MAX_RENTAL_DAYS);
/** may this day be pressed: a pick-up up to the last day · once one is chosen (from), its return up to the longest rental later */
export const inReach = (day, today, from = null) => day <= lastPickUp(today) || (!!from && day <= plus(from, MAX_RENTAL_DAYS));
