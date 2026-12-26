/* The names of a shop's cancellation terms (shop.shops.cancel_policy, 0022) and how many hours before the pick-up each is free until.
   One table for the shop's page, its route, and a new shop's own terms. Any other number of hours is 'custom'. */
export const CANCEL_HOURS = { free: 0, flex24: 24, mod48: 48, strict7: 168 };
export const policyOfHours = (hours) => Object.keys(CANCEL_HOURS).find((k) => CANCEL_HOURS[k] === hours) ?? 'custom';
