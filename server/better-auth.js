/* Signing in, with Better Auth (https://better-auth.com), as planned in KheePai's ARCHITECTURE.md: no passwords.
   - email: a 6-digit code (email OTP) · phone: a 6-digit code by SMS · Google and LINE: when their keys are set
     (GOOGLE_*, LINE_*) · passkeys
   - two-step sign-in (two-factor, chosen by each person on their security page): someone who turned it on types a
     6-digit number from an authenticator app (or a backup code) after the email or SMS code. Passkeys, Google and LINE
     are not asked again. 0043_two_factor.sql
   - the shop site on its own address asks for more, and keeps its passkeys and app apart: lib/shop-sign-in.js
   - its tables live in the database schema "auth" (db/migrations/0004_better_auth.sql) and it reaches them as the
     worker role, since signing in happens before anyone is known; the API itself stays under RLS
   - a Better Auth user IS a core.users row: same id. Someone already in core.users (the sample data, or added by
     staff) who signs in for the first time gets that id; anyone else gets a new core.users row
   - the session is Better Auth's cookie (chounngang.session_token), or "Authorization: Bearer <token>"
   - a phone-only user has no email in core.users; Better Auth needs one, so its row carries <digits>@phone.invalid
   - the codes are queued in sys.outbox (events email.sign_in_code, sms.sign_in_code) and server/outbox.js sends them:
     email through Resend when RESEND_API_KEY is set; SMS waits until an SMS provider is chosen. One SMS per number a
     minute, since each costs money.
     With DEV_LOGIN=1 they are also printed here, GET /api/dev/last-code shows them, and the sample accounts can sign
     in at once (POST /api/auth/dev/sign-in) */
