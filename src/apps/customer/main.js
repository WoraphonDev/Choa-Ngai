import { cheapest, forOneDay } from '../../page-words.js';
import bookingPayment from './pages/booking-payment.js';
/* KickRent สำหรับลูกค้า (/) — search → shop → pick bikes → your details → confirm, then the traveller's bookings and messages.
   The shop's side is its own app at /partner/, the platform's back office at /admin/ (see ../shell.js). */
import '../../seo-path.js';   // first: a public address (/en/shop/x) becomes the app's #/route before the shell reads it
import { atPartner, linkTo, page, goElsewhere, account, finish } from '../shell.js';
import { customerFooter } from './footer.js';
import { createShell } from '@gecko-ui-kit/shell';
import * as C from '@gecko-ui-kit/components';
import { popover, menu, modal } from '@gecko-ui-kit/overlays';
import { store } from '../../store.js';
import { payPageFor } from '../../booking-status.js';
import { BRAND, baht, searchQuery } from '../../ui.js';
import { CITIES, cityOf } from '../../data/catalog.js';
import home from './pages/home.js';
import search from './pages/search.js';
import shop from './pages/shop.js';
import book from './pages/book.js';
import trips from './pages/trips.js';
import trip from './pages/trip.js';
import taxInvoicePage from './pages/tax-invoice.js';
import saved from './pages/saved.js';
import help from './pages/help.js';
import messages from './pages/messages.js';
import sponsors, { offerCard } from './pages/sponsors.js';
import area from './pages/area.js';
import areaSub from './pages/area-sub.js';
import toursPage from './pages/tours.js';
import activitiesPage from './pages/activities.js';
import credits from './pages/credits.js';
import accountPage from './pages/account.js';
import find from './pages/find.js';
import signinPage from './pages/signin.js';
import signupPage from './pages/signup.js';
import reviewsPage, { reviewsToWrite } from './pages/reviews.js';
import legal from './pages/legal.js';
import * as M from '@gecko-ui-kit/motion';
import { SPONSORS } from '../../data/sponsors.js';
import { THIRD_PARTY_SPONSORS } from '../../config.js';
import { T, LANG, LANGS, setLang, followAccount } from '../../i18n.js';
import { pageAfter } from '../../next-page.js';
import { api } from '../../remote.js';
import { CUR, CURRENCIES, setCurrency, followAccountCurrency, symbolOf } from '../../currency.js';
import { flag } from '../../flags.js';
import '../../reauth.js';   // closing the account or changing the authenticator app asks "confirm it's you" first (server/lib/reauth.js)
import { ownLink } from './own-link.js';

/* the language: the account's when this browser never chose one, else this browser's choice goes to the account;
   the button in the top bar switches (and tells the account) */
const saveLang = (l) => api('/me/profile', { method: 'PATCH', body: { language: l } });
followAccount(store.me()?.user?.language, store.remote ? saveLang : null);
/* the top bar, like the big booking sites: the currency (code) and the language (flag), each opening its own list */
const saveCur = (c) => api('/me/profile', { method: 'PATCH', body: { currency: c } });
followAccountCurrency(store.me()?.user?.currency, store.remote ? saveCur : null);
const curName = ([, th, en]) => (LANG === 'th' ? th : en);
const curButton = () => `<button type="button" class="gk-btn gk-btn--sm gk-btn--ghost cn-pickbtn cn-curbtn" data-pick="cur" aria-haspopup="dialog" aria-label="${T('สกุลเงิน')}: ${curName(CURRENCIES.find(([c]) => c === CUR))}" data-tip="${T('เลือกสกุลเงิน')}">${CUR}</button>`;
const langButton = () => `<button type="button" class="gk-btn gk-btn--sm gk-btn--ghost cn-pickbtn cn-langbtn" data-pick="lang" aria-haspopup="dialog" aria-label="${T('ภาษา')}: ${LANGS.find(([l]) => l === LANG)[1]}" data-tip="${T('เลือกภาษา')}">${flag(LANG)}</button>`;
/* the same two at the foot of every page, with their names written out (the list opens by the button, as at the top) */
const footPicks = () => `<button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-pick="lang" aria-haspopup="dialog" aria-label="${T('ภาษา')}: ${LANGS.find(([l]) => l === LANG)[1]}">${flag(LANG)}<span>${LANGS.find(([l]) => l === LANG)[1]}</span></button>`
  + `<button type="button" class="gk-btn gk-btn--sm gk-btn--ghost" data-pick="cur" aria-haspopup="dialog" aria-label="${T('สกุลเงิน')}: ${curName(CURRENCIES.find(([c]) => c === CUR))}"><b>${symbolOf(CUR)}</b><span>${CUR}</span></button>`;
