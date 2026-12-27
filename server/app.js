/* The API: /api/... on Hono. createApp() takes its database pools and the Better Auth instance, so tests can build
   one on a test database. */
import { Hono } from 'hono';
import { meRoutes, session } from './auth.js';
import { answerTrouble, signInAgain } from './lib/trouble.js';
import { accountRoutes } from './routes/account.js';
import { adRequestRoutes } from './routes/ad-requests.js';
import { applicationRoutes } from './routes/applications.js';
import { mountBookingPaymentWebhook } from './routes/booking-payment-webhook.js';
import { customerRoutes } from './routes/customer.js';
import { mountFeePayments } from './routes/fee-payment.js';
import { mountPayBack, mountPayLinks } from './routes/pay-link.js';
import { mountPayout } from './routes/payout.js';
import { mountPaymentWebhook } from './pay/webhook.js';
import { partnerRoutes } from './routes/partner.js';
import { pmsWebhook } from './routes/partner-pms.js';
import { guideRoutes } from './routes/guides.js';
import { tourRoutes } from './routes/tours.js';
import { packageRoutes } from './routes/packages.js';
import { publicRoutes } from './routes/public.js';
import { taxInvoiceRoutes } from './routes/tax-invoices.js';
import { pageTemplate, seoRoutes } from './seo.js';
import { ratesRoutes } from './rates.js';
import { contentType, storageFromEnv, SAFE_KEY } from './lib/storage.js';
import { ownOrigins, sameOrigin, securityHeaders, sizeLimit } from './lib/guard.js';
import { siteKind } from './lib/site-kind.js';
import { mountSites, siteOf } from './lib/partner-site.js';
import { mountShopSignIn } from './lib/shop-sign-in.js';
import { mountShopDevices } from './lib/shop-devices.js';
import { mountShopText } from './lib/shop-text.js';
import { requestInfo } from './lib/request-info.js';
import { CLIENT_IP_HEADER, clientIp } from './lib/client-ip.js';

