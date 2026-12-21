/* The visitor's IP, for limits. X-Forwarded-For is written by whoever sends the request, so its first entry can be
   anything the visitor likes. Only the entries our own proxies added can be believed: TRUST_PROXY=<n> says how
   many proxies stand in front of the API (1 = one load balancer), and the n-th entry from the right is the address
   the nearest of them saw. Unset: no proxy, so the TCP connection's own address. */
import { getConnInfo } from '@hono/node-server/conninfo';

/** the header the API itself writes with clientIp() before a request reaches Better Auth (server/app.js): Better Auth
    reads only this one (better-auth.js advanced.ipAddress), never X-Forwarded-For, which a visitor can make up */
export const CLIENT_IP_HEADER = 'x-chounngang-client-ip';

export function clientIp(c, env = process.env) {
  const hops = Number(env.TRUST_PROXY || 0);
  if (hops > 0) {
    const list = (c.req.header('x-forwarded-for') || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (list.length >= hops) return list[list.length - hops];
  }
  try { return getConnInfo(c).remote.address || 'local'; } catch { return 'local'; }   // app.request() in tests has no socket
}
