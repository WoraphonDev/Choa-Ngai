/* The columns of a booking (routes/customer.js bookingDetail) that are the platform's own: staff and account ids of who wrote the
   row, the PIN guard's counters, the team's remark, the language and the reminders' bookkeeping. Neither the traveller's answers
   nor the shop's carry them: one list, so a column added here leaves both (QA L24; forTraveller, lib/contact.js forShop) */
export const INTERNAL = ['readAt', 'createdBy', 'updatedBy', 'pinFailedCount', 'pinLastFailedAt', 'remark', 'customerLanguage', 'remindedPickupAt', 'remindedReturnAt', 'reviewAskedAt'];
/** and what a traveller is not told besides: what the shop pays the platform, and what only the shop's pages use */
export const NOT_FOR_TRAVELLER = ['unconfirmed', 'customerPaid', 'commissionRate', 'commissionAmount'];
export const without = (row, keys) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));

/** what the first shop reads of a booking its traveller moved to another shop (0093): not which shop, nor the new booking's number.
    The stored reason names both, for the traveller and the team */
export const MOVED_AWAY = { th: 'ลูกค้าย้ายไปร้านอื่น', en: 'The customer moved to another shop' };
