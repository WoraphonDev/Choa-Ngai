/* What the three web apps share: the kit's styles and Thai words, the page wrapper, the account menu,
   and what every page gets once the shell is up (footer, Thai titles, dropdowns, sign-in prompts, sync).
   ลูกค้า  /          src/apps/customer   search, book, trips, messages
   ร้าน     /partner/  src/apps/partner    (on its own address: /) the shop's bookings, hand-over, calendar, prices
   หลังบ้าน /admin/    src/apps/admin      the platform's own staff (not built yet; money: docs/FINANCE-PLAN.md) */
import '../wheel.js';   // scrolling over a number box never changes it
import '../fonts.css';   // the typefaces, from this site (FIX-34)
import '@gecko-ui-kit/tokens/style.css';
import '@gecko-ui-kit/tokens/page.css';
import '@gecko-ui-kit/motion/motion.css';
import '@gecko-ui-kit/components/style.css';
import '@gecko-ui-kit/overlays/style.css';
import '@gecko-ui-kit/shell/style.css';
import '../styles.css';

import { setLocale } from '@gecko-ui-kit/motion';
import th from '@gecko-ui-kit/components/locales/th.js';
import thOverlays from '@gecko-ui-kit/overlays/locales/th.js';
import thShell from '@gecko-ui-kit/shell/locales/th.js';
import { dropdowns, popover, toast } from '@gecko-ui-kit/overlays';
import * as C from '@gecko-ui-kit/components';
import { flag } from '../flags.js';
import { store } from '../store.js';
import { askLogin, addPasskey } from '../login.js';
import { signOutOf } from '../sign-out.js';
import { BRAND } from '../ui.js';
import { config } from '../remote.js';
import { PARTNER } from '../app-id.js';
import { T, LANG, LANGS, setLang } from '../i18n.js';
import { drawNote } from '../note.js';

/* the kit's own words, dates and numbers: Thai, or its English defaults with British dates */
if (LANG === 'th') setLocale('th', th, thOverlays, thShell); else setLocale('en-GB');

/* all three apps: a plain string given to a pop-up, drawer, toast or popover (title, sub, body, foot…) shows as text,
   never as markup, so a shop's or a customer's words can never run as code there. Markup goes in only as C.raw() or
   C.html`` (which escapes every value). node scripts/check-overlay-html.mjs finds a value that would show as tags */
C.strictHtml(true);

/** Where each app lives. A link from one app to another is a full page load, never a hash route. VITE_SITE_URL (set
    when building for the back office's own address, ADMIN_URL): the customer site is on the main address. The shop site
    has its own (PARTNER_URL, told by GET /api/config), or is /partner/ there */
