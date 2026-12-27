/* Signing in when the database is too long busy (server/db.js LIMITS): 503 `busy`, as everywhere else (lib/trouble.js). Better Auth turns a failed query into an answer of
   its own: a 500 with nothing in it, a refusal that is not true ("this step is over"), or a way back to the site with an error. So what its connections were told by the
   database is kept beside the request, and a refusal given after one of them waited too long is not passed on. What went well stays as it is.
   Our own questions inside Better Auth's work (its databaseHooks) go through other connections, and it swallows those as well: told() keeps them.
   A code used up on the way is put back (code-kept.js), so that trying again is true. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { fromDb } from './errors.js';

const asked = new AsyncLocalStorage();
const isBusy = (e) => !!e && fromDb(e)?.code === 'busy';

const note = (e) => { const x = asked.getStore(); if (x && isBusy(e)) x.busy ??= e; };
/** work of ours that Better Auth calls: what it fails with is noted as well, and thrown on */
export const told = (fn) => async (...args) => { try { return await fn(...args); } catch (e) { note(e); throw e; } };
/** what undoes this request's use of a code, should the answer be `busy` */
export const ifBusy = (undo) => { const x = asked.getStore(); if (x) x.undo = undo; };

/** a connection of Better Auth's pool (pg): what its queries fail with is noted for the request they are for */
export const noteBusy = (client) => {
  const query = client.query;
  client.query = function noted(...args) {
    const r = Reflect.apply(query, this, args);
    if (typeof r?.then === 'function') r.then(null, note);
    return r;
  };
};
const refused = (res) => res.status >= 400 || (res.status >= 300 && /[?&]error=/.test(res.headers.get('location') ?? ''));
/** the handler, which throws what the database said when that is why it refused */
export const orBusy = (handler, log = console) => (req) => asked.run({ busy: null, undo: null }, async () => {
  const x = asked.getStore(), gone = async (e) => { try { await x.undo?.(); } catch (u) { log.warn?.(`[busy] a code was not put back ${u?.code ?? ''}`); } return e; };
  let res; try { res = await handler(req); } catch (e) { throw isBusy(e) ? await gone(e) : e; }
  if (x.busy && refused(res)) throw await gone(x.busy);
  return res;
});
