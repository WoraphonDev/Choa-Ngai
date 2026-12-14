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
  const s = ip.toLowerCase();
  if (s.startsWith('::ffff:')) return isPrivateIp(s.slice(7));
  return s === '::' || s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9')
    || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('ff');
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