import { CLIENT_IP_HEADER } from './lib/client-ip.js';
import { randomUUID } from 'node:crypto';
import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { APIError, createAuthEndpoint, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { REAUTH_MINUTES } from './lib/reauth.js';
import { setSessionCookie } from 'better-auth/cookies';
import { symmetricEncrypt } from 'better-auth/crypto';
import { bearer, emailOTP, phoneNumber, twoFactor } from 'better-auth/plugins';
import pg from 'pg';
import { originOf } from './lib/guard.js';
import { ensureProfile } from './lib/profile.js';
import { langFrom } from './lib/visitor-lang.js';
export { langFrom };
import { STRONG, tokenOf, tokensOf } from './admin/session.js';
import { appNumberOnce } from './lib/app-number.js';
import { LIMITS } from './db.js';
import { removeWay } from './lib/last-way.js';
import { STAFF_SETUP_PATHS, staffSetup, ticketOpen } from './lib/staff-setup.js';
import { ifBusy, noteBusy, orBusy, told } from './lib/auth-busy.js';
import { keepCode } from './lib/code-kept.js';
import { staffWrongCodes } from './lib/staff-wrong-codes.js';
import { shopDevices } from './lib/shop-devices.js';
import { SHOP_AUTH_PATHS, SHOP_FRESH_ONLY, newCodes, shopSignIn, shopSocialSecondStep } from './lib/shop-sign-in.js';
import { z } from 'zod';
import { BRAND } from '../src/data/brand.js';

/** Dev only: sign in as an existing user by email, no code. Returns the session token for Bearer use too. */
const devSignIn = (worker) => ({
  id: 'chounngang-dev-sign-in',
  endpoints: {
    devSignIn: createAuthEndpoint('/dev/sign-in', { method: 'POST', body: z.object({ email: z.string().email() }) }, async (ctx) => {
      const [u] = await worker`select id, email, display_name from core.users where email = ${ctx.body.email} and archived_at is null`;
      if (!u) throw new APIError('NOT_FOUND', { message: 'unknown_user' });
      let user = await ctx.context.internalAdapter.findUserById(u.id);
      if (!user) user = await ctx.context.internalAdapter.createUser({ id: u.id, email: u.email, name: u.displayName, emailVerified: true });
      const session = await ctx.context.internalAdapter.createSession(user.id);
      await setSessionCookie(ctx, { session, user });
      return ctx.json({ token: session.token, user: { id: user.id, email: user.email, name: user.name } });
    }),
  },
});

export const PHONE = /^\+[1-9]\d{7,14}$/;   // E.164, as core.users.phone keeps it
const PHONE_MAIL = '@phone.invalid';         // .invalid never resolves (RFC 2606), so no mail can go there
const phoneMail = (phone) => `${phone.slice(1)}${PHONE_MAIL}`;
const realEmail = (email) => (email && !/\.invalid$/i.test(email) ? email : null);   // a phone's or an unconfirmed provider's stand-in is no address
/* An email a sign-in provider passes on without saying it checked it (LINE: emailVerified false) is not proof of who
   owns that address. Taking it would tie the sign-in to the account of whoever really has the address (their
   bookings), or let it collect a shop's invitation sent there. So such a sign-up gets a stand-in address that never
   receives mail, and core.users.email stays empty; an address confirmed by a code or by the provider (Google) is kept
   (FIX-12). → the user data to create */
export const withTrustedEmail = (user) => (user?.email && user.emailVerified !== true && realEmail(user.email) && !user.phoneNumber
  ? { ...user, email: `unconfirmed-${randomUUID()}@social.invalid`, emailVerified: false } : user);

/* Someone in core.users whose Better Auth row was made the other way (by phone, then by email, or the reverse)
   gets the missing half added to that row first, so Better Auth finds them instead of making a second user. */
async function linkKnown(worker, { email, phone }) {
  if (email) await worker`update auth."user" u set email = ${email}, "updatedAt" = now()
                          from core.users c where c.email = ${email} and u.id = c.id::text and u.email like ${'%' + PHONE_MAIL}`;
  if (phone) await worker`update auth."user" u set "phoneNumber" = ${phone}, "updatedAt" = now()
                          from core.users c where c.phone = ${phone} and u.id = c.id::text and u."phoneNumber" is null`;
}

/** the way a new session was signed in, from the endpoint that made it (and for Google or LINE, which of the two):
    passkey, email, phone, totp (a code, then the authenticator app), backup_code (a code, then one of the app's backup codes: it opens the back office, and approves
    no money going out, 0146), google, line, dev, other. The shop site has codes of its own, which are its totp as they were */
export const signInMethodOf = (path = '', ctx = null, { forShops = false } = {}) => {
  if (path.startsWith('/callback/') || path.startsWith('/sign-in/social')) {
    const p = ctx?.params?.id || ctx?.params?.providerId || ctx?.body?.provider || path.split('/')[2];
    return ['google', 'line'].includes(p) ? p : 'other';
  }
  return path.startsWith('/passkey/') ? 'passkey' : path === '/sign-in/email-otp' || path === '/staff-setup/code' ? 'email' : path.startsWith('/phone-number/') ? 'phone'
    : path === '/two-factor/verify-backup-code' && !forShops ? 'backup_code' : ['/two-factor/verify-totp', '/two-factor/verify-backup-code', '/shop-sign-in/app/confirm'].includes(path) ? 'totp' : path === '/dev/sign-in' ? 'dev' : 'other';
};
/* the ways the back office takes: a passkey, or a code plus the authenticator app (STRONG, server/admin/session.js) */

/* Better Auth's two-factor plugin asks for the second step only after a password sign-in. Here nobody has a password:
   the same step follows a sign-in by email code or SMS code instead, so whoever gets into someone's email still needs
   their phone's app. The plugin's own step does the rest: it drops the new session, answers { twoFactorRedirect: true }
   and keeps a signed cookie for 10 minutes until /two-factor/verify-totp (or verify-backup-code) makes the session. */
const CODE_SIGN_IN = new Set(['/sign-in/email-otp', '/phone-number/verify']);
/* on the shop site Google and LINE are a first step as well: the same second step follows them */
const FIRST_STEP = (forShops) => (ctx) => CODE_SIGN_IN.has(ctx.path ?? '') || (forShops && /^\/(callback\/|sign-in\/social$)/.test(ctx.path ?? ''));
/* "remember this device for 30 days" skips the app's number on the next code sign-in, which would leave a team member
   with a session the back office does not take. So for the team that cookie is ignored: their app is always asked, and
   so is everyone's on the shop site (the customer site makes the same cookie, and would let someone skip the step here).
   Runs just before the plugin's own step (same request headers, which every hook shares) */
const TRUST = /^(?:__Secure-)?chounngang\.trust_device=/;
const alwaysAsked = (worker, { forShops = false } = {}) => ({
  id: 'chounngang-staff-two-step',
  hooks: {
    after: [{
      matcher: FIRST_STEP(forShops),
      handler: createAuthMiddleware(async (ctx) => {
        const id = ctx.context.newSession?.user?.id, cookie = ctx.headers?.get('cookie');
        if (!id || !cookie || !cookie.split(/;\s*/).some((c) => TRUST.test(c))) return;
        const [staff] = forShops ? [true] : await worker`select 1 from core.platform_staff where user_id = ${id}::uuid and archived_at is null`;
        if (staff) ctx.headers.set('cookie', cookie.split(/;\s*/).filter((c) => !TRUST.test(c)).join('; '));
      }),
    }],
  },
});
const twoStep = ({ forShops = false } = {}) => {
  const p = twoFactor({ issuer: BRAND, allowPasswordless: true, backupCodeOptions: { amount: 10, length: 10 },
    /* the shop site's own app and codes (0084): auth."shopTwoFactor" and "user"."shopTwoFactorEnabled" */
    ...(forShops && { schema: { user: { fields: { twoFactorEnabled: 'shopTwoFactorEnabled' } }, twoFactor: { modelName: 'shopTwoFactor' } } }) });
  p.hooks.after = p.hooks.after.map((h) => ({ ...h, matcher: FIRST_STEP(forShops) }));
  return p;
};

/* The only Better Auth endpoints this site uses; every other one answers 404. The plugins bring more than we want:
   email-otp and phone-number come with password endpoints (reset a password by an emailed code, then sign in with
   phone + password), and a password sign-in never asked for the authenticator app (pentest round 2, H3). Nobody
   has a password here, so none of those may run, nor anything a later Better Auth adds. */
const AUTH_PATHS = new Set(['/get-session', '/sign-out', '/list-sessions', '/revoke-session', '/revoke-other-sessions', '/list-accounts',
  '/sign-in/social', '/sign-in/email-otp', '/email-otp/send-verification-otp', '/phone-number/send-otp', '/phone-number/verify', '/dev/sign-in', '/ok', '/error']);
const AUTH_PREFIXES = ['/callback/'];
/* of the plugins for passkeys and the authenticator app: what the pages ask, and nothing else. The key of the app is shown once, in the answer of enable */
const PASSKEY_PATHS = ['/passkey/list-user-passkeys', '/passkey/generate-register-options', '/passkey/verify-registration', '/passkey/generate-authenticate-options', '/passkey/verify-authentication', '/passkey/delete-passkey'];
const APP_PATHS = ['/two-factor/enable', '/two-factor/verify-totp', '/two-factor/verify-backup-code', '/two-factor/generate-backup-codes', '/two-factor/disable'];
const SITE_PATHS = new Set([...AUTH_PATHS, ...PASSKEY_PATHS, ...APP_PATHS, ...STAFF_SETUP_PATHS]), SHOP_PATHS = new Set([...AUTH_PATHS, ...PASSKEY_PATHS, ...SHOP_AUTH_PATHS]);
export const authPathAllowed = (path = '', { forShops = false } = {}) => (forShops ? SHOP_PATHS : SITE_PATHS).has(path) || AUTH_PREFIXES.some((p) => path.startsWith(p));
/* turning the authenticator app on or off, new backup codes, adding or removing a passkey: only from a sign-in made in
   the last few minutes, as risky shop work (lib/reauth.js), so a session someone took cannot switch them (pentest round
   2, M12). A passkey added from an old session would give a fresh sign-in for every risky step and outlive "sign out
   everywhere" (FIX-01) */
const FRESH_ONLY = new Set(['/two-factor/enable', '/two-factor/disable', '/two-factor/generate-backup-codes',
  '/passkey/generate-register-options', '/passkey/verify-registration', '/passkey/delete-passkey', '/staff-setup/code', ...SHOP_FRESH_ONLY]);
/* sign-ins whose answer would carry the new session's token (the browser gets it as a cookie) */
const SIGNED_IN_BY = new Set(['/sign-in/email-otp', '/phone-number/verify', '/two-factor/verify-totp', '/two-factor/verify-backup-code', '/passkey/verify-authentication']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* A team member's ways in are what opens the back office (server/admin/session.js), on whichever site they are changed:
   - their first one takes the setup code another admin gave them (lib/staff-setup.js). Nothing else adds one before that
   - after that, adding or removing one takes a sign-in with a passkey, or with a code and the app. Google and LINE do not count
   - the last one stays (lib/last-way.js)
   Every passkey added to or removed from a team member's account goes into the team's history and is emailed to them. */
const PASSKEY_CHANGE = new Set(['/passkey/generate-register-options', '/passkey/verify-registration', '/passkey/delete-passkey']);
/* the same for the authenticator app: turning it on (enable, then the first number), off, or new backup codes */
const TWO_STEP_CHANGE = new Set(['/two-factor/enable', '/two-factor/disable', '/two-factor/generate-backup-codes']);
const GUARDED = new Set([...PASSKEY_CHANGE, ...TWO_STEP_CHANGE, '/two-factor/verify-totp']);   // verify-totp: signed in, it turns the app on
const staffOf = async (worker, userId) => (await worker`
  select (select count(*) from auth.passkey k where k."userId" = ${userId})::int as passkeys,
         coalesce((select a."twoFactorEnabled" from auth."user" a where a.id = ${userId}), false) as two_factor,
         p.sign_in_ready_at is not null as ready, u.email, u.language, u.display_name
  from core.platform_staff p join core.users u on u.id = p.user_id
  where p.user_id = ${userId}::uuid and p.archived_at is null and u.archived_at is null`)[0] ?? null;

const no = (status, code) => new APIError(status, { message: code.toLowerCase(), code });
/* the session a request carries, read here (signed cookie or Bearer, as server/admin/session.js reads it): a hook runs
   before Better Auth has turned a Bearer token into a session, and getSessionFromCtx would not see it yet */
const sessionOf = async (worker, ctx, secret) => {
  const token = ctx.headers ? tokenOf(ctx.headers, secret) : null;
  if (!token) return null;
  const [s] = await worker`select "userId" as user_id, "signInMethod" as method from auth.session where token = ${token} and "expiresAt" > now()`;
  return s ? { user: { id: s.userId }, session: { signInMethod: s.method } } : null;
};
/* before a way in is changed: every session the request carries (cookies beside a Bearer token) must be the same person's, and the
   weakest of them is what counts → { user, session }, or null when there is none */
const oneSession = async (worker, ctx, secret) => {
  const tokens = ctx.headers ? tokensOf(ctx.headers, secret) : [];
  const all = tokens.length ? await worker`select "userId" as user_id, "signInMethod" as method from auth.session where token in ${worker(tokens)} and "expiresAt" > now()` : [];
  if (!all.length) return null;
  if (new Set(all.map((s) => s.userId)).size > 1) throw no('BAD_REQUEST', 'ONE_SESSION_ONLY');
  const s = all.find((x) => !STRONG.has(x.method)) ?? all[0];
  return { user: { id: s.userId }, session: { signInMethod: s.method } };
};

/** before a passkey or the authenticator app is added or removed: a team member not set up yet needs the setup code's ticket, else 403
    staff_setup_code_required; one who is must be signed in in a way the back office takes (STRONG), else 403 passkey_session_required.
    A test machine (devLogin) lets the sample accounts set up without a code, as it lets them in */
export const guardStaffPasskeys = async (worker, ctx, secret, { devLogin = false } = {}) => {
  if (!GUARDED.has(ctx.path)) return;
  const s = await oneSession(worker, ctx, secret);
  if (!s) return;   // the endpoint itself answers 401 · verify-totp: the second step of a sign-in
  const staff = await staffOf(worker, s.user.id);
  if (!staff) return;
  const strong = STRONG.has(s.session.signInMethod);
  if (devLogin) { if ((staff.passkeys > 0 || staff.twoFactor) && !strong && ctx.path !== '/two-factor/verify-totp') throw no('FORBIDDEN', 'PASSKEY_SESSION_REQUIRED'); return; }
  if (staff.ready) { if (!strong) throw no('FORBIDDEN', 'PASSKEY_SESSION_REQUIRED'); return; }
  if (!await ticketOpen(worker, ctx.headers, s.user.id)) throw no('FORBIDDEN', 'STAFF_SETUP_CODE_REQUIRED');
  if (ctx.path === '/passkey/verify-registration') return { context: { body: { ...ctx.body, createSession: true } } };   // go on signed in with it
};

/** removing a passkey or turning the app off, for someone who must keep one way in: done here (lib/last-way.js), in place of the
    plugin's own. partner: the shop site has its own ways in, so here only the back office team; without it a shop's team too */
const removeKeepingOne = async (worker, ctx, opts) => {
  const s = await oneSession(worker, ctx, opts.secret);
  if (!s) return;
  const userId = s.user.id;
  const [must] = await worker`select 1 from core.platform_staff where user_id = ${userId}::uuid and archived_at is null
    union all select 1 from shop.shop_members where user_id = ${userId}::uuid and archived_at is null and ${!opts.partner} limit 1`;
  if (!must) return;
  const passkey = ctx.path === '/passkey/delete-passkey' ? String(ctx.body?.id ?? '') : null;
  const done = await removeWay(worker, { site: 'site', userId, passkey, app: async (tx) => {
    await tx`update auth."user" set "twoFactorEnabled" = false, "updatedAt" = now() where id = ${userId}`; await tx`delete from auth."twoFactor" where "userId" = ${userId}`;
  } });
  if (done === 'last') throw no('CONFLICT', 'LAST_SIGN_IN_METHOD');
  if (done === 'none') return passkey === null ? ctx.json({ status: true }) : undefined;   // not theirs, or gone: the endpoint itself says so
  ctx.context.returned = { status: true }; ctx.context.session = s;
  await noteStaffPasskey(worker, ctx, opts);
  return ctx.json({ status: true });
};

/** new backup codes for someone on the team: made here, in place of the plugin's own, so that the codes, the history and the email to every admin are one
    transaction. What cannot be told of is not made (0146) */
const newStaffCodes = async (worker, ctx, opts) => {
  const s = await oneSession(worker, ctx, opts.secret);
  if (!s || !await staffOf(worker, s.user.id)) return;
  const backupCodes = newCodes(), sealed = await symmetricEncrypt({ key: ctx.context.secretConfig, data: JSON.stringify(backupCodes) });
  const made = await worker.begin(async (tx) => {
    const rows = await tx`update auth."twoFactor" set "backupCodes" = ${sealed} where "userId" = ${s.user.id} and exists (select 1 from auth."user" u where u.id = ${s.user.id} and u."twoFactorEnabled") returning 1`;
    if (rows.length) await tx`select core.staff_codes_made(${s.user.id}::uuid)`;
    return rows.length;
  });
  if (made) return ctx.json({ status: true, backupCodes });   // no app: the endpoint itself says so
};

/** after a passkey was added or removed: a team member's goes into the team's history (as their own change) and their email */
export const noteStaffPasskey = async (worker, ctx, { siteUrl, secret, log = console } = {}) => {
  if (!ctx.context.returned || isAPIError(ctx.context.returned)) return;
  if (ctx.path === '/two-factor/verify-totp' || ctx.path === '/two-factor/disable') return noteStaffTwoStep(worker, ctx, { siteUrl, log });
  const added = ctx.path === '/passkey/verify-registration';
  if (!added && ctx.path !== '/passkey/delete-passkey') return;
  const s = ctx.context.session ?? await sessionOf(worker, ctx, secret);
  if (!s) return;
  try {
    const staff = await staffOf(worker, s.user.id);
    if (!staff) {
      /* anyone else hears of it too: a passkey added by someone who got into the account is how they would stay (FIX-01) */
      const [u] = await worker`select u.email, u.language, (select count(*) from auth.passkey k where k."userId" = ${s.user.id})::int as passkeys
                               from core.users u where u.id = ${s.user.id}::uuid and u.archived_at is null`;
      if (u?.email && !/\.invalid$/.test(u.email)) {
        await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
                     values ('email.account_passkey', 'core.users', ${s.user.id},
                             ${worker.json({ to: u.email, lang: u.language === 'en' ? 'en' : 'th', added, passkeys: u.passkeys, securityUrl: siteUrl ? `${siteUrl}/#/account/security` : null })})`;
      }
      return;
    }
    await worker.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${s.user.id}, true), set_config('app.user_agent', ${ctx.headers?.get('user-agent') ?? ''}, true)`;
      const why = `${added ? 'เพิ่ม' : 'ลบ'} passkey ของบัญชีตัวเองที่เว็บ ${BRAND} (เข้าสู่ระบบด้วย ${s.session.signInMethod ?? 'ไม่ทราบ'})`;   // a risky entry needs one
      await tx`insert into sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
               values (${s.user.id}, ${added ? 'staff.passkey_add' : 'staff.passkey_remove'}, 'core.platform_staff', ${s.user.id}, 'risky',
                       ${tx.json({ passkeys: staff.passkeys, signInMethod: s.session.signInMethod ?? null })}, ${why}, 'api:auth')`;
      if (staff.email) {
        await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
                 values ('email.staff_passkey', 'core.users', ${s.user.id},
                         ${tx.json({ to: staff.email, lang: staff.language === 'en' ? 'en' : 'th', added, passkeys: staff.passkeys, securityUrl: siteUrl ? `${siteUrl}/#/account/security` : null })})`;
      }
    });
  } catch (e) { log.error?.(`staff passkey note: ${e.message}`); }   // the passkey itself is already saved
};

/* the authenticator app turned on or off: a team member's in the history and their email, as a passkey's; anyone else's in
   their email. It is on once
   the first number from the app is right (verify-totp from a signed-in session, which then gets a new session), so a
   sign-in (verify-totp with no session) or a number checked again while it is on writes nothing */
const noteStaffTwoStep = async (worker, ctx, { siteUrl, log = console }) => {
  const on = ctx.path === '/two-factor/verify-totp';
  const userId = on ? ctx.context.newSession?.user?.id : ctx.context.session?.user?.id;
  if (!userId || (on && !(ctx.headers && /chounngang\.session_token=|^Bearer /i.test(`${ctx.headers.get('cookie') ?? ''} ${ctx.headers.get('authorization') ?? ''}`.trim())))) return;
  const method = on ? ctx.context.newSession.session.signInMethod : ctx.context.session.session.signInMethod;
  try {
    const staff = await staffOf(worker, userId);
    if (!staff) {
      const [u] = await worker`select email, language from core.users where id = ${userId}::uuid and archived_at is null`;
      if (u?.email && !/\.invalid$/i.test(u.email)) {
        await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
                     values ('email.account_two_factor', 'core.users', ${userId},
                             ${worker.json({ to: u.email, lang: u.language === 'en' ? 'en' : 'th', on, securityUrl: siteUrl ? `${siteUrl}/#/account/security` : null })})`;
      }
      return;
    }
    await worker.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${userId}, true), set_config('app.user_agent', ${ctx.headers?.get('user-agent') ?? ''}, true)`;
      const why = `${on ? 'เปิด' : 'ปิด'}ยืนยัน 2 ขั้นตอน (แอป Authenticator) ของบัญชีตัวเองที่เว็บ ${BRAND} (เข้าสู่ระบบด้วย ${method ?? 'ไม่ทราบ'})`;
      await tx`insert into sys.audit_log (actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
               values (${userId}, ${on ? 'staff.two_factor_on' : 'staff.two_factor_off'}, 'core.platform_staff', ${userId}, 'risky',
                       ${tx.json({ twoFactor: on, signInMethod: method ?? null })}, ${why}, 'api:auth')`;
      if (staff.email) {
        await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
                 values ('email.staff_two_factor', 'core.users', ${userId},
                         ${tx.json({ to: staff.email, lang: staff.language === 'en' ? 'en' : 'th', on, securityUrl: siteUrl ? `${siteUrl}/#/account/security` : null })})`;
      }
    });
  } catch (e) { log.error?.(`staff two-factor note: ${e.message}`); }
};

