/* The words of the site in other languages. The Thai text is the key: pages keep reading as Thai in the code, and
   t('อีก {n} วันถึงวันรับรถ', { n }) gives the English when the page is in English. Shared by the web apps
   (src/i18n.js) and the API's emails (server/messages.js), so both say the same thing the same way.
   A Thai text with no English yet stays Thai (and is listed in window.cnMissing in the browser, to fill in en.js). */
/* The dictionaries are handed in, not imported here: the server loads them at once (./with-dicts.js), a browser only on
   an English page (src/i18n.js), so a Thai visit does not download the ~240 kB of English (QA L51). */
import { BRAND } from '../data/brand.js';
const DICTS = {};
/** the words of `lang`: later dictionaries win where two have a text (the customer site's wording over the shop's) */
export const useDicts = (lang, ...dicts) => { DICTS[lang] = Object.assign({}, ...dicts); };
export const hasDicts = (lang) => !!DICTS[lang];
export const missing = new Set();

/** the text in `lang`, with {name} filled from vars. It is text, not HTML: a value goes in as it is, since most of
    it is shown by pop-ups, toasts and the kit's labels, which write text as text (escaped here, Mike's Bikes would read
    Mike&#39;s Bikes there). Written into HTML, a value from outside goes through esc() first:
    node scripts/check-t-html.mjs finds the ones that do not (server/test/t-html.test.js runs it) */
export function translate(lang, th, vars) {
  let s = th.replace(/·[a-z0-9]+$/, '');   // 'X·1' is the singular form's key (Thai has no plural, so it reads the same); 'X·tab' and the like tell apart one Thai word with two meanings
  if (lang !== 'th') {
    const d = DICTS[lang]?.[th];
    if (d == null) missing.add(th); else s = d;
  }
  const out = s.includes('{') ? s.replace(/\{(\w+)\}/g, (m, k) => vars?.[k] ?? (k === 'brand' ? BRAND : m)) : s;   // {brand}: the site's name (src/data/brand.js), no need to hand it in
  return lang === 'en' && vars ? onePlural(out) : out;
}

/* "1 shops · 1 deliver for free" → "1 shop · 1 delivers for free": an English text written for many, filled with 1
   (QA M17). Only the words the site counts; "1.5 days" or "21 shops" stay as they are */
const NOUNS = 'shop|bike|motorbike|day|night|review|trip|booking|model|seat|person|place|photo|guest|minute|hour|week|month|traveller|rental|question|answer|unit';
const ONE = new RegExp(`(^|[^\\d.,])1 (${NOUNS})s\\b`, 'g');
export function onePlural(text) {
  return String(text)
    .replace(ONE, '$11 $2')
    .replace(/(^|[^\d.,])1 people\b/g, '$11 person')
    .replace(/(^|[^\d.,])(1(?: of \d+ [a-z]+)?) (deliver|keep|take|offer|accept)\b/g, '$1$2 $3s')
    .replace(/(^|[^\d.,])(1(?: of \d+ [a-z]+)?) do not\b/g, '$1$2 does not')
    .replace(/(^|[^\d.,])(1(?: of \d+ [a-z]+)?) are\b/g, '$1$2 is');
}
