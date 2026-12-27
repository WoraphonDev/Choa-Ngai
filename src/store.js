/* All app state in one place, kept in localStorage. Replace these functions with API calls for a real backend:
   search → GET /search, avail → GET /shops/:id/availability, book → POST /bookings, and so on. */
import { lineBook } from './apps/partner/line-saves.js';
import { rulesOf, DEFAULT_REPLIES } from './data/rules.js';
import { SHOPS, MODELS, shopOf, putShop, quote, daysOf, rentalDays, freeUnits, addonsOf, addonTotal, registerModel, modelByName, iso, addDays, today, day, reviewsOf, aspectsOf } from './data/catalog.js';
import { REMOTE, config, me as meAtStart, api, postOnce, askMade, madeAfterAll, upload, availOf, bookingOf, bookingIn, quoteIn, rememberPin, forgetPins, pinsFor, satang, SHOP_SIDE, GUEST_SIDE, whoAmI, inOrder, onUnanswered, cannotConnect } from './remote.js';
import { PARTNER } from './app-id.js';
import { noAnswer, shopLive } from './shop-live.js';
import { t, LANG } from './i18n.js';
import { feeOf, perDayOf } from './data/booking-fee.js';
import { CANCEL_HOURS, policyOfHours } from './data/cancel-policy.js';
import { REVIEW_BANDS, REVIEW_DAYS, REVIEW_TOPICS, SETTINGS, SAMPLE_BID } from './config.js';
import { sampleQuestions } from './data/questions.js';

const KEY = 'choungang:v1';
const VIEWED = 'choungang:viewed';
export let MY_SHOP = 'nimman-wheels';   // the shop the "partner" pages manage (on the API: the first shop the user works for)

export const newId = () => { const n = String(Math.floor(1e9 + Math.random() * 9e9)); return `${n.slice(0, 4)}.${n.slice(4, 7)}.${n.slice(7)}`; };
const newPin = () => String(Math.floor(1000 + Math.random() * 9000));

/* on the API: the server's price of a line for a search (store.planQuote), set below */
let liveQuote = null;
/** Price a selection: lines [{ model, plan, qty }] at a shop for a search → the money of a booking. */
export function price(shop, search, lines, addonIds = [], payAll = false) {
  const days = rentalDays(search.from, search.to, search.pick, search.drop);
  const priced = lines.filter((l) => l.qty > 0).map((l) => {
    const line = shop.fleet.find((f) => f.model === l.model);
    const q = liveQuote?.(shop, search, l.model, l.plan) || quote(line, l.plan, days, shop.deals);   // on the API: the server's own price for these days
    return { model: l.model, plan: l.plan, qty: l.qty, perDay: q.perDay, total: q.total * l.qty, was: q.was * l.qty };
  });
  const bikes = priced.reduce((n, l) => n + l.qty, 0);
  const addons = addonsOf(shop).filter((a) => addonIds.includes(a.id)).map((a) => ({ ...a, total: addonTotal(a, days) }));
  const rent = priced.reduce((n, l) => n + l.total, 0);
  const extra = addons.reduce((n, a) => n + a.total, 0);
  const total = rent + extra;
  const was = priced.reduce((n, l) => n + (l.was || l.total), 0) + extra;
  const mustPayNow = priced.filter((l) => l.plan === 'nonref').reduce((n, l) => n + l.total, 0);
  const payNow = payAll ? total : mustPayNow;
  return { days, lines: priced, bikes, addons, rent, extra, total, save: Math.max(0, was - total), payNow, payAtShop: total - payNow, deposit: shop.deposit * bikes };
}

/* the booking fee on the sample data: the server's formula (src/data/booking-fee.js) on the settings it starts with. Not in the
   built site, which always has a server (a rate is never sent to a traveller, KickRent 3.4) */
const SAMPLE_FEE = import.meta.env?.PROD && import.meta.env?.VITE_DATA !== 'local' ? null : { rate: 0.12, min: 3000, round: 10, repeatDiscount: 0.5, vatRegistered: false };
/** the fee on a rent in baht at a shop, for the sample customer → { fee, feeSaved, payTotal } in baht */
const sampleFee = (shopId, total) => {
  const f = feeOf(Math.round(total * 100), SAMPLE_FEE, state.bookings.some((b) => !b.forShop && b.shopId === shopId && b.status === 'done'));
  return { fee: f.fee / 100, feeSaved: (f.full - f.fee) / 100, payTotal: total + f.fee / 100 };
};
/** a sample shop with its lines' prices for one day and for a week a day, fee included, as GET /api/shops gives them */
const sampleDay = (shop) => {
  if (REMOTE || !shop) return shop;
  for (const l of shop.fleet) {
    const at = (n) => sampleFee(shop.id, Math.min(...shop.plans.map((p) => quote(l, p, n, n > 1 ? shop.deals : []).total))).payTotal;
    l.oneDay = at(1); l.weekPerDay = perDayOf(at(7) * 100, 7) / 100;
  }
  return shop;
};

/* the demo shop's bookings from other customers: [rider, model, unit (1-based), first day from today, days, country].
   They are real bookings in the demo store (forShop), so the shop's overview, calendar and bookings page show the same
   ones; the demo customer's own trips and bell leave them out. On the API the server has the shop's real bookings. */
const SHOP_SAMPLES = [
  ['Anna K.', 'scoopy', 1, -3, 5, 'DE'], ['ภูมิ ส.', 'scoopy', 2, 0, 2, 'TH'], ['Leon M.', 'click125', 1, -1, 4, 'FR'], ['แพรวา ท.', 'click125', 2, 1, 3, 'TH'],
  ['Kenji T.', 'click125', 3, 4, 6, 'JP'], ['Sophie L.', 'click160', 1, -2, 3, 'GB'], ['Mateo R.', 'click160', 2, 2, 7, 'ES'], ['หลิน ว.', 'pcx160', 1, 0, 3, 'TH'],
  ['ต้น อ.', 'pcx160', 2, 3, 2, 'TH'], ['Emma W.', 'pcx160', 3, -5, 4, 'AU'], ['Noah B.', 'adv160', 1, 1, 5, 'US'], ['มายด์ ช.', 'adv160', 2, 6, 3, 'TH'],
  ['Lucas P.', 'xmax300', 1, -1, 8, 'NL'], ['Olivia S.', 'scoopy', 3, 5, 4, 'GB'], ['ธีร์ ก.', 'click125', 4, -6, 3, 'TH'], ['Mia F.', 'xmax300', 2, 7, 3, 'DE'],
];
function shopSamples(t = today()) {
  const shop = shopOf(MY_SHOP); if (!shop) return [];
  return SHOP_SAMPLES.filter(([, model, unit]) => shop.fleet.find((l) => l.model === model)?.units >= unit).map(([who, model, unit, from, n, country], i) => {
    const search = { from: iso(addDays(t, from)), to: iso(addDays(t, from + n)), pick: '10:00', drop: '10:00' };
    const [first, ...last] = who.split(' ');
    const status = search.to < iso(t) ? 'done' : search.from < iso(t) ? 'riding' : 'confirmed';
    return { id: `${6100 + i * 37}.${String(208 + i * 41).padStart(3, '0')}.${String(117 + i * 53).slice(-3)}`, pin: String(3100 + i * 7), shopId: MY_SHOP, ...search,
      ...price(shop, search, [{ model, plan: 'flex', qty: 1 }], []), status, pay: 'shop', createdAt: addDays(t, from - 6).toISOString(), unit, forShop: true,
      guest: { first, last: last.join(' '), email: '', phone: `08${String(12345678 + i * 1111111).slice(0, 8)}`, country, licence: country === 'TH' ? 'th' : 'idp' } };
  });
}

function seed() {
  const t = today();
  const mk = (id, pin, shopId, from, to, lines, addons, status, extra = {}) => {
    const shop = shopOf(shopId); if (!shop) return null;   // on the API the sample shops are not there (nor these sample bookings)
    const search = { from: iso(addDays(t, from)), to: iso(addDays(t, to)), pick: '10:00', drop: '10:00' };
    return { id, pin, shopId, ...search, ...price(shop, search, lines, addons), status, pay: 'shop', createdAt: addDays(t, from - 5).toISOString(),
      guest: { first: 'ผู้ใช้', last: 'ทดลอง', email: 'demo@example.com', phone: '081 234 5678', country: 'TH', licence: 'th' }, ...extra };
  };
  return {
    search: { city: 'cnx', from: iso(addDays(t, 7)), to: iso(addDays(t, 10)), pick: '10:00', drop: '10:00' },
    recent: [],
    saved: ['kata-surf-bikes', 'lamai-two-wheels'],
    cart: null,
    guest: null,
    bookings: [
      mk('4827.193.551', '6204', 'nimman-wheels', -1, 2, [{ model: 'click125', plan: 'full', qty: 2 }], ['helmet2'], 'riding'),
      mk('5310.448.027', '1187', 'kata-surf-bikes', 6, 10, [{ model: 'pcx160', plan: 'flex', qty: 1 }], ['helmet2', 'delivery'], 'confirmed', { stay: 'Kata Palm Resort' }),
      mk('3995.720.164', '4410', 'lamai-two-wheels', -40, -36, [{ model: 'adv160', plan: 'flex', qty: 1 }], [], 'done'),
      mk('3771.062.938', '9052', 'aonang-scooter', -22, -20, [{ model: 'scoopy', plan: 'flex', qty: 2 }], [], 'cancelled', { cancelledAt: addDays(t, -25).toISOString(), fee: 0 }),
    ].filter(Boolean).concat(shopSamples(t)),
    shopSamples: true,
    partner: {
      patches: {},
      promo: { preferred: true, ads: false, bid: 4, budget: 300 },   // how the partner's shop buys visibility
      autoReply: false,
      /* the shop's inbox: other guests (samples), and how many messages of each conversation the shop has not read */
      guests: {
        'g-anna': { name: 'Anna K.', tone: 'rose', sub: 'Honda Scoopy i · 5 วัน · กำลังเช่า', messages: [
          { id: 'a1', from: 'guest', text: 'Hi! Can I return the bike at 8pm on my last day instead of 10am?', time: new Date(Date.now() - 50 * 6e4).toISOString() }] },
        'g-kenji': { name: 'Kenji T.', tone: 'indigo', sub: 'Honda Click 125i · 6 วัน · รับรถอีก 4 วัน', messages: [
          { id: 'k1', from: 'guest', text: 'ขอหมวกไซซ์ L 2 ใบได้ไหมครับ', time: new Date(Date.now() - 27 * 36e5).toISOString() },
          { id: 'k2', from: 'shop', text: 'ได้ครับ เตรียมไว้ให้แล้วครับ', time: new Date(Date.now() - 26.5 * 36e5).toISOString() }] },
      },
      inbox: { 'g-anna': 1 },
    },
    /* chats with shops, by shop id */
    threads: {
      'kata-surf-bikes': [
        { id: 'm1', from: 'me', text: 'สวัสดีครับ ส่งรถที่ Kata Palm Resort ตอน 10 โมงได้ไหมครับ', time: new Date(Date.now() - 26 * 36e5).toISOString(), status: 'read' },
        { id: 'm2', from: 'kata-surf-bikes', text: 'ได้เลยค่ะ ส่งถึงล็อบบี้ 10:00 น. เตรียมหมวก 2 ใบให้นะคะ', time: new Date(Date.now() - 25.9 * 36e5).toISOString() },
      ],
      'nimman-wheels': [
        { id: 'm3', from: 'nimman-wheels', text: 'อย่าลืมเติมน้ำมันเต็มถังก่อนคืนรถนะครับ ปั๊มใกล้ร้านอยู่ปากซอยนิมมาน 17 ครับ', time: new Date(Date.now() - 3 * 36e5).toISOString() },
      ],
    },
    unread: { 'nimman-wheels': 1 },
  };
}

let state;
try { state = JSON.parse(localStorage.getItem(KEY)) || seed(); } catch { state = seed(); }
/* a search time is only ever "HH:MM": it is shown as HTML in places, and a shared link (#/search?pick=…) or an older
   saved search must never carry markup in (anything else becomes 10:00) */
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const cleanTimes = (s) => { if (s) for (const k of ['pick', 'drop']) if (!HHMM.test(s[k] ?? '')) s[k] = '10:00'; return s; };
cleanTimes(state.search); (state.recent || []).forEach(cleanTimes);
if (!state.shopSamples) { state.bookings = (state.bookings || []).concat(shopSamples()); state.shopSamples = true; try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} }
const listeners = new Set();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} listeners.forEach((f) => f(state)); };

/* a saved search can be in the past by the next visit: move it forward, keeping its length */
(() => {
  const s = state.search, t = today();
  if (s.from < t) { const n = Math.max(0, Math.round((day(s.to) - day(s.from)) / 864e5)); s.from = iso(addDays(t, 1)); s.to = iso(addDays(s.from, n || 3)); save(); }
})();

const ACTIVE = ['confirmed', 'riding'];
const overlaps = (b, days) => { const mine = daysOf(b.from, b.to, b.pick, b.drop); return days.some((d) => mine.includes(d)); };

/* the sample shop's team (partner › พนักงาน): you, a manager, two staff and one invitation not answered yet */
const sampleTeam = () => {
  const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
  return {
    members: [
      { id: 'm-me', name: 'วรพล ใจดี', email: 'demo@example.com', role: 'owner', since: ago(700), me: true },
      { id: 'm-somchai', name: 'สมชาย มั่นคง', email: 'somchai@nimman.co', role: 'manager', since: ago(280), me: false },
      { id: 'm-napa', name: 'นภา แก้วตา', email: 'napa.k@gmail.com', role: 'staff', since: ago(64), me: false },
      { id: 'm-tana', name: 'ธนา รุ่งเรือง', email: 'tana.r@gmail.com', role: 'staff', since: ago(11), me: false },
    ],
    invites: [{ id: 'inv-kob', email: 'kob.rider@hotmail.com', role: 'staff', sentAt: ago(2), expiresAt: new Date(Date.now() + 5 * 864e5).toISOString() }],
  };
};

