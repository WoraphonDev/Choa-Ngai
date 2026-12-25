/* A booking waits for its booking fee before it is confirmed (0088). A test that is about something later than that makes its
   bookings through this: the same call, and a new bike booking is paid at once the way a test machine pretends to
   (POST /api/bookings/:ref/simulate-payment, FEE_PAYMENTS=simulate in scripts/db/test-api.sh). The answer is the one a
   booking gave before: 201 with the confirmed booking and its PIN, and a package's trip with its own. */
export const paying = (call) => async (...args) => {
  const r = await call(...args);
  const at = args.findIndex((x) => typeof x === 'string' && x.replace(/^\/api/, '') === '/bookings');
  if (at < 0 || r.status !== 201 || r.json?.booking?.status !== 'awaiting_payment' || r.json.booking.paymentMode === 'pay_now') return r;
  const next = [...args];
  next[at] = `${args[at]}/${r.json.booking.refNo}/simulate-payment`;
  const init = next.findIndex((x, i) => i !== at && x && typeof x === 'object' && x.method === 'POST');
  next[init] = { ...next[init], body: {} };
  const paid = await call(...next);
  if (paid.status !== 200) throw new Error(`simulate-payment: ${paid.status} ${JSON.stringify(paid.json)}`);
  const { booking, emailedTo, note } = paid.json, json = { ...r.json, booking, emailedTo, note, ...(paid.json.tourBookings[0] ? { tourBooking: paid.json.tourBookings[0] } : {}) };
  return { ...r, json, ...(r.text !== undefined ? { text: JSON.stringify(json) } : {}) };
};
