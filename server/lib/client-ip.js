/* The visitor's IP, for limits. X-Forwarded-For is written by whoever sends the request, so its first entry can be
   anything the visitor likes. Only the entries our own proxies added can be believed: TRUST_PROXY=<n> says how
   many proxies stand in front of the API (1 = one load balancer), and the n-th entry from the right is the address
   the nearest of them saw. Unset: no proxy, so the TCP connection's own address. */
import { isIP } from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';

/** the header the API itself writes with clientIp() before a request reaches Better Auth (server/app.js): Better Auth
    reads only this one (better-auth.js advanced.ipAddress), never X-Forwarded-For, which a visitor can make up */
export const CLIENT_IP_HEADER = 'x-chounngang-client-ip';

/** The number of proxies in front (TRUST_PROXY), asked for when the API starts. In production it must be said: there always
    is one there (deploy/: Cloudflare and Caddy), and without the number every visitor has the proxy's address, so the
    limits on PIN tries, sign-in codes and ad clicks become one allowance for everybody (A-3), and the team's history says the
    same address for every member (the back office asks too). Elsewhere: none unless set. */
export function proxyHops(env = process.env) {
  const v = (env.TRUST_PROXY || '').trim();
  if (env.NODE_ENV === 'production' && !/^[1-5]$/.test(v)) {
    throw new Error(`TRUST_PROXY must be set in production to the number of proxies in front of the API, 1 to 5 (now: ${v ? `"${v}"` : 'not set'}). `
      + 'In deploy/.env: TRUST_PROXY=2 behind Cloudflare Tunnel and Caddy, TRUST_PROXY=1 behind Caddy alone (deploy/README.md, step 6)');
  }
  return Number(v || 0);
}

export function clientIp(c, env = process.env) {
  const hops = Number(env.TRUST_PROXY || 0);
  if (hops > 0) {
    const list = (c.req.header('x-forwarded-for') || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (list.length >= hops) return list[list.length - hops];
  }
  try { return getConnInfo(c).remote.address || 'local'; } catch { return 'local'; }   // app.request() in tests has no socket
}

/** The address as one visitor's: an IPv4 address as it is, an IPv6 address as its /64 network ("2001:db8:0:1::/64"). A home
    or a server is given a whole /64, so whoever has one has more addresses than could ever be counted one by one.
    An IPv4 address written as IPv6 (::ffff:203.0.113.5) is that IPv4 address. Anything else comes back as it was. */
export function networkOf(ip) {
  const v = String(ip || '').split('%')[0];
  if (isIP(v) !== 6) return v;
  const [head, tail = ''] = new URL(`http://[${v}]`).hostname.slice(1, -1).split('::');   // the shortest form, any dotted end as hex
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const g = [...a, ...Array(8 - a.length - b.length).fill('0'), ...b].map((x) => parseInt(x, 16));
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.');
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(':')}::/64`;
}
