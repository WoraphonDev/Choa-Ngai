/* The words of the site in other languages. The Thai text is the key: pages keep reading as Thai in the code, and
   t('อีก {n} วันถึงวันรับรถ', { n }) gives the English when the page is in English. Shared by the web apps
   (src/i18n.js) and the API's emails (server/messages.js), so both say the same thing the same way.
   A Thai text with no English yet stays Thai (and is listed in window.cnMissing in the browser, to fill in en.js). */
import EN from './en.js';
import PARTNER_EN from './partner-en.js';

/* the shop's site (/partner/) has its own list; where both have a text, the customer site's wording wins */
const DICTS = { en: { ...PARTNER_EN, ...EN } };
export const missing = new Set();

/** the text in `lang`, with {name} filled from vars */
export function translate(lang, th, vars) {
  let s = th.replace(/·[a-z0-9]+$/, '');   // 'X·1' is the singular form's key (Thai has no plural, so it reads the same); 'X·tab' and the like tell apart one Thai word with two meanings
  if (lang !== 'th') {
    const d = DICTS[lang]?.[th];
    if (d == null) missing.add(th); else s = d;
  }
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)) : s;
}
