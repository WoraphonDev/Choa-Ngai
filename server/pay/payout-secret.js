/* The account a traveller gives for a refund that the team transfers (0148): its number, SWIFT code and the holder's address, kept encrypted in
   pay.payout_accounts.sealed as a shop's PMS key is (pms/secrets.js), with a key of its own: PAYOUT_SECRET_KEY (32 bytes, base64), set for the API,
   which seals, and for the back office, which opens. The database alone tells no more than the last 4. Never logged, never in the history.
   Not set in production: the site runs, and says that no account can be taken yet. Where the fee is taken at Beam it does not start without. Changing it means
   that the accounts given before cannot be opened, and their owners give them again. */
import { siteKind } from '../lib/site-kind.js';
import { open, seal, secretKey } from '../pms/secrets.js';

const KEY = 'PAYOUT_SECRET_KEY';
/** the key, or null when there is none to use */
export const payoutKey = (env = process.env) => (env.NODE_ENV === 'production' && !env[KEY] ? null : secretKey(env, KEY, 9));
/** at start, both servers: a real or a trial site that takes fees at Beam must have it. Beam takes no refund of a payment older than 60 days: the team transfers those */
export function checkPayoutKey(env = process.env) {
  if (payoutKeyMissing(env)) throw new Error(`${KEY} must be set where FEE_PAYMENTS=beam: without it a payment older than 60 days could not be given back, so the server does not start (deploy/README.md)`);
}
export const payoutKeyMissing = (env) => String(env.FEE_PAYMENTS || '').trim() === 'beam' && siteKind(env) !== 'dev' && !String(env[KEY] || '').trim();
/** { number, swift, address } → what is kept */
export const sealAccount = (x, key) => seal(JSON.stringify({ number: x.number, swift: x.swift ?? null, address: x.address ?? null }), key);
export const openAccount = (sealed, key) => JSON.parse(open(sealed, key));
