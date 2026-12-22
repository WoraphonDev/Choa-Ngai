/* A token for each sponsored place the search shows (QA audit M1). A click is paid for only with one of these: given
   by this server for that shop, at least a second before the click (a person sees the card first) and at most two
   hours before. Without it anyone could send clicks with made-up tab ids and spend a rival shop's daily budget.
   The token is the time it was given and an HMAC of shop + time; nothing is stored. */
import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_AGE = 2 * 3600;
const keyOf = (secret) => createHmac('sha256', secret || 'chounngang-dev-ad-token').update('ad-view-token').digest();
const sig = (secret, slug, t) => createHmac('sha256', keyOf(secret)).update(`${slug}.${t}`).digest('base64url').slice(0, 32);

/** a token for a sponsored place of shop `slug`, given now */
export const adToken = (secret, slug, now = Date.now()) => { const t = Math.floor(now / 1000); return `${t}.${sig(secret, slug, t)}`; };

/** how many seconds ago this server gave the token for this shop, or null when it did not (or it is too old) */
export function adTokenAge(secret, slug, token, now = Date.now()) {
  const m = /^(\d{9,11})\.([A-Za-z0-9_-]{32})$/.exec(String(token || ''));
  if (!m) return null;
  const want = Buffer.from(sig(secret, slug, Number(m[1]))), got = Buffer.from(m[2]);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const age = now / 1000 - Number(m[1]);
  return age >= -5 && age <= MAX_AGE ? age : null;
}
