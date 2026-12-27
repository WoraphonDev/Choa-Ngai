/** what new dates would do (GET /bookings/:ref/change-dates, in satang), as the box that changes them shows it: in baht. now: what the booking costs in all at this moment, by the server */
export const datesPreview = (r, lang) => {
  return { short: r.short[0] || null, total: r.totalAmount / 100, now: r.now == null ? null : r.now / 100, payTotal: (r.payTotal ?? r.totalAmount) / 100, same: r.same, minDays: r.minDays, closed: r.closed, due: r.due / 100, paid: r.feePaid / 100, lower: r.feeLower, freeEnds: r.freeEnds,
    backByHand: (r.refundByHand || 0) / 100,   // the part of it that the team transfers (0148)
    back: (r.refund || 0) / 100, newFee: r.bookingFee ? r.bookingFee.amount / 100 : 0,   // the difference that goes back to the card, and the fee it leaves (0143)
    keep: (r.keep || 0) / 100, trips: (r.trips || []).map((x) => ({ title: (lang === 'en' && x.titleEn) || x.titleTh, day: x.day })),   // the difference they would leave, 0: no such choice · trips booked with the bikes: they do not move
    again: r.again ? { fee: r.again.bookingFee.amount / 100, payTotal: r.again.payTotal / 100, laterAddons: !!r.again.laterAddons } : null,   // cancelled and booked anew, at what that costs now
    terms: { totalAmount: r.totalAmount, due: r.due, freeEnds: r.freeEnds, refund: r.refund || 0, keep: r.keep || 0 } };
};