const pickList = (kind) => kind === 'lang'
  ? `<div class="cn-pick" role="listbox" aria-label="${T('ภาษา')}">${LANGS.map(([id, name]) => `<button type="button" role="option" class="cn-pick__item${id === LANG ? ' is-on' : ''}" aria-selected="${id === LANG}" data-setlang="${id}" lang="${id}">${flag(id)}<span>${name}</span>${id === LANG ? C.icon('check') : ''}</button>`).join('')}</div>`
  : `<div class="cn-pick cn-pick--cur" role="listbox" aria-label="${T('สกุลเงิน')}">
      ${CURRENCIES.map((x) => `<button type="button" role="option" class="cn-pick__item${x[0] === CUR ? ' is-on' : ''}" aria-selected="${x[0] === CUR}" data-setcur="${x[0]}"><span><b>${x[0]}</b><small>${curName(x)}</small></span>${x[0] === CUR ? C.icon('check') : ''}</button>`).join('')}
    </div>
    <p class="cn-pick__note">${T('ร้านคิดราคาเป็นเงินบาท ราคาในสกุลอื่นเป็นราคาโดยประมาณตามอัตราแลกเปลี่ยนวันนี้')}</p>`;
const openPicker = (kind, anchor) => {
  const label = kind === 'lang' ? T('เลือกภาษา') : T('เลือกสกุลเงิน');
  popover(anchor, () => C.raw(`<div class="cn-pickpop"><h3>${label}</h3>${pickList(kind)}</div>`),
    { align: 'end', label, className: 'cn-pickwrap' });
};
document.addEventListener('click', (e) => {
  const open = e.target.closest('[data-pick]');
  if (open) { openPicker(open.dataset.pick, open); return; }
  const l = e.target.closest('[data-setlang]');
  if (l) { if (l.dataset.setlang !== LANG) setLang(l.dataset.setlang, { save: store.remote && store.me() ? saveLang : null }); return; }
  const c = e.target.closest('[data-setcur]');
  if (c && c.dataset.setcur !== CUR) setCurrency(c.dataset.setcur, { save: store.remote && store.me() ? saveCur : null });
});

const upcoming = () => store.bookings().filter((b) => ['confirmed', 'riding'].includes(b.status)).length;
/* what the menus offer: someone signed out sees what works without an account (search, guides, finding a booking with
   its number and PIN) and a way to sign in; the account's own pages (bookings, saved, messages, bell) come after
   signing in, which reloads the page. On the sample data there is always a (sample) user. */
const signedIn = !store.remote || !!store.me();
/* the header's sign-in goes to the sign-in page, and back to this page afterwards (like the big booking sites) */
const signInButton = () => `<a class="gk-btn gk-btn--sm gk-btn--ghost cn-signup" href="#/signup" data-signinpage="signup">${T('สมัครสมาชิก')}</a><a class="gk-btn gk-btn--sm cn-signin" href="#/signin" data-signinpage="signin">${C.icon('user')}<span>${T('เข้าสู่ระบบ')}</span></a>`;
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-signinpage]'); if (!a || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  const to = a.dataset.signinpage === 'signup' ? 'signup' : 'signin';
  const here = /^#\/sign(in|up)/.test(location.hash) ? new URLSearchParams(location.hash.split('?')[1] || '').get('next') : location.hash;
  location.hash = `#/${to}?next=${encodeURIComponent(here || '#/home')}`;
});

