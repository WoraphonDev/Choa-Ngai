/** The visitor's language for a code or a new account: the site's choice (the cn-lang cookie the web app sets),
    else the browser's (Thai → th, anything else → en, as the site picks it). */
export function langFrom(headers) {
  const h = headers?.get ? headers : new Headers(headers || {});
  const cookie = /(?:^|;\s*)cn-lang=(th|en)\b/.exec(h.get('cookie') || '')?.[1];
  if (cookie) return cookie;
  const accept = (h.get('accept-language') || '').trim().toLowerCase();
  return !accept || accept.startsWith('th') ? 'th' : 'en';
}
