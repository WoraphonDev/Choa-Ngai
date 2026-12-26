/* A booking waits for its booking fee before it is confirmed (0088). A test that is about something later than that makes its
   bookings through this: the same call, and a new bike booking is paid at once the way a test machine pretends to
   (POST /api/bookings/:ref/simulate-payment, FEE_PAYMENTS=simulate in scripts/db/test-api.sh). The answer is the one a
   booking gave before: 201 with the confirmed booking and its PIN, and a package's trip with its own. */
export const paying = (call) => async (...args) => {
  const r = await call(...args), changed = await newDates(call, args, r);
  if (changed) return changed;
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

/* New dates are agreed to with what they cost, and wait for the rest of the booking fee when there is some (0095). A test about
   something later says yes to whatever they are, and pays: the answer is the 200 with the changed booking it always was */
async function newDates(call, args, r) {
  const at = args.findIndex((x) => typeof x === 'string' && /^(\/api)?\/bookings\/[^/]+\/change-dates$/.test(x)), init = args.findIndex((x, i) => i !== at && x && typeof x === 'object' && x.method === 'POST');
  if (at < 0 || init < 0 || args[init].body?.expected || r.json?.error !== 'change_terms') return null;
  const send = (path, body) => { const next = [...args]; next[at] = path; next[init] = { ...next[init], body }; return call(...next); };
  const { totalAmount, due, freeEnds } = r.json, yes = await send(args[at], { ...args[init].body, expected: { totalAmount, due, freeEnds } });
  return yes.status === 202 ? send(`${args[at]}/simulate-payment`, { id: yes.json.booking.dateChange.id }) : yes;
}
