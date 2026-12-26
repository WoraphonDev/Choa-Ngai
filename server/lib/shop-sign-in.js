/* Signing in to the shop site on its own address (PARTNER_URL): a passkey made there, or an emailed code followed by the
   number from an authenticator app (Google Authenticator or any other). KickRent spec 3.13 "บัญชีร้าน", 0084_shop_sign_in.sql.
   - the shop site's Better Auth (better-auth.js forShops) keeps passkeys and the app in tables of its own, auth."shopPasskey"
     and auth."shopTwoFactor". The customer site's never reads or writes them, so a key added there is unknown here whatever
     it signs, and turning its app off changes nothing here
   - the shop's API takes sessions signed in that way only (mountShopSignIn). Any other session, an emailed code's above
     all, opens the page that sets it up; someone with no shop yet may also apply for one or answer an invitation first
   - auth."user"."shopTwoFactorEnabled": set up, by either way. From then on every first step (an emailed or SMS code,
     Google, LINE) is followed by the app's number or a backup code, and makes no session without it. Nothing here turns it
     back off, so removing a way in never leads back to the emailed code alone. Only the team can (server/admin/customers.js)
   Without PARTNER_URL (a developer's machine) there is one sign-in for both sites and none of this applies. */
import { randomUUID } from 'node:crypto';
import { createOTP } from '@better-auth/utils/otp';
import { APIError, createAuthEndpoint, createAuthMiddleware, isAPIError, sessionMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { generateRandomString, symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto';
import { z } from 'zod';
import { tokensOf } from '../admin/session.js';
import { withCtx } from '../db.js';
import { stepOf } from './app-number.js';
import { removeWay } from './last-way.js';
import { siteOf } from './partner-site.js';
import { BRAND } from '../../src/data/brand.js';

/** the ways in the shop's API takes (auth.session."signInMethod"). Google and LINE are a first step here, like a code */
export const SHOP_STRONG = new Set(['passkey', 'totp']);
/** dev: the sample accounts' button, which only a test machine has (DEV_LOGIN) */
export const strongForShop = (method, devLogin = false) => SHOP_STRONG.has(method) || (devLogin && method === 'dev');

const ISSUER = `${BRAND} สำหรับร้าน`;   // the name in the app: someone may have the customer site's there too
const PENDING_MINUTES = 10;

/** what an account has set up on the shop site: { set, passkeys, app } */
export const shopMethodsOf = async (worker, userId) => (await worker`
  select u."shopTwoFactorEnabled" or exists (select 1 from auth."shopPasskey" k where k."userId" = u.id) as set,
         (select count(*) from auth."shopPasskey" k where k."userId" = u.id)::int as passkeys,
         exists (select 1 from auth."shopTwoFactor" t where t."userId" = u.id and t.verified) as app
  from auth."user" u where u.id = ${String(userId)}`)[0] ?? { set: false, passkeys: 0, app: false };

/* ---------- the shop's API ---------- */

/** the gate in front of everything a signed-in person opens on the shop site (partner-site.js ON_SHOP_SITE) */
export function mountShopSignIn(app, { partner, sql, worker, devLogin = false }) {
  if (!partner) return;
  app.use('/api/*', async (c, next) => {
    const userId = c.get('userId');
    if (!userId || siteOf(c, partner) !== 'partner') return next();
    const strong = strongForShop(c.get('signInMethod'), devLogin), path = c.req.path;
    if (strong && path !== '/api/me') return next();
    const has = await shopMethodsOf(worker, userId);
    const refuse = () => c.json({ error: has.set ? 'shop_strong_sign_in_required' : 'shop_sign_in_setup_required' }, 403);
    if (!strong && path.startsWith('/api/partner/')) return refuse();
    const hasShop = strong ? null : (await withCtx(sql, { userId }, (tx) => tx`select 1 from app.my_shops() limit 1`)).length > 0;
    if (path === '/api/me') { c.set('shopSignIn', { strong, ...has, ...(!strong && { hasShop }) }); return next(); }
    /* no shop yet: applying for one and answering an invitation come before setting up */
    return hasShop || has.set ? refuse() : next();
  });
}

/* ---------- setting it up and changing it, on the shop site's Better Auth ---------- */

/* what a session signed in with a code alone may still do here: set up the first way in, never touch one already there */
const CHANGES = new Set(['/passkey/generate-register-options', '/passkey/verify-registration', '/passkey/delete-passkey', '/passkey/update-passkey',
  '/two-factor/generate-backup-codes', '/shop-sign-in/app/start', '/shop-sign-in/app/confirm', '/shop-sign-in/app/remove']);
const SECOND_STEP = new Set(['/two-factor/verify-totp', '/two-factor/verify-backup-code']);
/** the endpoints with /two-factor/ and /shop-sign-in/ in front that the shop site answers. The two-factor plugin's own
    enable, disable and get-totp-uri are not among them: they would swap the app without the checks below */
export const SHOP_AUTH_PATHS = new Set([...SECOND_STEP, '/two-factor/generate-backup-codes', '/shop-sign-in/app/start', '/shop-sign-in/app/confirm', '/shop-sign-in/app/remove']);
export const SHOP_FRESH_ONLY = ['/shop-sign-in/app/start', '/shop-sign-in/app/confirm', '/shop-sign-in/app/remove'];

const refuse = (status, code) => { throw new APIError(status, { message: code.toLowerCase(), code }); };
/* codes as the two-factor plugin makes and reads them: it checks and uses them up (/two-factor/verify-backup-code) */
const newCodes = () => Array.from({ length: 10 }, () => { const c = generateRandomString(10, 'a-z', '0-9', 'A-Z'); return `${c.slice(0, 5)}-${c.slice(5)}`; });
const pendingId = (userId) => `shop-app-${userId}`;

export function shopSignIn({ worker, secret, devLogin = false, shopUrl, onQueued = () => {}, log = console }) {
  const seal = (ctx, data) => symmetricEncrypt({ key: ctx.context.secretConfig, data });
  const sessionsOf = async (headers) => {
    const tokens = headers ? tokensOf(headers, secret) : [];
    return tokens.length ? worker`select "userId" as user_id, "signInMethod" as method from auth.session where token in ${worker(tokens)} and "expiresAt" > now()` : [];
  };
  const isStrong = (ctx) => strongForShop(ctx.context.session?.session?.signInMethod, devLogin);

  /** the account now has a way in: from here on a code alone makes no session, and the ones made with a code alone end.
      app: the app's secret, or null to leave the app as it is. → new backup codes, or null when the account keeps its own */
  const establish = async (ctx, userId, { app = null, step = null } = {}) => {
    const codes = newCodes();
    const [sealedCodes, sealedSecret] = await Promise.all([seal(ctx, JSON.stringify(codes)), seal(ctx, app ?? generateRandomString(32))]);
    return worker.begin(async (tx) => {
      await tx`select 1 from auth."user" where id = ${userId} for update`;
      const made = app
        ? await tx`insert into auth."shopTwoFactor" (id, secret, "backupCodes", "userId", verified, "lastUsedStep") values (${randomUUID()}, ${sealedSecret}, ${sealedCodes}, ${userId}, true, ${step})
                   on conflict ("userId") do update set secret = excluded.secret, "backupCodes" = excluded."backupCodes", verified = true, "failedVerificationCount" = 0, "lockedUntil" = null, "lastUsedStep" = excluded."lastUsedStep" returning 1`
        : await tx`insert into auth."shopTwoFactor" (id, secret, "backupCodes", "userId", verified) values (${randomUUID()}, ${sealedSecret}, ${sealedCodes}, ${userId}, false)
                   on conflict ("userId") do nothing returning 1`;
      await tx`update auth."user" set "shopTwoFactorEnabled" = true, "updatedAt" = now() where id = ${userId}`;
      await tx`delete from auth.session where "userId" = ${userId} and "signInApp" = 'partner'
                and coalesce("signInMethod", '') not in ${tx([...SHOP_STRONG, ...(devLogin ? ['dev'] : [])])}`;
      return made.length ? codes : null;
    });
  };

  /** the account's owner hears of every change: whoever got in would add a way of their own */
  const tell = async (userId, what) => {
    try {
      const [u] = await worker`select email, language from core.users where id = ${userId}::uuid and archived_at is null`;
      if (!u?.email || /\.invalid$/i.test(u.email)) return;
      await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
                   values ('email.shop_sign_in', 'core.users', ${userId}, ${worker.json({ to: u.email, lang: u.language === 'en' ? 'en' : 'th', what, securityUrl: `${shopUrl}/#/sign-in` })})`;
      onQueued();
    } catch (e) { log.error?.(`shop sign-in note: ${e.message}`); }   // the change itself is already saved
  };

  return {
    id: 'chounngang-shop-sign-in',
    endpoints: {
      /* the authenticator app, for the first time or in place of the one there now: the old one works until the new
         one's first number is right. Kept (encrypted) for 10 minutes meanwhile */
      shopAppStart: createAuthEndpoint('/shop-sign-in/app/start', { method: 'POST', use: [sessionMiddleware] }, async (ctx) => {
        const { user } = ctx.context.session, key = generateRandomString(32), id = pendingId(user.id);
        await ctx.context.internalAdapter.deleteVerificationByIdentifier(id);
        await ctx.context.internalAdapter.createVerificationValue({ identifier: id, value: await seal(ctx, key), expiresAt: new Date(Date.now() + PENDING_MINUTES * 60_000) });
        return ctx.json({ totpURI: createOTP(key, { digits: 6, period: 30 }).url(ISSUER, user.email) });
      }),
      shopAppConfirm: createAuthEndpoint('/shop-sign-in/app/confirm', { method: 'POST', use: [sessionMiddleware], body: z.object({ code: z.string().trim().max(12) }) }, async (ctx) => {
        const { user } = ctx.context.session, id = pendingId(user.id), had = await shopMethodsOf(worker, user.id);
        const pending = await ctx.context.internalAdapter.findVerificationValue(id);
        if (!pending || new Date(pending.expiresAt) <= new Date()) refuse('BAD_REQUEST', 'SETUP_EXPIRED');
        const key = await symmetricDecrypt({ key: ctx.context.secretConfig, data: pending.value });
        const step = await stepOf(key, ctx.body.code);
        if (step === null) refuse('BAD_REQUEST', 'INVALID_CODE');
        if (!await ctx.context.internalAdapter.consumeVerificationValue(id)) refuse('BAD_REQUEST', 'SETUP_EXPIRED');   // sent twice at once
        const strong = isStrong(ctx), backupCodes = await establish(ctx, user.id, { app: key, step });
        /* a code signed this session in, and now the app's number is right too: both steps are done, so go on with a new session */
        if (!strong) await setSessionCookie(ctx, { session: await ctx.context.internalAdapter.createSession(user.id), user });
        await tell(user.id, had.app ? 'app_changed' : 'app_added');
        return ctx.json({ backupCodes });
      }),
      shopAppRemove: createAuthEndpoint('/shop-sign-in/app/remove', { method: 'POST', use: [sessionMiddleware] }, async (ctx) => {
        const { user } = ctx.context.session, sealed = await seal(ctx, generateRandomString(32));
        const done = await removeWay(worker, { site: 'shop', userId: user.id, app: (tx) => tx`update auth."shopTwoFactor" set verified = false, secret = ${sealed} where "userId" = ${user.id}` });
        if (done === 'last' || (done === 'none' && !(await shopMethodsOf(worker, user.id)).passkeys)) refuse('CONFLICT', 'LAST_SHOP_METHOD');
        if (done === 'gone') await tell(user.id, 'app_removed');
        return ctx.json({ status: true });
      }),
    },
    hooks: {
      before: [{
        matcher: (ctx) => CHANGES.has(ctx.path) || SECOND_STEP.has(ctx.path),
        handler: createAuthMiddleware(async (ctx) => {
          const sessions = await sessionsOf(ctx.headers);
          if (SECOND_STEP.has(ctx.path)) {
            /* the second step makes a session; with one already there it would only say whether a guess is right, uncounted.
               No "remember this device" either: the app is asked for every time */
            if (sessions.length) refuse('CONFLICT', 'ALREADY_SIGNED_IN');
            return { context: { body: { ...ctx.body, trustDevice: false, disableSession: false } } };
          }
          if (!sessions.length) return;   // the endpoint itself answers 401
          /* every session the request carries, a cookie's beside a Bearer token's too: all of one person, and all strong */
          if (new Set(sessions.map((s) => s.userId)).size > 1) refuse('BAD_REQUEST', 'ONE_SESSION_ONLY');
          const strong = sessions.every((s) => strongForShop(s.method, devLogin)), has = await shopMethodsOf(worker, sessions[0].userId);
          if (!strong && (has.set || ['/two-factor/generate-backup-codes', '/passkey/delete-passkey', '/shop-sign-in/app/remove'].includes(ctx.path))) {
            refuse('FORBIDDEN', 'SHOP_STRONG_SIGN_IN_REQUIRED');
          }
          if (ctx.path === '/passkey/delete-passkey') {   // removed here, not by the plugin: two at once must leave one (lib/last-way.js)
            const { userId } = sessions[0], done = await removeWay(worker, { site: 'shop', userId, passkey: String(ctx.body?.id ?? '') });
            if (done === 'last') refuse('CONFLICT', 'LAST_SHOP_METHOD');
            if (done === 'none') return;   // the endpoint itself says so
            await tell(userId, 'passkey_removed'); return ctx.json({ status: true });
          }
          if (ctx.path === '/two-factor/generate-backup-codes') await establish(ctx, sessions[0].userId);   // a passkey saved whose codes were not (a crash in between)
          /* the first passkey, from a code's session: go on with a new session, signed in with it */
          if (ctx.path === '/passkey/verify-registration') return { context: { body: { ...ctx.body, createSession: !strong } } };
        }),
      }],
      after: [{
        matcher: (ctx) => ['/passkey/verify-registration', '/two-factor/generate-backup-codes'].includes(ctx.path),
        handler: createAuthMiddleware(async (ctx) => {
          const out = ctx.context.returned, userId = ctx.context.session?.user?.id;
          if (!out || out instanceof Response || isAPIError(out) || !userId) return;
          if (ctx.path === '/passkey/verify-registration') {
            const backupCodes = await establish(ctx, userId);
            await tell(userId, 'passkey_added');
            return ctx.json({ ...out, ...(backupCodes && { backupCodes }) });
          }
          await tell(userId, 'codes_new');
        }),
      }],
    },
  };
}

/* Google and LINE come back by a redirect, not a fetch, so "now the second step" goes in the address: the page opens the
   sign-in window at that step (src/apps/partner/main.js). Runs after the two-factor plugin's own step, which ended the
   session and answered { twoFactorRedirect } */
export const shopSocialSecondStep = (shopUrl) => ({
  id: 'chounngang-shop-social-second-step',
  hooks: { after: [{
    matcher: (ctx) => !!ctx.path?.startsWith('/callback/'),
    handler: createAuthMiddleware(async (ctx) => {
      const out = ctx.context.returned;
      if (out?.twoFactorRedirect) throw ctx.redirect(`${shopUrl}/?signin=${out.twoFactorMethods?.includes('totp') ? 'app' : 'passkey'}`);
    }),
  }] },
});
