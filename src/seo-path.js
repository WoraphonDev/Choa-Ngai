/* The addresses search engines know (server/seo.js): /th|en|zh, /th|en|zh/rent/<city>, /th|en|zh/rent/<city>/<district
   or place>, /th|en|zh/shop/<shop>, /th|en|zh/help. The server sends the page's text for crawlers; here the app opens the same page at
   its own #/route:
     /en/shop/nimman-wheels                →  /en/shop/nimman-wheels#/search/nimman-wheels
     /th/rent/chiang-mai/nimmanhaemin      →  …#/area/chiang-mai/nimmanhaemin
   The language in the address wins for this visit (src/i18n.js reads it). Chinese (/zh) is the guide's text only: the
   site's own words stay in the visitor's Thai or English, and the choice is not kept. Once the visitor goes to another
   page of the app, the address goes back to / so it no longer names a page that is not on screen.
   Imported first by the customer app, before the shell reads the hash. */

const RE = /^\/(th|en|zh)(?:\/(rent|shop)\/([a-z0-9-]{1,60})(?:\/([a-z0-9-]{1,60}))?|\/(help))?\/?$/;   // a district or place only under rent (below)
const M = typeof location === 'undefined' ? null : location.pathname.match(RE);

/** the app's route for an address of this kind, or null */
export const routeOfPath = (m) => (!m || (m[4] && m[2] !== 'rent') ? null : m[5] ? '#/help' : m[2] === 'shop' ? `#/search/${m[3]}` : m[2] === 'rent' ? `#/area/${m[3]}${m[4] ? `/${m[4]}` : ''}` : '#/home');

/** the public address of a page of the app, for sharing and canonical links: '/en/shop/<slug>', '/th/rent/<city>/<district>' */
export const publicPath = (lang, kind, slug, sub) => `/${lang}${kind ? `/${kind}/${slug}${sub ? `/${sub}` : ''}` : ''}`;

const pathOf = () => location.pathname.match(RE);

if (M && routeOfPath(M)) {
  if (M[1] !== 'zh') try { localStorage.setItem('cn-lang', M[1]); } catch {}   // the visit keeps this language after the address goes back to /
  if (!location.hash || location.hash === '#' || location.hash === '#/') history.replaceState(history.state, '', `${location.pathname}${location.search}${routeOfPath(M)}`);
}
/* always, not only when the visit began at such an address: after a reload at /#/search/x, Back can still lead to /th/rent/chiang-mai */
if (typeof location !== 'undefined' && typeof addEventListener === 'function') {
  /* on another page of the app the address goes back to /, and the server's canonical, hreflang and JSON-LD go
     (they describe the page it sent, not the one on screen) */
  const leave = () => {
    const m = pathOf();
    if (!m || !routeOfPath(m) || location.hash.split('?')[0] === routeOfPath(m)) return;
    history.replaceState(history.state, '', `/${location.search}${location.hash}`);
    document.querySelectorAll('link[rel="canonical"], link[rel="alternate"][hreflang], script[type="application/ld+json"]:not([id])').forEach((x) => x.remove());
  };
  addEventListener('hashchange', leave);
  leave();   // an address that already names another page (/en/shop/x#/trips) goes back to / at once
  /* Back from /#/home to /en/shop/x#/search/x changes the path too, and browsers send no hashchange for that:
     send it, so the app draws the page the address now names */
  let last = location.pathname;
  addEventListener('popstate', () => {
    if (location.pathname !== last) { last = location.pathname; dispatchEvent(new HashChangeEvent('hashchange')); }
  });
  addEventListener('hashchange', () => { last = location.pathname; });
}

/** a page that writes its own JSON-LD, about what it shows, takes the server's away first: the two would say it twice (two
    FAQPage). At / the server's describes the site itself, and stays */
export const dropServerLd = () => { if (pathOf()) document.querySelectorAll('script[type="application/ld+json"]:not([id])').forEach((x) => x.remove()); };