/* the account corner: the sidebar's card on a phone, the name at the right of the top menu elsewhere (topNav below) */
const me = account({ extra: [['profile', 'user', T('ข้อมูลส่วนตัว')], ['security', 'key', T('ความปลอดภัย')], ['emails', 'mail', T('อีเมลแจ้งเตือน')], ['privacy', 'lock', T('ความเป็นส่วนตัว')]]
  .map(([sub, icon, label]) => ({ icon, label, run: () => app.go(`account/${sub}`) })), role: (m) => (!m ? T('นักเดินทาง · พาร์ตเนอร์') : m.shops?.[0] ? `${T('นักเดินทาง')} · ${m.shops[0].nameTh}` : T('นักเดินทาง')) });

/* #/signup: in the menu of someone signed out. Signed in it is in none, but its second step (the name, #/signup?step=name)
   comes right after the account is made, and old links lead to it: a pattern key opens without a menu entry (as
   JOIN_PAGE in the shop's main.js) */
const SIGNUP = signedIn ? { 'signup/*': page(signupPage) } : { signup: page(signupPage) };

/* the pages of an account that signed-out menus do not have, so the router does not know them then */
const OWN_PAGES = /^(trips(\/(upcoming|past|cancelled))?|saved|reviews|messages|account(\/[^/]+)?|tours\/booking\/[^/]+)$/;