export const store = {
  on: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  reset: () => { state = seed(); save(); },

  /* the search everyone is looking at: where, when, what time */
  search: () => state.search,
  setSearch: (patch) => {
    Object.assign(state.search, patch);
    const s = cleanTimes(state.search);
    if (s.city) state.recent = [{ ...s }, ...state.recent.filter((r) => !(r.city === s.city && r.from === s.from && r.to === s.to))].slice(0, 4);
    save();
  },
  recent: () => state.recent.filter((r) => r.from >= today()),
  /** shops opened lately, newest first (this browser only, its own key so opening a shop doesn't redraw anything) */
  viewed: () => { try { return JSON.parse(localStorage.getItem(VIEWED) || '[]').filter((id) => shopOf(id)); } catch { return []; } },
  sawShop: (id) => { try { localStorage.setItem(VIEWED, JSON.stringify([id, ...store.viewed().filter((x) => x !== id)].slice(0, 8))); } catch {} },
  forgetViewed: () => { try { localStorage.removeItem(VIEWED); } catch {} },
  days: (s = state.search) => rentalDays(s.from, s.to, s.pick, s.drop),

  /* shops, with the partner's own changes (price, units, stop-sell) on top of the catalog */
  shops: () => SHOPS.map((s) => sampleDay(store.patched(s))),
  shop: (id) => { const s = shopOf(id); return s && sampleDay(store.patched(s)); },
  /* the shop's cancellation terms (partner › เงื่อนไขการยกเลิก): one of CANCEL_PRESETS or its own */
  cancelPolicy: async () => state.partner.policy || policyFrom(shopOf(MY_SHOP)),
  saveCancelPolicy: async (v) => { const t = termsOf(v); state.partner.policy = t; save(); return t; },
  /* กฎและแพ็กเกจของร้าน (shop.shop_rules, shop.rate_plans, 0064): kept in this browser in the demo */
  shopRules: async () => {
    const sh = store.shop(MY_SHOP);
    return { rules: { ...rulesOf(sh), rowVersion: null }, pctRange: [5, 30], online: store.payments(), canEdit: true,
      plans: { flex: true, full: sh.plans.includes('full'), nonref: sh.plans.includes('nonref'), nonrefPct: sh.nonrefPct ?? 10 } };
  },
  saveShopRules: async ({ plans, rowVersion, ...rules }) => { state.partner.rules = rules; state.partner.plans = plans; save(); return store.shopRules(); },
  /* คำตอบสำเร็จรูป (msg.quick_replies): the starting set, then the shop's own, in this browser */
  quickReplies: async () => (state.partner.replies ||= DEFAULT_REPLIES.map(([title, body], i) => ({ id: `qr${i + 1}`, title, body, rowVersion: 1 }))),
  addQuickReply: async (v) => { const list = await store.quickReplies(); list.push({ id: `qr${Date.now().toString(36)}`, title: v.title, body: v.body, auto: !!v.auto, keywords: v.keywords || [], rowVersion: 1 }); save(); return list; },
  editQuickReply: async (id, v) => {
    const x = (await store.quickReplies()).find((r) => r.id === id);
    if (x) Object.assign(x, { title: v.title, body: v.body, auto: !!v.auto, keywords: v.keywords || [], rowVersion: x.rowVersion + 1 });
    save(); return state.partner.replies;
  },
  removeQuickReply: async (id) => { state.partner.replies = (await store.quickReplies()).filter((r) => r.id !== id); save(); return state.partner.replies; },
  orderQuickReplies: async (ids) => { const list = await store.quickReplies(); state.partner.replies = ids.map((id) => list.find((r) => r.id === id)).filter(Boolean); save(); return state.partner.replies; },
  patched: (shop) => {
    if (shop.id !== MY_SHOP) return shop;
    const pol = state.partner.policy;
    if (pol) shop = { ...shop, cancelHours: pol.hours, cancelFeeDays: pol.feeDays };
    const p = state.partner.patches, pms = state.pms, promo = store.promo();
    let fleet = shop.fleet.map((l) => ({ ...l, ...(p[l.model] || {}) }));
    /* a connected PMS is the source of truth for how many bikes there are (and for the price, unless the shop chose otherwise) */
    if (pms?.connected && pms.units?.length) {
      const by = store.pmsUnitsByModel();
      const fromPms = (l, us) => {
        const active = us.filter((u) => u.status === 'active');
        return { ...l, pms: true, pmsUnits: active.map((u) => u.id), units: active.length, closed: !!l.closed || !active.length,
          price: pms.priceSource === 'pms' && active.length ? Math.min(...active.map((u) => u.rate)) : l.price };
      };
      fleet = fleet.map((l) => (by[l.model] ? fromPms(l, by[l.model]) : l));
      for (const [model, us] of Object.entries(by)) {
        if (!MODELS[model] || fleet.some((l) => l.model === model)) continue;
        fleet.push(fromPms({ model, units: 0, price: us[0].rate, ...(p[model] || {}) }, us));
      }
    }
    const pl = state.partner.plans;   // the shop's packages as it set them (กฎและแพ็กเกจของร้าน)
    if (pl) fleet = fleet.map((l) => ({ ...l, planPct: { ...(l.planPct || {}), nonref: pl.nonrefPct } }));
    return { ...shop, fleet, recommended: !!promo.recommended, plus: !!promo.plus, ads: !!promo.ads, ...(state.partner.deals ? { deals: state.partner.deals } : {}),
      ...(state.partner.rules ? { rules: state.partner.rules } : {}),
      ...(pl ? { plans: ['flex', ...(pl.full ? ['full'] : []), ...(pl.nonref ? ['nonref'] : [])], nonrefPct: pl.nonrefPct } : {}) };
  },
  /** → a promise: done when it is saved (src/apps/partner/line-saves.js) */
  patchLine: async (model, patch) => { state.partner.patches[model] = { ...(state.partner.patches[model] || {}), ...patch }; save(); },
  readLines: async () => {},
  /* the shop's long-rental discounts [{ minDays, pct }]: kept in this browser in the demo */
  saveLongStay: async (deals) => { state.partner.deals = deals.map(({ minDays, pct }) => ({ minDays, pct })); save(); return state.partner.deals; },

  /**
   * What a shop can rent for a search: one entry per fleet line that is on sale.
   * → [{ line, model, left, plans: [{ id, ...quote }] }]   (left: 0 = sold out for those days)
   */
  avail: (shop, s = state.search, ignore = null) => {
    const days = daysOf(s.from, s.to, s.pick, s.drop);
    return shop.fleet.filter((l) => !l.closed).map((line) => {
      /* a PMS line: bikes with no blocked day in the range. Bookings already in the PMS are among its blocked days. */
      const free = line.pms ? store.pmsFreeUnits(line, days, ignore && store.booking(ignore)).length : freeUnits(shop, line, days);
      const booked = state.bookings.filter((b) => b.id !== ignore && b.shopId === shop.id && ACTIVE.includes(b.status) && !(line.pms && b.pmsStatus === 'synced') && overlaps(b, days))
        .reduce((n, b) => n + b.lines.filter((x) => x.model === line.model).reduce((a, x) => a + x.qty, 0), 0);
      const left = Math.max(0, free - booked);
      return { line, model: MODELS[line.model], left, plans: shop.plans.map((id) => {
        const q = quote(line, id, days.length, shop.deals), f = sampleFee(shop.id, q.total);
        return { id, ...q, ...f, payPerDay: perDayOf(f.payTotal * 100, days.length) / 100, payWas: q.was ? sampleFee(shop.id, q.was).payTotal : 0 };
      }) };
    });
  },
  /**
   * What a selection costs in all, the booking fee worked out where fees are (on the API: the server; several bikes' fees do
   * not add up). ask: { shopId, search, lines, addons, package? } → { total (the rent), fee, feeSaved, payTotal } in baht,
   * or null while it is not known: loadPayQuote asks, then this answers.
   */
  payQuote: ({ shopId, search, lines, addons, package: pack }) => {
    const total = price(store.shop(shopId), search, lines, addons).total - (pack?.off || 0);
    return { total, ...sampleFee(shopId, total) };
  },
  loadPayQuote: async (ask) => store.payQuote(ask),
  feeOn: (shopId, rent) => sampleFee(shopId, rent).fee,   // the sample data only (its packages' cards)
  /** prices moved since they were loaded: they are asked for again */
  forgetPrices: () => {},

  /* saved shops */
  saved: () => state.saved,
  isSaved: (id) => state.saved.includes(id),
  setSaved: (id, on) => { state.saved = state.saved.filter((x) => x !== id); if (on) state.saved.unshift(id); save(); },

  /* the selection on its way to checkout: { shopId, lines: [{ model, plan, qty }] } */
  cart: () => state.cart,
  setCart: (cart) => { state.cart = cart; save(); },

  /* details typed at checkout, offered again next time */
  guest: () => state.guest,

  /* bookings */
  bookings: () => state.bookings.filter((b) => !b.forShop),   // the demo customer's own (not the shop's other customers)
  booking: (id) => state.bookings.find((b) => b.id === id),
  /** Make the booking: checks the bikes are still free, then stores it. Throws { code: 'sold' } when they are not. */
  book: ({ id, shopId, search, lines, addons, guest, pay, payAll, stay, arrival, note, pms, package: pack }) => {
    const shop = store.shop(shopId), avail = store.avail(shop, search);
    for (const l of lines) { if ((avail.find((a) => a.line.model === l.model)?.left || 0) < l.qty) throw Object.assign(new Error('sold out'), { code: 'sold', model: l.model }); }
    const m = price(shop, search, lines, addons, payAll);
    /* a package (0026): its discount off what is paid at the shop first, as the server does (the page worked it out: pack.off) */
    const off = pack?.off || 0, payAtShop = Math.max(0, m.payAtShop - off);
    const b = { id: id || newId(), pin: newPin(), shopId, from: search.from, to: search.to, pick: search.pick, drop: search.drop,
      ...m, ...(pack ? { total: m.total - off, payAtShop, payNow: m.total - off - payAtShop, save: m.save + off, packageOff: off, package: { id: pack.id } } : {}),
      status: 'confirmed', pay, guest, stay, arrival: arrival || '', note, createdAt: new Date().toISOString(),
      cancelHours: shop.cancelHours, cancelFeeDays: 0, ...(pms || {}) };   // the terms booked on
    const f = sampleFee(shopId, b.total); Object.assign(b, { bookingFee: f.fee, feePaid: f.fee, feeSaved: f.feeSaved });   // nothing to pay with here: as if paid
    state.bookings.unshift(b); state.guest = asMe(guest); state.cart = null; save();
    return b;
  },
  updateBooking: (id, patch) => { const b = store.booking(id); if (b) Object.assign(b, patch); save(); return b; },
  /** Move a booking to other dates at today's prices (the same bikes and plans). Throws { code: 'sold' } when not free. */
  rebook: (id, search, checked = false) => {   // checked: the shop's PMS has already taken the new dates
    const b = store.booking(id), shop = store.shop(b.shopId), avail = checked ? [] : store.avail(shop, search, id);
    for (const l of checked ? [] : b.lines) { if ((avail.find((a) => a.line.model === l.model)?.left || 0) < l.qty) throw Object.assign(new Error('sold out'), { code: 'sold', model: l.model }); }
    Object.assign(b, { from: search.from, to: search.to, pick: search.pick, drop: search.drop }, price(shop, search, b.lines, b.addons.map((a) => a.id), b.payAtShop === 0));
    if (b.bookingFee != null) Object.assign(b, { bookingFee: sampleFee(b.shopId, b.total).fee });
    save(); return b;
  },
};

/** the sample data's papers for one application, shaped as the API answers them (server/routes/applications.js) */
const docsOf = (appId) => {
  const documents = (state.applicationDocs || []).filter((x) => x.app === appId);
  const missing = ['id', 'business'].filter((k) => !documents.some((d) => d.kind === k));
  const a = (state.applications || []).find((x) => x.id === appId);
  return { documents, complete: !missing.length, missing, open: !a || ['new', 'contacted'].includes(a.status) };
};

