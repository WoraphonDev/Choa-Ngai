/* A number from an authenticator app signs in once: the 30 seconds it belongs to are kept with the app (auth."twoFactor" or
   auth."shopTwoFactor"."lastUsedStep", 0131) and only a later one is taken after that, on whatever device and for whatever it is asked.
   Better Auth's two-factor plugin checks the number itself and counts the wrong ones. This runs just before it: a right number is
   marked as used in one statement, so of several requests with the same number one goes on; the others are told to wait for the next
   number, which is no wrong guess. Backup codes are used up by the plugin the same way. */
import { createOTP } from '@better-auth/utils/otp';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { symmetricDecrypt } from 'better-auth/crypto';
import { tokensOf } from '../admin/session.js';

const PERIOD = 30, AROUND = [-1, 0, 1];   // the plugin takes the number before and after the one now, for a clock a little off

/** which 30 seconds this number belongs to, the latest of those now taken, or null: not a number of this app */
export async function stepOf(secret, code, at = Date.now()) {
  const now = Math.floor(at / 1000 / PERIOD), otp = createOTP(secret, { digits: 6, period: PERIOD });
  const made = await Promise.all(AROUND.map((i) => otp.hotp(now + i))), i = made.lastIndexOf(String(code));
  return i < 0 ? null : now + AROUND[i];
}
export const usedAlready = () => new APIError('CONFLICT', { message: 'app_number_used', code: 'APP_NUMBER_USED' });

/** table: 'twoFactor' (the customer site and the back office) or 'shopTwoFactor' */
export const appNumberOnce = ({ worker, secret, table = 'twoFactor' }) => ({
  id: 'chounngang-app-number-once',
  hooks: { before: [{
    matcher: (ctx) => ctx.path === '/two-factor/verify-totp',
    handler: createAuthMiddleware(async (ctx) => {
      /* whose number: the person signed in, or the one whose first step is done (the plugin's own verifyTwoFactor takes the first it
         finds; a request with both is looked at for both) */
      const tokens = ctx.headers ? tokensOf(ctx.headers, secret) : [], first = await ctx.getSignedCookie(ctx.context.createAuthCookie('two_factor').name, ctx.context.secret);
      const signedIn = tokens.length ? (await worker`select "userId" as id from auth.session where token in ${worker(tokens)} and "expiresAt" > now()`).map((s) => s.id) : [];
      const half = first ? (await worker`select value from auth.verification where identifier = ${first} and "expiresAt" > now()`).map((v) => v.value) : [];
      const who = [...new Set([...signedIn, ...half])], rows = worker.unsafe(`auth."${table}"`);
      for (const app of who.length ? await worker`select id, "userId" as user_id, secret, "lockedUntil" > now() as locked from ${rows} where "userId" in ${worker(who)}` : []) {
        if (app.locked && !signedIn.includes(app.userId)) continue;   // the endpoint itself says it is locked
        const step = await stepOf(await symmetricDecrypt({ key: ctx.context.secretConfig, data: app.secret }), ctx.body?.code);
        if (step === null) continue;   // wrong: the plugin says so and counts it
        const [taken] = await worker`update ${rows} set "lastUsedStep" = ${step} where id = ${app.id} and coalesce("lastUsedStep", 0) < ${step} returning 1`;
        if (!taken) throw usedAlready();
      }
    }),
  }] },
});
