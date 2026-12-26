/* The guide below a destination: its districts (ย่าน) and the places people arrive at (สนามบิน ท่าเรือ สถานีขนส่ง),
   and the tips shops write about them, which the team checks in the back office before they show.
   On the API they come from the database (GET /api/guides/:city, catalog.districts, catalog.places, content.area_tips:
   db/migrations/0020_area_guides.sql). On the sample data (no server) they are worked out here from the shops' area
   names (src/data/catalog.js, SPOT_EN) and the 'go' places of src/data/nearby.js, the same rows the seed writes; tips
   a shop writes stay in this browser, waiting, as there is no back office to check them.
   Numbers on the pages are worked out from the shops (store.shops()) in both cases, never typed. */
import { dayPrice, lowest } from './page-words.js';
import { SHOPS, cityOf, kmBetween, iso, addDays, today } from './data/catalog.js';
import { NEARBY } from './data/nearby.js';
import { PLACES, SPOT_EN } from './data/places.js';
import { DISTRICT_AT, KIND_OF_ICON, nearShops, SAMPLE_TIPS, slugOf, codeOf, TIP_PENDING_MAX, LEGAL_SECTIONS, officialUrl } from './data/guides.js';
import { REMOTE, api } from './remote.js';
import { store, MY_SHOP } from './store.js';

const KEY = 'choungang:guides';
const placeSlug = (cityCode) => PLACES.find((p) => p.city === cityCode)?.id;
const cityBySlug = (slug) => PLACES.find((p) => p.id === slug)?.city;

/* ---------- the sample data: the same rows scripts/seed/build-seed.mjs writes ---------- */
/** the districts of a destination, from the area names its shops use, in the order the shops come */
export function sampleDistricts(cityCode) {
  const names = [...new Set(SHOPS.filter((s) => s.city === cityCode).map((s) => s.areaTh))];
  return names.map((th, i) => {
    const here = SHOPS.filter((s) => s.city === cityCode && s.areaTh === th);
    const at = DISTRICT_AT[th] || [here.reduce((a, s) => a + s.at[0], 0) / here.length, here.reduce((a, s) => a + s.at[1], 0) / here.length];
    const en = SPOT_EN[th] || th;
    return { kind: 'district', slug: slugOf(en) || `district-${i + 1}`, city: cityCode, name: { th, en, zh: null }, at, sort: i };
  });
}
/** the places people arrive at (airports, piers, bus and railway stations), from src/data/nearby.js */
export function samplePlaces(cityCode) {
  return (NEARBY[cityCode] || []).filter((p) => p.kind === 'go' && KIND_OF_ICON[p.icon]).map((p, i) => ({
    kind: KIND_OF_ICON[p.icon], slug: slugOf(p.en), code: codeOf(p.en), city: cityCode, name: { th: p.th, en: p.en, zh: null }, at: p.at, sort: i,
  }));
}
const sampleTips = () => SAMPLE_TIPS.map((x) => {
  const s = SHOPS.find((y) => y.id === x.shop);
  return { id: `sample-${x.key}`, section: x.section, scope: x.scope, area: x.area, lang: x.lang, body: x.body, url: x.url || null, status: 'published',
    city: x.city, shop: { id: s.id, name: { th: s.nameTh, en: s.en } }, reviewedAt: iso(addDays(today(), -x.reviewedDaysAgo)), createdAt: iso(addDays(today(), -x.reviewedDaysAgo - 1)) };
});
const local = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { tips: [] }; } catch { return { tips: [] }; } };
const keep = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };

/* ---------- the API's shapes → the ones the pages use ---------- */
const nameOf = (x) => ({ th: x.nameTh, en: x.nameEn, zh: x.nameZh || null });
/* metres to each shop its page lists, as the server chose and measured them; not told (the sample data, the shop's own form): worked out here */
const distOf = (x) => (x.shops ? new Map(x.shops.map((s) => [s.shop, s.m])) : null);
const districtOf = (x, city) => ({ kind: 'district', slug: x.slug, city, name: nameOf(x), at: [Number(x.lat), Number(x.lng)], sort: x.sortOrder ?? 0, dist: distOf(x) });
const placeOf = (x, city) => ({ kind: x.kind, slug: x.slug, code: x.code || null, city, name: nameOf(x), at: [Number(x.lat), Number(x.lng)], sort: x.sortOrder ?? 0, dist: distOf(x) });
export const tipOf = (x, city) => ({ id: x.id, section: x.section, scope: x.scope, area: x.area || null, lang: x.language, body: x.body, url: x.sourceUrl || null,
  status: x.status || 'published', note: x.reviewNote || null, city, shop: { id: x.shopSlug, name: { th: x.shopNameTh, en: x.shopNameEn } },
  reviewedAt: x.reviewedAt || null, createdAt: x.createdAt || null });

/* ---------- what the guide pages read ---------- */
const cache = new Map();
/** a destination's districts, places and published tips: { districts, places, tips } (city: the page slug, 'chiang-mai') */
export function guideOf(citySlug) {
  const code = cityBySlug(citySlug);
  if (!code) return Promise.resolve(null);
  if (!REMOTE) return Promise.resolve({ districts: sampleDistricts(code), places: samplePlaces(code), tips: sampleTips().filter((t) => t.city === code) });
  if (!cache.has(citySlug)) {
    cache.set(citySlug, api(`/guides/${citySlug}`).then((r) => ({
      districts: r.districts.map((x) => districtOf(x, code)), places: r.places.map((x) => placeOf(x, code)), tips: r.tips.map((x) => tipOf(x, code)),
    })).catch((e) => { cache.delete(citySlug); throw e; }));
  }
  return cache.get(citySlug);
}
/** the district or place behind #/area/<city>/<sub>, or null */
export const subOf = (g, sub) => g?.districts.find((d) => d.slug === sub) || g?.places.find((p) => p.slug === sub) || null;