/* the rules above as a plugin of their own: Better Auth runs a plugin's hooks only on the paths it matches */
const NOTED = new Set([...PASSKEY_CHANGE, '/two-factor/verify-totp', '/two-factor/disable']);
const staffPasskeys = (worker, opts) => ({
  id: 'chounngang-staff-passkeys',
  hooks: {
    before: [{ matcher: (ctx) => GUARDED.has(ctx.path), handler: createAuthMiddleware((ctx) => guardStaffPasskeys(worker, ctx, opts.secret, opts)) },
      { matcher: (ctx) => ctx.path === '/passkey/delete-passkey' || ctx.path === '/two-factor/disable', handler: createAuthMiddleware((ctx) => removeKeepingOne(worker, ctx, opts)) },
      { matcher: (ctx) => ctx.path === '/two-factor/generate-backup-codes', handler: createAuthMiddleware((ctx) => newStaffCodes(worker, ctx, opts)) }],
    after: [{ matcher: (ctx) => NOTED.has(ctx.path), handler: createAuthMiddleware((ctx) => noteStaffPasskey(worker, ctx, opts)) }],
  },
});

/** which web app a new session was signed in from: 'admin' when the page that asked is the back office's own address
    (ADMIN_URL, 0040_admin_sessions.sql), else 'site' (the customer and shop sites) */
