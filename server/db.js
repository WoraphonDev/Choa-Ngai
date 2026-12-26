/* Two pools, as in db/migrations/0001_security.sql:
   - app: DATABASE_URL, a login role in chounngang_app. Always under Row Level Security: every request runs in
     withCtx(), which tells the database who is asking (app.user_id) and for which shop (app.shop_id).
   - worker: DATABASE_WORKER_URL, chounngang_worker (BYPASSRLS). Only for work before the user is known (signing in). */
import postgres from 'postgres';
import { currentRequest } from './lib/request-info.js';

const types = {
  bigint: { to: 20, from: [20], serialize: (x) => String(x), parse: (x) => Number(x) },        // money in satang fits a JS number
  numeric: { to: 1700, from: [1700], serialize: (x) => String(x), parse: (x) => Number(x) },   // scores, rates, percentages
};

export function connect(url, options = {}) {
  if (!url) throw new Error('database url missing');
  return postgres(url, { max: 10, idle_timeout: 30, transform: { ...postgres.camel, json: false }, types, ...options });
}

/** How long each kind of connection waits, in milliseconds: for a row that somebody has in hand, for the answer to one question, and with a transaction left open.
    Past it the database lets go and takes everything of that transaction back; whoever asked gets 503 `busy` (lib/errors.js) and may ask again.
      web    the customer's and the shops' site, signing in too · admin: the back office, whose reports take longer
      jobs   the work nobody waits for (reminders, sweeps) · mail: what is sent out, apart from the rest, so that no job holds up a letter
    The work on money has its own (pay/db.js) */
export const LIMITS = {
  web: { lock_timeout: 4000, statement_timeout: 20_000, idle_in_transaction_session_timeout: 60_000 },
  admin: { lock_timeout: 4000, statement_timeout: 60_000, idle_in_transaction_session_timeout: 60_000 },
  jobs: { lock_timeout: 5000, statement_timeout: 300_000, idle_in_transaction_session_timeout: 300_000 },
  mail: { lock_timeout: 3000, statement_timeout: 15_000, idle_in_transaction_session_timeout: 30_000 },
};
export const connectFor = (kind, url, options = {}) => connect(url, { ...options, connection: LIMITS[kind] });

/** Run fn(tx) in one transaction as this user (and shop). Everything it reads or writes is filtered by RLS. */
export async function withCtx(sql, { userId = null, shopId = null } = {}, fn) {
  await sql`select booking.expire_due()`;   // bikes and seats whose time to pay has run out are free before anything here looks (lib/holds.js); what somebody has in hand is passed over (0139). On its own: its locks end at once, and what it released stays released
  return sql.begin(async (tx) => {
    const { ip, ua } = currentRequest();   // for the audit log's ip and user_agent (0035)
    await tx`select set_config('app.user_id', ${userId ?? ''}, true), set_config('app.shop_id', ${shopId ?? ''}, true),
                    set_config('app.ip', ${ip}, true), set_config('app.user_agent', ${ua}, true),
                    set_config('timezone', 'Asia/Bangkok', true)`;
    return fn(tx);
  });
}