const SITE = ((PARTNER && config.siteUrl) || import.meta.env?.VITE_SITE_URL || '').replace(/\/$/, '');
export const APP = { customer: `${SITE}/`, partner: config.partnerUrl ? `${config.partnerUrl}/` : `${SITE}/partner/`, admin: '/admin/' };
/** a link kept as '/partner/#/…' (the bells, core.notifications) → the shop site's address */
export const atPartner = (path) => path.replace(/^\/partner\//, () => APP.partner);
export const linkTo = (app, route = '') => `${APP[app]}${route ? `#/${route.replace(/^#?\/?/, '')}` : ''}`;

/* every page's mount may return a cleanup; it runs before the next page (or a refresh) is drawn */
let leave = null;
export const page = (def, sub) => ({
  head: (s, app, r) => def.head?.(sub ?? s, app, r),
  headMount: def.headMount && ((el, s, app, r) => def.headMount(el, sub ?? s, app, r)),
  counts: def.counts,
  meta: def.meta,
  load: def.load,   // the page's data first (route.data), e.g. the guide below a destination (area-sub.js)
  body: (s, app, r) => def.body(sub ?? s, app, r),
  mount: (el, s, app, r) => { leave?.(); leave = null; const off = def.mount?.(el, sub ?? s, app, r); leave = typeof off === 'function' ? off : null; drawNote(el, r?.path ?? ''); },
});

/** A route that only sends the browser to another app (the nav cannot hold an outside link). */
export const goElsewhere = (to) => ({
  head: () => ({ title: T('กำลังเปิด…') }),
  body: () => T('<p class="cn-busy"><span>กำลังเปิด…</span></p>'),
  mount: () => { location.assign(typeof to === 'function' ? to() : to); },
});

export const signOut = () => signOutOf(store, { say: () => toast(T('ยังออกจากระบบไม่สำเร็จ คุณยังเข้าสู่ระบบอยู่ ลองอีกครั้ง'), { warn: true }), go: () => { location.hash = ''; location.reload(); } });
/** The signed-in person's corner: name, role, and the account menu (with what this app adds). */
export function account({ role, extra = [] }) {
  if (!store.remote) return { name: T('ผู้ใช้ทดลอง'), role: role(null), tone: 'teal', menu: [...extra, { icon: 'refresh', label: T('รีเซ็ตข้อมูลตัวอย่าง'), run: () => { store.reset(); location.reload(); } }] };
  const me = store.me();
  if (!me) return { name: T('ผู้เยี่ยมชม'), role: T('เข้าสู่ระบบหรือสมัครสมาชิก'), tone: 'slate', menu: [{ icon: 'check', label: T('เข้าสู่ระบบ'), run: () => askLogin() }] };   // the account's own pages need a sign-in first
  return { name: me.user.displayName, role: role(me), tone: 'teal',
    menu: [...extra, PARTNER && config.partnerUrl ? { icon: 'key', label: T('การเข้าสู่ระบบ'), run: () => { location.hash = '#/sign-in'; } }   // the shop site's own ways in (partner-sign-in.js)
      : { icon: 'key', label: T('เพิ่ม passkey ให้บัญชีนี้'), run: () => addPasskey() },
      { icon: 'close', label: T('ออกจากระบบ'), run: signOut }] };
}

/** The language button for the top bar (the flag) and its list, the same look as the customer site's (there it sits next
    to the currency, src/apps/customer/main.js). Returns the button's HTML for createShell's top.html.
    save(lang): tell the server too; before(lang): may ask something first, false keeps the language as it is. */
export function langSwitch({ save, before } = {}) {
  let pop = null;
  document.addEventListener('click', async (e) => {
    const open = e.target.closest('[data-pick="lang"]');
    if (open) {
      pop = popover(open, () => C.raw(`<div class="cn-pickpop"><h3>${T('เลือกภาษา')}</h3><div class="cn-pick" role="listbox" aria-label="${T('ภาษา')}">${LANGS.map(([id, name]) =>
        `<button type="button" role="option" class="cn-pick__item${id === LANG ? ' is-on' : ''}" aria-selected="${id === LANG}" data-setlang="${id}" lang="${id}">${flag(id)}<span>${name}</span>${id === LANG ? C.icon('check') : ''}</button>`).join('')}</div></div>`),
      { align: 'end', label: T('เลือกภาษา'), className: 'cn-pickwrap', onMount: (el) => el.querySelector('.is-on')?.focus() });
      return;
    }
    const l = e.target.closest('[data-setlang]');
    if (!l || l.dataset.setlang === LANG) return;
    const lang = l.dataset.setlang;
    if (before) {   // the question opens by the language button, with the list closed under it
      pop?.close(); pop = null;
      if ((await before(lang, document.querySelector('[data-pick="lang"]') || l)) === false) return;
    }
    setLang(lang, { save });
  });
  return `<button type="button" class="gk-btn gk-btn--sm gk-btn--ghost cn-pickbtn cn-langbtn" data-pick="lang" aria-haspopup="dialog" aria-label="${T('ภาษา')}: ${LANGS.find(([l]) => l === LANG)[1]}" data-tip="${T('เลือกภาษา')}">${flag(LANG)}</button>`;
}

/* "this is a demo, the shops are made up": while developing only; the built site (deploy/README.md) has real shops */
const DEMO_NOTE = !import.meta.env?.PROD;

/** The last line of every page's foot: the year and name, the legal pages, the photo licences and that this is a demo.
    picks: the language and currency buttons (the customer site's). */
export function footLegal(self, picks = '') {
  const to = (route) => (self === 'customer' ? `#/${route}` : linkTo('customer', route));
  return `<div class="cn-foot__legal">
    <div class="cn-foot__line"><span>© ${new Date().getFullYear()} ${BRAND}</span><a href="${to('legal/terms')}">${T('ข้อกำหนดการใช้งาน')}</a><a href="${to('legal/privacy')}">${T('นโยบายความเป็นส่วนตัว')}</a><a href="${to('help/credits')}">${T('เครดิตรูปภาพ')}</a></div>
    ${picks ? `<div class="cn-foot__picks">${picks}</div>` : ''}
    <p class="cn-foot__note">${DEMO_NOTE ? `${T('เดโม ร้านทั้งหมดเป็นชื่อสมมติ')} · ${store.remote ? T('ข้อมูลจากระบบ (API)') : T('ข้อมูลตัวอย่างในเบราว์เซอร์นี้')} · ` : ''}${T('รูปถ่ายจาก Wikimedia Commons ใช้ตามสัญญาอนุญาต Creative Commons')}</p>
  </div>`;
}

/* Native focus scrolling considers the viewport, including the parts covered by fixed controls. */
function revealFocusedControl(event) {
  const target = event.target;
  if (!target.closest?.('.gk-view, .cn-foot') || target.tabIndex < 0 || !target.matches(':focus-visible') || target.closest('.cn-mv')) return;

  const reveal = () => {
    if (target !== document.activeElement) return false;
    const rect = target.getBoundingClientRect();
    const viewport = document.documentElement.clientHeight;
    if (!rect.height || rect.bottom <= 0 || rect.top >= viewport) return false;
    let top = 0, bottom = viewport;
    const bars = document.querySelectorAll('.gk-top, .cn-subnav, .cn-lqwrap, .gk-tabbar, .gk-bkbar:not([hidden]), .cn-reserve');
    for (const bar of bars) {
      if (bar.contains(target)) continue;
      const bounds = bar.getBoundingClientRect();
      if (!bounds.height || bounds.left >= rect.right || bounds.right <= rect.left) continue;
      if (bar.matches('.gk-top, .cn-subnav')) {
        if (bounds.top <= top + 4) top = Math.max(top, bounds.bottom + 8);
      } else if (bar.matches('.cn-reserve')) {
        const offset = getComputedStyle(bar).bottom;
        if (offset !== 'auto' && Math.abs(bounds.bottom - (viewport - parseFloat(offset))) < 2) bottom = Math.min(bottom, bounds.top - 8);
      } else if (bounds.top > 0 && bounds.bottom <= viewport + 1) {
        const bubble = bar.querySelector('.gk-lq__bub');
        bottom = Math.min(bottom, (bubble?.getBoundingClientRect().top ?? bounds.top) - 8);
      }
    }
    if (bottom <= top) return false;
    // A large widget such as a carousel can be taller than the gap on a short screen.
    const delta = rect.height > bottom - top
      ? (rect.top + rect.bottom - top - bottom) / 2
      : rect.top < top ? rect.top - top : rect.bottom > bottom ? rect.bottom - bottom : 0;
    if (Math.abs(delta) < 1) return false;
    window.scrollBy({ top: delta, behavior: 'instant' });
    return true;
  };
  requestAnimationFrame(() => {
    // Scrolling the shop can swap its inline summary and fixed booking bar.
    if (reveal()) requestAnimationFrame(reveal);
  });
}

/** Everything after createShell(): sync: the store parts to pull again when moving between pages (on the API).
    footer(el, app): draws this app's own footer into el (the customer site's); without it, the legal line alone. */
export function finish(app, { self, sync = [], footer } = {}) {
  /* phone: the section tabs scroll sideways, so the current one is brought into view
     (the shell itself closes dialogs, sheets and pop-overs on a page change, and Esc closes the one on top) */
  const showTab = () => { const t = document.querySelector('.gk-tabs'), on = t?.querySelector('[aria-current="page"]'); if (on && t.scrollWidth > t.clientWidth) t.scrollLeft = on.offsetLeft - (t.clientWidth - on.offsetWidth) / 2; };
  app.on('route', () => setTimeout(showTab, 80));
  setTimeout(showTab, 300);

  /* phone: the sidebar waits off-screen until the menu button opens it. The kit only slides it away, so Tab still went
     through its ~20 links before reaching the page: while it is shut it is inert (no focus, no screen reader) */
  const phone = matchMedia('(max-width: 760px)'), html = document.documentElement;
  /* and while it is open, focus goes into it and stays there: the page behind is inert, closing it brings focus back
     to the menu button (QA M18) */
  let wasOpen = false, went = false;   // went: a link in the menu was used, so the new page keeps the focus
  document.addEventListener('click', (e) => { if (e.target.closest?.('.gk-side a[href]')) went = true; }, true);
  const shutSide = () => {
    const side = document.querySelector('.gk-side'); if (!side) return;
    const open = phone.matches && html.classList.contains('gk-is-sideopen');
    /* the account button: a name a screen reader can say, also when the sidebar is a rail of icons (QA L45) */
    const meBtn = side.querySelector('.gk-side__me');
    if (meBtn && !meBtn.hasAttribute('aria-label')) {
      const who = meBtn.querySelector('.gk-cell__title, .gk-cell__text b, .gk-cell__text')?.textContent?.trim();
      meBtn.setAttribute('aria-label', who ? T('เมนูบัญชี: {name}', { name: who }) : T('เมนูบัญชี'));
      meBtn.setAttribute('aria-haspopup', 'menu');
    }
    side.inert = phone.matches && !open;
    document.querySelectorAll('.gk-view, .cn-foot, .gk-tabbar').forEach((el) => { el.inert = open; });
    /* after the kit's own opening (it keeps focus on the menu button for a moment), unless focus is in the menu already */
    if (open && !wasOpen) setTimeout(() => {
      if (!html.classList.contains('gk-is-sideopen') || side.contains(document.activeElement)) return;
      (side.querySelector('[aria-current="page"]') || side.querySelector('a[href], button:not([disabled])'))?.focus({ preventScroll: true });
    }, 180);
    if (!open && wasOpen && !went && (!document.activeElement || document.activeElement === document.body || side.contains(document.activeElement))) document.querySelector('.gk-top__menu')?.focus({ preventScroll: true });
    if (!open) went = false;
    wasOpen = open;
  };
  new MutationObserver(shutSide).observe(html, { attributes: true, attributeFilter: ['class'] });
  phone.addEventListener('change', shutSide);
  app.on('route', shutSide);
  shutSide();
  /* a menu the kit opens is a dialog with no name: it takes its opener's (the account button's "เมนูบัญชี: …") so a
     screen reader says what opened (QA L45) */
  let opener = null;
  document.addEventListener('click', (e) => { opener = e.target.closest?.('button, a, [role="button"]') || null; }, true);
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) {
      const pop = n.nodeType === 1 && n.classList.contains('gk-pop--menu') ? n : null;   // the popover itself is what is added
      if (pop && !pop.getAttribute('aria-label')?.trim()) pop.setAttribute('aria-label', opener?.getAttribute('aria-label') || opener?.textContent?.trim() || T('เมนู'));
    }
  }).observe(document.body, { childList: true, subtree: true });

  /* rows that scroll sideways with their scrollbar hidden (tabs, sort and filter chips): the edge with more beyond it
     fades out, so a tab cut at "ยก…" reads as "there is more this way" (styles.css .cn-more-s / .cn-more-e) */
  const ROWS = '.cn-blist__views, .cn-sort, .cn-subnav ul, .cn-quick, .cn-prevbar > .gk-seg, .cn-rl__ctl .gk-seg, .cn-tours__chips, .gk-tabs';
  const edge = (el) => { const max = el.scrollWidth - el.clientWidth; el.classList.toggle('cn-more-s', max > 1 && el.scrollLeft > 1); el.classList.toggle('cn-more-e', max > 1 && el.scrollLeft < max - 1); };
  let edgesSoon = 0;
  const edges = () => { cancelAnimationFrame(edgesSoon); edgesSoon = requestAnimationFrame(() => document.querySelectorAll(ROWS).forEach(edge)); };
  document.addEventListener('scroll', (e) => { if (e.target.matches?.(ROWS)) edge(e.target); }, { capture: true, passive: true });
  addEventListener('resize', edges);
  new MutationObserver(edges).observe(document.body, { childList: true, subtree: true });
  edges();

  /* the bell's number stops at 99+ (docs/SYSTEM-CHECK.md ข้อ 5): the kit writes it as it is, so a long list filled the badge */
  const capBell = () => { const n = document.querySelector('.gk-top__bell .gk-bell__n'); if (n && /^\d+$/.test(n.textContent) && +n.textContent > 99) n.textContent = '99+'; };
  const setBell = app.setBell;
  app.setBell = (n) => { setBell(n); capBell(); };
  capBell();
  app.on('route', capBell);

  /* every <select> is the kit's dropdown, never the browser's own list: wherever and whenever one is drawn */
  const dress = (n) => { if (n.nodeType === 1 && (n.matches('select') || n.querySelector('select'))) dropdowns(n); };
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(dress))).observe(document.body, { childList: true, subtree: true });
  dropdowns(document);

  /* on the API: a page that needs a signed-in user asks for one; what others did is picked up when moving between pages */
  store.on(() => app.refreshCounts());
  store.onNeedLogin = () => askLogin();
  document.addEventListener('click', (e) => { if (e.target.closest('[data-login]')) { e.preventDefault(); askLogin(); } });
  document.addEventListener('focusin', revealFocusedControl);
  let synced = Date.now();
  if (sync.length) app.on('route', () => { if (store.remote && store.me() && Date.now() - synced > 15000) { synced = Date.now(); store.sync(...sync); } });

  /* the foot of every page: the customer site draws its own (src/apps/customer/footer.js), the shop's site and the back
     office the legal line alone. Both keep where the photos come from (their licences ask for it). */
  const main = document.querySelector('.gk-t-main');
  if (main && !main.querySelector('.cn-foot')) {
    const foot = document.createElement('footer'); foot.className = `cn-foot${footer ? '' : ' cn-foot--short'}`;
    main.append(foot);
    if (footer) footer(foot, app); else foot.innerHTML = `<div class="cn-foot__in">${footLegal(self)}</div>`;
  }

  window.app = app;
}

