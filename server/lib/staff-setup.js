/* A back office team member's first way in, and a new one when all are lost: an emailed code, then the setup code another admin made
   on the team page (server/admin/staff.js) or deploy/make-admin.sh printed. KickRent spec 3.13 "บัญชีทีมงาน", 0130_staff_setup_code.sql.
   - until it is done (core.platform_staff.sign_in_ready_at) the back office takes no session of theirs, and nothing they have on the
     account counts, however it got there. No site adds a way in to such an account without the code: better-auth.js guardStaffPasskeys
   - a right code removes the passkeys and the app the account had and signs it out everywhere. This browser gets a new session and a
     ticket for 30 minutes, a cookie of its own: only it adds the first passkey or app, which opens the back office
   - the database counts the tries and uses the code up. It keeps only the SHA-256, and no log, email or history has the code */
import { createHash, randomBytes } from 'node:crypto';
import { APIError, createAuthEndpoint, createAuthMiddleware, isAPIError, sessionMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';

const sha = (x) => createHash('sha256').update(x).digest('hex');
const TICKET = 'chounngang.staff_setup', MINUTES = 30;
/** as people read it out and type it: small letters, spaces, O for 0, I or L for 1 */
export const plainCode = (x) => String(x).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
/** the emailed code comes first: a session by it, or by it and the app. Not Google, LINE or a passkey the account already had */
export const FIRST_STEP = new Set(['email', 'totp', 'backup_code']);
export const STAFF_SETUP_PATHS = new Set(['/staff-setup/status', '/staff-setup/code']);

const ticketOf = (headers) => headers?.get?.('cookie')?.match(/(?:^|;\s*)chounngang\.staff_setup=([\w-]{43})(?:;|$)/)?.[1] ?? null;
/** may this browser add the first way in to this account */
export const ticketOpen = async (worker, headers, userId) => {
  const t = ticketOf(headers);
  return !!t && (await worker`select core.staff_ticket_open(${userId}::uuid, ${sha(t)}) as open`)[0].open;
};

export const staffSetup = ({ worker, devLogin = false, secure = true, adminUrl = null, onQueued = () => {} }) => ({
  id: 'chounngang-staff-setup',
  endpoints: {
    staffSetupStatus: createAuthEndpoint('/staff-setup/status', { method: 'GET', use: [sessionMiddleware] }, async (ctx) => ctx.json({ open: await ticketOpen(worker, ctx.headers, ctx.context.session.user.id) })),
    staffSetupCode: createAuthEndpoint('/staff-setup/code', { method: 'POST', use: [sessionMiddleware], body: z.object({ code: z.string().max(40) }) }, async (ctx) => {
      const { user, session } = ctx.context.session;
      if (!FIRST_STEP.has(session.signInMethod) && !(devLogin && session.signInMethod === 'dev')) throw new APIError('FORBIDDEN', { message: 'email_sign_in_required', code: 'EMAIL_SIGN_IN_REQUIRED' });
      const code = plainCode(ctx.body.code);
      if (!/^[0-9A-HJKMNP-TV-Z]{12}$/.test(code)) throw new APIError('BAD_REQUEST', { message: 'setup_code_shape', code: 'SETUP_CODE_SHAPE' });   // not a whole code: a slip, not a guess
      const ticket = randomBytes(32).toString('base64url');
      const [r] = await worker`select * from core.use_staff_code(${user.id}::uuid, ${sha(code)}, ${sha(ticket)}, ${adminUrl})`;
      if (r.result === 'ok' || r.result === 'locked') onQueued();
      if (r.result === 'wrong') throw new APIError('BAD_REQUEST', { message: 'setup_code_wrong', code: 'SETUP_CODE_WRONG', left: r.triesLeft });
      if (r.result !== 'ok') { const why = `setup_code_${r.result}`; throw new APIError('CONFLICT', { message: why, code: why.toUpperCase() }); }
      /* every session ended, this one too: a new one here, signed in just now with the emailed code (signInMethodOf) */
      const now = await ctx.context.internalAdapter.findUserById(user.id);
      await setSessionCookie(ctx, { session: await ctx.context.internalAdapter.createSession(user.id), user: now });
      ctx.setCookie(TICKET, ticket, { httpOnly: true, secure, sameSite: 'strict', path: '/api/auth', maxAge: MINUTES * 60 });
      return ctx.json({ open: true });
    }),
  },
  hooks: { after: [{
    /* the first way in is there: the back office opens, and a session with an emailed code alone is worth nothing any more */
    matcher: (ctx) => ctx.path === '/passkey/verify-registration' || ctx.path === '/two-factor/verify-totp',
    handler: createAuthMiddleware(async (ctx) => {
      const out = ctx.context.returned, now = ctx.context.newSession, t = ticketOf(ctx.headers);
      if (!t || !out || isAPIError(out) || !now) return;
      const way = ctx.path === '/two-factor/verify-totp' ? 'app' : 'passkey';
      const [r] = await worker`select core.finish_staff_setup(${now.user.id}::uuid, ${sha(t)}, ${way}, ${now.session.token}, ${adminUrl}) as done`;
      if (!r.done) return;
      ctx.setCookie(TICKET, '', { httpOnly: true, secure, sameSite: 'strict', path: '/api/auth', maxAge: 0 });
      onQueued();
    }),
  }] },
});