/* ---------- chat with shops, the PMS connection and ad counts (more of the same store) ---------- */
Object.assign(store, {
  threads: () => (state.threads ||= {}),
  thread: (shopId) => (store.threads()[shopId] ||= []),
  addMessage: (shopId, m) => { store.thread(shopId).push(m); save(); },
  unread: (shopId) => { const u = (state.unread ||= {}); return shopId ? u[shopId] || 0 : Object.values(u).reduce((a, b) => a + b, 0); },
  markRead: (shopId) => { if (state.unread?.[shopId]) { delete state.unread[shopId]; save(); } },
  bumpUnread: (shopId) => { (state.unread ||= {})[shopId] = (state.unread[shopId] || 0) + 1; save(); },

  /* how the partner's shop buys visibility: the Preferred programme and sponsored places */
  promo: () => (state.partner.promo ||= { recommended: true, preferred: false, ads: false, bid: 4, budget: 300 }),
  /** the shop's numbers against the badge's criteria (GET /partner/badge); null in the demo without a server */
  badge: async () => null,
  /** patch { preferred, ads, bid (baht) }: on the API it may refuse (no_badge, programme_closed, owner_only) */
  setPromo: async (patch) => { Object.assign(store.promo(), patch); save(); },
  /** the shop says it is registered for VAT, checked by the team or not yet: the price page's sums */
  vatDeclared: () => !!store.shop(MY_SHOP)?.vat,
  /** the partner shop's sponsored places: { views, clicks, cost (baht), days (null: all, in this browser) } */
  promoStats: () => { const a = state.ads?.[`shop:${MY_SHOP}`] || { views: 0, clicks: 0 }; return { views: a.views, clicks: a.clicks, cost: a.clicks * store.promo().bid, days: null }; },
  /** what a shop bids for a sponsored place (a higher bid gets the earlier place): the sample shops all bid SAMPLE_BID */
  adBid: (shopId) => (shopId === MY_SHOP ? store.promo().bid : SAMPLE_BID),

  /* the shop's side of the chat. The demo traveller's conversation with the partner's shop is one thread seen from both ends. */
  guestThreads: () => {
    const mine = store.thread(MY_SHOP).map((m) => ({ ...m, from: m.from === 'me' ? 'guest' : 'shop' }));
    const b = state.bookings.find((x) => x.shopId === MY_SHOP && !x.forShop && ACTIVE.includes(x.status));
    const g = (state.partner.guests ||= {});
    return [
      ...(mine.length ? [{ id: 'me', name: t('ผู้ใช้ทดลอง'), tone: 'indigo', sub: b ? t('การจอง {id}', { id: b.id }) : t('ยังไม่ได้จอง'), messages: mine }] : []),
      ...Object.entries(g).map(([id, t]) => ({ id, ...t })),
    ].sort((x, y) => new Date(y.messages.at(-1)?.time || 0) - new Date(x.messages.at(-1)?.time || 0));
  },
  shopReply: (guestId, m) => {
    if (guestId === 'me') { store.thread(MY_SHOP).push({ ...m, from: MY_SHOP }); (state.unread ||= {})[MY_SHOP] = (state.unread[MY_SHOP] || 0) + 1; }
    else (state.partner.guests ||= {})[guestId]?.messages.push({ ...m, from: 'shop' });
    save();
  },
  partnerUnread: (guestId) => { const u = (state.partner.inbox ||= {}); return guestId ? u[guestId] || 0 : Object.values(u).reduce((a, b) => a + b, 0); },
  /** the shop's reviews for the shop site, newest first (filter 'unanswered': only those without a reply).
      { list: [{ id, reviewer, country, tone, score, text, date, ref, days, aspects, reply, repliedAt, hidden }], total, unanswered, average } */
  partnerReviews: async ({ filter = 'all', offset = 0, limit = 20 } = {}) => {
    const replies = (state.partner.replies ||= {}), shop = store.shop(MY_SHOP);
    const all = reviewsOf(shop).map((r) => ({ id: r.id, reviewer: r.name, country: r.from, tone: r.tone, score: r.score, text: r.text, date: r.date, ref: '', days: r.days,
      aspects: {}, reply: replies[r.id]?.text || '', repliedAt: replies[r.id]?.at || null, hidden: false }));
    const open = all.filter((r) => !r.reply), list = filter === 'unanswered' ? open : all;
    return { list: list.slice(offset, offset + limit), total: list.length, unanswered: open.length, average: Math.round((all.reduce((n, r) => n + r.score, 0) / (all.length || 1)) * 10) / 10 };
  },
  /** reply to a review (an empty text takes the reply away) */
  replyReview: async (id, text) => {
    const replies = (state.partner.replies ||= {});
    if (text) replies[id] = { text, at: replies[id]?.at || new Date().toISOString() }; else delete replies[id];
    save();
    return (await store.partnerReviews({ limit: 100 })).list.find((r) => r.id === id);
  },
  reviewsUnanswered: () => { const replies = state.partner.replies || {}; return reviewsOf(store.shop(MY_SHOP)).filter((r) => !replies[r.id]).length; },
  /* questions travellers ask on a shop's page; the shop's answer makes them public.
     A question: { id, shop, q, a, status: 'open' | 'answered' | 'hidden', askedAt, answeredAt, mine } */
  questionPage: async (shop, { offset = 0, limit = 5 } = {}) => {
    const all = [...sampleQuestions(shop).map((x) => ({ ...x, shop: shop.id, status: 'answered' })), ...(state.questions || []).filter((x) => x.shop === shop.id && x.status === 'answered')]
      .sort((a, b) => b.answeredAt.localeCompare(a.answeredAt));
    return { list: all.slice(offset, offset + limit), total: all.length };
  },
  myQuestions: async (shop) => (state.questions || []).filter((x) => x.mine && x.shop === shop.id).sort((a, b) => b.askedAt.localeCompare(a.askedAt)),
  /** "ลงทะเบียนร้านเช่า": sample data keeps it in this browser; on the API it goes to the back office */
  applyAsShop: async (input) => {
    if ((state.applications || []).some((a) => a.status === 'new')) throw Object.assign(new Error('already_applied'), { code: 'already_applied' });
    state.applications = [...(state.applications || []), { ...input, id: newId(), status: 'new', createdAt: new Date().toISOString() }]; save();
  },
  /** this account's applications, newest first: { id, shopName, city, bikes, status (new contacted needs_fix approved rejected), createdAt } */
  myShopApplications: async () => [...(state.applications || [])].reverse(),
  /** an application the team sent back (needs_fix, 0058), fixed and sent again */
  resendShopApplication: async (id, { bikes, phone }) => {
    state.applications = (state.applications || []).map((a) => (a.id === id ? { ...a, bikes, phone, status: 'new', resentAt: new Date().toISOString() } : a)); save();
  },
  /* the papers sent with an application (0021): in the sample data only their names, sizes and dates are kept in this
     browser (nothing is sent anywhere); on the API they go to its private storage. Each answers
     { documents: [{ id, kind, fileName, mime, byteSize, createdAt }], complete, missing: [kind], open } */
  shopDocuments: async (appId) => docsOf(appId),
  sendShopDocument: async (appId, kind, file, { progress } = {}) => {
    for (const p of [0.3, 0.7, 1]) { await new Promise((ok) => setTimeout(ok, 150)); progress?.(p); }
    const d = { id: newId(), app: appId, kind, fileName: file.name, mime: file.type, byteSize: file.size, createdAt: new Date().toISOString() };
    state.applicationDocs = [...(state.applicationDocs || []).filter((x) => !(x.app === appId && x.kind === kind)), d]; save();
    return { document: d, ...docsOf(appId) };
  },
  removeShopDocument: async (appId, docId) => {
    state.applicationDocs = (state.applicationDocs || []).filter((x) => x.id !== docId); save();
    return docsOf(appId);
  },
  askQuestion: async (shop, text) => {
    const q = { id: `q${Date.now()}`, shop: shop.id, q: text, a: '', lang: textLang(text), status: 'open', askedAt: new Date().toISOString(), answeredAt: null, mine: true };
    (state.questions ||= []).push(q); save(); return q;
  },
  partnerQuestions: async ({ filter = 'open', offset = 0, limit = 20 } = {}) => {
    const mine = (state.questions || []).filter((x) => x.shop === MY_SHOP), open = mine.filter((x) => x.status === 'open');
    const list = filter === 'open' ? [...open].sort((a, b) => a.askedAt.localeCompare(b.askedAt)) : [...mine].sort((a, b) => b.askedAt.localeCompare(a.askedAt));
    return { list: list.slice(offset, offset + limit), total: list.length, open: open.length };
  },
  answerQuestion: async (id, text, { hide = false } = {}) => {
    const q = (state.questions || []).find((x) => x.id === id); if (!q) throw Object.assign(new Error('unknown_question'), { code: 'unknown_question' });
    if (hide) q.status = 'hidden';
    else Object.assign(q, text ? { a: text, status: 'answered', answeredAt: q.answeredAt || new Date().toISOString() } : { a: '', status: 'open', answeredAt: null });
    save(); return { ...q };
  },
  questionsOpen: () => (state.questions || []).filter((x) => x.shop === MY_SHOP && x.status === 'open').length,
  bumpPartnerInbox: (guestId) => { (state.partner.inbox ||= {})[guestId] = (state.partner.inbox[guestId] || 0) + 1; save(); },
  markPartnerRead: (guestId) => { if (state.partner.inbox?.[guestId]) { delete state.partner.inbox[guestId]; save(); } },
  autoReply: () => !!state.partner.autoReply,
  setAutoReply: async (on) => { state.partner.autoReply = !!on; save(); },
  /* พนักงาน (partner › พนักงาน, 0030): the team of the sample shop, as the API answers GET /partner/team. In the demo you are its owner */
  team: async () => {
    const t = (state.partner.team ||= sampleTeam());
    return { role: 'owner', members: t.members, invites: t.invites.map((i) => ({ ...i, expired: new Date(i.expiresAt) <= new Date() })) };
  },
  inviteMember: async ({ email, role }) => {
    const t = (state.partner.team ||= sampleTeam()), e = String(email).trim().toLowerCase();
    if (t.members.some((m) => m.email === e)) throw Object.assign(new Error('already_member'), { code: 'already_member' });
    const old = t.invites.find((i) => i.email === e), at = new Date().toISOString(), expiresAt = new Date(Date.now() + 7 * 864e5).toISOString();
    if (old) Object.assign(old, { role, sentAt: at, expiresAt });
    else t.invites.push({ id: `inv-${Date.now()}`, email: e, role, sentAt: at, expiresAt });
    save(); return store.team();
  },
  revokeInvite: async (id) => { const t = (state.partner.team ||= sampleTeam()); t.invites = t.invites.filter((i) => i.id !== id); save(); return store.team(); },
  setMemberRole: async (id, role) => { const m = (state.partner.team ||= sampleTeam()).members.find((x) => x.id === id); if (m && m.role !== 'owner') m.role = role; save(); return store.team(); },
  removeMember: async (id) => { const t = (state.partner.team ||= sampleTeam()); t.members = t.members.filter((m) => m.id !== id || m.role === 'owner' || m.me); save(); return store.team(); },
  /* invitations to another shop's team for the signed-in email (the API only; the demo has no account) */
  invites: () => [],
  answerInvite: async () => ({ shops: [], invites: [] }),
  /** bookings the shop's PMS could not take: the shop has to find a bike or cancel, before the deadline */
  overbookings: () => state.bookings.filter((b) => b.shopId === MY_SHOP && b.pmsStatus === 'conflict' && ACTIVE.includes(b.status))
    .map((b) => ({ ...b, overbooking: overbookingOf(b) })).sort((a, b) => new Date(a.overbooking.deadline) - new Date(b.overbooking.deadline)),
  settleOverbooking: async () => {},   // demo: src/api/pms.js settleOverbooking does it in this browser
  /** an overbooking past the shop's time: shops of the same city with the same bikes (or the same kind) free on the same days */
  alternatives: async (id) => {
    const b = store.booking(id), here = store.shop(b.shopId), search = { from: b.from, to: b.to, pick: b.pick, drop: b.drop };
    const want = new Map(b.lines.map((l) => [l.model, l.qty])), types = new Set(b.lines.map((l) => MODELS[l.model]?.type));
    return SHOPS.filter((x) => x.id !== here.id && x.city === here.city).map((x) => store.shop(x.id)).map((sh) => {
      const lines = store.avail(sh, search).filter((a) => a.left > 0 && (want.has(a.model.id) || types.has(a.model.type)));
      return { slug: sh.id, nameTh: sh.nameTh, nameEn: sh.en, areaName: sh.area, reviewScore: sh.score, reviewCount: sh.reviews, awayKm: Math.round(Math.abs(sh.km - here.km) * 10) / 10,
        sameBikes: [...want].every(([m, q]) => lines.some((a) => a.model.id === m && a.left >= q)),
        lines: lines.map((a) => ({ model: a.model.id, modelName: a.model.name, type: a.model.type, left: a.left, wanted: want.get(a.model.id) || 0,
          plans: a.plans.map((p) => ({ code: p.id, total: p.total, perDay: p.perDay, freeCancelHours: p.id === 'nonref' ? null : sh.cancelHours })) })) };
    }).filter((x) => x.lines.length).sort((a, z) => (z.sameBikes - a.sameBikes) || (a.awayKm - z.awayKm)).slice(0, 8);
  },
  moveBooking: async (id, shopId, lines) => {
    const b = store.booking(id);
    if (!overbookingOf(b)?.late) throw Object.assign(new Error('not_overbooked'), { code: 'not_overbooked' });
    const nb = store.book({ shopId, search: { from: b.from, to: b.to, pick: b.pick, drop: b.drop }, lines, addons: [], guest: b.guest, pay: 'shop', payAll: false, stay: b.stay, note: b.note });
    store.updateBooking(id, { status: 'cancelled', cancelledAt: new Date().toISOString(), fee: 0, movedTo: nb.id, pmsStatus: 'resolved' });
    return nb;
  },

  /* PMS connection of the partner's shop (see src/api/pms.js): settings, the PMS's bikes ("units") and their blocked days */
  pms: () => (state.pms ||= { baseUrl: '', apiKey: '', interval: 5, priceSource: 'pms', mapping: {}, connected: false, logs: [], units: [], blocked: {}, models: [] }),
  setPms: (patch) => { Object.assign(store.pms(), patch); save(); },
  pmsLog: (entry) => { const p = store.pms(); p.logs = [entry, ...(p.logs || [])].slice(0, 40); save(); },
  setUnitBlocked: (unitId, days) => { store.pms().blocked[unitId] = [...new Set(days)].sort(); save(); },
  /** The model a PMS unit is sold as: the shop's own choice, else the catalog model of the same name, else a new model. null = not synced. */
  pmsModelOf: (u) => {
    const pick = store.pms().mapping?.[u.id];
    if (pick === 'ignore') return null;
    if (pick && pick !== 'auto' && MODELS[pick]) return pick;
    return modelByName(u.model)?.id || `pms-${String(u.model || u.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  },
  pmsUnitsByModel: () => {
    const out = {};
    for (const u of store.pms().units || []) { const m = store.pmsModelOf(u); if (m) (out[m] ||= []).push(u); }
    return out;
  },
  /** Unit ids of a PMS line with no blocked day among `days`. */
  pmsFreeUnits: (line, days, own = null) => {
    const bl = store.pms().blocked || {};
    /* own: a booking being moved to other dates. Its own bikes on its own days do not count against it. */
    const mine = own?.pmsReservations?.length ? { units: own.pmsReservations.map((r) => r.unit), days: daysOf(own.from, own.to, own.pick, own.drop) } : null;
    return (line.pmsUnits || []).filter((id) => !days.some((d) => (bl[id] || []).includes(d) && !(mine?.units.includes(id) && mine.days.includes(d))));
  },

  /* ads: impressions and clicks per creative (send these to your ad server) */
  adSeen: (id, kind, placement) => { const a = ((state.ads ||= {})[id] ||= { views: 0, clicks: 0 }); a[kind]++; save(); },
  sponsorSeen: () => {},   // the demo counts its brands' ads in adSeen only
  adStats: () => state.ads || {},
});
/* models that came from the PMS and are not in the catalog: known again after a reload */
(state.pms?.models || []).forEach(registerModel);

/* ---------- the same store on the real backend (src/remote.js) ----------
   Every page calls these whether the data is local or on the API. Local: they act on localStorage at once.
   On the API: reads come from what was loaded (sync), writes go to the API and then update what is held.
   loadAvail() must have run for a search before avail() answers for it (the pages wait for it). */
Object.assign(store, {
  remote: false,
  me: () => null,
  sync: async () => {},
  availReady: () => true,
  loadAvail: async () => {},
  shopBookings: () => state.bookings.filter((b) => b.shopId === MY_SHOP),
  walkIns: () => [], syncWalkIns: async () => {}, shopHolds: () => [], shopBookingCounts: () => null, moreShopBookings: async () => {},   // the demo has them all
  canManage: (shopId) => shopId === MY_SHOP,
  canRebook: () => true,
  /** Moving a booking to other dates: are its bikes free then, and what would it cost? → { short: model id | null, total, same } */
  rebookPreview: async (b, next) => {
    const shop = store.shop(b.shopId), avail = store.avail(shop, next, b.id);
    const short = b.lines.find((l) => (avail.find((a) => a.model.id === l.model)?.left || 0) < l.qty);
    const { total } = price(shop, next, b.lines, b.addons.map((a) => a.id), b.payAtShop === 0);
    return { short: short?.model || null, total, payTotal: b.bookingFee != null ? sampleFee(b.shopId, total).payTotal : total, same: ['from', 'to', 'pick', 'drop'].every((k) => next[k] === b[k]) };
  },
  /** The bell: { id, kind, title, body, link, read, time }, newest first. Sample data: made from the sample bookings. */
  bell: () => {
    const read = new Set(state.bellRead || []), out = [], t = today();
    for (const b of store.bookings().filter((x) => x.shopId !== MY_SHOP || x.guest)) {
      const shop = store.shop(b.shopId); if (!shop) continue;
      const link = `#/trips/${b.id}`, push = (key, kind, title, body, time) => out.push({ id: `${b.id}:${key}`, kind, title, body, link, time, read: read.has(`${b.id}:${key}`) });
      push('booked', 'booking', `${shop.name} ยืนยันการจองของคุณแล้ว`, `${b.lines.map((l) => `${l.qty > 1 ? `${l.qty}× ` : ''}${MODELS[l.model]?.name || l.model}`).join(', ')} · ${b.id}`, b.createdAt || addDays(t, -7).toISOString());
      if (b.status === 'cancelled') push('cancelled', 'booking', 'ยกเลิกการจองแล้ว', `${shop.name} · ${b.id}`, b.cancelledAt || b.createdAt);
      if (reviewOpen(b)) push('review', 'review', `คืนรถที่ ${shop.name} เรียบร้อย`, 'การเช่าเป็นอย่างไรบ้าง ให้คะแนนร้านช่วยนักเดินทางคนอื่นตัดสินใจ', `${b.to}T${b.drop || '10:00'}:00`);
    }
    return out.filter((n) => new Date(n.time) <= new Date()).sort((a, b) => new Date(b.time) - new Date(a.time)).slice(0, 30);
  },
  bellUnread: () => store.bell().filter((n) => !n.read).length,
  readBell: async (ids) => { state.bellRead = [...new Set([...(state.bellRead || []), ...(ids || store.bell().map((n) => n.id))])]; save(); },
  /** The shop's bell on /partner/ (same shape). Sample data: the shop's sample bookings, conversations and reviews, a few hours apart. */
  shopBell: () => {
    const read = new Set(state.shopBellRead || []), now = Date.now(), h = 3600e3, out = [];
    const push = (id, kind, title, body, link, time) => out.push({ id, kind, title, body, link, time: new Date(time).toISOString(), read: read.has(id) });
    store.shopBookings().filter((b) => b.guest && ACTIVE.includes(b.status)).slice(0, 4).forEach((b, i) => push(`${b.id}:new`, 'booking',
      t('การจองใหม่ · {name}', { name: `${b.guest.first} ${(b.guest.last || '')[0] || ''}.`.trim() }),
      `${b.lines.map((l) => `${l.qty > 1 ? `${l.qty}× ` : ''}${MODELS[l.model]?.name || l.model}`).join(', ')} · ${b.id}`, `/partner/#/bookings/${b.id}`, now - (i * 5 + 1) * h));
    store.guestThreads().filter((x) => x.messages.at(-1)?.from === 'guest').slice(0, 2).forEach((x) => push(`${x.id}:msg`, 'message',
      t('ข้อความจาก {name}', { name: x.name }), x.messages.at(-1).text, `/partner/#/inbox?t=${x.id}`, x.messages.at(-1).time));
    reviewsOf(store.shop(MY_SHOP)).slice(0, 2).forEach((r, i) => push(`${r.id}:rev`, 'review', t('รีวิวใหม่ {score}/10 · {name}', { score: r.score, name: r.name }),
      r.text, '/partner/#/reviews', now - (26 + i * 20) * h));
    return out.filter((n) => new Date(n.time) <= new Date()).sort((a, b) => new Date(b.time) - new Date(a.time));
  },
  shopBellUnread: () => store.shopBell().filter((n) => !n.read).length,
  readShopBell: async (ids) => { state.shopBellRead = [...new Set([...(state.shopBellRead || []), ...(ids || store.shopBell().map((n) => n.id))])]; save(); },
  cancelBooking: async (id, fee) => store.updateBooking(id, { status: 'cancelled', cancelledAt: new Date().toISOString(), fee }),
  /** add-ons after booking (until 2 hours before pick-up), paid at the shop: { addons: [ids], stay, arrival }.
      Throws { code: 'too_late' } once that time has passed. */
  addAddons: async (id, { addons, stay, arrival }) => {
    const b = store.booking(id), shop = store.shop(b.shopId);
    if (b.status !== 'confirmed' || new Date(`${b.from}T${b.pick}:00+07:00`) - Date.now() < SETTINGS['booking.addons_cutoff_hours'] * 36e5) throw Object.assign(new Error('too late'), { code: 'too_late' });
    const ids = [...new Set([...b.addons.map((a) => a.id), ...addons])];
    const m = price(shop, { from: b.from, to: b.to, pick: b.pick, drop: b.drop }, b.lines, ids);
    return store.updateBooking(id, { addons: m.addons, extra: m.extra, total: b.rent + m.extra, payAtShop: b.rent + m.extra - b.payNow,
      ...(addons.includes('delivery') && { stay: stay || b.stay, arrival: arrival ?? b.arrival }) });
  },
  reviewBooking: async (id, review) => store.updateBooking(id, { review: { ...review, at: new Date().toISOString() } }),
  shopStep: async (id, step) => store.updateBooking(id, { status: { pickup: 'riding', return: 'done', 'no-show': 'noshow' }[step], ...(step === 'return' && { returnedAt: new Date().toISOString() }) }),
  /** the PIN the traveller tells the shop at hand-over */
  checkPin: async (id, pin) => ({ ok: store.booking(id)?.pin === pin }),
  /** a booking found by its number and PIN, without signing in (read only): see foundOf. Throws { code: 'not_found' } */
  findBooking: async (refNo, pin) => {
    const b = state.bookings.find((x) => x.id === refNo && x.pin === pin);
    if (!b) throw Object.assign(new Error('not_found'), { code: 'not_found' });
    const shop = shopOf(b.shopId);
    return { ref: b.id, status: b.status, from: `${b.from}T${b.pick}:00+07:00`, to: `${b.to}T${b.drop}:00+07:00`, days: b.days,
      bikes: b.lines.map((l) => ({ model: MODELS[l.model].name, qty: l.qty })), total: b.total, payAtShop: b.payAtShop, deposit: b.deposit,
      freeUntil: null, shop: { slug: shop.id, name: shop.name, area: shop.area, phone: '', open: shop.open, close: shop.close }, account: b.guest?.email || '', accountKind: 'email' };
  },
  shopBooking: async (id) => store.booking(id),
  refreshBooking: async (id) => store.booking(id),
  /* a shop's reviews and its score for each aspect */
  reviewsReady: () => true,
  loadReviews: async () => {},
  reviews: (shop) => reviewsOf(shop).map((r) => ({ ...r, reply: state.partner.replies?.[r.id]?.text || '' })),
  aspects: (shop) => aspectsOf(shop),
  /** how many times the shop was booked in the last 24 hours (the page shows it from 2): on the sample data, the
      bookings made in this browser; on the API, every booking of the shop (booking.shop_recent_bookings) */
  /** how many reviews each topic of REVIEW_TOPICS finds: { bike: n, … } (on the API the server counts them all) */
  reviewTopics: (shop) => { const texts = reviewsOf(shop).map((r) => r.text.toLowerCase()); return Object.fromEntries(Object.entries(REVIEW_TOPICS).map(([k, ws]) => [k, texts.filter((x) => ws.some((w) => x.includes(w.toLowerCase()))).length])); },
  bookedLast24h: (shop) => { const since = Date.now() - 864e5; return state.bookings.filter((b) => b.shopId === shop.id && b.status !== 'cancelled' && Date.parse(b.createdAt) > since).length; },
  /** all of a shop's reviews, a page at a time: { list, total, counts: { band: { great: n, … }, lang: { th: n, … } } }
      sort new|high|low · band a key of REVIEW_BANDS · lang th|en · topic a key of REVIEW_TOPICS (on the API the server does the same) */
  reviewPage: async (shop, { sort = 'new', band, lang, topic, offset = 0, limit = 10 } = {}) => {
    const words = topic && REVIEW_TOPICS[topic], about = (r) => !words || words.some((w) => r.text.toLowerCase().includes(w.toLowerCase()));
    const all = reviewsOf(shop).filter(about).map((r) => ({ ...r, lang: /[\u0E00-\u0E7F]/.test(r.text) ? 'th' : 'en', reply: state.partner.replies?.[r.id]?.text || '' }));
    const inBand = (r, b) => r.score >= REVIEW_BANDS[b][0] && r.score < REVIEW_BANDS[b][1];
    const ofLang = all.filter((r) => !lang || r.lang === lang), ofBand = all.filter((r) => !band || inBand(r, band));
    const by = { new: (a, b) => b.date.localeCompare(a.date), high: (a, b) => b.score - a.score || b.date.localeCompare(a.date), low: (a, b) => a.score - b.score || b.date.localeCompare(a.date) };
    const list = ofLang.filter((r) => !band || inBand(r, band)).sort(by[sort]);
    const tally = (rs, f) => rs.reduce((o, r) => { const k = f(r); if (k) o[k] = (o[k] || 0) + 1; return o; }, {});
    return { list: list.slice(offset, offset + limit), total: list.length,
      counts: { band: { ...Object.fromEntries(Object.keys(REVIEW_BANDS).map((b) => [b, 0])), ...tally(ofLang, (r) => Object.keys(REVIEW_BANDS).find((b) => inBand(r, b))) }, lang: tally(ofBand, (r) => r.lang) } };
  },
  login: async () => {},
  logout: async () => {},
  onNeedLogin: null,   // set by main.js: opens the sign-in dialog
  /** paying online when booking: on sample data always, on the API only once a payment provider is connected */
  payments: () => config.payments !== false,
  /** closed for every shop unless the server says otherwise (server/lib/switches.js): linking a PMS, and plans besides flex. All open on sample data */
  pmsOpen: () => !REMOTE || !!config.pms,
  taxTodo: () => 0,   // the sample data has no tax invoices to issue, and its shop has not said it charges VAT (the server's own answers replace both)
  vatDeclared: () => false,
  manyPlans: () => store.planOpen('full') || store.planOpen('nonref'),   // more than one kind of price is sold, so each is called by its name
  planOpen: (code) => !REMOTE || code === 'flex' || !!config.plans?.includes(code),
});