/* ---------- a short screen (FIX-19) ----------
   A laptop zoomed to 200% is 640 × 400 CSS pixels: the top bar and the bottom menu together covered a third of it, from
   the moment a page opened. On a screen 500px high or less the bottom menu is icons only (styles.css), and both bars
   slide away while the page is scrolled down and come back as soon as it is scrolled up a little, at the top of a page,
   or when the keyboard reaches one of them. Taller screens (a phone held upright, a normal laptop) are untouched. */
if (typeof document !== 'undefined') {
  const short = matchMedia('(max-height: 500px)'), root = document.documentElement;
  const BARS = '.gk-top, .gk-tabbar, .cn-lqwrap';
  let lastY = 0, turnedAt = 0, dir = 0;
  const away = (on) => root.classList.toggle('cn-bars-away', on && short.matches);
  addEventListener('scroll', () => {
    if (!short.matches) return;
    const y = Math.max(0, scrollY), d = Math.sign(y - lastY);
    if (d && d !== dir) { dir = d; turnedAt = lastY; }   // where the scrolling turned round
    lastY = y;
    if (y < 60) away(false);
    else if (dir > 0 && y - turnedAt > 24) away(true);    // a real scroll down, not a nudge
    else if (dir < 0 && turnedAt - y > 12) away(false);
  }, { passive: true });
  short.addEventListener('change', () => away(false));
  document.addEventListener('focusin', (e) => { if (e.target.closest?.(BARS)) away(false); });   // Tab into a hidden bar shows it
  /* icons only: each tab keeps its name for a screen reader (the label is hidden from sight, not removed) and gets it as
     a tooltip for the mouse */
  const tips = () => { if (short.matches) document.querySelectorAll('.gk-tabbar a, .gk-tabbar button, .gk-lq__tab').forEach((a) => { const t = a.textContent.trim(); if (t && a.title !== t) a.title = t; }); };
  new MutationObserver(tips).observe(document.body || root, { childList: true, subtree: true });
  short.addEventListener('change', tips);
}

