/* The connections the work on money is done on (runner.js, links.js, alerts.js): the worker's role, in pools of their own, that never wait for long.
   Whoever cannot have a row within LIMITS.lock_timeout, or is not done within LIMITS.statement_timeout, lets go, and its turn comes again: both are shorter than the
   shortest lease (links.js LEASE), so nobody else has the same row in hand meanwhile. A transaction left open by a process that hangs is ended by the database. */
import { connect } from '../db.js';

/** milliseconds */
export const LIMITS = { lock_timeout: 3000, statement_timeout: 12_000, idle_in_transaction_session_timeout: 30_000 };
export const moneyDb = (url, { max = 6, limits = LIMITS } = {}) => connect(url, { max, connection: limits });
/** the row is in somebody's hands, or it took too long: nothing was done, and it may be asked again */
export const busy = (e) => ['55P03', '57014', '25P03'].includes(e?.code);
/** one long question of the books, on such a connection */
export const LONG = 60_000;
export const patiently = (db, fn) => db.begin(async (tx) => { await tx`select set_config('statement_timeout', ${String(LONG)}, true)`; return fn(tx); });
