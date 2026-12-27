/* Two guards every API copy puts in front of its routes (app.js, admin/app.js).

   sameOrigin: a request that changes something (POST/PUT/PATCH/DELETE) and is signed in by the session cookie
   must come from one of our own pages. Another site could otherwise make a signed-in owner's browser send it
   (CSRF): the cookie goes along by itself. The browser's Origin header says where the request was made; when it
   is missing, Sec-Fetch-Site does. A request with neither is not from a browser page, so it carries no stolen
   cookie and passes. "Authorization: Bearer" needs no check: no other site can make a browser add it.
   Better Auth checks its own endpoints (trustedOrigins) and the PMS webhook is signed, so both are left out.

   securityHeaders: what every answer says to the browser. HSTS only over https in production. The CSP here only
   stops other sites framing our pages and plugins / <base> tricks; a CSP for scripts waits until the map's
   workers and tile hosts are listed (docs/partner-security). */

import { bodyLimit } from 'hono/body-limit';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** the origin of an address ('https://admin.example.com/x' → 'https://admin.example.com'), or null */
export const originOf = (u) => { try { return u ? new URL(u).origin : null; } catch { return null; } };

/** the origins our own pages are served from: the site, the auth base URL, the back office (ADMIN_URL), TRUSTED_ORIGINS */
export function ownOrigins({ siteUrl, env = process.env } = {}) {
  return [siteUrl, env.PUBLIC_URL, env.BETTER_AUTH_URL, env.ADMIN_URL, ...(env.TRUSTED_ORIGINS || '').split(',')]   // ADMIN_URL: the back office's pages also call /api/me and /api/auth
    .map((u) => (u || '').trim()).filter(Boolean).map(originOf).filter(Boolean);
}

export function sameOrigin({ origins = [], dev = false, skip = [] } = {}) {
  const ok = new Set(origins);
  const allowed = (o) => ok.has(o) || (dev && LOCAL.test(o));
  return async (c, next) => {
    if (!UNSAFE.has(c.req.method) || skip.some((p) => c.req.path.startsWith(p))) return next();
    const auth = c.req.header('authorization') || '';
    if (auth.startsWith('Bearer ') || !(c.req.header('cookie') || '')) return next();   // no cookie: nothing to forge with
    const origin = c.req.header('origin');
    if (origin) {
      if (origin === 'null' || !allowed(origin)) return c.json({ error: 'bad_origin' }, 403);
      return next();
    }
    /* no Origin: what the browser says about where it came from. Only our own origin passes: 'same-site' is another
       subdomain of the same domain, which may be someone else's page (QA-10). Our back office on its own subdomain
       sends an Origin (a cross-origin POST always does) and is checked against the list above */
    const site = c.req.header('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') return c.json({ error: 'bad_origin' }, 403);
    return next();
  };
}

/** hidden: a trial machine (lib/site-kind.js), which no search engine may keep a page of */
export function securityHeaders({ hsts = false, hidden = false } = {}) {
  return async (c, next) => {
    await next();
    const h = c.res.headers;
    const set = (k, v) => { if (!h.has(k)) h.set(k, v); };   // a route that set its own (photos, files) keeps it
    set('x-content-type-options', 'nosniff');
    set('referrer-policy', 'strict-origin-when-cross-origin');
    set('x-frame-options', 'DENY');
    set('content-security-policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    set('permissions-policy', 'camera=(), microphone=(), geolocation=(self), payment=()');
    if (hidden) h.set('x-robots-tag', 'noindex, nofollow');
    if (hsts) set('strict-transport-security', 'max-age=31536000; includeSubDomains');
    if (c.req.path.startsWith('/api/')) set('cache-control', 'no-store');   // signed-in answers stay out of shared caches
  };
}

/* the routes that take a file, the only ones a large body is for. Each has its own, lower limit (hono's bodyLimit beside
   the route); a new upload route is added here too, or its files stop at the JSON limit (verify-round.test.js looks) */
export const UPLOADS = [
  /^\/api\/me\/shop-applications\/[^/]+\/documents$/,
  /^\/api\/partner\/photos$/,
  /^\/api\/partner\/business\/(payout|vat)$/,   // the bank book, the ภ.พ.20 (0079)
  /^\/api\/partner\/tax-invoices\/[^/]+\/issue$/,   // the shop's own tax invoice (0082)
  /^\/api\/partner\/(bookings|walk-ins)\/[^/]+\/photos$/,   // a hand-over's, a booking's or one at the counter (lib/handover-photos.js)
  /^\/api\/partner\/tours\/[^/]+\/photos$/,
  /^\/api\/me\/threads\/images$/,
  /^\/api\/partner\/threads\/[^/]+\/images$/,   // pictures in the chat (0096)
  /^\/api\/admin\/sponsors\/[^/]+\/pictures\/(logo|image)$/,
  /^\/api\/admin\/catalog\/cities\/[^/]+\/photo$/,   // a destination's cover photo (0076)
  /^\/api\/admin\/catalog\/bike-models\/[^/]+\/photos$/,   // a bike model's photos (0077)
  /^\/api\/admin\/money\/transfers\/done$/,   // the bank's slip of a refund the team transferred (0148)
];

/** How much a request may send, before anything reads it (QA audit M2): `json` bytes for every request, `multipart` for
    a file sent to one of the upload routes above, webhooks their own (Stripe 1 MB, PMS 256 kB). The route decides, not
    the content type alone: the sender writes that, and JSON labelled multipart used to get the files' 20 MB on any route.
    Checked from Content-Length and again while the body streams in, so a large body is never held whole in memory. */
export function sizeLimit({ json = 256 * 1024, multipart = 20 * 1024 * 1024 } = {}) {
  const tooLarge = (c) => c.json({ error: 'too_large' }, 413);
  const small = bodyLimit({ maxSize: json, onError: tooLarge }), files = bodyLimit({ maxSize: multipart, onError: tooLarge });
  return (c, next) => {
    if (!UNSAFE.has(c.req.method) || c.req.path.startsWith('/api/webhooks/')) return next();
    const file = /^multipart\/form-data\b/i.test(c.req.header('content-type') || '') && UPLOADS.some((p) => p.test(c.req.path));
    return (file ? files : small)(c, next);
  };
}
