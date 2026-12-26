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

/** Run fn(tx) in one transaction as this user (and shop). Everything it reads or writes is filtered by RLS. */
export async function withCtx(sql, { userId = null, shopId = null } = {}, fn) {
  await sql`select booking.expire_due()`;   // bikes and seats whose time to pay has run out are free before anything here looks (lib/holds.js). On its own: its locks end at once, and what it released stays released
  return sql.begin(async (tx) => {
    const { ip, ua } = currentRequest();   // for the audit log's ip and user_agent (0035)
    await tx`select set_config('app.user_id', ${userId ?? ''}, true), set_config('app.shop_id', ${shopId ?? ''}, true),
                    set_config('app.ip', ${ip}, true), set_config('app.user_agent', ${ua}, true),
                    set_config('timezone', 'Asia/Bangkok', true)`;
    return fn(tx);
  });
}
