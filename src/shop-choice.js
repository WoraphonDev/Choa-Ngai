/* Someone in the teams of two shops or more: which one this tab shows (รล-01). Every page of the shop site works for the
   first of me.shops, so the chosen shop is put first wherever that list arrives, and nothing else has to know.
   - this tab keeps the shop it shows (sessionStorage), so two tabs can show two shops, each saving to its own
   - the browser keeps the shop chosen last (localStorage), for a new tab
   Both are kept per account. A shop the person no longer works for is forgotten. Free of the page, so a test can hold it */
export const TAB = 'choungang:shop-tab', LAST = 'choungang:shop-last';
const MOST = 10;   // accounts remembered on one browser

const read = (box, key) => { try { const v = JSON.parse(box?.getItem(key)); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const write = (box, key, v) => { try { box?.setItem(key, JSON.stringify(v)); } catch {} };
export const browserBoxes = () => { const get = (f) => { try { return f(); } catch { return null; } }; return { tab: get(() => sessionStorage), last: get(() => localStorage) }; };

const lastOf = (last) => (Array.isArray(read(last, LAST)) ? read(last, LAST) : []);
const keepTab = (tab, user, s) => write(tab, TAB, { user, shop: s.shopId, name: s.nameTh });

/** the shops with the chosen one first → { shops, gone }. gone: the name of the shop this tab showed that is not theirs any more.
    keep: write down what this tab shows (the shop site's own pages only) */
export function chosenFirst(user, shops, { tab, last } = browserBoxes(), { keep = true } = {}) {
  if (!user || !shops?.length) return { shops: shops || [], gone: null };   // signed out, or not told its shops yet (partner-sign-in.js)
  const now = read(tab, TAB), mine = now?.user === user ? now : null, latest = lastOf(last).find((x) => x.user === user);
  const has = (id) => shops.find((s) => s.shopId === id);
  const first = has(mine?.shop) || has(latest?.shop) || shops[0];
  if (keep) keepTab(tab, user, first);
  return { shops: [first, ...shops.filter((s) => s !== first)], gone: mine && !has(mine.shop) ? mine.name || '' : null };
}

/** this shop from now on: in this tab, and in the next one opened. The page is loaded again after it */
export function chooseShop(user, shop, { tab, last } = browserBoxes()) {
  if (!user || !shop) return;
  keepTab(tab, user, shop);
  write(last, LAST, [{ user, shop: shop.shopId }, ...lastOf(last).filter((x) => x.user !== user)].slice(0, MOST));
}

/** ?shop=<slug> in a link from an email: the shop it is about, when it is another one of theirs */
export const linkedShop = (search, shops = []) => { const slug = new URLSearchParams(search).get('shop'); return slug ? shops.slice(1).find((s) => s.slug === slug) || null : null; };
/** the address without it */
export const withoutParam = (search, name) => { const q = new URLSearchParams(search); q.delete(name); const s = q.toString(); return s ? `?${s}` : ''; };
export const withoutShop = (search) => withoutParam(search, 'shop');
/** where to be after switching: the same section, but not one booking of the shop that was open, nor a page not everyone has */
const ANYONE = ['overview', 'bookings', 'inbox', 'reviews', 'questions', 'tours', 'guides', 'calendar', 'fleet', 'details', 'rules', 'policy', 'team', 'notify'];
export const pageAfterSwitch = (hash) => { const at = String(hash).replace(/^#\/?/, '').split(/[/?]/)[0]; return ANYONE.includes(at) ? `#/${at}` : '#/overview'; };
