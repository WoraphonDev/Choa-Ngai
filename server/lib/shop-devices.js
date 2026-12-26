/* An email to a shop's owners when someone on its team signs in to the shop site from a device they have not used before
   (KickRent spec 3.13, 0091_shop_devices.sql). It only watches: who may sign in is lib/shop-sign-in.js's, unchanged.
   - a device is a browser that carries a random value in a cookie of the shop site; the database keeps its SHA-256 for each
     account. Nothing is read off the browser to recognise it, and clearing the cookies makes it a new device
   - only a finished sign-in counts: a passkey, or the app's number or a backup code after the emailed code
   - signed in already when this started: that browser is given its cookie on the next visit, and nobody is emailed
   Whatever goes wrong here is logged and the sign-in goes on. */
import { createHash, randomBytes } from 'node:crypto';
import { createAuthMiddleware, isAPIError } from 'better-auth/api';
import { getCookie, setCookie } from 'hono/cookie';
import { siteOf } from './partner-site.js';
import { strongForShop } from './shop-sign-in.js';

const KEEP = 400 * 24 * 60 * 60;   // the longest a browser keeps a cookie; every sign-in starts it again
const VALUE = /^[\w-]{43}$/;
/* __Host-: the browser takes it from this very address only, so no other subdomain can plant one */
const cookieOf = (shopUrl) => { const secure = shopUrl.startsWith('https:'); return [`${secure ? '__Host-' : ''}cn-shop-device`, { path: '/', httpOnly: true, sameSite: 'Lax', secure, maxAge: KEEP }]; };
const hashOf = (value) => createHash('sha256').update(value).digest('hex');

/** the value this browser carries when we gave it out, else a new one. One nobody knows is not taken over: whoever put it
    there would know it too */
const valueFor = async (tx, carried) => (VALUE.test(carried || '') && (await tx`select 1 from auth."shopDevice" where "tokenHash" = ${hashOf(carried)} limit 1`).length
  ? carried : randomBytes(32).toString('base64url'));

/** "Chrome · Android" from a user agent, roughly: our own words only, whatever the browser sent. '' when not known */
export const deviceName = (ua = '') => {
  const s = String(ua);
  const os = /iPhone|iPod/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /CrOS/.test(s) ? 'ChromeOS' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  const app = /\bLine\//i.test(s) ? 'LINE' : /Edg(A|iOS)?\//.test(s) ? 'Edge' : /OPR\/|OPiOS\//.test(s) ? 'Opera' : /SamsungBrowser\//.test(s) ? 'Samsung Internet' : /Firefox\/|FxiOS\//.test(s) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  return [app, os].filter(Boolean).join(' · ');
};

/** one email to each owner of a shop this account works for, naming only the shops that owner owns */
async function tellOwners(tx, userId, device) {
  const [who] = await tx`select display_name, email, phone from core.users where id = ${userId}::uuid`;
  const owners = await tx`
    select o.id, lower(o.email::text) as email, o.language, json_agg(json_build_object('th', s.name_th, 'en', coalesce(nullif(s.name_en, ''), s.name_th)) order by s.name_th) as shops
      from shop.shop_members me join shop.shops s on s.id = me.shop_id and s.archived_at is null
      join shop.shop_members m on m.shop_id = s.id and m.role = 'owner' and m.archived_at is null
      join core.users o on o.id = m.user_id and o.archived_at is null and o.email is not null and o.email::text not ilike '%.invalid'
     where me.user_id = ${userId}::uuid and me.archived_at is null
     group by o.id`;
  for (const o of owners) {
    const lang = o.language === 'en' ? 'en' : 'th';
    await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.shop_new_device', 'core.users', ${userId}, ${tx.json({
      to: o.email, lang, shops: o.shops.map((s) => s[lang]), self: o.id === userId, name: who?.displayName ?? '', account: who?.email && !/\.invalid$/i.test(who.email) ? who.email : who?.phone ?? '',
      device, at: new Date().toISOString() })})`;
  }
  return owners.length;
}

/** a finished sign-in: → { value (for the cookie), told (emails queued) } */
export const noteSignIn = (worker, { userId, carried, ua }) => worker.begin(async (tx) => {
  const value = await valueFor(tx, carried);
  const [row] = await tx`insert into auth."shopDevice" ("userId", "tokenHash", "lastSignInAt") values (${userId}, ${hashOf(value)}, now())
    on conflict ("userId", "tokenHash") do update set "lastSignInAt" = now() returning (xmax = 0) as added`;
  return { value, told: row.added ? await tellOwners(tx, userId, deviceName(ua)) : 0 };
});

/* the endpoints that finish a sign-in on the shop site. Not any new session: one that is only made to last longer
   (/get-session) looks new too */
const SIGNS_IN = new Set(['/passkey/verify-authentication', '/passkey/verify-registration', '/two-factor/verify-totp', '/two-factor/verify-backup-code', '/shop-sign-in/app/confirm', '/dev/sign-in']);

/** for the shop site's Better Auth, after the plugins that decide who gets in */
export const shopDevices = ({ worker, shopUrl, devLogin = false, onQueued = () => {}, log = console }) => ({
  id: 'chounngang-shop-devices',
  hooks: { after: [{
    matcher: (ctx) => SIGNS_IN.has(ctx.path),
    handler: createAuthMiddleware(async (ctx) => {
      const made = ctx.context.newSession;
      if (!made?.user?.id || isAPIError(ctx.context.returned) || !strongForShop(made.session?.signInMethod, devLogin)) return;
      try {
        const [name, opts] = cookieOf(shopUrl);
        const { value, told } = await noteSignIn(worker, { userId: made.user.id, carried: ctx.getCookie(name), ua: ctx.headers?.get('user-agent') });
        ctx.setCookie(name, value, opts);
        if (told) onQueued();
      } catch (e) { log.error?.(`shop device: ${e.message}`); }
    }),
  }] },
});

/** the browsers signed in when 0091 ran: each gets its cookie the next time it opens the shop site, which asks /api/me first */
export function mountShopDevices(app, { partner, worker, log = console }) {
  if (!partner || !worker) return;
  const [name, opts] = cookieOf(partner.origin);
  app.use('/api/me', async (c, next) => {
    await next();
    const userId = c.get('userId'), sessionId = c.get('sessionId');
    if (!userId || !sessionId || siteOf(c, partner) !== 'partner') return;
    try {
      const value = await worker.begin(async (tx) => {
        const [waiting] = await tx`select id from auth."shopDevice" where "sessionId" = ${sessionId} and "userId" = ${userId} for update`;
        if (!waiting) return null;
        const v = await valueFor(tx, getCookie(c, name)), hash = hashOf(v);
        /* two old sign-ins of one browser are one device */
        const [known] = await tx`select 1 from auth."shopDevice" where "userId" = ${userId} and "tokenHash" = ${hash}`;
        if (known) await tx`delete from auth."shopDevice" where id = ${waiting.id}`;
        else await tx`update auth."shopDevice" set "tokenHash" = ${hash}, "sessionId" = null where id = ${waiting.id}`;
        return v;
      });
      if (value) setCookie(c, name, value, opts);
    } catch (e) { log.error?.(`shop device: ${e.message}`); }
  });
}