export const signInAppOf = (headers, adminOrigin) => {
  const h = headers?.get ? headers : new Headers(headers || {});
  return adminOrigin && h.get('origin') === adminOrigin ? 'admin' : 'site';
};

/** Better Auth's own connections: the only ones here through pg (everything else is postgres.js, db.js). The database closing one
    (a restart, a sleep of the computer) is told to that connection as an 'error', and with nobody listening it ends the whole
    server. pg listens for the ones that wait, and lets go of the ones in use: each has a listener of its own here, from the moment it opens.
    - the request on it fails as any other error does; the pool then opens another connection
    - one line for each connection, with the code alone: the message can carry the address and the user */
export function authPool(connectionString, log = console) {
  const pool = new pg.Pool({ connectionString, max: 4, options: ['search_path=auth', ...Object.entries(LIMITS.web).map(([k, v]) => `${k}=${v}`)].map((x) => `-c ${x}`).join(' ') }), told = new WeakSet(), cut = new WeakSet();
  const lost = (e, client) => { if (client && told.has(client)) return; if (client) told.add(client); log.warn?.(`auth: a database connection was closed (${e?.code || 'no code'})`); };
  pool.on('error', lost);   // one that waits: pg-pool takes it out
  pool.on('connect', (client) => {
    client.on('error', (e) => lost(e, client)); noteBusy(client);
    /* told in the middle of a query (57P01, 57P02…), only that query hears of it, and for a moment the connection still looks sound:
       given back then, the next request would be handed it and fail too. Closed as it comes back, the pool drops it */
    client.connection.on('errorMessage', (m) => { if (/^57P/.test(m.code)) cut.add(client); });
  });
  pool.on('release', (_err, client) => { if (cut.has(client)) client.end().catch(() => {}); });
  return pool;
}

