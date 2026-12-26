/* What kind of machine this is, for what may take money here:
     real      customers use it: NODE_ENV=production, or any of its addresses is under kickrent.com
     trial     set up as the real one but with no real money: SITE_KIND=trial. Never at the addresses customers use
     dev       a developer's machine
     unknown   SITE_KIND says something else, or trial at an address of the real site: nothing opens on it
   Every setting that holds an address is read, not one of them: the machine is the real one as soon as one says so. */
const ADDRESSES = ['PUBLIC_URL', 'BETTER_AUTH_URL', 'PARTNER_URL', 'ADMIN_URL', 'SITE_HOST', 'PARTNER_HOST', 'ADMIN_HOST', 'VITE_SITE_URL'];
const CUSTOMERS_USE = new Set(['kickrent.com', 'www.kickrent.com', 'partner.kickrent.com', 'admin.kickrent.com']);

/** the host name in an address or a bare host; null when it cannot be read. One that cannot and names the site is taken for it */
function hostOf(value) {
  const text = /^[^\s/:@?#]+(:\d+)?$/.test(value) ? `https://${value}` : value;
  try { const host = new URL(text).hostname.toLowerCase().replace(/\.+$/, ''); if (host) return host; } catch { /* below */ }
  return /kickrent\.com/i.test(value) ? 'kickrent.com' : null;
}
const hostsOf = (env) => [...ADDRESSES.map((k) => env[k]), ...String(env.TRUSTED_ORIGINS || '').split(/[\s,]+/)]
  .map((v) => String(v || '').trim()).filter(Boolean).map(hostOf);

export function siteKind(env = process.env) {
  const said = String(env.SITE_KIND || '').trim(), hosts = hostsOf(env);
  if (said === 'trial') return hosts.some((h) => h === null || CUSTOMERS_USE.has(h)) ? 'unknown' : 'trial';
  if (said) return 'unknown';
  return env.NODE_ENV === 'production' || hosts.some((h) => h && /(^|\.)kickrent\.com$/.test(h)) ? 'real' : 'dev';
}
/** at start: a machine that does not know what it is stops here */
export function checkSiteKind(env = process.env) {
  if (siteKind(env) === 'unknown') throw new Error('SITE_KIND is empty or "trial", and "trial" never at an address customers use (kickrent.com, www, partner, admin): the server does not start');
}
