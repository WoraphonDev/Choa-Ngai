/* Who is asking the back office, read with the back office's own database role (chounngang_admin), so this server
   needs neither the worker role nor Better Auth itself: the session cookie Better Auth set on sign-in (on the main
   API) is checked here with the same secret, then looked up in auth.session.
   Only the platform's team (core.platform_staff) gets in, and only from a session signed in with a passkey, or an email
   code followed by the authenticator app (auth.session."signInMethod" passkey, totp: 0013, 0043). An email or SMS code
   alone is not enough, nor are Google and LINE. And only once they have set that way in up with a setup code
   (sign_in_ready_at, 0130, server/lib/staff-setup.js): 403 staff_setup_required until then, whatever the account has.
   A test machine with DEV_LOGIN on lets other sessions in.
   With the back office on its own address (adminOrigin, from ADMIN_URL), only sessions signed in there count
   (auth.session."signInApp" = 'admin', 0040): a session from the customer or shop site does not open the back office,
   even as a Bearer token. One made on the shop site's own address ('partner', 0083) never does.
   A back office session lasts maxHours (ADMIN_SESSION_HOURS, default 12) from the moment of signing in
   (auth.session."createdAt", which Better Auth does not move when it extends a session): after that the team member
   signs in again (401 admin_session_expired). The session itself is left alone, so on a single address
   (no ADMIN_URL: a developer's machine, production does not start without it) the customer and shop sites keep working
   with it. */
import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIES = /(?:^|;\s*)(?:__Secure-)?chounngang\.session_token=([^;]+)/g;

/** 'token.signature' signed by Better Auth (HMAC-SHA256, base64) → the token, or null when the signature is wrong */
export const verifySigned = (signed, secret) => {
  const i = signed.lastIndexOf('.');
  if (i < 1) return null;
  const value = signed.slice(0, i), sig = Buffer.from(signed.slice(i + 1));
  const want = Buffer.from(createHmac('sha256', secret).update(value).digest('base64'));
  return sig.length === want.length && timingSafeEqual(sig, want) ? value : null;
};

/** every session token a request carries: a Bearer token (signed or not, as Better Auth's bearer plugin takes), then the
    signed cookies. A Bearer token with a wrong signature is skipped, as that plugin skips it: Better Auth then goes by the
    cookie, so a check that stopped at the bad token would find no session where Better Auth finds one */
export const tokensOf = (headers, secret) => {
  const plain = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
  const bearer = headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1], t = bearer && plain(bearer);
  return [t && (t.includes('.') ? verifySigned(t, secret) : t),
    ...[...(headers.get('cookie') || '').matchAll(COOKIES)].map((m) => verifySigned(plain(m[1]), secret))].filter(Boolean);
};
/** the session token in a request, or null */
export const tokenOf = (headers, secret) => tokensOf(headers, secret)[0] ?? null;

export const SESSION_HOURS = 12;
/** the ways of signing in that open the back office (the same list as server/better-auth.js STRONG, kept here so this
    server does not load Better Auth) */
export const STRONG = new Set(['passkey', 'totp', 'backup_code']);
/** the ways that approve money going out (0146): not a backup code */
export const PROOF = new Set(['passkey', 'totp']);

/** Middleware: c.get('userId'), c.get('staffRole'), or 401 not_signed_in / 401 admin_session_expired /
    403 admin_sign_in_required / 403 not_staff / 403 staff_setup_required / 403 strong_sign_in_required. */
export const staffOnly = (db, { secret, devLogin = false, adminOrigin = null, maxHours = SESSION_HOURS }) => async (c, next) => {
  const token = tokenOf(c.req.raw.headers, secret);
  const [s] = token ? await db`select s."userId" as user_id, s."signInMethod" as method, s."signInApp" as app,
                                      s."createdAt" + ${maxHours} * interval '1 hour' as ends_at, s."createdAt" as auth_at
                               from auth.session s where s.token = ${token} and s."expiresAt" > now()` : [];
  if (!s) return c.json({ error: 'not_signed_in' }, 401);
  if (s.app === 'partner' || (adminOrigin && s.app !== 'admin')) return c.json({ error: 'admin_sign_in_required' }, 403);   // signed in on another site
  if (new Date(s.endsAt) <= new Date()) return c.json({ error: 'admin_session_expired', hours: maxHours }, 401);
  const [staff] = await db`select p.role, p.sign_in_ready_at from core.platform_staff p join core.users u on u.id = p.user_id
                           where p.user_id = ${s.userId}::uuid and p.archived_at is null and u.archived_at is null`;
  if (!staff) return c.json({ error: 'not_staff' }, 403);
  if (!staff.signInReadyAt && !devLogin) return c.json({ error: 'staff_setup_required', method: s.method }, 403);
  if (!STRONG.has(s.method) && !devLogin) return c.json({ error: 'strong_sign_in_required', method: s.method }, 403);
  c.set('userId', s.userId); c.set('staffRole', staff.role); c.set('signInMethod', s.method); c.set('sessionEndsAt', s.endsAt);
  c.set('authAt', s.authAt);   // when this sign-in happened: risky work wants a recent one (lib/reauth.js)
  await next();
};