const bikesOf = (s) => s.fleet.reduce((n, l) => n + (l.closed ? 0 : l.units), 0);
const fromOf = (s) => lowest(s.fleet.filter((l) => !l.closed && l.units > 0));   // one day, booking fee included

/** the shops a district or place page lists, nearest first, each with { km } from its centre */
export function shopsFor(sub) {
  const shops = store.shops().filter((s) => s.city === sub.city);
  const all = sub.dist ? [...sub.dist].map(([id, m]) => ({ shop: shops.find((s) => s.id === id), m })).filter((x) => x.shop)   // in the server's order
    : shops.map((s) => ({ shop: s, m: Math.round(kmBetween(sub.at, s.at) * 1000) })).sort((a, b) => a.m - b.m);
  return nearShops(sub.kind, all).map((x) => ({ shop: x.shop, km: x.m / 1000 }));
}
/** whether a shop brings bikes to a place: airport and pier pick-up (facility port) there, free delivery to your stay near a station */
export const deliversTo = (sub, s) => (sub.kind === 'airport' || sub.kind === 'pier' ? s.facilities.includes('port') : s.facilities.includes('delivery'));

/** the numbers of a district or place page, from the shops it lists */
export function subFacts(sub) {
  const near = shopsFor(sub), shops = near.map((x) => x.shop);
  const prices = shops.map(fromOf).filter((p) => p != null), all = shops.flatMap((s) => s.fleet.filter((l) => !l.closed && l.units > 0).map(dayPrice)).filter((p) => p != null);
  const rev = shops.reduce((a, s) => a + s.reviews, 0);
  return {
    near, shops, bikes: shops.reduce((n, s) => n + bikesOf(s), 0),
    min: prices.length ? Math.min(...prices) : 0, max: all.length ? Math.max(...all) : 0,
    score: rev ? shops.reduce((a, s) => a + s.score * s.reviews, 0) / rev : 0, reviews: rev,
    delivery: shops.filter((s) => s.facilities.includes('delivery')).length,
    deliver: shops.filter((s) => deliversTo(sub, s)).length,
    nearest: near[0]?.km ?? null,
    dmin: shops.length ? Math.min(...shops.map((s) => s.deposit)) : 0, dmax: shops.length ? Math.max(...shops.map((s) => s.deposit)) : 0,
    cancel: shops.length ? Math.min(...shops.map((s) => s.cancelHours)) : 24,
  };
}

/* ---------- the shop's side: writing tips (/partner/#/guides) ---------- */
const shopHeader = () => store.me()?.shops?.[0]?.shopId;
const asShop = (path, init = {}) => api(`/partner${path}`, { ...init, shop: shopHeader() });

/** the shop's destination with its districts and places, and every tip the shop wrote: { city, districts, places, tips, counts } */
export async function myGuide() {
  if (REMOTE) {
    const r = await asShop('/guides');
    const code = r.city.code;
    return { city: { code, slug: r.city.slug, name: { th: r.city.nameTh, en: r.city.nameEn } }, districts: r.districts.map((x) => districtOf(x, code)),
      places: r.places.map((x) => placeOf(x, code)), tips: r.tips.map((x) => tipOf(x, code)), counts: r.counts };
  }
  const shop = store.shop(MY_SHOP), c = cityOf(shop.city);
  const tips = [...local().tips.filter((t) => t.shop.id === MY_SHOP), ...sampleTips().filter((t) => t.shop.id === MY_SHOP)]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return { city: { code: c.id, slug: placeSlug(c.id), name: { th: c.th, en: c.en } }, districts: sampleDistricts(c.id), places: samplePlaces(c.id), tips, counts: countsOf(tips) };
}
const countsOf = (tips) => ({ pending: tips.filter((t) => t.status === 'pending').length, published: tips.filter((t) => t.status === 'published').length,
  rejected: tips.filter((t) => t.status === 'rejected').length });

const refuse = (code) => { throw Object.assign(new Error(code), { code }); };
/** send a tip to the team: { section, scope: city | district | place, area (slug), lang, body, url } */
export async function writeTip(input) {
  if (REMOTE) {
    const r = await asShop('/guides/tips', { method: 'POST', body: { section: input.section, scope: input.scope, area: input.area || undefined,
      language: input.lang, body: input.body, sourceUrl: input.url || undefined } });
    return tipOf(r.tip);
  }
  const s = local(), shop = store.shop(MY_SHOP);
  if (LEGAL_SECTIONS.includes(input.section) && !input.url) refuse('source_required');
  if (LEGAL_SECTIONS.includes(input.section) && !officialUrl(input.url)) refuse('source_not_official');
  if (s.tips.filter((t) => t.shop.id === MY_SHOP && t.status === 'pending').length >= TIP_PENDING_MAX) refuse('too_many_pending');
  const tip = { id: `t${Date.now()}`, section: input.section, scope: input.scope, area: input.scope === 'city' ? null : input.area, lang: input.lang, body: input.body,
    url: input.url || null, status: 'pending', note: null, city: shop.city, shop: { id: shop.id, name: { th: shop.nameTh, en: shop.en } }, reviewedAt: null, createdAt: new Date().toISOString() };
  s.tips.push(tip); keep(s);
  return tip;
}
/** take a tip back: one still waiting, or one on the pages already */
export async function withdrawTip(id) {
  if (REMOTE) { await asShop(`/guides/tips/${id}`, { method: 'DELETE' }); return; }
  if (String(id).startsWith('sample-')) refuse('sample');
  const s = local(); s.tips = s.tips.filter((t) => t.id !== id); keep(s);
}

