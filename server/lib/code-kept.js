/* A code that was right, and then the sign-in could not be finished because the database was held up: 503 `busy` (auth-busy.js), and the same code is good
   when it is typed again. Better Auth uses a code up first and makes the session after, each on its own; so what a code is kept in is read before it is
   checked, and put back when the answer is `busy`, never for a refusal. A code that is still there, or a newer one sent since, is left as it is.
     email, phone: auth.verification · after either, the step for the app's number or a backup code: auth.verification too (the signed cookie names it),
     with the app's own row for the backup codes and the last number used (0131) */
import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto';
import { stepOf } from './app-number.js';

const FIRST = { '/sign-in/email-otp': (b) => `sign-in-otp-${String(b?.email ?? '').toLowerCase()}`, '/phone-number/verify': (b) => `phone-number-otp-${b?.phoneNumber ?? ''}` };
const SECOND = new Set(['/two-factor/verify-totp', '/two-factor/verify-backup-code']);

/** → a function that puts back what this request used up, or null for a request with no code. table: 'twoFactor' or 'shopTwoFactor' */
export async function keepCode(worker, ctx, table) {
  const second = SECOND.has(ctx.path), first = FIRST[ctx.path]?.(ctx.body);
  const step = second ? await ctx.getSignedCookie(ctx.context.createAuthCookie('two_factor').name, ctx.context.secret) : null, names = first ? [first] : step ? [step, `2fa-attempts-${step}`] : [];
  if (!names.length) return null;
  const rows = await worker`select * from auth.verification where identifier in ${worker(names)} and "expiresAt" > now() order by "createdAt" desc`;
  const userId = step && rows.find((r) => r.identifier === step)?.value, apps = worker.unsafe(`auth."${table}"`), key = ctx.context.secretConfig, code = String(ctx.body?.code ?? '');
  const [app] = userId ? await worker`select id, secret, "backupCodes" as codes, "lastUsedStep" as last from ${apps} where "userId" = ${userId}` : [];
  const read = async (sealed) => JSON.parse(await symmetricDecrypt({ key, data: sealed }));
  return () => worker.begin(async (tx) => {
    for (const name of names) {
      const r = rows.find((x) => x.identifier === name);   // the latest, which is the one that counts
      if (r) await tx`insert into auth.verification (id, identifier, value, "expiresAt", "createdAt", "updatedAt") select ${r.id}, ${r.identifier}, ${r.value}, ${r.expiresAt}, ${r.createdAt}, ${r.updatedAt}
        where not exists (select 1 from auth.verification where identifier = ${name}) on conflict do nothing`;
    }
    if (!app) return;
    if (ctx.path === '/two-factor/verify-totp') { const used = await stepOf(await symmetricDecrypt({ key, data: app.secret }), code); if (used !== null) await tx`update ${apps} set "lastUsedStep" = ${app.last} where id = ${app.id} and "lastUsedStep" = ${used}`; return; }
    const [now] = await tx`select "backupCodes" as codes from ${apps} where id = ${app.id} for update`, left = now && await read(now.codes);
    if (left && !left.includes(code) && (await read(app.codes)).includes(code)) await tx`update ${apps} set "backupCodes" = ${await symmetricEncrypt({ key, data: JSON.stringify([...left, code]) })} where id = ${app.id}`;
  });
}
