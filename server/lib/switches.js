/* Four things built but closed for the launch (KickRent spec 3.9, 3.11 and 3.14 no. 17). Each has a switch of its own in the server's
   environment, off unless set, and not a setting of the back office: opening either needs work first (docs in the spec),
   so nobody turns it on by mistake. scripts/check-production-config.mjs refuses all four in production.
     SELL_PLANS   the plans sold besides flex, e.g. "full" or "full,nonref". Taking money online (PAYMENTS, BOOKING_ONLINE,
                  a payment provider) never opens one: nonref would come back by itself otherwise
     PMS_LINKS    "on": shops may link their own system (PMS), and bookings go to it
     SHOP_PAYOUTS "on": the pages about money we would send to shops (the account it goes to, the weekly payout report).
                  Travellers pay the rent at the shop, so there is none. The routes and what shops gave us stay.
                  The back office's server reads it too: set it for both
     INVOICE_CHECKOUT "on": shops may pay an invoice online. Until Beam is in, they pay by bank transfer (3.14 no. 18): no
                  button, and the server takes no request to start one
   Read each time, so a test can open one for itself. */
const EXTRA = ['full', 'nonref'];

/** the plans a traveller may be sold: flex always */
export const plansOpen = (env = process.env) => {
  const extra = String(env.SELL_PLANS || '').split(',').map((x) => x.trim());
  return ['flex', ...EXTRA.filter((code) => extra.includes(code))];
};
export const plansClosed = (env = process.env) => EXTRA.filter((code) => !plansOpen(env).includes(code));

/** may shops link a PMS, and does anything go to one or come from one */
export const pmsOpen = (env = process.env) => env.PMS_LINKS === 'on';

/** do the pages show the money we would send to shops */
export const payoutsOpen = (env = process.env) => env.SHOP_PAYOUTS === 'on';

/** may a shop pay its invoice online */
export const invoiceCheckoutOpen = (env = process.env) => env.INVOICE_CHECKOUT === 'on';
