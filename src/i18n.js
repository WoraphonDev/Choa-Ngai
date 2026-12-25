/* Which language this visit is in, and t() for the words. Thai or English, chosen in this order:
   the language in a public address (/th/…, /en/…: the pages search engines know, src/seo-path.js), ?lang= in the address, the choice saved in this browser, then the browser's own language (Thai → Thai, anything
   else → English, as most visitors from abroad read English). Changing it reloads the page: every page and the
   kit's words, dates and numbers are drawn again in the new language. Signed in: it is saved to the account too,
   so the emails follow (server/messages.js). */
import { ADMIN, PARTNER } from './app-id.js';
import { translate, missing, useDicts, hasDicts } from './i18n/translate.js';

/* the shop's site keeps its own choice, Thai unless the shop's staff chose English there: a traveller's
   choice on the customer site does not switch the shop's site, nor the other way round. The back office is Thai. */
export { PARTNER };
const KEY = PARTNER ? 'cn-lang-partner' : 'cn-lang';
export const LANGS = [['th', 'ไทย', 'TH'], ['en', 'English', 'EN']];
const ok = (x) => x === 'th' || x === 'en';

function pick() {
  if (typeof window === 'undefined') return 'th';   // the seed script loads the catalog without a browser
  if (ADMIN) return 'th';   // the back office is Thai
  if (PARTNER) {
    try {
      const q = new URLSearchParams(location.search).get('lang');
      if (ok(q)) { localStorage.setItem(KEY, q); return q; }
      const saved = localStorage.getItem(KEY);
      if (ok(saved)) return saved;
    } catch {}
    return 'th';
  }
  try {
    const p = location.pathname.match(/^\/(th|en)(?:\/|$)/)?.[1];
    if (p) { localStorage.setItem(KEY, p); return p; }
    const q = new URLSearchParams(location.search).get('lang');
    if (ok(q)) { localStorage.setItem(KEY, q); return q; }
    const saved = localStorage.getItem(KEY);
    if (ok(saved)) return saved;
  } catch {}
  return (navigator.language || '').toLowerCase().startsWith('th') ? 'th' : 'en';
}

export const LANG = pick();
/* the server reads it for sign-in codes and new accounts (server/better-auth.js langFrom); the back office leaves it, and the
   shop's site too while it shares the customer site's address (/partner/): on its own address the cookie is its own */
if (typeof document !== 'undefined' && !ADMIN && !(PARTNER && /^\/partner\//.test(location.pathname))) document.cookie = `cn-lang=${LANG}; path=/; max-age=31536000; samesite=lax`;
export const chosen = () => { try { return ok(localStorage.getItem(KEY)); } catch { return false; } };
/** Intl locale for dates and numbers (Gregorian years in both) */
export const LOCALE = LANG === 'th' ? 'th-TH-u-ca-gregory' : 'en-GB';
if (typeof document !== 'undefined') document.documentElement.lang = LANG;

/** the English words, fetched when first needed: before any page draws on an English visit (the await below), or
    before the shop's site asks a question in English on a Thai page (partner/main.js). A Thai visit never loads them */
export async function loadDicts(lang = 'en') {
  if (lang !== 'en' || hasDicts('en')) return;
  const [en, partner, business] = await Promise.all([import('./i18n/en.js'), import('./i18n/partner-en.js'), import('./i18n/partner-business-en.js')]);
  useDicts('en', partner.default, business.default, en.default);   // the customer site's wording wins where both have a text
}
if (LANG === 'en') await loadDicts('en');

/** the language of a guide page's own text (src/apps/customer/pages/area*.js): Chinese when the visit came in at a
    /zh/… address (server/seo.js; a draft, so the site's own words stay Thai or English), else this visit's language */
export const pageLang = () => (typeof location !== 'undefined' && /^\/zh(?:\/|$)/.test(location.pathname) ? 'zh' : LANG);

/** the Thai text in this visit's language: t('ค้นหา'), t('{n} วัน', { n: 3 }) */
export const t = (th, vars) => translate(LANG, th, vars);
/** the same as t, for files where t is already a local name (today, a time) */
export const T = t;
/** a value with a Thai and an English form (names from the API: nameTh / nameEn) */
export const pickName = (th, en) => (LANG === 'en' && en ? en : th);

/** switch language: remember it here, tell the account (when signed in), draw everything again */
export async function setLang(lang, { save } = {}) {
  if (!ok(lang)) return;
  try { localStorage.setItem(KEY, lang); } catch {}
  try { await save?.(lang); } catch {}   // the account keeps the old one; this browser still switches
  const u = new URL(location.href);
  const path = u.pathname.replace(/^\/(th|en|zh)(?=\/|$)/, `/${lang}`);   // /en/shop/x → /th/shop/x: the same page in the other language (/zh/… too)
  if (u.searchParams.has('lang') || path !== u.pathname) { u.searchParams.delete('lang'); u.pathname = path; location.replace(u.toString()); } else location.reload();
}

/** signed in: a browser that never chose a language uses the account's; one that chose (the button, ?lang=, an
    /en/… address) tells the account through save(lang), so the emails come in the language the person uses */
export function followAccount(lang, save) {
  if (typeof window === 'undefined' || PARTNER || ADMIN || !ok(lang) || lang === LANG) return;
  if (!chosen()) setLang(lang);
  else Promise.resolve(save?.(LANG)).catch(() => {});
}

if (typeof window !== 'undefined') window.cnMissing = () => [...missing];
