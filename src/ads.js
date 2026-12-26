/* The ad picker (ported from KheePai): native creatives that look like the content around them, matched to the page
   (placement + city), rotated so the same ad does not show twice in a row, and capped per session.
   Swap pick() for a call to your ad server; keep the creative shape ({ image, brand, title, text, cta, href }). */
import * as C from '@gecko-ui-kit/components';
import { ADS, sponsorOf, adArt } from './data/sponsors.js';
import { store } from './store.js';
import { BRAND } from './ui.js';
import { THIRD_PARTY_SPONSORS } from './config.js';
import { t } from './i18n.js';

const CAP = 4;   // the most times one ad shows in a session
const seen = (() => { try { return JSON.parse(sessionStorage.getItem('choungang:adcap')) || {}; } catch { return {}; } })();
const remember = () => { try { sessionStorage.setItem('choungang:adcap', JSON.stringify(seen)); } catch {} };
let last = null;

export function pick(place, { city, exclude = [] } = {}) {
  const fits = ADS.filter((a) => a.places.includes(place) && (!a.cities || !city || a.cities.includes(city)) && !exclude.includes(a.id) && (seen[a.id] || 0) < CAP);
  if (!fits.length) return null;
  // searching a city: that city's ads first. No city: general ads first. Then the least shown, never the one just shown
  const rank = (a) => (city ? +!!a.cities : -!!a.cities);
  const ranked = fits.sort((a, b) => rank(b) - rank(a) || (seen[a.id] || 0) - (seen[b.id] || 0));
  const ad = ranked.find((a) => a.id !== last) || ranked[0];
  last = ad.id; seen[ad.id] = (seen[ad.id] || 0) + 1; remember();
  return ad;
}

/* a logo as a data: address, once per page view: an SVG shown as a picture loads nothing from outside itself */
const logoData = new Map();
const dataOf = (src) => {
  if (!logoData.has(src)) logoData.set(src, fetch(src).then((r) => (r.ok ? r.blob() : null)).then((b) => b && new Promise((ok) => {
    const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => ok(null); fr.readAsDataURL(b);
  })).catch(() => null));
  return logoData.get(src);
};

/** an adSlot creative for a placement, or null (the slot folds away): the sponsor's ad picture (0068), else one drawn
    from its colour and logo (or icon) */
export async function creative(place, ctx = {}) {
  const ad = pick(place, ctx); if (!ad) return null;
  const s = sponsorOf(ad.sponsor);
  const image = s.image || adArt(s, ctx.n || 0, s.logo ? await dataOf(s.logo) : null);
  return { id: ad.id, image, alt: '', brand: s.name, title: ad.title, text: ad.text, cta: s.cta, href: `#/sponsors/${s.id}`,
    sponsor: s.id, place, city: ctx.city };
}

/** options every native slot shares: the label and tracking */
export const adOpts = {
  label: t('ได้รับการสนับสนุน'), fallback: null,
  words: { ad: t('โฆษณา'), sponsored: t('ได้รับการสนับสนุน'), loading: t('กำลังโหลด'), advertise: t('ลงโฆษณากับ {brand}', { brand: BRAND }), advertiseSub: t('ให้นักเดินทางที่กำลังจะออกทริปเห็นแบรนด์คุณ') },
  onImpression: (info) => { const k = info.creative; if (!k?.id) return; store.adSeen(k.id, 'views'); store.sponsorSeen(k.sponsor, 'view', k.place, k.city); },
  onClick: (info) => { const k = info.creative; if (!k?.id) return; store.adSeen(k.id, 'clicks'); store.sponsorSeen(k.sponsor, 'click', k.place, k.city); },
};

/** a native card-sized ad in el; returns the slot so the page can destroy() it */
export const nativeAd = (el, place, ctx = {}) => THIRD_PARTY_SPONSORS && el && C.adSlot(el, { ...adOpts, size: 'infeed', load: () => creative(place, ctx) });

/** HTML for an ad cell to drop into a grid or a list of cards */
export const adCell = (place, cls = '') => (THIRD_PARTY_SPONSORS ? `<div class="cn-adcell ${cls}" data-ad="${place}"></div>` : '');
