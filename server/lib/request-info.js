/* Who is asking, for the audit log: the visitor's IP (lib/client-ip.js, TRUST_PROXY) and user agent. A middleware
   keeps them for the length of the request, and every database transaction hands them to Postgres as app.ip and
   app.user_agent (server/db.js), where sys.audit_log's columns take them by default (migration 0035). So no
   audit insert has to pass them along. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { isIP } from 'node:net';
import { clientIp } from './client-ip.js';

const store = new AsyncLocalStorage();

export const requestInfo = ({ env = process.env } = {}) => (c, next) => {
  const ip = clientIp(c, env);
  return store.run({ ip: isIP(ip) ? ip : '', ua: (c.req.header('user-agent') || '').slice(0, 300) }, next);
};

/** { ip, ua } of the request being served, or empty strings outside one (jobs, scripts) */
export const currentRequest = () => store.getStore() || { ip: '', ua: '' };
