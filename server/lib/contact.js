/* Who may reach whom, by where a booking stands (KickRent spec 3.5): never on the page alone, the answers leave it out.
     the traveller reads the shop's phone, LINE, email and social pages, and the shop the traveller's email and phone, once
     the booking is confirmed: while it waits for its payment, ran out of time, was cancelled or not picked up, neither does.
     after the return the traveller still sees the shop's (a deposit, something left behind), and the shop the traveller's
     for CONTACT_DAYS from when the bike really came back (bug รล-02), or from the trip's day (PDPA: keep only what is
     needed): then the name stays and email and phone come back null with contactHidden. A bike not back yet is not over,
     however late. Booking emails already sent stay as they were.
   How many days: หลังบ้าน › ค่าตั้งค่ากลาง › การจอง (sys.settings booking.contact_days, 0061); the shop's routes read
   the settings when they start (server/routes/partner.js asShop), so the value here is the current one. */
import { INTERNAL, MOVED_AWAY, without } from './booking-fields.js';
import { settingNow } from './settings.js';
import { hideContacts, publicText } from './shop-text.js';

const SHOWN = new Set(['confirmed', 'picked_up', 'returned', 'attended']);   // attended: a trip
/** may the two of this booking (or trip booking) reach each other */
export const contactShown = (b) => !b.unconfirmed && SHOWN.has(b.status);

export const contactDays = () => settingNow('booking.contact_days');
export const contactOpen = (endAt, now = Date.now()) => !endAt || new Date(endAt).getTime() > now - contactDays() * 864e5;

const RAW = ['shopEmail', 'shopLine', 'shopFacebook', 'shopInstagram', 'shopTiktok'];
/** the shop's columns of a booking (bookingDetail, a trip's row) → { email, line, facebook, instagram, tiktok }, null before it may be shown */
export const shopContactOf = (b) => (contactShown(b) ? { email: b.shopEmail || null, line: b.shopLine || null, facebook: b.shopFacebook || null, instagram: b.shopInstagram || null, tiktok: b.shopTiktok || null } : null);
/** a booking as its traveller may read it: with the shop's contacts, or with none anywhere, what the shop typed included */
export const withShopContact = (b) => {
  const rest = Object.fromEntries(Object.entries(b).filter(([k]) => !RAW.includes(k)));
  if (contactShown(b)) return { ...rest, shopContact: shopContactOf(b) };
  const names = (list) => list?.map((x) => ({ ...x, name: hideContacts(x.name) }));   // an add-on's name, the shop's own
  return { ...publicText(rest), ...(rest.addons && { addons: names(publicText(rest.addons)) }), shopPhone: null, shopContact: null };
};

/** the guest as the shop may see it, given when the booking ends · why: 'over', or 'status' (cancelled, not picked up) */
const hidden = (guest, why) => ({ ...guest, email: null, phone: null, contactHidden: true, contactWhy: why });
export const guestForShop = (guest, endAt, now) => (!guest || contactOpen(endAt, now) ? guest : hidden(guest, 'over'));
/** a booking as the shop may read it: without the platform's own columns. What the traveller typed for it (a request, where to bring
    the bike) loses its numbers with the rest. Days past the free ones (0100) are one rental with their first booking: the contacts are
    there as long as that one has them. Moved to another shop: that it was, never where to */
export const forShop = (row) => {
  if (!row) return row;
  const { movedToBookingId, rentalId, ...rest } = without(row, INTERNAL), b = movedToBookingId ? { ...rest, moved: true, cancelReason: MOVED_AWAY.th } : rest;
  const whole = rentalId && b.partOf ? { ...b.partOf, unconfirmed: b.unconfirmed } : b;
  const guest = !b.guest ? b.guest : !contactShown(whole) ? hidden(b.guest, 'status') : whole.status === 'returned' ? guestForShop(b.guest, whole.returnedAt || whole.returnAt) : b.guest;
  if (!guest?.contactHidden) return b;
  const typed = Object.fromEntries(['specialRequest', 'arrivalNote', 'deliveryAddress', 'cancelReason'].filter((k) => b[k]).map((k) => [k, hideContacts(b[k], 'guest')]));
  return { ...b, ...typed, guest };
};
