/* The fetch the server calls a shop's PMS with (client.js). checkPmsUrl (guard.js) looks the name up when the shop
   saves the address, but a name can answer differently a moment later (DNS rebinding): public when checked,
   127.0.0.1 or 169.254.169.254 when called. So the check is made again at the moment of connecting, on the very
   address the socket connects to: the request's own `lookup` refuses a name that resolves to any private address.
   No redirects are followed (a 30x could point anywhere). Answers come back as a standard Response. */
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';
import { isPrivateIp, UnsafeUrl } from './guard.js';

const MAX_BODY = 2 * 1024 * 1024;   // a PMS answer is small JSON; more is refused rather than kept in memory

/** dns.lookup with every address checked; `resolve` for tests */
export function publicLookup(resolve = dnsLookup) {
  return (host, options, cb) => {
    resolve(host, { ...options, all: true }, (err, addrs) => {
      if (err) return cb(err);
      const list = Array.isArray(addrs) ? addrs : [{ address: addrs, family: isIP(addrs) }];
      if (!list.length || list.some((a) => isPrivateIp(a.address))) return cb(new UnsafeUrl('private_address'));
      if (options?.all) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
}

export function safeFetch({ allowPrivate = process.env.PMS_ALLOW_PRIVATE === '1', resolve } = {}) {
  const lookup = allowPrivate ? undefined : publicLookup(resolve);
  return (url, init = {}) => new Promise((done, failed) => {
    const u = new URL(url);
    if (u.protocol !== 'https:' && !(allowPrivate && u.protocol === 'http:')) return failed(new UnsafeUrl('https_only'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!allowPrivate && isIP(host) && isPrivateIp(host)) return failed(new UnsafeUrl('private_address'));   // an IP is not looked up
    const send = u.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(u, { method: init.method || 'GET', headers: init.headers || {}, lookup, signal: init.signal }, (res) => {
      const chunks = []; let size = 0;
      res.on('data', (b) => { size += b.length; if (size > MAX_BODY) { req.destroy(new Error('answer_too_large')); return; } chunks.push(b); });
      res.on('end', () => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v != null) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
        const status = res.statusCode || 502;
        const body = [101, 204, 205, 304].includes(status) ? null : Buffer.concat(chunks);
        done(new Response(body, { status, statusText: res.statusMessage, headers }));
      });
      res.on('error', failed);
    });
    req.on('error', failed);
    if (init.body != null) req.write(init.body);
    req.end();
  });
}
