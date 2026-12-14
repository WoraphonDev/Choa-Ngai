/* A traveller's email and phone are the shop's to use while the booking is going on: to call about the pick-up, a
   late return, a lost key. Once it is over, the shop has no more need of them (PDPA: keep only what is needed), so
   CONTACT_DAYS after the bike is due back (the trip's day, for a tour) the shop's pages get the name without the
   contact: email and phone come back null with contactHidden. Booking emails already sent stay as they were. */
export const CONTACT_DAYS = 7;

export const contactOpen = (endAt, now = Date.now()) => !endAt || new Date(endAt).getTime() > now - CONTACT_DAYS * 864e5;

/** the guest as the shop may see it, given when the booking ends */
export const guestForShop = (guest, endAt, now) => (!guest || contactOpen(endAt, now) ? guest : { ...guest, email: null, phone: null, contactHidden: true });
