/* Extending a rental (KickRent spec 3.1, 0099), what the pages and the server both say of it. Days are counted in blocks of
   24 hours from the return time as it is now, and a part of a day counts as a whole one. The database counts them the same
   way (booking.extension_plan) and is the one that decides. */
const DAY = 864e5;
export const extendDays = (from, to) => Math.ceil((new Date(to) - new Date(from)) / DAY);

/** a booking's extensions (rows of booking.extensions, oldest first) with what it was booked for → what every page reads:
    { freeDays, usedDays, freeLeft, amount, returnWas, waiting, last, accepted }
      usedDays, amount  of the ones the shop said yes to: beside the booking's own days and total, never in them
      returnWas         the return time it was booked with, once it has moved · last: how the latest request ended, when not with a yes */
export function extensionOf(rows, freeDays) {
  const accepted = rows.filter((x) => x.status === 'accepted'), newest = rows.at(-1), sum = (k) => accepted.reduce((n, x) => n + Number(x[k]), 0), usedDays = sum('days');
  return { freeDays, usedDays, freeLeft: Math.max(0, freeDays - usedDays), amount: sum('totalAmount'), returnWas: accepted[0]?.fromAt ?? null,
    waiting: rows.find((x) => x.status === 'waiting') ?? null, last: newest && !['waiting', 'accepted'].includes(newest.status) ? newest : null, accepted };
}
