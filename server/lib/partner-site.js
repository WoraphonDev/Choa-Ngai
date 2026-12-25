/* The shop site on its own address (PARTNER_URL, e.g. https://partner.example.com), signed in to apart from the customer
   site: a hole in the customer site must not reach a shop's account.
   - which site a request came to is read from its Host, which Caddy passes on as the browser sent it (deploy/Caddyfile)
   - each site has a Better Auth of its own (better-auth.js forShops), and a session carries where it was made
     (auth.session."signInApp" = 'partner', 0083). auth.js session() takes it on that site only, cookie or Bearer token
   - the shop's API answers on the shop site only, and there a session opens nothing of the customer's (mountSites)
   Without PARTNER_URL (a developer's machine) the shop site is /partner/ on the main address, with one sign-in for both. */
import { originOf } from './guard.js';

/** PARTNER_URL → { origin, host }, or null when it is not set. Stops the server when production has none, or when the
    address would share its cookies with another of our sites: cookies go by host name, whatever the port */
export function partnerSiteFrom(env = process.env) {
  const raw = env.PARTNER_URL?.trim();
  if (!raw) {
    if (env.NODE_ENV === 'production') throw new Error('PARTNER_URL must be set in production: the shop site has its own address and its own sign-in (deploy/README.md). Set PARTNER_HOST and PARTNER_URL in deploy/.env');
    return null;
  }
  const origin = originOf(raw);
  if (!origin || !/^https?:/.test(origin) || !/^https?:\/\/[^/?#@]+\/?$/i.test(raw)) throw new Error('PARTNER_URL must be an address with nothing after the host name, such as https://partner.example.com');
  const url = new URL(origin);
  for (const key of ['PUBLIC_URL', 'BETTER_AUTH_URL', 'ADMIN_URL']) {
    const other = originOf(env[key]?.trim());
    if (other && new URL(other).hostname === url.hostname) throw new Error(`PARTNER_URL and ${key} must have different host names: the same one would share the sign-in cookie`);
  }
  return { origin, host: url.host };
}

/** 'partner' when the request came to the shop site's address, else 'site' (the customer site; the back office's pages too) */
export const siteOf = (c, partner) => (partner && new URL(c.req.url).host === partner.host ? 'partner' : 'site');

/** where the shop's pages start, for links in emails and from Stripe: 'https://partner.example.com/' or '<site>/partner/' */
export const shopHome = ({ siteUrl = '', partnerUrl } = {}) => (partnerUrl ? `${partnerUrl}/` : `${siteUrl.replace(/\/+$/, '')}/partner/`);

/* the API only the shop's pages use: the shop's own, and becoming a shop or joining one's team */
const SHOP_API = ['/api/partner/*', '/api/shop-applications', '/api/me/shop-applications/*', '/api/me/invites/*'];
/* what a session opens on the shop site. Anything else there answers as it does to a visitor who is not signed in, so a
   new customer route is closed on the shop site until it is added here */
const ON_SHOP_SITE = /^\/api\/(partner\/.+|shop-applications|me|me\/profile|me\/(shop-applications|invites)(\/.+)?)$/;

/** what a session signed in at `app` opens for a request that came to `site` */
export const opens = (site, app, path) => (site === 'partner') === (app === 'partner') && (site !== 'partner' || ON_SHOP_SITE.test(path));

/** the shop's API refuses the customer site, whoever is signed in there */
export function mountSites(app, partner) {
  if (!partner) return;
  for (const path of SHOP_API) {
    app.use(path, (c, next) => (siteOf(c, partner) === 'partner' ? next() : c.json({ error: 'partner_sign_in_required', url: `${partner.origin}/` }, 403)));
  }
}
