/* May the pages show the money we would send to shops: the account it goes to, the weekly payout report. Closed unless the
   server says so (SHOP_PAYOUTS, server/lib/switches.js): travellers pay the rent at the shop (KickRent 3.14 no. 17). */
import { config } from './remote.js';
export const payoutsOpen = () => !!config.payouts;