if (REMOTE) {
  let me = meAtStart;
  const COUNTRY_TH = { TH: 'ไทย', DE: 'เยอรมนี', FR: 'ฝรั่งเศส', CN: 'จีน', ES: 'สเปน', GB: 'สหราชอาณาจักร', JP: 'ญี่ปุ่น', US: 'สหรัฐอเมริกา', AU: 'ออสเตรเลีย', RU: 'รัสเซีย', KR: 'เกาหลีใต้' };
  /* the shop's score and number of reviews come from the database (they change with every review), not the sample catalog */
  /* a review as the shop sees it (GET /partner/reviews) */
  const shopReviewOf = (x) => ({ id: x.id, reviewer: x.reviewer || t('ลูกค้า'), country: COUNTRY_TH[x.countryCode] ? t(COUNTRY_TH[x.countryCode]) : x.countryCode || '', tone: tone(x.reviewer || x.id),
    score: Number(x.score), text: x.body || '', date: String(x.publishedAt).slice(0, 10), ref: x.bookingRef, days: x.rentalDays, aspects: x.aspects || {},
    reply: x.shopReply || '', repliedAt: x.shopRepliedAt, hidden: x.status !== 'published', lang: x.language });
  /* a question from the API in the shape the pages use */
  const questionOf = (x, shop) => ({ id: x.id, shop, q: x.body, a: x.answer || '', lang: x.language, status: x.status || 'answered', askedAt: x.askedAt, answeredAt: x.answeredAt });
  /* a review from the API in the shape the pages use */
  const reviewOf = (x) => ({ id: x.id, name: x.reviewer, from: COUNTRY_TH[x.countryCode] ? t(COUNTRY_TH[x.countryCode]) : x.countryCode || '', tone: tone(x.reviewer),
    score: Number(x.score), date: String(x.publishedAt).slice(0, 10), model: x.model || '', days: x.rentalDays, text: x.body || '', lang: x.language, reply: x.shopReply || '' });
  /* a shop as the API answered it (search, shop page, reviews): the one shop object every page holds is updated (catalog.js liveShop) */
  const scoreFrom = (x) => putShop(x);
  /* a booking at a shop that is no longer listed (closed, suspended): the shop as the booking knows it, so its pages still open */
  const knowShops = (list) => list.forEach((b) => { if (b.shopCard && !shopOf(b.shopId)) putShop(b.shopCard); });
  const dayOf = (t) => new Date(new Date(t).getTime() + 7 * 36e5).toISOString().slice(0, 10);   // a moment → its day in Thailand
  const R = { reviews: new Map(), avail: new Map(), quotes: new WeakMap(), pending: new Map(), bookings: [], shopBookings: [], saved: [], threads: {}, threadIds: {}, unread: {}, guests: [], patches: {}, bell: [], bellUnread: 0,
    sponsored: [], promo: null, autoReply: false };
  /* the shop's own prices, units and stop-sell, as the server last said they are (src/apps/partner/line-saves.js) */
  const lineAs = (l) => ({ price: l.basePricePerDay / 100, units: l.units, closed: !l.isOnSale });
  const book = lineBook({ put: (model, l) => { R.patches[model] = { ...R.patches[model], ...lineAs(l) }; },
    all: (fl, newer) => { R.patches = Object.fromEntries(fl.lines.map((l) => [l.model, { ...(newer(l.model) && R.patches[l.model] ? R.patches[l.model] : lineAs(l)), pms: l.source === 'pms', pmsPrice: !!l.priceFromPms }])); } });
  /* the shop's promotion as the pages use it (bid in baht) from GET/PUT /partner/promote */
  const promoOf = (x) => ({ preferred: x.preferred, recommended: !!x.recommended, plus: !!x.plus, plusRate: x.plusRate ?? SETTINGS['plus.rate'], ads: x.ads, score: x.score ?? null, minScore: x.minScore ?? null, bid: Math.max(1, Math.round(x.bid / 100) || Math.round(SETTINGS['ads.bid_default'] / 100)), dailyBudget: x.dailyBudget == null ? null : x.dailyBudget / 100, spentToday: (x.spentToday || 0) / 100, commissionRate: x.commissionRate,
    stats: { views: x.stats.views, clicks: x.stats.clicks, cost: x.stats.cost / 100, days: x.stats.days } });
  /* a random id of this browser tab: the API counts a sponsored place seen once an hour per tab (nothing personal) */
  const adSession = () => { try { let v = sessionStorage.getItem('choungang:ad'); if (!v) sessionStorage.setItem('choungang:ad', v = crypto.randomUUID().replace(/-/g, '')); return v; } catch { return 'nostorage-' + LANG.padEnd(14, '0'); } };
  const emit = () => listeners.forEach((f) => f(state));
  const key = (s) => `${s.from}|${s.to}|${s.pick}|${s.drop}`;
  const myShop = () => me?.shops?.[0] || null;
  const asShop = (path, init = {}) => api(path, { ...init, shop: myShop()?.shopId });
  const qs = (o) => new URLSearchParams(o).toString();
  const TONES = ['rose', 'indigo', 'teal', 'amber', 'sky', 'green', 'violet'];
  const tone = (s) => TONES[[...String(s)].reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length];
  if (myShop()) MY_SHOP = myShop().slug;

  /* on two addresses each page loads its own side only: the other one's API refuses its sign-in (server/lib/partner-site.js) */
  const load = {
    bookings: async () => { R.bookings = me && GUEST_SIDE ? (await api('/me/bookings?tab=all&detail=1')).bookings.map((x) => bookingOf(x)) : []; knowShops(R.bookings); },
    saved: async () => { R.saved = me && GUEST_SIDE ? (await api('/me/saved')).shops.map((x) => x.slug) : []; },
    bell: async () => {
      if (!me || !GUEST_SIDE) { R.bell = []; R.bellUnread = 0; return; }
      const r = await api('/me/notifications?limit=30');
      R.bell = r.items.map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, read: !!n.readAt, time: n.createdAt }));
      R.bellUnread = r.unread;
    },
    /* the shop's bell on /partner/ (0037): the team's own rows for the shop that is open */
    shopBell: async () => {
      if (!myShop() || !SHOP_SIDE) { R.shopBell = []; R.shopBellUnread = 0; return; }
      const r = await asShop('/partner/notifications?limit=30');
      R.shopBell = r.items.map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, read: !!n.readAt, time: n.createdAt }));
      R.shopBellUnread = r.unread;
    },
    threads: async () => {
      if (!me || !GUEST_SIDE) { R.threads = {}; R.threadIds = {}; R.unread = {}; R.chatOpen = {}; return; }
      const { threads } = await api('/me/threads?messages=1');   // first: with no connection, what is on the screen stays
      R.chatStale = false; R.threads = {}; R.threadIds = {}; R.unread = {}; R.chatOpen = {};
      /* the pages keep one conversation per shop: threads with the same shop (about different bookings) are shown together */
      for (const t of threads) {
        (R.threads[t.shopSlug] ||= []).push(...t.messages.map((m) => chatOf(m, 'me', t.shopSlug)));
        R.chatOpen[t.shopSlug] = { open: t.open, sendOpen: t.sendOpen };
        (R.threadIds[t.shopSlug] ||= []).push(t.id);
        R.unread[t.shopSlug] = (R.unread[t.shopSlug] || 0) + t.unread;
      }
      Object.values(R.threads).forEach((l) => l.sort((a, b) => new Date(a.time) - new Date(b.time)));
    },
    partner: async () => {
      if (!myShop() || !SHOP_SIDE) { R.shopBookings = []; R.guests = []; R.patches = {}; R.fleetOrder = null; R.over = []; R.walkIns = []; R.promo = null; R.autoReply = false; R.overview = null; R.vatDeclared = false; return; }
      /* the shop itself from the database: one that is not listed yet (still being set up, suspended) is not in /api/shops */
      if (!shopOf(MY_SHOP)) { const d = await asShop('/partner/details').catch(() => null); if (d) putShop(d.shop); }
      /* one that is refused leaves its own place empty; one with no answer keeps what is there, and the bar says so in the end (missed) */
      let missed = null;
      const none = (e) => { if (noAnswer(e)) missed ||= e; return null; };
      const [pr, ar] = await Promise.all([asShop('/partner/promote').catch(none), asShop('/partner/auto-reply').catch(none)]);
      if (pr) R.promo = promoOf(pr);
      if (pr?.score != null && shopOf(MY_SHOP)) shopOf(MY_SHOP).score = pr.score;   // the score the customers see, not a sample
      if (ar) R.autoReply = ar.on;
      const [bk, th, fl, rv] = await Promise.all([asShop('/partner/bookings?detail=1&limit=200'), asShop('/partner/threads?messages=1'), book.list(() => asShop('/partner/fleet')),
        asShop('/partner/reviews?filter=unanswered&limit=1')]);
      R.reviewsOpen = rv.unanswered;
      /* overbookings the shop has to settle (its PMS had no bike), from the overview: any date, not only the bookings loaded above */
      const kept = missed, ov = await asShop('/partner/overview').catch(none);
      if (ov || kept === missed) R.overview = ov;   // the numbers of the overview, counted by the server over every booking
      R.over = (R.overview?.overbookings || []).map((o) => ({
        id: o.refNo, from: dayOf(o.pickAt), to: dayOf(o.returnAt), status: 'confirmed', pmsStatus: 'conflict',
        guest: { first: o.firstName, last: o.lastName, phone: o.phone, rider: o.riderFirstName ? { first: o.riderFirstName, last: o.riderLastName } : null },
        pmsShort: o.overbookingShort || [], overbooking: { deadline: o.overbookingDeadline, late: !!o.overbookingEscalatedAt, cannotSupply: !!o.cannotSupplyAt }, supplyReason: o.cannotSupplyReason || '', packageTripDay: o.packageTripDay || null }));
      R.walkIns = (await asShop('/partner/walk-ins').catch(none))?.walkIns ?? R.walkIns ?? [];   // เช่าหน้าร้าน (0160)
      R.questionsOpen = (await asShop('/partner/questions?filter=open&limit=1').catch((e) => { none(e); return { open: noAnswer(e) ? R.questionsOpen || 0 : 0 }; })).open;
      R.shopBookings = bk.bookings.map((x) => bookingOf(x, { shop: true }));   // never a PIN this browser kept (QA-01)
      R.holds = (bk.holds || []).map(holdOf);   // bikes held for a payment (0088)
      R.bookingCounts = bk.counts || null; R.bkLoaded = bk.bookings.length;   // the tabs' numbers over every booking (D23): this loads the latest 200
      R.guests = guestsOf(th);
      /* the shop's own prices, units and stop-sell, as the database has them, over the catalog */
      R.deals = ((await asShop('/partner/long-stay').catch(none))?.discounts || null)?.map((d) => ({ minDays: d.minDays, pct: d.discountPct })) ?? R.deals;
      R.vatDeclared = !!fl.vatDeclared;
      R.fleetOrder = fl.lines.map((l) => l.model);   // the shop's lines as the database has them: every one, on sale or not
      for (const l of fl.lines) if (!MODELS[l.model]) registerModel({ id: l.model, name: l.modelName, type: l.type, cc: l.engineCc });
      if (missed) throw missed;
    },
  };
  const guestsOf = (th) => th.threads.map((x) => ({ id: x.id, name: x.customer || t('ลูกค้า'), tone: tone(x.customerId), sub: x.bookingRef ? t('การจอง {id}', { id: x.bookingRef }) : x.sendOpen ? t('มีการจองที่ยืนยันแล้ว') : t('ยังไม่ได้จอง'), unread: x.unread, open: x.open, sendOpen: x.sendOpen, closed: !!x.closed, messages: x.messages.map((m) => chatOf(m, 'guest', 'shop')) }));
  const holdOf = (h) => ({ status: h.status, name: h.customer || t('ลูกค้า'), from: dayOf(h.pickAt), to: dayOf(h.returnAt), pickAt: h.pickAt, returnAt: h.returnAt, days: h.rentalDays, bikes: h.bikes, partOf: h.continuesRef || null, expiresAt: h.expiresAt || null });
  /* on the shop site: how the shop's own data came, so its pages can say when what they show is old (shop-live.js) */
  const live = shopLive({ again: () => sync('partner', 'shopBell'), online: () => globalThis.navigator?.onLine !== false });
  let loading = 0, looked = 0;
  const sync = async (...parts) => {
    const names = parts.length ? parts : Object.keys(load), shop = PARTNER && myShop() ? names.filter((k) => k === 'partner' || k === 'shopBell') : [];
    const wrong = [];
    loading++;
    try {
      await Promise.all(names.map((k) => load[k]().catch((e) => { console.warn(`sync ${k}:`, e.code || e); if (shop.includes(k)) wrong.push(e); })));
    } finally { loading--; }
    if (wrong.length) { live.bad(wrong.find((e) => e.status === 401) || wrong[0]); if (wrong.some((e) => e.code === 'not_a_member')) store.onNotMember?.(); }
    else if (shop.includes('partner')) live.good();
    emit();
  };
  /* any request of a page that got no answer: is it that one, or everything? Loading the shop's data again tells */
  const look = () => { if (loading || live.now().why || Date.now() - looked < 5000 || !myShop()) return; looked = Date.now(); sync('partner', 'shopBell'); };
  if (PARTNER && typeof window !== 'undefined') {
    onUnanswered(() => setTimeout(look, 0));
    addEventListener('offline', () => { if (myShop()) live.bad(new TypeError('offline')); });
    addEventListener('online', () => { if (live.now().why) sync('partner', 'shopBell'); });
  }
  /** a booking's status changed in this tab, and with it who may read whose contacts (server/lib/chat.js): the conversations kept here are
      out of date from this moment, and the message page shows none of them until they have been read again */
  const chatsChanged = () => { R.chatStale = true; sync('threads'); };
  /* the chat: one message as the pages keep it, and what came back from sending one */
  const chatOf = (m, guest, shop) => ({ id: String(m.id), from: m.senderType === 'guest' ? guest : shop, text: m.body, time: m.createdAt, ...(m.image && { image: true }) });
  const addTo = (list, m) => { if (!list.some((x) => x.id === m.id)) list.push(m); return m; };   // sent again: it may be there
  const sentTo = async (id, request) => {
    const r = await request, list = (R.threads[id] ||= []);
    if (!(R.threadIds[id] ||= []).includes(r.threadId)) R.threadIds[id].push(r.threadId);
    (R.chatOpen ||= {})[id] = { open: r.open, sendOpen: r.sendOpen };
    const message = addTo(list, chatOf(r.message, 'me', id)), reply = r.autoReply ? addTo(list, chatOf(r.autoReply, 'me', id)) : null;   // reply: the shop answers itself
    emit(); if (store.canManage(id)) sync('partner');
    return { message, reply };
  };
  const repliedTo = async (guestId, request) => {
    const r = await request, t = R.guests.find((x) => x.id === guestId), m = chatOf(r.message, 'guest', 'shop');
    if (t) { t.open = r.open; t.sendOpen = r.sendOpen; addTo(t.messages, m); }
    emit(); sync('threads');
    return m;
  };
  const blobUrl = async (path, shop) => {
    const r = await fetch(`/api${path}`, { credentials: 'same-origin', headers: shop ? { 'x-shop-id': shop } : {} });
    if (!r.ok) throw new Error('picture');
    return URL.createObjectURL(await r.blob());
  };
  const put = (apiBooking) => {
    const b = bookingOf(apiBooking);
    for (const list of [R.bookings, R.shopBookings]) { const i = list.findIndex((x) => x.id === b.id); if (i > -1) list[i] = b; }
    return b;
  };

  Object.assign(store, {
    remote: true,
    me: () => me,
    sync,
    /** the shop site: { at, why } of the shop's data (shop-live.js), told when that changes; pulse: is the server there? */
    live, pulse: () => api('/health').catch(() => {}),
    onNotMember: null,   // set by the shop site: this person is not in the team of the open shop any more
    /** the person's other shop this booking is at, or null (the server answers only for shops they work for) */
    otherShopOf: async (ref) => {
      const found = await Promise.all((me?.shops || []).slice(1).map((s) => api(`/partner/bookings/${encodeURIComponent(ref)}`, { shop: s.shopId }).then(() => s, (e) => { if (noAnswer(e)) throw e; return null; })));
      return found.find(Boolean) || null;
    },
    reset: () => { R.avail.clear(); sync(); },   // the sample data is in the database (scripts/db/local-db.sh reset)
    availReady: (s = state.search) => R.avail.has(key(s)),
    /** what every shop has free for these dates, with prices (one call for all shops) */
    loadAvail: (s = state.search) => {
      const k = key(s);
      if (R.avail.has(k)) return Promise.resolve();
      if (!R.pending.has(k)) {
        R.pending.set(k, api(`/search?${qs({ from: s.from, to: s.to, pick: s.pick, drop: s.drop, all: '1' })}`)
          .then((r) => {
            r.results.forEach(scoreFrom); R.avail.set(k, new Map(r.results.map((x) => [x.slug, (x.lines || []).map((l) => availOf(l, MODELS))])));
            /* the shops that buy sponsored places, highest bid first (0029); the bids themselves stay private */
            R.sponsored = r.sponsored || []; SHOPS.forEach((x) => { x.ads = R.sponsored.includes(x.id); });
            R.adTokens = { ...(R.adTokens || {}), ...(r.adTokens || {}) };   // a view or click counts only with the token its place was shown with
          })
          .finally(() => R.pending.delete(k)));
      }
      return R.pending.get(k);
    },
    avail: (shop, s = state.search) => R.avail.get(key(s))?.get(shop.id) || [],
    /** the server's price of one bike of a model on a plan for a search (calendar prices, the shop's own discounts), or null before it answered */
    planQuote: (shop, s, model, plan) => {
      const p = store.avail(shop, s).find((a) => a.line.model === model)?.plans.find((x) => x.id === plan);
      return p ? { perDay: p.perDay, total: p.total, was: p.was || 0, save: p.save || 0, deal: p.deal } : null;
    },
    /* the server's answer for several bikes, add-ons or a package, kept beside the availability it goes with (cleared together).
       One bike alone is already in it */
    payQuote: (ask) => {
      const held = R.avail.get(key(ask.search)); if (!held) return null;
      const kept = R.quotes.get(held)?.get(JSON.stringify(quoteIn(ask))); if (kept) return kept;
      const [l, ...more] = ask.lines.filter((x) => x.qty > 0);
      if (!l || more.length || l.qty !== 1 || ask.addons?.length || ask.package) return null;
      const p = held.get(ask.shopId)?.find((a) => a.line.model === l.model)?.plans.find((x) => x.id === l.plan);
      return p ? { total: p.total, fee: p.fee, feeSaved: p.feeSaved, payTotal: p.payTotal } : null;
    },
    loadPayQuote: async (ask) => {
      await store.loadAvail(ask.search);
      const held = R.avail.get(key(ask.search)), body = quoteIn(ask);
      const { quote: q } = await api('/bookings/quote', { method: 'POST', body });
      const out = { total: q.totalAmount / 100, fee: q.bookingFee.amount / 100, feeSaved: q.bookingFee.saved / 100, payTotal: q.payTotal / 100 };
      if (!R.quotes.has(held)) R.quotes.set(held, new Map());
      R.quotes.get(held).set(JSON.stringify(body), out);
      return out;
    },
    forgetPrices: () => { R.avail.clear(); },
    /** the overview's numbers as the server counts them (GET /partner/overview), or null */
    partnerOverview: () => R.overview || null,
    vatDeclared: () => !!R.vatDeclared,
    /* ธุรกิจและบัญชีรับเงิน has just read or changed it: the price page follows without another load, also one already open */
    /* tax invoices the shop can issue now (0 for its staff): the menu's count, told again by the page that lists them */
    taxTodo: () => R.overview?.taxTodo || 0,
    syncOverview: async () => { R.overview = await asShop('/partner/overview').catch(() => R.overview); emit(); },
    setTaxTodo: (n) => { if (!R.overview || R.overview.taxTodo === n) return; R.overview.taxTodo = n; emit(); },
    setVatDeclared: (yes) => { if (!!R.vatDeclared === !!yes) return; R.vatDeclared = !!yes; emit(); },
    patched: (shop) => {
      if (shop.id !== MY_SHOP) return shop;
      const fleet = R.fleetOrder ? R.fleetOrder.map((m) => ({ ...(shop.fleet.find((l) => l.model === m) || { model: m }), ...R.patches[m] })) : shop.fleet;
      const own = { ...shop, fleet, ...(R.deals ? { deals: R.deals } : {}) };
      return R.promo ? { ...own, recommended: !!R.promo.recommended, plus: !!(R.promo.plus && R.promo.recommended), ads: !!R.promo.ads && shop.ads } : own;   // ads: also in the search's sponsored list
    },

    /* โปรโมตร้าน on the server (0029): the page shows what the API answered; a refusal comes back as its code */
    badge: () => asShop('/partner/badge'),
    promo: () => R.promo || { preferred: false, ads: false, bid: Math.round(SETTINGS['ads.bid_default'] / 100), commissionRate: null, stats: { views: 0, clicks: 0, cost: 0, days: 30 } },
    setPromo: async (patch) => {
      const body = { ...('preferred' in patch && { preferred: patch.preferred }), ...('plus' in patch && { plus: patch.plus }), ...('ads' in patch && { ads: patch.ads }), ...('bid' in patch && { bid: Math.round(patch.bid * 100) }), ...('dailyBudget' in patch && { dailyBudget: patch.dailyBudget == null ? null : Math.round(patch.dailyBudget * 100) }) };
      try { R.promo = promoOf(await asShop('/partner/promote', { method: 'PUT', body })); }
      finally { R.avail.clear(); emit(); }
      return R.promo;
    },
    /** asks for the promotion and the shop's commission again, after a load that came without them */
    loadPromo: async () => { R.promo = promoOf(await asShop('/partner/promote')); emit(); },
    promoStats: () => store.promo().stats,
    adBid: (shopId) => { const i = R.sponsored.indexOf(shopId); return i < 0 ? 0 : R.sponsored.length - i; },
    /* a sponsor (ads.sponsors) seen or clicked: bar, page, feed, detail or saved (POST /api/sponsors/events, 0063) */
    sponsorSeen: (code, kind, placement, city) => { if (code) api('/sponsors/events', { method: 'POST', body: { sponsor: code, kind, placement, city: city || null, session: adSession() } }).catch(() => {}); },
    adSeen: (id, kind, placement = 'search_inline') => {
      if (!String(id).startsWith('shop:')) { const a = ((state.ads ||= {})[id] ||= { views: 0, clicks: 0 }); a[kind]++; save(); return; }   // brand sponsors: sample data
      const token = R.adTokens?.[id.slice(5)];
      if (token) api('/ads/events', { method: 'POST', body: { shop: id.slice(5), kind: kind === 'clicks' ? 'click' : 'view', placement, session: adSession(), token } }).catch(() => {});
    },
    autoReply: () => R.autoReply,
    setAutoReply: async (on) => {
      const was = R.autoReply; R.autoReply = !!on; emit();
      try { R.autoReply = (await asShop('/partner/auto-reply', { method: 'PUT', body: { on: !!on } })).on; }
      catch (e) { R.autoReply = was; emit(); throw e; }
    },
    /* พนักงาน on the server (0030): every write answers with the whole team again */
    team: () => asShop('/partner/team'),
    inviteMember: (v) => asShop('/partner/team/invites', { method: 'POST', body: v }),
    revokeInvite: (id) => asShop(`/partner/team/invites/${id}`, { method: 'DELETE' }),
    setMemberRole: (id, role) => asShop(`/partner/team/members/${id}`, { method: 'PUT', body: { role } }),
    removeMember: (id) => asShop(`/partner/team/members/${id}`, { method: 'DELETE' }),
    invites: () => me?.invites || [],
    answerInvite: async (id, accept) => {
      const r = await api(`/me/invites/${id}/${accept ? 'accept' : 'decline'}`, { method: 'POST', body: {} });
      if (me) Object.assign(me, { shops: inOrder({ ...me, shops: r.shops }).shops, invites: r.invites });
      return r;
    },
    cancelPolicy: () => asShop('/partner/policy'),
    shopRules: () => asShop('/partner/rules'),
    saveShopRules: async (v) => {
      const r = await asShop('/partner/rules', { method: 'PUT', body: v });
      const sh = shopOf(MY_SHOP);
      if (sh) {
        const { rowVersion, ...rules } = r.rules; sh.rules = rules;
        sh.plans = ['flex', ...(r.plans.full ? ['full'] : []), ...(r.plans.nonref ? ['nonref'] : [])]; sh.nonrefPct = r.plans.nonrefPct;
        sh.fleet = sh.fleet.map((l) => ({ ...l, planPct: { ...(l.planPct || {}), nonref: r.plans.nonrefPct } }));
      }
      R.avail.clear(); emit(); return r;
    },
    quickReplies: async () => (await asShop('/partner/quick-replies')).replies,
    addQuickReply: async (v) => (await asShop('/partner/quick-replies', { method: 'POST', body: v })).replies,
    editQuickReply: async (id, v) => (await asShop(`/partner/quick-replies/${id}`, { method: 'PUT', body: v })).replies,
    removeQuickReply: async (id) => (await asShop(`/partner/quick-replies/${id}`, { method: 'DELETE' })).replies,
    orderQuickReplies: async (ids) => (await asShop('/partner/quick-replies/order', { method: 'PUT', body: { ids } })).replies,
    saveCancelPolicy: async (v) => {
      const r = await asShop('/partner/policy', { method: 'PUT', body: v });
      const s = shopOf(MY_SHOP); if (s) { s.cancelHours = r.hours; s.cancelFeeDays = r.feeDays; }
      emit(); return r;
    },
    saveLongStay: async (deals) => {
      const r = await asShop('/partner/long-stay', { method: 'PUT', body: { discounts: deals.map((d) => ({ minDays: d.minDays, discountPct: d.pct })) } });
      R.deals = r.discounts.map((d) => ({ minDays: d.minDays, pct: d.discountPct })); R.avail.clear(); emit();
      return R.deals;
    },
    patchLine: async (model, patch) => {
      const body = {};
      if ('price' in patch) body.basePricePerDay = Math.round(patch.price * 100);
      if ('units' in patch) body.units = patch.units;
      if ('closed' in patch) body.isOnSale = !patch.closed;
      await book.change(model, async () => (await asShop(`/partner/fleet/${model}`, { method: 'PATCH', body })).line); R.avail.clear(); emit();
    },
    readLines: async () => { await book.list(() => asShop('/partner/fleet')); R.avail.clear(); emit(); },

    /* the booking form's details: the ones last typed in this browser only when they belong to this account (same
       email or phone), else the account's own. Details left from the sample data or from someone else who booked on
       this computer would otherwise send the confirmation to the wrong person. */
    guest: () => {
      const u = me?.user;
      if (!u) return state.guest;
      const g = state.guest;
      if (g && ((u.email && g.email === u.email) || (u.phone && g.phone === u.phone))) return g;
      return { first: u.firstName || '', last: u.lastName || '', email: u.email || '', phone: u.phone || '', country: u.countryCode || 'TH', licence: u.licenceType || 'th' };
    },
    bookings: () => R.bookings.filter((b) => !b.partOf),   // one rental, one row: a part (0100) is in its first booking, and opens by its own number
    booking: (id) => R.bookings.find((b) => b.id === id) || R.shopBookings.find((b) => b.id === id),
    shopBookings: () => R.shopBookings,
    /* เช่าหน้าร้าน (0160, src/apps/partner/walk-ins.js): each change answers with the rental as it is now, and what is free changes with it */
    walkIns: () => R.walkIns || [],
    syncWalkIns: async () => { R.walkIns = (await asShop('/partner/walk-ins').catch(() => null))?.walkIns ?? R.walkIns; emit(); },   // the bar of a closed shop counts them (suspended-bar.js)
    walkIn: (id) => asShop(`/partner/walk-ins/${id}`),
    walkInFree: async (from, to) => (await asShop(`/partner/walk-ins/free?from=${from}&to=${to}`)).models,
    addWalkIn: async (body) => { const r = await asShop('/partner/walk-ins', { method: 'POST', body }); R.avail.clear(); await store.syncWalkIns(); return r.walkIn; },
    walkInDates: async (id, from, to) => { const r = await asShop(`/partner/walk-ins/${id}`, { method: 'PATCH', body: { from, to } }); R.avail.clear(); await store.syncWalkIns(); return r.walkIn; },
    walkInStep: async (id, step, body) => { const r = await asShop(`/partner/walk-ins/${id}/${step}`, { method: 'POST', body }); R.avail.clear(); await store.syncWalkIns(); return r.walkIn; },
    shopHolds: () => R.holds || [],
    loadHolds: async () => { R.holds = (await asShop('/partner/holds')).holds.map(holdOf); },
    /* how many each tab of การจอง holds, counted by the server over every booking; null once they are all loaded (count them here) */
    shopBookingCounts: () => (R.bkLoaded >= (R.bookingCounts?.all ?? 0) ? null : R.bookingCounts),
    /* the next 200, older by pick-up */
    async moreShopBookings() {
      const bk = await asShop(`/partner/bookings?detail=1&limit=200&offset=${R.bkLoaded || 0}`);
      for (const b of bk.bookings.map((x) => bookingOf(x, { shop: true }))) if (!R.shopBookings.some((x) => x.id === b.id)) R.shopBookings.push(b);
      R.bkLoaded = (R.bkLoaded || 0) + bk.bookings.length; R.bookingCounts = bk.counts || R.bookingCounts; emit();
    },
    canManage: (shopId) => !!myShop() && myShop().slug === shopId,
    /** book() was sent and no answer came: the booking that very press made (remote.js askMade) → the booking, or null: it was not made. Throws when the server cannot be asked */
    findMade: async (args) => {
      const r = await askMade('/bookings');   // by the key it was sent with, not by what it looks like: another booking may look the same
      if (!r?.booking) return null;
      const b = bookingOf(r.booking);
      R.bookings = [b, ...R.bookings.filter((x) => x.id !== b.id)]; R.avail.clear(); state.guest = asMe(args.guest); state.cart = null; save(); emit(); sync('bell');
      return b;
    },
    book: async (args) => {
      try {
        const r = await postOnce('/bookings', bookingIn(args));   // held until the booking fee is paid: no PIN yet (simulatePayment)
        const b = bookingOf(r.booking);
        R.bookings = [b, ...R.bookings.filter((x) => x.id !== b.id)]; R.avail.clear();
        state.guest = asMe(args.guest); state.cart = null; save();
        sync('bell'); if (store.canManage(b.shopId)) sync('partner');
        return b;
      } catch (e) {
        if (e.code === 'sold_out' && args.package && !e.body?.model) throw Object.assign(new Error('trip full'), { code: 'trip_full' });   // the package's trip, not the bikes
        if (e.code === 'sold_out') { R.avail.clear(); emit(); throw Object.assign(new Error('sold out'), { code: 'sold', model: e.body?.model || args.lines[0]?.model, late: !!e.body?.late }); }   // what is free is asked for anew
        throw e;
      }
    },
    /** a test machine only: the booking fee as if it were paid → the confirmed booking, with the PINs (this tab keeps them) */
    simulatePayment: async (id) => {
      const r = await api(`/bookings/${id}/simulate-payment`, { method: 'POST', body: {} }); chatsChanged();
      if (r.booking.partOf) { put(r.booking); R.avail.clear(); await store.refreshBooking(r.booking.partOf.ref).catch(() => {}); sync('bell'); return bookingOf(r.booking); }   // the same rental goes on: no PIN
      rememberPin(r.booking.refNo, r.booking.pin);
      for (const x of r.tourBookings) rememberPin(x.ref, x.pin);
      const b = put(r.booking); if (!R.bookings.includes(b)) R.bookings.unshift(b);
      emit(); sync('bell'); if (store.canManage(b.shopId)) sync('partner');
      return b;
    },
    /* terms: what the page showed (cancelTerms). 409 terms_changed: other terms by now, in err.body.terms, and nothing was cancelled */
    cancelBooking: async (id, terms) => { const r = await api(`/bookings/${id}/cancel`, { method: 'POST', body: terms ? { expected: { refund: satang(terms.refund), fee: satang(terms.fee) } } : {} }); const b = put(r.booking); R.avail.clear(); chatsChanged(); emit(); sync('bell'); return b; },
    addAddons: async (id, { addons, stay, arrival }) => {
      const r = await api(`/bookings/${id}/addons`, { method: 'POST', body: { addons, ...(stay && { deliveryAddress: stay }), ...(arrival && { arrivalNote: arrival }) } });
      const b = put(r.booking); emit(); sync('bell'); return b;
    },
    reviewBooking: async (id, { score, text }) => {
      await api(`/bookings/${id}/review`, { method: 'POST', body: { score, language: LANG, ...(text && { body: text }) } });
      const b = put((await api(`/bookings/${id}`)).booking);
      R.reviews.delete(b.shopId); R.avail.clear();   // the shop's score and reviews changed: load them again where they show
      emit(); return b;
    },
    /** the shop hands the bike over / takes it back (staff of that shop only) */
    shopStep: async (id, step, pin, handover) => { const body = { ...(pin && { pin }), ...(handover && { handover }) }; const r = await asShop(`/partner/bookings/${id}/${step}`, { method: 'POST', ...(Object.keys(body).length && { body }) }); const b = put(r.booking); await sync('bookings', 'partner');
      /* a booking past the 200 the list loads (opened from an email) stays on its page */
      if (!R.shopBookings.some((x) => x.id === b.id)) { R.shopBookings.push(b); emit(); }
      return b; },
    checkPin: async (id, pin) => asShop(`/partner/bookings/${id}/check-pin`, { method: 'POST', body: { pin } }),   // { ok, triesLeft } · 429 pin_locked { retryAt }
    findBooking: async (refNo, pin) => {
      const { booking: b } = await api('/bookings/find', { method: 'POST', body: { ref: refNo, pin } });
      const STATUS = { confirmed: 'confirmed', picked_up: 'riding', returned: 'done', no_show: 'noshow', cancelled: 'cancelled' };
      /* the added days, free ones and past them, as the booking's own page counts them: rent at the shop, fees already paid */
      const more = { days: (b.extended?.days || 0) + (b.added?.days || 0), amount: ((b.extended?.amount || 0) + (b.added?.amount || 0)) / 100 }, fees = (b.added?.fees || 0) / 100;
      return { fee: b.bookingFee || fees ? (b.bookingFee?.amount || 0) / 100 + fees : null, payTotal: (b.payTotal ?? b.totalAmount) / 100 + fees, ref: b.refNo, status: STATUS[b.status] || b.status, from: b.pickAt, to: b.returnAt, days: b.rentalDays + more.days, extended: more.days ? more : null,
        bikes: b.items.map((i) => ({ model: i.model, qty: i.quantity })), total: b.totalAmount / 100, payAtShop: b.payAtShopAmount / 100, deposit: b.depositAmount / 100,
        freeUntil: b.freeCancelUntil, shop: { slug: b.shop.slug, name: LANG === 'en' ? b.shop.nameEn || b.shop.nameTh : b.shop.nameTh, area: shopOf(b.shop.slug)?.area || b.shop.area,
          phone: b.shop.phone, contact: b.shop.contact, open: String(b.shop.openTime).slice(0, 5), close: String(b.shop.closeTime).slice(0, 5) }, account: b.account, accountKind: b.accountKind };
    },
    /** one of the shop's bookings that is not among those loaded (an old one, or opened from an email before the list came) */
    /** one of the traveller's bookings again from the server (it changes without them: an overbooking past the shop's time) */
    /** the booking fee, the difference for new dates or days added are paid at the provider: the booking as it is now, and the conversations again,
        since the shop's phone may be read in them from now on, whatever this tab had read before */
    feePaid: async (id) => { chatsChanged(); R.avail.clear(); sync('bell'); return store.refreshBooking(id); },
    refreshBooking: async (id) => { const was = R.bookings.find((x) => x.id === id)?.status, r = await api(`/bookings/${id}`), b = put(r.booking); if (was && was !== b.status) chatsChanged(); emit(); return b; },
    shopBooking: async (id) => {
      const { booking } = await asShop(`/partner/bookings/${id}`);
      if (booking.limited) throw Object.assign(new Error('held'), { code: 'unknown_booking' });   // not paid for yet: there is nothing more to open
      const b = bookingOf(booking, { shop: true });
      const i = R.shopBookings.findIndex((x) => x.id === b.id);
      if (i > -1) R.shopBookings[i] = b; else R.shopBookings.push(b);
      emit(); return b;
    },
    updateBooking: (id, patch) => { const b = store.booking(id); if (b) Object.assign(b, patch); emit(); return b; },   // only what the API does not keep
    rebookPreview: async (b, next) => {
      const r = await api(`/bookings/${b.id}/change-dates?${qs({ from: next.from, to: next.to, pick: next.pick, drop: next.drop })}`);
      return { short: r.short[0] || null, total: r.totalAmount / 100, payTotal: (r.payTotal ?? r.totalAmount) / 100, same: r.same, minDays: r.minDays, closed: r.closed, due: r.due / 100, paid: r.feePaid / 100, lower: r.feeLower, freeEnds: r.freeEnds,
        backByHand: (r.refundByHand || 0) / 100,   // the part of it that the team transfers (0148)
        back: (r.refund || 0) / 100, newFee: r.bookingFee ? r.bookingFee.amount / 100 : 0,   // the difference that goes back to the card, and the fee it leaves (0143)
        keep: (r.keep || 0) / 100, trips: (r.trips || []).map((x) => ({ title: (LANG === 'en' && x.titleEn) || x.titleTh, day: x.day })),   // the difference they would leave, 0: no such choice · trips booked with the bikes: they do not move
        again: r.again ? { fee: r.again.bookingFee.amount / 100, payTotal: r.again.payTotal / 100, laterAddons: !!r.again.laterAddons } : null,   // cancelled and booked anew, at what that costs now
        terms: { totalAmount: r.totalAmount, due: r.due, freeEnds: r.freeEnds, refund: r.refund || 0, keep: r.keep || 0 } };
    },
    /** the server moves the bikes to the new days and prices them again, or answers sold_out */
    /** terms: what rebookPreview said. Something to pay: the booking comes back as it was, with dateChange */
    rebook: async (id, next, terms) => {
      try {
        const r = await postOnce(`/bookings/${id}/change-dates`, { from: next.from, to: next.to, pick: next.pick, drop: next.drop, ...(terms && { expected: terms }) });
        const b = put(r.booking); R.avail.clear(); chatsChanged(); sync('bell');
        if (store.canManage(b.shopId)) sync('partner');
        emit(); return b;
      } catch (e) {
        if (e.code === 'sold_out') throw Object.assign(new Error('sold out'), { code: 'sold', model: e.body?.model });
        throw e;
      }
    },

    /** the difference for new dates, pretended (a test machine), and giving the new dates up */
    payDates: async (id, change) => { const r = await api(`/bookings/${id}/change-dates/simulate-payment`, { method: 'POST', body: { id: change } }); const b = put(r.booking); R.avail.clear(); chatsChanged(); emit(); sync('bell'); return b; },
    dropDates: async (id) => { const r = await api(`/bookings/${id}/change-dates/cancel`, { method: 'POST', body: {} }); const b = put(r.booking); R.avail.clear(); emit(); return b; },

    /** more days while the bikes are out (0099): how far it could go (next: null), or what one return time would be; then asked for, taken back */
    extendLook: async (id, next = null) => {
      const r = await api(`/bookings/${id}/extension${next ? `?${qs({ to: next.to, drop: next.drop })}` : ''}`);
      const linesOf = (list) => (list || []).map((l) => ({ ...l, name: LANG === 'en' ? l.nameEn || l.name : l.name, amount: l.amount / 100 })), f = r.free || r, o = r.over;
      return { ...r, amount: (r.totalAmount ?? 0) / 100, lines: linesOf(r.lines), free: r.free && { ...r.free, amount: r.free.totalAmount / 100 }, over: o && { ...o, amount: o.totalAmount / 100, fee: o.bookingFee.amount / 100, lines: linesOf(o.lines) },
        terms: { days: f.days, totalAmount: f.totalAmount, ...(o && { over: { days: o.days } }) }, partTerms: o && { days: o.days, totalAmount: o.totalAmount, bookingFee: o.bookingFee.amount } };
    },
    askExtend: async (id, next, expected) => { const r = await postOnce(`/bookings/${id}/extension`, { to: next.to, drop: next.drop, expected }); const b = put(r.booking); emit(); return b; },
    /** days past the free ones: booked and held while their fee is paid → its own booking (0100) */
    bookPart: async (id, next, expected) => { const r = await postOnce(`/bookings/${id}/parts`, { to: next.to, drop: next.drop, expected }), b = bookingOf(r.booking); R.bookings = [...R.bookings.filter((x) => x.id !== b.id), b]; R.avail.clear(); await store.refreshBooking(id).catch(() => {}); return b; },
    /** one of the traveller's bookings the list does not have: a part of a rental, opened by its number */
    loadBooking: async (id) => { const b = bookingOf((await api(`/bookings/${id}`)).booking); R.bookings = [...R.bookings.filter((x) => x.id !== b.id), b]; emit(); return b; },
    dropExtend: async (id, ask) => { const r = await api(`/bookings/${id}/extension/withdraw`, { method: 'POST', body: { id: ask } }); const b = put(r.booking); emit(); return b; },
    /** the shop's answer: the request's number and nothing else */
    answerExtend: async (id, ask, yes) => { await asShop(`/partner/bookings/${id}/extension/${yes ? 'accept' : 'decline'}`, { method: 'POST', body: { id: ask } }); R.avail.clear(); await sync('bookings', 'partner'); return store.shopBooking(id); },

    saved: () => R.saved,
    isSaved: (id) => R.saved.includes(id),
    setSaved: (id, on) => {
      if (!me) { store.onNeedLogin?.(); return; }
      R.saved = R.saved.filter((x) => x !== id); if (on) R.saved.unshift(id); emit();
      api(`/me/saved/${id}`, { method: on ? 'PUT' : 'DELETE' }).catch(() => sync('saved'));
    },

    threads: () => R.threads,
    chatsStale: () => !!R.chatStale,
    /** the shop's conversations again, alone: what may be read in them follows the bookings (the inbox asks while it is open) */
    syncShopChats: async () => { if (!myShop() || !SHOP_SIDE) return; R.guests = guestsOf(await asShop('/partner/threads?messages=1')); emit(); },
    thread: (id) => (R.threads[id] ||= []),
    /** { open, sendOpen }: may this traveller read the shop's contacts and pictures (once a booking with it is confirmed), and the
        shop theirs (until booking.contact_days after the return). Before the first message there is no conversation to ask about */
    chatOpen: (id) => {
      if (R.chatOpen?.[id]) return R.chatOpen[id];
      const mine = R.bookings.filter((b) => b.shopId === id), since = Date.now() - SETTINGS['booking.contact_days'] * 864e5;
      return { open: mine.some((b) => ['confirmed', 'riding', 'done'].includes(b.status)),
        sendOpen: mine.some((b) => ['confirmed', 'riding'].includes(b.status) || (b.status === 'done' && new Date(b.returnedAt || b.to).getTime() > since)) };
    },
    /** write to a shop → { message, reply }: in the conversation only once the server has it. key: the same one when it is sent again */
    writeTo: (id, text, key) => sentTo(id, api('/me/threads', { method: 'POST', body: { shop: id, body: text }, key })),
    sendPicture: (id, file, key) => { const fd = new FormData(); fd.append('shop', id); fd.append('file', file); return sentTo(id, api('/me/threads/images', { method: 'POST', body: fd, key })); },
    chatPicture: (id) => blobUrl(`/me/threads/images/${id}`),
    unread: (id) => (id ? R.unread[id] || 0 : Object.values(R.unread).reduce((a, b) => a + b, 0)),
    bell: () => R.bell,
    bellUnread: () => R.bellUnread,
    readBell: async (ids) => {
      const set = ids && new Set(ids);
      const n = R.bell.filter((x) => !x.read && (!set || set.has(x.id))).length;
      R.bell.forEach((x) => { if (!set || set.has(x.id)) x.read = true; });
      R.bellUnread = set ? Math.max(0, R.bellUnread - n) : 0; emit();
      await api('/me/notifications/read', { method: 'POST', body: ids ? { ids } : {} }).catch(() => {});
    },
    shopBell: () => R.shopBell || [],
    shopBellUnread: () => R.shopBellUnread || 0,
    readShopBell: async (ids) => {
      const list = R.shopBell || [], set = ids && new Set(ids);
      const n = list.filter((x) => !x.read && (!set || set.has(x.id))).length;
      list.forEach((x) => { if (!set || set.has(x.id)) x.read = true; });
      R.shopBellUnread = set ? Math.max(0, (R.shopBellUnread || 0) - n) : 0; emit();
      await asShop('/partner/notifications/read', { method: 'POST', body: ids ? { ids } : {} }).catch(() => {});
    },
    markRead: (id) => {
      /* the bell's row about this chat is read with it */
      const rows = R.bell.filter((x) => !x.read && x.kind === 'message' && x.link === `#/messages/${id}`).map((x) => x.id); if (rows.length) store.readBell(rows);
      if (!R.unread[id]) return;
      R.unread[id] = 0; emit();
      (R.threadIds[id] || []).forEach((t) => api(`/me/threads/${t}/read`, { method: 'POST' }).catch(() => {}));
    },
    bumpUnread: () => {},
    bumpPartnerInbox: () => {},
    guestThreads: () => [...R.guests].sort((x, y) => new Date(y.messages.at(-1)?.time || 0) - new Date(x.messages.at(-1)?.time || 0)),
    /** the shop's answer → the message as the server kept it; it throws when it did not go (bug S-0365: it used to say "sent") */
    shopReply: (guestId, text, key) => repliedTo(guestId, asShop(`/partner/threads/${guestId}/messages`, { method: 'POST', body: { body: text }, key })),
    /** from a booking: the conversation with its customer, if there is one, and whether the shop may write first */
    bookingThread: (id) => asShop(`/partner/bookings/${encodeURIComponent(id)}/thread`),
    writeFirst: async (id, text, key) => {
      const r = await asShop(`/partner/bookings/${encodeURIComponent(id)}/messages`, { method: 'POST', body: { body: text }, key });
      await load.partner().catch(() => {}); emit();
      return { threadId: r.threadId, message: chatOf(r.message, 'guest', 'shop') };
    },
    sendShopPicture: (guestId, file, key) => { const fd = new FormData(); fd.append('file', file); return repliedTo(guestId, asShop(`/partner/threads/${guestId}/images`, { method: 'POST', body: fd, key })); },
    shopChatPicture: (id) => blobUrl(`/partner/threads/images/${id}`, myShop()?.shopId),
    partnerUnread: (guestId) => (guestId ? R.guests.find((t) => t.id === guestId)?.unread || 0 : R.guests.reduce((n, t) => n + t.unread, 0)),
    partnerReviews: async ({ filter = 'all', offset = 0, limit = 20 } = {}) => {
      const r = await asShop(`/partner/reviews?${qs({ filter, offset, limit })}`);
      R.reviewsOpen = r.unanswered; scoreFrom(r.shop);
      return { list: r.reviews.map(shopReviewOf), total: r.total, unanswered: r.unanswered, average: r.average == null ? null : Number(r.average) };
    },
    replyReview: async (id, text) => {
      const r = await asShop(`/partner/reviews/${id}/reply`, { method: 'PUT', body: { body: text || '' } });
      R.reviews.delete(MY_SHOP);   // the shop page shows the reply: load it again there
      sync('partner');
      return shopReviewOf(r.review);
    },
    reviewsUnanswered: () => R.reviewsOpen || 0,
    questionPage: async (shop, { offset = 0, limit = 5 } = {}) => {
      const r = await api(`/shops/${shop.id}/questions?${qs({ offset, limit })}`);
      return { list: r.questions.map((x) => questionOf(x, shop.id)), total: r.total };
    },
    myQuestions: async (shop) => (me ? (await api(`/me/questions?${qs({ shop: shop.id })}`)).questions.map((x) => ({ ...questionOf(x, shop.id), mine: true })) : []),
    applyAsShop: async (input) => (await api('/shop-applications', { method: 'POST', body: input })).application,
    myShopApplications: async () => (me ? (await api('/me/shop-applications')).applications.map((a) => ({ ...a, bikes: a.bikeCount })) : []),
    resendShopApplication: (id, input) => api(`/me/shop-applications/${id}/resend`, { method: 'POST', body: input }),
    shopDocuments: (appId) => api(`/me/shop-applications/${appId}/documents`),
    sendShopDocument: (appId, kind, file, opts) => {
      const fd = new FormData(); fd.append('kind', kind); fd.append('file', file);
      return upload(`/me/shop-applications/${appId}/documents`, fd, opts);
    },
    removeShopDocument: (appId, docId) => api(`/me/shop-applications/${appId}/documents/${docId}`, { method: 'DELETE' }),
    askQuestion: async (shop, text) => ({ ...questionOf((await api(`/shops/${shop.id}/questions`, { method: 'POST', body: { body: text, language: textLang(text) } })).question, shop.id), mine: true }),
    partnerQuestions: async ({ filter = 'open', offset = 0, limit = 20 } = {}) => {
      const r = await asShop(`/partner/questions?${qs({ filter, offset, limit })}`);
      R.questionsOpen = r.open; emit();
      return { list: r.questions.map((x) => questionOf(x, MY_SHOP)), total: r.total, open: r.open };
    },
    answerQuestion: async (id, text, { hide = false } = {}) => {
      const r = await asShop(`/partner/questions/${id}/answer`, { method: 'PUT', body: { body: text || '', hide } });
      sync('partner');
      return questionOf(r.question, MY_SHOP);
    },
    questionsOpen: () => R.questionsOpen || 0,
    markPartnerRead: (guestId) => {
      const rows = (R.shopBell || []).filter((x) => !x.read && x.kind === 'message' && x.link === `/partner/#/inbox?t=${guestId}`).map((x) => x.id); if (rows.length) store.readShopBell(rows);
      const t = R.guests.find((x) => x.id === guestId); if (!t?.unread) return;
      t.unread = 0; emit();
      asShop(`/partner/threads/${guestId}/read`, { method: 'POST' }).catch(() => {});
    },
    overbookings: () => R.over || [],
    /** the shop has no bike for this booking (0093): the traveller chooses from now */
    cannotSupply: async (id, reason) => { const r = await asShop(`/partner/bookings/${id}/cannot-supply`, { method: 'POST', body: { reason } }); put(r.booking); await store.syncShopChats().catch(() => {}); emit(); await store.syncOverview?.()?.catch?.(() => {}); },
    settleOverbooking: async (id, how) => { const r = await asShop(`/partner/bookings/${id}/overbooking`, { method: 'POST', body: { how } }); put(r.booking); R.over = (R.over || []).filter((x) => x.id !== id); R.avail.clear(); emit(); sync('partner'); },
    /** an overbooking past the shop's time: shops with the same bikes free on the same days, and moving there */
    alternatives: async (id) => (await api(`/bookings/${id}/alternatives`)).shops,
    /** freeEnds: they were told no fee comes back after it, and pressed all the same */
    moveBooking: async (id, shop, lines, freeEnds = false) => {
      const path = `/bookings/${id}/move`;
      const r = await postOnce(path, { shop, lines, ...(freeEnds && { expected: { freeEnds } }) }).catch(async (e) => { if (!noAnswer(e)) throw e; const made = await madeAfterAll(path); if (!made) throw e; return made; });
      if (r.booking.pin) rememberPin(r.booking.refNo, r.booking.pin);   // an answer that was lost had it: it is in the email
      const b = bookingOf(r.booking); R.bookings.unshift(b); R.avail.clear(); chatsChanged(); await sync('bookings', 'bell'); emit(); return b;
    },

    reviewsReady: (shop) => R.reviews.has(shop.id),
    loadReviews: async (shop) => {
      if (R.reviews.has(shop.id)) return;
      const r = await api(`/shops/${shop.id}`);
      scoreFrom({ ...r.shop, hours: r.hours, closures: r.closures, addons: r.addons, facilities: r.facilities, lines: r.lines });
      shop.photos = r.photos || [];
      R.reviews.set(shop.id, {
        list: r.reviews.map(reviewOf), bookedLast24h: r.bookedLast24h || 0, topics: r.reviewTopics || {},
        /* only the aspects travellers really scored (booking.review_scores): none shown rather than made-up numbers */
        aspects: aspectsOf(shop).filter((a) => r.reviewAspects.some((x) => x.aspect === a.id)).map((a) => ({ ...a, score: Number(r.reviewAspects.find((x) => x.aspect === a.id).score) })),
      });
    },
    reviews: (shop) => R.reviews.get(shop.id)?.list || [],
    aspects: (shop) => R.reviews.get(shop.id)?.aspects || [],
    bookedLast24h: (shop) => R.reviews.get(shop.id)?.bookedLast24h || 0,
    reviewTopics: (shop) => R.reviews.get(shop.id)?.topics || {},
    reviewPage: async (shop, { sort = 'new', band, lang, topic, offset = 0, limit = 10 } = {}) => {
      const r = await api(`/shops/${shop.id}/reviews?${qs({ sort, offset, limit, ...(band && { band }), ...(lang && { lang }), ...(topic && { topic }) })}`);
      return { list: r.reviews.map(reviewOf), total: r.total, counts: r.counts };
    },

    /** after any way of signing in (code, Google, LINE, passkey): who it is now, and their data */
    signedIn: async () => {
      me = await whoAmI();
      pinsFor(me?.user?.id);   // another account than the one that booked: its PINs go (QA-01)
      if (myShop()) MY_SHOP = myShop().slug;
      R.avail.clear();   // prices are each person's own: the booking fee is lower at a shop they rented from before
      await sync();
      return me;
    },
    login: async (email) => { await api('/auth/dev/sign-in', { method: 'POST', body: { email } }); return store.signedIn(); },   // sample accounts, DEV_LOGIN only
    logout: async () => { await api('/auth/sign-out', { method: 'POST', body: {} });   // not ended there: thrown, and nothing here changes (sign-out.js)
      forgetPins(); me = null; R.avail.clear(); await sync().catch(() => {}); },
  });
  liveQuote = store.planQuote;
  await sync();
  /* the shop's data never came: said so, not shown as a shop with no bookings (รล-14) */
  if (PARTNER && myShop() && live.now().why && !live.now().at) { await cannotConnect(live.now().why); await new Promise(() => {}); }
}

