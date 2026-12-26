/* Signing in when the database is too long busy (server/db.js LIMITS): 503 `busy`, as everywhere else (lib/trouble.js). Better Auth turns a failed query into an answer of
   its own: a 500 with nothing in it, a refusal that is not true ("this step is over"), or a way back to the site with an error. So what its connections were told by the
   database is kept beside the request, and a refusal given after one of them waited too long is not passed on. What went well stays as it is. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { fromDb } from './errors.js';

const asked = new AsyncLocalStorage();
const isBusy = (e) => !!e && fromDb(e)?.code === 'busy';

/** a connection of Better Auth's pool (pg): what its queries fail with is noted for the request they are for */
export const noteBusy = (client) => {
  const query = client.query;
  client.query = function noted(...args) {
    const r = Reflect.apply(query, this, args);
    if (typeof r?.then === 'function') r.then(null, (e) => { const x = asked.getStore(); if (x && isBusy(e)) x.busy ??= e; });
    return r;
  };
};
const refused = (res) => res.status >= 400 || (res.status >= 300 && /[?&]error=/.test(res.headers.get('location') ?? ''));
/** the handler, which throws what the database said when that is why it refused */
export const orBusy = (handler) => (req) => asked.run({ busy: null }, async () => {
  const res = await handler(req), { busy } = asked.getStore();
  if (busy && refused(res)) throw busy;
  return res;
});
