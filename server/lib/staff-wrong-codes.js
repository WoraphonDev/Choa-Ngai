/* A team member's account and wrong sign-in codes (KickRent spec 3.13 no. 6, 3.14 no. 22; 0140): five within 15 minutes and every admin hears which account was tried,
   by email and in the bell, once for as long as it goes on. Counted by the database (core.wrong_staff_code), for the back office's team alone, on whichever site the code
   was typed. The code itself is never passed on. The answer to whoever typed it does not wait for this and does not change: it says nothing of who is on the team.
   A wrong setup code has an email of its own (lib/staff-setup.js). */
import { createAuthMiddleware, isAPIError } from 'better-auth/api';
import { tokensOf } from '../admin/session.js';

const PATHS = new Set(['/sign-in/email-otp', '/phone-number/verify', '/two-factor/verify-totp', '/two-factor/verify-backup-code']);
/** what Better Auth answers a code that is not right, or one more after too many. An old one, or a number of the app used twice, is no guess */
const WRONG = new Set(['INVALID_OTP', 'INVALID_CODE', 'INVALID_BACKUP_CODE', 'TOO_MANY_ATTEMPTS', 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE', 'ACCOUNT_TEMPORARILY_LOCKED']);

/** whose app number or backup code: the person signed in, or the one whose emailed code was right */
const secondStepOf = async (worker, ctx, secret) => {
  const tokens = ctx.headers ? tokensOf(ctx.headers, secret) : [];
  const [s] = tokens.length ? await worker`select "userId" as id from auth.session where token in ${worker(tokens)} and "expiresAt" > now() limit 1` : [];
  if (s) return s.id;
  const first = await ctx.getSignedCookie(ctx.context.createAuthCookie('two_factor').name, ctx.context.secret);
  return first ? (await worker`select value from auth.verification where identifier = ${first} and "expiresAt" > now()`)[0]?.value ?? null : null;
};

export const staffWrongCodes = ({ worker, secret, onQueued = () => {}, log = console }) => {
  const count = async (ctx) => {
    const second = ctx.path.startsWith('/two-factor/'), id = second ? await secondStepOf(worker, ctx, secret) : null;
    const email = ctx.path === '/sign-in/email-otp' ? String(ctx.body?.email ?? '') : null, phone = ctx.path === '/phone-number/verify' ? String(ctx.body?.phoneNumber ?? '') : null;
    if (!id && !email && !phone) return;
    const [{ told }] = await worker`select core.wrong_staff_code(${id}::uuid, ${email}, ${phone}) as told`;
    if (told) onQueued();
  };
  return {
    id: 'chounngang-staff-wrong-codes',
    hooks: { after: [{
      matcher: (ctx) => PATHS.has(ctx.path),
      handler: createAuthMiddleware(async (ctx) => {
        const out = ctx.context.returned;
        if (isAPIError(out) && WRONG.has(out.body?.code)) count(ctx).catch((e) => log.error?.(`wrong codes: ${e.code ?? e.name}`));   // no code and no address in the log
      }),
    }] },
  };
};