/* ---------- cancellation rules ---------- */
/** The moment free cancellation ends: the shop's notice, as many hours as it set, before pickup. */
/** whole days left to review a returned rental: REVIEW_DAYS from the actual return (else the planned one), as the API counts */
export const reviewDaysLeft = (b) => Math.ceil(REVIEW_DAYS - (Date.now() - new Date(b.returnedAt || `${b.to}T${b.drop}:00+07:00`)) / 864e5);
/** who comes for the bike: the rider when it was booked for someone else, else the person who booked ('' when unknown) */
export const riderName = (b) => (b?.guest?.rider ? `${b.guest.rider.first} ${b.guest.rider.last}` : `${b?.guest?.first ?? ''} ${b?.guest?.last ?? ''}`).trim();
/** the booker's details to remember for next time: without the rider of this booking (next time starts as "I'm the rider") */
const asMe = ({ rider, ...me } = {}) => me;
/** the language a traveller wrote in (the shop sees it): Thai or Chinese letters, else English */
export const textLang = (s) => (/[\u0E00-\u0E7F]/.test(s) ? 'th' : /[\u4E00-\u9FFF]/.test(s) ? 'zh' : 'en');
/** a returned rental that can still be reviewed */
export const reviewOpen = (b) => b.status === 'done' && !b.review && reviewDaysLeft(b) > 0;
/** cancellation presets a shop picks from (0022_cancel_policy.sql): hours of free notice. Late, the traveller loses the booking
    fee and owes the shop nothing (0093): feeDays, the shop's old fee, is 0 */