const app = createShell({
  mount: '#app',
  storageKey: 'choungang',
  home: 'home',
  brand: { name: BRAND, sub: T('จองรถเช่า'), icon: 'moto', href: '#/home' },
  nav: [
    { label: T('นักเดินทาง'), items: [
      { id: 'home', label: T('หน้าแรก'), icon: 'home', blurb: T('ค้นหารถเช่าตามจุดหมายและวันที่') },
      { id: 'search', label: T('ค้นหารถเช่า'), icon: 'search', blurb: T('ผลการค้นหา ตัวกรอง และราคา') },
      ...(signedIn ? [] : [{ id: 'find', label: T('หาการจองของฉัน'), icon: 'calendar', blurb: T('เปิดการจองด้วยหมายเลขการจองและ PIN') }]),
      ...(!signedIn ? [] : [
      { id: 'trips', label: T('การจองของฉัน'), icon: 'calendar', count: upcoming, subs: [['upcoming', T('กำลังจะถึง')], ['past', T('ที่ผ่านมา')], ['cancelled', T('ยกเลิกแล้ว')]] },
      { id: 'saved', label: T('ร้านที่บันทึก'), icon: 'heart', count: () => store.saved().length },
      { id: 'reviews', label: T('รีวิวของฉัน'), icon: 'star', count: () => reviewsToWrite().length, blurb: T('รีวิวที่เขียนแล้ว และการเช่าที่รอรีวิว') },
      { id: 'messages', label: T('ข้อความ'), icon: 'chat', count: () => store.unread(), blurb: T('คุยกับร้านเช่า') },
      ]),
      ...(THIRD_PARTY_SPONSORS ? [{ id: 'sponsors', label: T('สิทธิพิเศษ'), icon: 'sparkle', blurb: T('โค้ดส่วนลดจากผู้สนับสนุน') }] : []),
      { id: 'activities', label: T('กิจกรรม'), icon: 'sun', blurb: T('ทริปและกิจกรรมจากร้านเช่าทุกจุดหมาย') },
      { id: 'area', label: T('คู่มือจุดหมาย'), icon: 'pin', blurb: T('เช่ามอเตอร์ไซค์ในแต่ละจุดหมาย: ราคา จุดรับรถ คำถามที่พบบ่อย') },
    ] },
  ],
  end: [
    /* staff of a shop: their own app (with how many things wait for them there) */
    ...(store.remote && !store.me()?.shops?.length ? [] : [{ id: 'for-shops', label: T('จัดการร้าน'), icon: 'store', blurb: T('เปิดเว็บสำหรับร้านเช่า'), count: () => store.partnerUnread() + store.overbookings().length }]),
    /* signed out: the phone's tab bar needs a page to sign in from (the sidebar has the card at its foot instead) */
    ...(signedIn ? [] : [{ id: 'signin', label: T('เข้าสู่ระบบ'), icon: 'user', blurb: T('เข้าสู่ระบบหรือสมัครสมาชิก') },
      /* the router opens a page only if a menu lists it (the sidebar hides this one: styles.css). Not for someone signed in:
         ⌘K lists every entry, and they have an account. The page still opens for them, see SIGNUP */
      { id: 'signup', label: T('สมัครสมาชิก'), icon: 'user', blurb: T('สร้างบัญชีใหม่ ไม่ต้องตั้งรหัสผ่าน') }]),
    ...(!signedIn ? [] : [{ id: 'account', label: T('บัญชีของฉัน'), icon: 'user', subs: [['profile', T('ข้อมูลส่วนตัว')], ['security', T('ความปลอดภัย')], ['emails', T('อีเมลแจ้งเตือน')], ['privacy', T('ความเป็นส่วนตัว')]] }]),
    { id: 'help', label: T('ช่วยเหลือ'), icon: 'help' },
  ],
  /* the card at the foot of the sidebar is the one way into the account (the 'account' item above stays for the
     account pages' tabs and breadcrumbs, but the sidebar hides it: see styles.css) */
  user: me,
  crumbsRoot: BRAND,
  titleSuffix: ` · ${BRAND}`,
  tabbar: signedIn ? ['home', 'search', 'trips', 'messages'] : ['home', 'search', 'area', 'signin'],
  top: {
    search: { placeholder: T('ค้นหาร้าน เมือง รุ่นรถ…') },
    html: curButton() + langButton() + (signedIn ? '' : signInButton()),
    ...(signedIn && { bell: { count: store.bellUnread(), onClick: (btn) => openInbox(btn) } }),
  },
  /* pages that are in the menu only signed out (or only signed in): the router knows menu pages only, so a stale link
     (a bookmark, another tab that signed in) goes where it makes sense instead of "page not found" */
  redirects: signedIn ? { find: 'trips/upcoming' } : {},
  /* an account's page opened signed out (a bookmark, a link in an email): sign in first, then that very page. Signed in already (another
     tab did, or back from Google or LINE), the sign-in page goes straight to the one it was asked for */
  beforeEach: (to) => {
    if (signedIn) return to.path === 'signin' ? pageAfter(to.query.get('next')) || '#/trips/upcoming' : payPageFor(to.path, store.booking) || true;   // in its place, so going back does not come here again
    if (!OWN_PAGES.test(to.path)) return true;
    const q = to.query.toString(), next = pageAfter(`#/${to.path}${q ? `?${q}` : ''}`);
    return `#/signin${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  },
  search: (q) => {
    const s = q.trim().toLowerCase(); if (!s) return [];
    const cities = CITIES.filter((c) => `${c.name} ${c.en}`.toLowerCase().includes(s));
    const shops = store.shops().filter((x) => `${x.name} ${x.en} ${x.area} ${cityOf(x.city).name}`.toLowerCase().includes(s)).slice(0, 6);
    return [
      ...(cities.length ? [{ label: T('จุดหมาย'), items: cities.map((c) => ({ title: T('รถเช่าใน{city}', { city: c.name }), sub: c.blurb, icon: 'pin', run: () => { store.setSearch({ city: c.id }); app.go(`search?${searchQuery()}`); } })) }] : []),
      ...(shops.length ? [{ label: T('ร้านเช่า'), items: shops.map((x) => ({ title: x.name, sub: `${x.area}, ${cityOf(x.city).name} · ${[x.reviews ? T('คะแนน {s}', { s: x.score.toFixed(1) }) : T('ยังไม่มีรีวิว'), ...(cheapest(x) == null ? [] : [T('เริ่มต้น {price}', { price: baht(cheapest(x)) }), forOneDay()])].join(' · ')}`, icon: 'store', run: () => app.go(`search/${x.id}`) })) }] : []),
    ];
  },
  pages: {
    home: page(home),
    search: page(search),
    'search/:shop': page(shop),
    'search/:shop/book': page(book),
    'trips/upcoming': page(trips, 'upcoming'),
    'trips/past': page(trips, 'past'),
    'trips/cancelled': page(trips, 'cancelled'),
    'booking-payment/:id': page(bookingPayment),
    'trips/:id': page(trip),
    'tax-invoice/:token': page(taxInvoicePage),   // the link in the email: whoever has it, no account needed
    saved: page(saved),
    find: page(find),
    reviews: page(reviewsPage),
    signin: page(signinPage),
    ...SIGNUP,
    messages: page(messages),
    'messages/:shop': page(messages),
    ...(THIRD_PARTY_SPONSORS ? { sponsors: page(sponsors), 'sponsors/:id': page(sponsors) } : {}),
    area: page(area),
    'area/:slug': page(area),
    'area/:slug/:sub': page(areaSub),   // a district or a place people arrive at (src/guides.js)
    /* trips and activities (src/tours.js): every one of them (the menu's กิจกรรม), and a destination's, which the emails and the bell link to */
    activities: page(activitiesPage),
    'tours/booking/:ref': page(trips, 'upcoming'),
    'tours/:city': page(toursPage),
    'tours/:city/:slug': page(toursPage),
    /* the shop's pages moved to their own app; old links (bookmarks, emails already sent) still land there */
    'for-shops': goElsewhere(linkTo('partner', 'overview')),
    partner: goElsewhere(linkTo('partner', 'overview')),
    'partner/*': goElsewhere(() => linkTo('partner', location.hash.replace(/^#\/partner\/?/, '') || 'overview')),
    'legal/:doc': page(legal),
    'account/profile': page(accountPage, 'profile'),
    'account/security': page(accountPage, 'security'),
    'account/emails': page(accountPage, 'emails'),
    'account/privacy': page(accountPage, 'privacy'),
    help: page(help),
    'help/credits/*': page(credits),   // a pattern, as the router opens a plain page only if a menu lists it
    404: { head: () => ({ title: T('ไม่พบหน้านี้') }), body: () => C.empty('search', T('ไม่พบหน้าที่คุณเปิด'), T('ลิงก์อาจเก่าหรือพิมพ์ผิด'), `<a class="gk-btn gk-btn--primary" href="#/home">${T('กลับหน้าแรก')}</a>`) },
  },
});

/* a sponsor (in the bar on the home page, or an ad among the results) opens its offer right here, in a pop-up over the page:
   never a jump to the offers page. "See all offers" is still the way to that page. */
if (THIRD_PARTY_SPONSORS) document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#/sponsors/"]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const s = SPONSORS.find((x) => x.id === decodeURIComponent(a.getAttribute('href').slice('#/sponsors/'.length))); if (!s) return;
  e.preventDefault();
  if (a.closest('.cn-spbar')) store.sponsorSeen(s.id, 'click', 'bar');   // the ads count their own clicks (src/ads.js)
  modal({ title: s.name, body: C.raw(offerCard(s)), anchor: a, foot: C.raw(`<a class="gk-btn gk-btn--ghost" href="#/sponsors">${T('ดูสิทธิพิเศษทั้งหมด')}</a>`), onMount: (el) => C.bindAll(el) });
}, true);

finish(app, { self: 'customer', sync: ['bookings', 'threads', 'partner', 'bell'], footer: (el) => customerFooter(el, app, { signedIn, picks: footPicks }) });
topNav();

/* the traveller's site has its menu across the top, like the big booking sites (Agoda; mockup "แบบ 1"): the logo, the
   main pages, then at the right "list your shop", search, currency, language, theme, the bell and the name, whose menu
   holds the account's own pages. A phone: logo, search, bell and the name on top; the tab bar's ☰ "menu" has the rest.
   The shop's site and the back office keep the sidebar (styles.css: html.cn-topnav). */
function topNav() {
  const bar = document.querySelector('.gk-top__in'); if (!bar || bar.querySelector('.cn-tnav')) return;
  const root = document.documentElement;
  root.classList.add('cn-topnav');
  const el = (tag, cls, html = '') => { const x = document.createElement(tag); x.className = cls; x.innerHTML = html; return x; };

  const brand = el('a', 'cn-tbrand', `${document.querySelector('.gk-side .gk-mark')?.outerHTML || ''}<b>${BRAND}</b>`);
  brand.href = '#/home'; brand.setAttribute('aria-label', BRAND);
  const nav = el('nav', 'cn-tnav'); nav.setAttribute('aria-label', T('เมนูหลัก'));
  const links = [['home', T('หน้าแรก')], ['search', T('ค้นหารถเช่า')], ['activities', T('กิจกรรม')], ...(signedIn ? [] : [['find', T('หาการจองของฉัน')]]), ['area', T('คู่มือจุดหมาย')], ...(THIRD_PARTY_SPONSORS ? [['sponsors', T('สิทธิพิเศษ')]] : []), ['help', T('ช่วยเหลือ')]];
  nav.innerHTML = links.map(([id, label]) => `<a href="#/${id}" data-nav="${id}">${label}</a>`).join('');
  const more = el('button', 'cn-tnav__more', `<span>${T('เพิ่มเติม')}</span>${C.icon('down')}`);
  more.type = 'button'; more.hidden = true; more.setAttribute('aria-haspopup', 'menu');
  nav.append(more);
  /* where the booking fee is paid a phone has only the way back and the logo on top, and no tab bar (styles.css: html.cn-paying) */
  const back = el('a', 'cn-tback', `${C.icon('chevL')}<span>${T('การจองของฉัน')}</span>`); back.href = '#/trips/upcoming';
  bar.prepend(back, brand, nav);
  const paying = (r) => root.classList.toggle('cn-paying', (r?.page || '').split('/')[0] === 'booking-payment');
  app.on('route', paying); paying(app.route());

  /* "list your shop": a plain outline button (no magnetic motion), first on the right */
  const join = el('a', 'gk-btn gk-btn--sm cn-tjoin', `${C.icon('store')}<span>${T('ลงทะเบียนร้านเช่า')}</span>`);
  join.href = linkTo('partner', 'join');
  bar.querySelector('.gk-top__new')?.remove();
  bar.querySelector('.gk-search')?.before(join);
  bar.append(...bar.querySelectorAll('.cn-signup, .cn-signin'));   // signed out: in the name's place, at the end

  let me$ = null;
  if (signedIn) {
    me$ = el('button', 'cn-tme', `${C.av(me)}<span class="cn-tme__txt"><b>${C.esc(me.name)}</b>${me.role ? `<small>${C.esc(me.role)}</small>` : ''}</span>${C.icon('down')}`);
    me$.type = 'button'; me$.setAttribute('aria-haspopup', 'menu'); me$.setAttribute('aria-label', `${me.name} — ${T('บัญชีของฉัน')}`);
    bar.append(me$);
    const count = (x) => (x ? { kbd: `<b class="cn-mcount">${x}</b>` } : {});
    const out = (me.menu || []).find((m) => m.label === T('ออกจากระบบ'));
    const shopSite = !(store.remote && !store.me()?.shops?.length);
    me$.addEventListener('click', () => menu(me$, [
      { label: T('บัญชีของฉัน'), section: true },
      { icon: 'calendar', label: T('การจองของฉัน'), ...count(upcoming()), run: () => app.go('trips/upcoming') },
      { icon: 'chat', label: T('ข้อความ'), ...count(store.unread()), run: () => app.go('messages') },
      { icon: 'heart', label: T('ร้านที่บันทึก'), ...count(store.saved().length), run: () => app.go('saved') },
      { icon: 'star', label: T('รีวิวของฉัน'), ...count(reviewsToWrite().length), run: () => app.go('reviews') },
      ...(me.menu || []).filter((m) => m !== out),
      ...(shopSite || out ? ['-'] : []),
      ...(shopSite ? [{ icon: 'store', label: T('จัดการร้าน'), run: () => location.assign(linkTo('partner', 'overview')) }] : []),
      ...(out ? [{ ...out, danger: true }] : []),
    ], { align: 'end', className: 'cn-acct' }));
  }

  /* what does not fit goes under "more" (the last links first); if even "search" would go, the name and then the
     words of "list your shop" give way first */
  const as = [...nav.querySelectorAll('a')];
  const fit = () => {
    for (const step of ['', 'cn-tight', 'cn-tight cn-tighter']) {
      root.classList.remove('cn-tight', 'cn-tighter'); if (step) root.classList.add(...step.split(' '));
      as.forEach((a) => { a.hidden = false; }); more.hidden = true;
      if (getComputedStyle(nav).display === 'none') return;
      for (let i = as.length - 1; i > 0 && nav.scrollWidth > nav.clientWidth + 1; i--) { as[i].hidden = true; more.hidden = false; }
      if (!as[1].hidden && nav.scrollWidth <= nav.clientWidth + 1) break;
    }
    more.classList.toggle('is-on', as.some((a) => a.hidden && a.hasAttribute('aria-current')));
  };
  more.addEventListener('click', () => menu(more, as.filter((a) => a.hidden).map((a) => ({ label: a.textContent, run: () => app.go(a.dataset.nav) })), { align: 'start' }));
  new ResizeObserver(fit).observe(bar);
  const mark = (r) => { as.forEach((a) => (a.dataset.nav === r?.page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'))); fit(); };
  app.on('route', mark); mark(app.route());

  /* a phone: the tab bar's last button is "menu": the pages not in the tab bar, then currency, language, theme and
     "list your shop" (the top bar keeps only the logo, search, the bell and the name) */
  const TABS = signedIn ? ['home', 'search', 'trips', 'messages'] : ['home', 'search', 'area', 'signin'];
  const PAGES = [['activities', 'sun', T('กิจกรรม')], ...(signedIn ? [] : [['find', 'calendar', T('หาการจองของฉัน')]]), ...(signedIn ? [['saved', 'heart', T('ร้านที่บันทึก')], ['reviews', 'star', T('รีวิวของฉัน')]] : []),
    ...(THIRD_PARTY_SPONSORS ? [['sponsors', 'sparkle', T('สิทธิพิเศษ')]] : []), ['area', 'pin', T('คู่มือจุดหมาย')], ['help', 'help', T('ช่วยเหลือ')]].filter(([id]) => !TABS.includes(id));
  const press = (sel) => () => document.querySelector(sel)?.click();
  const menuItems = () => [...PAGES.map(([id, icon, label]) => ({ icon, label, run: () => app.go(id) })), '-',
    { icon: 'globe', label: `${T('สกุลเงิน')} · ${CUR}`, run: (anchor) => openPicker('cur', anchor) },
    { icon: 'globe', label: `${T('ภาษา')} · ${LANGS.find(([l]) => l === LANG)[1]}`, run: (anchor) => openPicker('lang', anchor) },
    { icon: 'moon', label: T('สลับธีม'), run: press('.gk-top .gk-top__theme') }, '-',
    { icon: 'store', label: T('ลงทะเบียนร้านเช่า'), run: () => location.assign(linkTo('partner', 'join')) }];

  /* the phone's tab bar is the kit's liquid bar (motion liquidBar/liquidTabs): the bubble over the current tab sinks
     and swells up again at the next one. It replaces the shell's own tab bar (hidden in styles.css). A page that is
     not one of the tabs (help, saved…) lights "menu", where it is listed. */
  const TAB = signedIn
    ? [['home', 'home', T('หน้าแรก')], ['search', 'search', T('ค้นหา')], ['trips', 'calendar', T('การจอง')], ['messages', 'chat', T('ข้อความ')]]
    : [['home', 'home', T('หน้าแรก')], ['search', 'search', T('ค้นหา')], ['area', 'pin', T('จุดหมาย')], ['signin', 'user', T('เข้าสู่ระบบ')]];
  const MENU = TAB.length;
  const wrap = el('div', 'cn-lqwrap', M.liquidBar([...TAB.map(([id, icon, label]) => ({ label, icon: C.icon(icon), href: app.href(id) })), { label: T('เมนู'), icon: C.icon('menu') }], { label: T('แท็บ') }));
  document.body.append(wrap);
  const menuTab = wrap.querySelectorAll('.gk-lq__tab')[MENU];
  menuTab.setAttribute('aria-haspopup', 'menu');
  const IN = { signup: 'signin', 'booking-payment': 'trips' };   // a page that belongs to another's tab: paying for a booking is one of the bookings
  const tabOf = (r) => { const p = (r?.page || '').split('/')[0], k = TAB.findIndex(([id]) => id === (IN[p] || p)); return k < 0 ? MENU : k; };
  let quiet = false;
  const lq = M.liquidTabs(wrap, {
    onChange: (i) => {
      if (quiet) return;
      if (i === MENU) menu(menuTab, menuItems(), { align: 'end', onClose: () => setTimeout(sync, 0) });
      else app.go(TAB[i][0]);
    },
  });
  /* while the bar is hidden (a desktop, or the shop's booking bar on screen) it has no size: move without animating,
     and put the bubble in place again once it shows */
  const sync = () => { const k = tabOf(app.route()); if (lq && lq.index !== k) { quiet = true; lq.select(k, { animate: wrap.offsetWidth > 0 }); quiet = false; } };
  if (lq) {
    quiet = true; lq.select(tabOf(app.route()), { animate: false }); quiet = false;
    app.on('route', () => setTimeout(sync, 0));
    let shown = wrap.offsetWidth > 0;
    new ResizeObserver(() => { const now = wrap.offsetWidth > 0; if (now && !shown) requestAnimationFrame(() => lq.place()); shown = now; }).observe(wrap);
  }
}

/* the bell: what happened to my bookings and replies from shops (core.notifications on the API) */
const BELL_ICON = { booking: 'calendar', message: 'chat', review: 'star', question: 'help', system: 'info', pms: 'refresh' };
const BELL_TONE = { booking: 'accent', message: 'indigo', review: 'amber', question: 'teal' };
/* a booking the bell tells of may have changed since this tab read it: read again first, for a moment at most */
async function openOwn(hash) {
  const ref = store.remote && /^#\/trips\/([\d.]+)/.exec(hash)?.[1];
  if (ref) await Promise.race([store.refreshBooking(ref).catch(() => {}), new Promise((ok) => { setTimeout(ok, 1500); })]);
  if (location.hash === hash) app.refresh({ swap: true }); else location.hash = hash;
}
function openInbox(btn) {
  if (store.remote && !store.me()) { store.onNeedLogin?.(); return; }
  popover(btn, C.raw('<div class="cn-nf"></div>'), {
    align: 'end', label: T('การแจ้งเตือน'),
    onMount: (el, close) => {
      const items = () => store.bell().map((n) => ({ id: n.id, time: n.time, title: n.title, body: n.body, read: n.read, icon: BELL_ICON[n.kind] || 'bell', tone: BELL_TONE[n.kind] || 'plain', link: n.link }));
      C.notifications(el.querySelector('.cn-nf'), {
        plain: true, height: 360, dismissible: false,
        words: { title: T('การแจ้งเตือน'), all: T('ทั้งหมด'), unread: T('ยังไม่อ่าน'), markAll: T('ทำว่าอ่านแล้วทั้งหมด'), today: T('วันนี้'), yesterday: T('เมื่อวาน'), earlier: T('ก่อนหน้านี้'), now: T('เมื่อสักครู่'),
          empty: T('ยังไม่มีการแจ้งเตือน'), emptyBody: T('เมื่อจอง เปลี่ยนวัน หรือร้านตอบข้อความ จะแสดงที่นี่'), emptyUnread: T('อ่านครบแล้ว'), emptyUnreadBody: T('ไม่มีอะไรค้างอ่าน'),
          newer: (n) => T('ใหม่ {n} รายการ', { n }), unreadMark: T('ยังไม่อ่าน'), allRead: T('อ่านทั้งหมดแล้ว'), fresh: (x) => T('การแจ้งเตือนใหม่: {title}', { title: x }), failed: T('ทำไม่สำเร็จ ลองอีกครั้ง') },
        items: items(),
        onOpen: (item) => { store.readBell([item.id]); if (item.link) { close?.(); const to = ownLink(item.link); if (to?.path) location.assign(atPartner(to.path)); else if (to) openOwn(to.hash); }   /* '/partner/…': another of our sites; anything that would leave this site is not followed (QA L18, FIX-24) */ },
        onChange: (unread) => { app.setBell(unread); if (unread === 0 && store.bellUnread() > 0) store.readBell(); },
      });
    },
  });
}