export function createApp({ sql, worker = null, pms = null, auth, devLogin = false, siteUrl, onQueued = () => {}, log = console, template = pageTemplate(), rates = {}, storage = storageFromEnv(),
  partner = null, partnerAuth = null,   // the shop site on its own address, with its own sign-in (lib/partner-site.js)
  pay = null, money = null, pretend = null,   // the payment provider and what is done about its payments with nobody waiting (server/pay/) · pretend: the pretend provider's own pages, on a developer's machine
  env = process.env, stripeFetch, origins = ownOrigins({ siteUrl, env }) }) {
  const app = new Hono();
  const production = env.NODE_ENV === 'production', partnerUrl = partner?.origin, trial = siteKind(env) === 'trial';
  if (partner && !partnerAuth) throw new Error('the shop site needs its own Better Auth (createAuth forShops)');
  const authOf = (c) => (siteOf(c, partner) === 'partner' ? partnerAuth : auth);
  /* headers on every answer, and changes signed in by cookie only from our own pages (lib/guard.js) */
  app.use('*', securityHeaders({ hsts: production && /^https:/.test(siteUrl || ''), hidden: trial }));
  /* for the container's health check and uptime monitors (deploy/docker-compose.yml): up, and the database answers */
  app.get('/api/health', async (c) => { try { await sql`select 1`; return c.json({ ok: true }); } catch { return c.json({ ok: false }, 503); } });
  app.use('/api/*', sizeLimit());   // 256 kB, sign-in endpoints included; 20 MB on the routes that take a file (lib/guard.js, FIX-13)
  /* the shop site takes changes from its own pages only, and the main address none from them: to a browser the two are
     "same site", so it sends one's cookie with a request made by the other's page */
  const skip = ['/api/auth/', '/api/webhooks/'];
  const fromMain = sameOrigin({ origins: origins.filter((o) => o !== partnerUrl), dev: !production, skip }), fromShop = sameOrigin({ origins: [partnerUrl], skip });
  app.use('/api/*', (c, next) => (siteOf(c, partner) === 'partner' ? fromShop : fromMain)(c, next));
  /* signing in, out, codes, Google, LINE, passkeys: Better Auth's own endpoints */
  /* its rate limits go by the visitor's IP as TRUST_PROXY says (lib/client-ip.js): our own header, written here over
     anything the visitor sent, and the only one Better Auth reads (better-auth.js) */
  app.on(['GET', 'POST'], '/api/auth/*', (c) => {
    const over = signInAgain(c, siteOf(c, partner) === 'partner' ? '/' : '/#/signin'); if (over) return over;   // the shop site opens at its sign-in
    const req = new Request(c.req.raw);
    req.headers.set(CLIENT_IP_HEADER, clientIp(c, env));
    return authOf(c).handler(req);
  });
  app.use('/api/*', requestInfo({ env }));   // IP and user agent for the audit log (lib/request-info.js)
  if (worker) mountBookingPaymentWebhook(app, { worker, env, onQueued });
  mountPaymentWebhook(app, { pay, worker, partner, log, onKept: () => money?.nudge() });   // before any session: the provider signs what it sends
  app.use('/api/*', session(authOf, partner, { worker, log }));
  mountSites(app, partner);   // the shop's API answers on the shop site only
  mountShopSignIn(app, { partner, sql, worker, devLogin });   // and to a strong sign-in only: a passkey, or a code + the app
  mountShopText(app);   // no phone, LINE, email or link in what travellers see before booking (KickRent 3.6)
  mountShopDevices(app, { partner, worker, log });   // browsers signed in before devices were kept (0091)
  app.route('/api', publicRoutes(sql, { storage, secret: env.BETTER_AUTH_SECRET }));
  app.route('/api', ratesRoutes({ log, ...rates }));   // exchange rates for showing prices in other currencies
  app.route('/api', meRoutes(sql, worker, auth, { devLogin, siteUrl, partnerUrl }));
  app.route('/api', customerRoutes(sql, { onQueued, storage, siteUrl, env, stripeFetch, pay: money && pay }));
  if (worker) mountFeePayments(app, { sql, worker, env, onQueued });   // paying the booking fee: a test machine only pretends
  mountPayLinks(app, { sql, worker, env, pay, money, ...(pretend && { urlOf: pretend.urlOf }) });   // and at the provider
  mountPayBack(app);
  mountPayout(app, { sql, env, onQueued });   // where a refund goes that the team transfers itself (0148)
  pretend?.mount(app);
  app.route('/api', taxInvoiceRoutes(sql, { storage, onQueued }));   // the full tax invoice a traveller asks a shop for (0082)
  app.route('/api', accountRoutes(sql, worker));
  if (worker) app.route('/api', adRequestRoutes(worker, { env, onQueued }));   // ขอเรทการ์ดโฆษณา (0119)
  app.route('/api', applicationRoutes(sql, { storage }));   // papers a shop sends with its application (0021): private storage only
  app.route('/api/partner', partnerRoutes(sql, { storage, pms, siteUrl, partnerUrl, onQueued, env, stripeFetch }));
  if (worker) pmsWebhook(app, { worker, pms });   // a shop's PMS tells us of changes (signed; no session)
  app.route('/api', guideRoutes(sql));   // the guide's districts, places and shops' tips (0020): /guides/:city, /partner/guides
  app.route('/api', tourRoutes(sql, { storage, onQueued }));   // trips and activities shops sell (0024): /tours, /tour-bookings, /partner/tours
  app.route('/api', packageRoutes(sql, { storage }));   // a bike + a trip of the same shop at a discount (0026): /packages, /partner/packages
  /* photos shops upload (lib/storage.js): a file never changes under its name, so it may be kept a year.
     With a bucket (STORAGE=s3) pages load photos from the bucket's own address; an old /uploads/ link (a page or
     image cached from before the move) is sent there instead of 404, without the API carrying the bytes. */
  app.get('/uploads/*', async (c) => {
    const key = c.req.path.slice(1);
    if (!SAFE_KEY.test(key)) return c.json({ error: 'not_found' }, 404);   // private/... and anything odd never match
    if (storage.kind !== 'disk') return c.redirect(storage.url(key), 302);
    const bytes = await storage.get(key).catch(() => null);
    if (!bytes) return c.json({ error: 'not_found' }, 404);
    return c.body(bytes, 200, { 'content-type': contentType(key), 'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" });
  });
  /* the pages search engines read: /, /th|en, /th|en/rent/<city>, /th|en/shop/<shop>, /sitemap.xml, /robots.txt (seo.js) */
  app.route('/', seoRoutes(sql, { siteUrl, partnerUrl, template, storage, log, trial }));

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  app.onError(answerTrouble(log));
  return app;
}