export const CANCEL_PRESETS = Object.fromEntries(Object.entries(CANCEL_HOURS).map(([k, hours]) => [k, { hours, feeDays: 0 }]));
export const termsOf = (v) => (v.policy === 'custom' ? { policy: 'custom', hours: v.hours, feeDays: 0 } : { policy: v.policy, ...CANCEL_PRESETS[v.policy] });
export function policyFrom(shop) {
  const hours = shop?.cancelHours ?? 24;
  return { policy: policyOfHours(hours), hours, feeDays: 0 };
}
export const freeUntil = (b, shop = shopOf(b.shopId)) => ('freeCancelUntil' in b ? new Date(b.freeCancelUntil || 0)
  : new Date(new Date(`${b.from}T${b.pick}:00+07:00`).getTime() - (b.cancelHours ?? shop.cancelHours) * 36e5));   // Thailand's clock, whatever the phone's
/** an overbooking of a confirmed booking: { deadline, late } (late: the shop missed it, the traveller may cancel free or move), else null.
    From the API as it is; in the demo, worked out from when the PMS said no (pmsAt) with the same settings as the server. */
export function overbookingOf(b) {
  if (!b) return null;
  if ('overbooking' in b && !('pmsAt' in b)) return b.overbooking || null;
  if (b.pmsStatus !== 'conflict' || b.status !== 'confirmed') return null;
  const at = new Date(b.pmsAt || b.createdAt || Date.now()).getTime(), pick = new Date(`${b.from}T${b.pick || '10:00'}:00+07:00`).getTime();
  const deadline = Math.max(at, Math.min(at + SETTINGS['pms.overbooking_hours'] * 36e5, pick - SETTINGS['pms.overbooking_before_pickup_hours'] * 36e5));
  return { deadline: new Date(deadline).toISOString(), late: Date.now() >= deadline };
}
/** What cancelling now would cost: non-refundable lines in full; flexible lines one day each once the notice has passed.
    Nothing once an overbooking ran past the shop's time. */
