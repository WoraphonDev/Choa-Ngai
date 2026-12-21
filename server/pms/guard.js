/* A shop types its PMS address; the server then calls it. Without a check, that would let anyone make the server call
   addresses only it can reach (its own database, cloud metadata at 169.254.169.254, the office network): SSRF.
   So a shop's PMS must be https on the public internet. The demo PMS is the one exception, and its address is never
   typed: the server sets it itself (kind 'mock'). PMS_ALLOW_PRIVATE=1 lifts the check on a developer's machine.
   Names are resolved here and every address must be public. A name can answer differently a moment later (DNS
   rebinding), so the server's fetch checks again on the address it actually connects to (safe-fetch.js). */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const v4 = (ip) => ip.split('.').map(Number);
export function isPrivateIp(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = v4(ip);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const h = hextets(ip);
  if (!h) return true;   // not an address we can read: not let through
  const v4of = (a, b) => `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
  /* an IPv4 address written as IPv6 is the IPv4 address: ::ffff:7f00:1 (= ::ffff:127.0.0.1, how new URL() writes it),
     ::127.0.0.1, NAT64 64:ff9b::/96 and 6to4 2002::/16 (QA M6) */
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0) && (h[6] || h[7] > 1)) return isPrivateIp(v4of(h[6], h[7]));
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) return isPrivateIp(v4of(h[6], h[7]));
  if (h[0] === 0x2002) return isPrivateIp(v4of(h[1], h[2]));
  if (h.every((x) => x === 0) || (h.slice(0, 7).every((x) => x === 0) && h[7] === 1)) return true;   // :: and ::1
  return (h[0] & 0xfe00) === 0xfc00      // fc00::/7 unique local
    || (h[0] & 0xffc0) === 0xfe80        // fe80::/10 link local
    || (h[0] & 0xffc0) === 0xfec0        // fec0::/10 old site local
    || (h[0] & 0xff00) === 0xff00        // multicast
    || (h[0] === 0x2001 && h[1] === 0)   // Teredo: an IPv4 tunnel
    || (h[0] === 0x2001 && h[1] === 0xdb8)   // documentation
    || (h[0] === 0x100 && h.slice(1, 4).every((x) => x === 0));   // 100::/64 discard
}

/** an IPv6 address as its 8 numbers (an IPv4 tail counts as two), or null */
function hextets(ip) {
  let s = ip.toLowerCase().replace(/%.*$/, '');   // a zone (fe80::1%eth0)
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    if (isIP(tail[1]) !== 4) return null;
    const [a, b, c, d] = v4(tail[1]);
    s = s.slice(0, -tail[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const parts = s.split('::');
  if (parts.length > 2) return null;
  const side = (x) => (x ? x.split(':') : []);
  const head = side(parts[0]), rest = parts.length === 2 ? side(parts[1]) : [];
  const fill = parts.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (parts.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array(fill).fill('0'), ...rest];
  if (all.length !== 8 || !all.every((x) => /^[0-9a-f]{1,4}$/.test(x))) return null;
  return all.map((x) => parseInt(x, 16));
}

export class UnsafeUrl extends Error { constructor(code) { super(code); this.code = code; } }

/** throws UnsafeUrl('bad_url' | 'https_only' | 'private_address' | 'unknown_host') */
export async function checkPmsUrl(raw, { allowPrivate = process.env.PMS_ALLOW_PRIVATE === '1', resolve = lookup } = {}) {
  let u;
  try { u = new URL(raw); } catch { throw new UnsafeUrl('bad_url'); }
  if (u.username || u.password) throw new UnsafeUrl('bad_url');
  if (allowPrivate) { if (!['http:', 'https:'].includes(u.protocol)) throw new UnsafeUrl('bad_url'); return u; }
  if (u.protocol !== 'https:') throw new UnsafeUrl('https_only');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await resolve(host, { all: true }).catch(() => { throw new UnsafeUrl('unknown_host'); });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new UnsafeUrl('private_address');
  return u;
}