/**
 * createAuth({ workerUrl, worker (postgres.js, BYPASSRLS), baseURL, secret, devLogin, sms (an SMS sender exists),
 *              onQueued (a code was queued: send now) })
 * partner: the shop site when it has its own address (lib/partner-site.js) · forShops: the instance for that address. It uses
 *   the same accounts and secret, but passkeys and an authenticator app of its own (lib/shop-sign-in.js), takes requests from
 *   the shop's pages only, and only sessions made there; the main one refuses those
 * → the Better Auth instance (auth.handler for /api/auth/*, auth.api.getSession for the session middleware)
 */
export function createAuth({ workerUrl, worker, baseURL, secret, devLogin = false, sms = false, onQueued = () => {}, log = console, env = process.env, rateLimit, partner = null, forShops = false }) {
  if (!secret || secret.length < 32) throw new Error('BETTER_AUTH_SECRET must be set (32+ characters)');
  /* signing in by phone only where the code can reach someone: an SMS sender, or a test machine that shows the code.
     SMS is left for a later phase, so in production the phone way is hidden and its send endpoint refuses */
  const phone = sms || devLogin;
  const pool = authPool(workerUrl, log);
  const url = new URL(baseURL);
  const own = forShops ? partner.origin : url.origin;   // the address this instance answers on
  /* the back office on its own address (ADMIN_URL, e.g. https://admin.example.com, docs/FINANCE-PLAN.md): its pages sign
     in through this same /api/auth (the admin site passes /api/auth on to this server), so it is a trusted origin, its
     sessions are marked 'admin', and passkeys work on both addresses: PASSKEY_RP_ID is the domain they share
     (example.com). Without ADMIN_URL nothing changes: one site, passkeys tied to its own host name */
  const adminOrigin = originOf(env.ADMIN_URL);
  const rpID = env.PASSKEY_RP_ID || url.hostname;   // the customer site and the back office. The shop site's is its own host name: see passkey() below
  for (const o of [url.origin, adminOrigin].filter(Boolean)) {
    const host = new URL(o).hostname;
    if (host !== rpID && !host.endsWith(`.${rpID}`)) throw new Error(`PASSKEY_RP_ID (${rpID}) must be ${host} or a domain it ends with`);
  }
  const social = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) social.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  if (env.LINE_CHANNEL_ID && env.LINE_CHANNEL_SECRET) social.line = { clientId: env.LINE_CHANNEL_ID, clientSecret: env.LINE_CHANNEL_SECRET };

  const auth = betterAuth({
    appName: BRAND,
    baseURL: forShops ? own : baseURL,
    basePath: '/api/auth',
    onAPIError: { throw: true },   // what is no refusal of its own goes to the app (lib/trouble.js), which says it as for any other request
    secret,
    database: pool,
    /* the shop site trusts its own pages alone, and no other site trusts them: subdomains are "same site" to a browser, so a
       page of one could otherwise send a request with the other's cookie */
    trustedOrigins: forShops ? [own] : [url.origin, ...(adminOrigin ? [adminOrigin] : []), ...(env.TRUSTED_ORIGINS || '').split(',').map((x) => x.trim())]
      .filter((o) => o && originOf(o) !== partner?.origin),   // trimmed as lib/guard.js does (A-1)
    emailAndPassword: { enabled: false },   // no passwords, by design
    socialProviders: social,
    /* freshAge 0: Better Auth's own fresh-session check is off. It guards the device list too, so with the 10 minutes of
       lib/reauth.js (FIX-01) the security page failed to load on any older sign-in, and with the default 24 hours it
       failed a day later. What needs a new sign-in is said in one place instead, FRESH_ONLY above: every endpoint this
       site opens that adds or removes a way in, the passkey ones among them */
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24, freshAge: 0,
      /* how this session was signed in: the back office (server/admin/) takes passkey sessions only (0013_back_office.sql) */
      additionalFields: { signInMethod: { type: 'string', required: false, input: false },
        signInApp: { type: 'string', required: false, input: false } } },   // 'site', 'admin' (0040_admin_sessions.sql) or 'partner' (0083_partner_sessions.sql)
    advanced: { cookiePrefix: 'chounngang', database: { generateId: () => randomUUID() },
      /* the visitor's IP for rate limits and sessions: only the header server/app.js writes (TRUST_PROXY), never
         X-Forwarded-For, which anyone can fill in (pentest S1: a made-up one sent codes without limit, and behind
         the tunnel every visitor shared one bucket) */
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
    hooks: {
      /* before a code is checked: tie an existing Better Auth row to the core.users row the email or phone belongs to */
      before: createAuthMiddleware(async (ctx) => {
        if (!authPathAllowed(ctx.path, { forShops })) throw new APIError('NOT_FOUND', { message: 'not_found', code: 'NOT_FOUND' });
        /* a session of the other site opens nothing here, sign-in settings included (0083). ctx.request: a call from the
           browser; our own getSession is checked where it is used (auth.js session) */
        if (partner && ctx.request) {
          const tokens = tokensOf(ctx.request.headers, secret);
          const [other] = tokens.length ? await worker`select 1 from auth.session where token in ${worker(tokens)} and ("signInApp" = 'partner') <> ${forShops}` : [];
          if (other) throw new APIError('UNAUTHORIZED', { message: 'other_site_session', code: 'OTHER_SITE_SESSION' });
        }
        /* signing out is done here: Better Auth's own answers "signed out" also when the session could not be deleted. It fails here, and the session,
           its cookie and what the page says all stay (src/sign-out.js) */
        if (ctx.path === '/sign-out') { const mine = ctx.headers ? tokensOf(ctx.headers, secret) : []; if (mine.length) await worker`delete from auth.session where token in ${worker(mine)}`; }
        /* a backup code is for signing in, and for nothing else: from a session it would be used up with no sign-in to show for it */
        if (ctx.path === '/two-factor/verify-backup-code' && await sessionOf(worker, ctx, secret)) throw no('BAD_REQUEST', 'BACKUP_CODE_SIGNS_IN');
        if (FRESH_ONLY.has(ctx.path)) {
          /* the session by its cookie or Bearer token (this runs before the bearer plugin turns one into the other) */
          const tokens = ctx.headers ? tokensOf(ctx.headers, secret) : [];
          const [s] = tokens.length ? await worker`select min("createdAt") as at from auth.session where token in ${worker(tokens)}` : [];
          if (s?.at && Date.now() - new Date(s.at).getTime() > REAUTH_MINUTES * 60_000) {
            throw new APIError('FORBIDDEN', { message: 'reauth_required', code: 'REAUTH_REQUIRED', error: 'reauth_required', minutes: REAUTH_MINUTES });
          }
        }
        /* a device is signed out by its session id (the lists below show no tokens): the token is looked up here */
        if (ctx.path === '/revoke-session' && UUID.test(ctx.body?.token || '')) {
          const [row] = await worker`select token from auth.session where id = ${ctx.body.token}`;
          return { context: { body: { ...ctx.body, token: row?.token || 'none' } } };   // Better Auth checks it is the user's own
        }
        if (ctx.path === '/sign-in/email-otp') await linkKnown(worker, { email: ctx.body?.email });
        if (ctx.path === '/phone-number/verify') await linkKnown(worker, { phone: ctx.body?.phoneNumber });
        /* one SMS a minute per number. Checked here, before Better Auth replaces the stored code with a new one,
           so the code already sent keeps working */
        if (ctx.path === '/phone-number/send-otp' && !phone) throw new APIError('NOT_FOUND', { message: 'phone_sign_in_off', code: 'PHONE_SIGN_IN_OFF' });
        if (ctx.path === '/phone-number/send-otp' && ctx.body?.phoneNumber) {
          const [recent] = await worker`select 1 from sys.outbox where event_type = 'sms.sign_in_code' and payload->>'to' = ${ctx.body.phoneNumber}
                                        and created_at > now() - interval '60 seconds' limit 1`;
          if (recent) throw new APIError('TOO_MANY_REQUESTS', { message: 'wait_before_resend', code: 'WAIT_BEFORE_RESEND' });
        }
        /* the same for an email address, whatever IP asks: one code a minute, six an hour, so no one can flood
           someone's inbox from many addresses (pentest S1) */
        if (ctx.path === '/email-otp/send-verification-otp' && ctx.body?.email) {
          const [n] = await worker`select count(*) filter (where created_at > now() - interval '60 seconds')::int as minute, count(*)::int as hour
                                   from sys.outbox where event_type = 'email.sign_in_code' and lower(payload->>'to') = lower(${String(ctx.body.email)})
                                    and created_at > now() - interval '1 hour'`;
          if (n.minute) throw new APIError('TOO_MANY_REQUESTS', { message: 'wait_before_resend', code: 'WAIT_BEFORE_RESEND' });
          if (n.hour >= 6) throw new APIError('TOO_MANY_REQUESTS', { message: 'too_many_codes', code: 'TOO_MANY_CODES' });
        }
        const undo = await keepCode(worker, ctx, forShops ? 'shopTwoFactor' : 'twoFactor'); if (undo) ifBusy(undo);
      }),
      /* a session's token is what signs the browser in: it never goes out in an answer, only in its cookie. The device
         list and the current session show the session id instead (pentest round 2, M13 and L28) */
      after: createAuthMiddleware(async (ctx) => {
        const hide = (x) => (x && typeof x === 'object' && 'token' in x ? { ...x, token: x.id } : x);
        if (ctx.path === '/passkey/verify-registration') {   // asked to sign in with the new passkey too: the cookie does that
          const made = ctx.context.returned;
          if (made?.session?.token) { const { session: _s, user: _u, ...key } = made; return ctx.json(key); }
          return;
        }
        if (ctx.path !== '/list-sessions' && ctx.path !== '/get-session' && !SIGNED_IN_BY.has(ctx.path)) return;
        const out = ctx.context.returned;
        if (!out || out instanceof Response || isAPIError(out)) return;
        if (SIGNED_IN_BY.has(ctx.path)) { if (out.session) return ctx.json({ ...out, session: hide(out.session) }); if (!('token' in out)) return; const { token, ...rest } = out; return ctx.json(rest); }   // the cookie signs in
        if (Array.isArray(out)) return ctx.json(out.map(hide));
        if (out.session) return ctx.json({ ...out, session: hide(out.session) });
      }),
    },
    /* per visitor IP (TRUST_PROXY, lib/client-ip.js). Better Auth runs it in production only; rateLimit: true turns it on
       elsewhere, so a test proves it works (security.test.js, QA-09). The per-address limits above always run */
    rateLimit: { ...(rateLimit != null ? { enabled: !!rateLimit } : {}),
      customRules: { '/phone-number/send-otp': { window: 60, max: 3 }, '/email-otp/send-verification-otp': { window: 60, max: 5 } } },
    databaseHooks: {
      /* a session made to replace another (turning the authenticator app on swaps the session) keeps how that one was
         signed in and where: turning the app on is not a sign-in with it */
      session: { create: { before: told(async (session, ctx) => {
        await ensureProfile(worker, session.userId, ctx?.headers);   // whichever way they signed in
        return { data: { ...session,
        signInMethod: session.signInMethod || signInMethodOf(ctx?.path, ctx, { forShops }), signInApp: forShops ? 'partner' : session.signInApp || signInAppOf(ctx?.headers, adminOrigin) } };
      }) } },
      user: {
        create: {
          /* someone already in core.users keeps their id (and so their bookings) */
          before: told(async (given) => {
            const user = withTrustedEmail(given);   // an address the provider did not confirm is not used (FIX-12)
            const email = realEmail(user.email), phone = user.phoneNumber || null;
            const [known] = await worker`select u.id, exists (select 1 from auth."user" a where a.id = u.id::text) as taken
                                         from core.users u where (${email}::citext is not null and u.email = ${email})
                                                              or (${phone}::text is not null and u.phone = ${phone})
                                         order by (u.email = ${email}) desc nulls last limit 1`;
            if (known?.taken) return false;   // already a Better Auth user, reached another way (see linkKnown)
            if (known) return { data: { ...user, id: known.id } };
            if (user !== given) return { data: user };
          }),
          after: told(async (user, ctx) => {
            const email = realEmail(user.email), phone = user.phoneNumber || null;
            await worker`insert into core.users (id, email, phone, display_name, language)
                         values (${user.id}, ${email}, ${phone}, ${user.name || (email ? email.split('@')[0] : phone ? `ผู้ใช้ ${phone.slice(-4)}` : 'ผู้ใช้ใหม่')}, ${langFrom(ctx?.headers)})
                         on conflict (id) do update set phone = coalesce(core.users.phone, excluded.phone)`;
          }),
        },
      },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 5,
        storeOTP: 'hashed',
        async sendVerificationOTP({ email, otp, type }, ctx) {
          await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
                       values ('email.sign_in_code', 'email', ${randomUUID()},
                               ${worker.json({ to: email, type, code: otp, lang: langFrom(ctx?.headers), expiresAt: new Date(Date.now() + 600e3).toISOString() })})`;
          onQueued();
          if (devLogin) log.info?.(`[dev] รหัสเข้าสู่ระบบของ ${email}: ${otp}`);
        },
      }),
      phoneNumber({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 5,
        phoneNumberValidator: (phone) => PHONE.test(phone),
        signUpOnVerification: { getTempEmail: phoneMail, getTempName: (phone) => `ผู้ใช้ ${phone.slice(-4)}` },
        /* a verified number is the profile's number too (core.users.phone), also when it is added to an account later
           (updatePhoneNumber): the sign-in record and the profile agree (QA L27). Not when another account already has it */
        callbackOnVerification: told(async ({ phoneNumber: to, user }) => {
          await worker`update core.users set phone = ${to}, updated_at = now() where id = ${user.id} and phone is distinct from ${to}
                       and not exists (select 1 from core.users o where o.phone = ${to} and o.id <> ${user.id})`;
        }),
        async sendOTP({ phoneNumber: to, code }, ctx) {
          await worker`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
                       values ('sms.sign_in_code', 'phone', ${randomUUID()},
                               ${worker.json({ to, code, lang: langFrom(ctx?.headers), expiresAt: new Date(Date.now() + 300e3).toISOString() })})`;
          onQueued();
          if (devLogin) log.info?.(`[dev] รหัส SMS ของ ${to}: ${code}`);
        },
      }),
      /* the shop site's passkeys are its own (0084): a table no other site's sign-in touches, and its host name as the RP ID,
         so a browser offers a shop only the ones made there. A shop's passkey signs in alone, so the device must check who holds
         it (userVerification), and must find it without being told the account (residentKey) */
      forShops ? passkey({ rpID: new URL(own).hostname, rpName: `${BRAND} สำหรับร้าน`, origin: own, schema: { passkey: { modelName: 'shopPasskey' } },
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' } })
        : passkey({ rpID, rpName: BRAND, origin: adminOrigin ? [url.origin, adminOrigin] : own }),
      alwaysAsked(worker, { forShops }),
      twoStep({ forShops }),
      bearer(),
      ...(forShops ? [shopSocialSecondStep(own), shopSignIn({ worker, secret, devLogin, shopUrl: own, onQueued, log }), shopDevices({ worker, shopUrl: own, devLogin, onQueued, log })]
        : [staffPasskeys(worker, { siteUrl: url.origin, secret, log, devLogin, partner }), staffSetup({ worker, devLogin, secure: url.protocol === 'https:', adminUrl: adminOrigin ? `${adminOrigin}/admin/` : null, onQueued })]),
      staffWrongCodes({ worker, secret, onQueued, log }),
      appNumberOnce({ worker, secret, table: forShops ? 'shopTwoFactor' : 'twoFactor' }),   // after the checks above
      ...(devLogin ? [devSignIn(worker)] : []),
    ],
  });
  auth.methods = { email: true, phone, passkey: true, google: !!social.google, line: !!social.line, dev: devLogin, twoFactor: true };
  auth.handler = orBusy(auth.handler, log);
  auth.close = () => pool.end();
  return auth;
}