export function cancelFee(b) {
  if (b.cancelFeeNow != null) return b.cancelFeeNow;   // a booking from the API: worked out by the server's rules
  if (overbookingOf(b)?.late) return 0;
  const late = Date.now() > freeUntil(b).getTime();
  const days = 'cancelFeeDays' in b ? b.cancelFeeDays : (store.shop(b.shopId)?.cancelFeeDays ?? 1);   // the terms when booked; null: the whole rental
  return b.lines.reduce((n, l) => n + (l.plan === 'nonref' ? l.total : !late ? 0 : days === null ? l.total : Math.min(l.total, l.perDay * l.qty * days)), 0);
}
/** what cancelling now would do, in baht: { paid (of the booking fee), refund, fee (the shop's, an older booking's) }. From the API
    as its server says; the page sends it back with the cancellation, which goes through only while it is still so */
export const cancelTerms = (b) => b.cancelNow || { paid: b.feePaid || 0, refund: overbookingOf(b)?.late || Date.now() <= freeUntil(b).getTime() ? b.feePaid || 0 : 0, fee: cancelFee(b) };
/** may its dates still change? Until free cancellation ends (not by the fee: there is none any more), and not when the shop has no bike */
export const datesLate = (b) => Date.now() > freeUntil(b).getTime() || cancelFee(b) > 0;
