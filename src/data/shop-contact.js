/* A shop's LINE and social pages (shop.shops, 0096), read by the shop's form and the server alike. Only facebook.com,
   instagram.com, tiktok.com and line.me, and only a page's own address: whoever takes over a shop's account cannot put a
   made-up payment page there, nor one of those sites' own addresses that send people on (l.php?u=…), as whatever follows
   the "?" is dropped (KickRent 3.5). Each → the address as kept, '' for an empty field, null when it is not allowed. */
const linkOf = (text) => {
  const s = text.trim();
  if (/[\s\\\u0000-\u001f]/.test(s)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && !u.port ? u : null;
  } catch { return null; }
};
const onSite = (u, site) => !!u && [site, `www.${site}`, `m.${site}`].includes(u.hostname);
const pathOf = (u) => u.pathname.replace(/\/+$/, '');

export const lineOf = (text = '') => {
  const s = String(text ?? '').trim();
  if (!s) return '';
  if (/^@?[a-z0-9][a-z0-9._-]{2,29}$/i.test(s) && !/\.(me|com|net|co|th|io|app|link|shop|site|online)$/i.test(s)) return s.toLowerCase();
  const u = linkOf(s);
  return u && u.hostname === 'line.me' && /^\/(R\/)?ti\/[pg]2?\/[A-Za-z0-9@_~%.-]{1,120}$/.test(pathOf(u)) ? `https://line.me${pathOf(u)}` : null;
};
/* addresses of facebook.com that are not a page */
const NOT_PAGES = /^\/(l|flx|login|dialog|sharer|share|plugins|tr|recover|checkpoint|events|marketplace|watch|hashtag|ads|business)(\.php)?(\/|$)/i;
export const facebookOf = (text = '') => {
  const s = String(text ?? '').trim();
  if (!s) return '';
  const u = linkOf(s);
  if (!onSite(u, 'facebook.com')) return null;
  const path = pathOf(u);
  if (path === '/profile.php') { const id = u.searchParams.get('id'); return /^\d{1,30}$/.test(id || '') ? `https://www.facebook.com/profile.php?id=${id}` : null; }
  return /^(\/[A-Za-z0-9._%-]{1,100}){1,3}$/.test(path) && !/\.php/i.test(path) && !NOT_PAGES.test(path) ? `https://www.facebook.com${path}` : null;
};
const named = (site, re, out) => (text = '') => {
  const s = String(text ?? '').trim();
  if (!s) return '';
  const u = linkOf(s), m = onSite(u, site) && pathOf(u).match(re);
  return m ? out(m[1]) : null;
};
export const instagramOf = named('instagram.com', /^\/([A-Za-z0-9._]{1,60})$/, (n) => (/^(accounts|p|reel|reels|explore|direct|stories)$/i.test(n) ? null : `https://www.instagram.com/${n}`));
export const tiktokOf = named('tiktok.com', /^\/@([A-Za-z0-9._]{1,60})$/, (n) => `https://www.tiktok.com/@${n}`);

/** the fields, as the API names them → how each is read */
export const CONTACT_FIELDS = { line: lineOf, facebook: facebookOf, instagram: instagramOf, tiktok: tiktokOf };
/** where a LINE id or link opens · '' when it is an id with no @ (LINE has no address for those) */
export const lineHref = (line) => (!line ? '' : line.startsWith('https://') ? line : line.startsWith('@') ? `https://line.me/R/ti/p/${encodeURIComponent(line)}` : '');
