/* KickRent สำหรับร้านเช่า (/partner/) — the shop's own app: today's hand-overs and returns, every booking, the traveller's
   messages, the bike calendar, prices and units, promotion and the PMS link. Staff of a shop sign in with the same account
   as on the customer site; the API lets them see only their own shop (RLS). Shop emails link here: /partner/#/bookings/<ref>. */
import { linkTo, page, goElsewhere, account, finish, langSwitch } from '../shell.js';
import { createShell } from '@gecko-ui-kit/shell';
import * as C from '@gecko-ui-kit/components';
import { confirm, toast } from '@gecko-ui-kit/overlays';
import { store, MY_SHOP, riderName } from '../../store.js';
import { startAutoSync } from '../../api/pms.js';
import { BRAND, dShort } from '../../ui.js';
import pages from './pages/partner.js';
import setup from './pages/partner-setup.js';
import details from './pages/partner-details.js';
import notify from './pages/partner-notify.js';
import policy from './pages/partner-policy.js';
import rules from './pages/partner-rules.js';
import guides from './pages/partner-guides.js';
import tours from './pages/partner-tours.js';
import join from './pages/partner-join.js';
import team from './pages/partner-team.js';
import invoices from './pages/partner-invoices.js';
import business from './pages/partner-business.js';
import taxInvoices from './pages/partner-tax-invoices.js';
import signIn, { SHOP_SIGN_IN, mustSetUp } from './pages/partner-sign-in.js';
import { askLogin } from '../../login.js';
import { weeklyBookingTransfersPage, weeklyTransfersQuery } from '../weekly-booking-transfers.js';
import { commissionPage } from '../commission-report.js';
import { T, loadDicts } from '../../i18n.js';
import { translate } from '../../i18n/translate.js';
import { api } from '../../remote.js';
import { openShopBell } from './shop-bell.js';
import { suspendedBar, closingBar } from './suspended-bar.js';
import { shopButton, shopNotes } from './shop-switch.js';
import { liveBar } from './live-bar.js';
import { lateBookings, lateWalkIns } from './walk-ins.js';
import { withoutParam } from '../../shop-choice.js';
import { payoutsOpen } from '../../payouts.js';
import '../../reauth.js';   // risky shop work asks "confirm it's you" by the button, then goes on (server/lib/reauth.js)

const canViewInvoices = store.remote && ['owner', 'manager'].includes(store.me()?.shops?.[0]?.role);
/* the commission report: what the shop pays the platform, the owner's and managers' (QA L8); the demo shows it */
const canViewCommission = !store.remote || ['owner', 'manager'].includes(store.me()?.shops?.[0]?.role);
/* tax and payout details (0053) are the owner's alone; the demo without a server shows the page's empty state */
const canViewBusiness = !store.remote || store.me()?.shops?.[0]?.role === 'owner';
/* the tax invoices customers ask for (0082): the buyers' tax IDs are the owner's and managers' to see */
const canViewTax = !store.remote || ['owner', 'manager'].includes(store.me()?.shops?.[0]?.role);
const weeklyTransfers = weeklyBookingTransfersPage({
  loadReport: (q) => api('/partner/weekly-booking-transfers?' + weeklyTransfersQuery(q), {shop: store.me()?.shops?.[0]?.shopId}),
  t: T,
});
const commission = commissionPage({ t: T, fetchReport: (month, offset) => api(`/partner/commission-report?month=${month}&offset=${offset}`, { shop: store.me()?.shops?.[0]?.shopId }) });

const shopSlug = () => (store.remote ? store.me()?.shops?.[0]?.slug : MY_SHOP) || MY_SHOP;
const shopName = () => (store.remote ? store.me()?.shops?.[0]?.nameTh : store.shop(MY_SHOP)?.name) || T('ร้านของคุณ');
/* a shop the team approved but has not opened yet: only its setup page (pages/partner-setup.js) */
const pending = store.remote && store.me()?.shops?.[0]?.status === 'pending';
/* signed out, or an account with no shop: only the page to apply (pages/partner-join.js) */
const joining = store.remote && !store.me()?.shops?.length;
/* the account works for a shop, but was signed in with an emailed code alone: only the page that sets up a passkey or the app
   (pages/partner-sign-in.js). The server gives this session nothing of the shop's (server/lib/shop-sign-in.js) */
const securing = store.remote && mustSetUp();
const waiting = () => store.shopBookingCounts()?.upcoming ?? store.shopBookings().filter((b) => b.status === 'confirmed').length;   // counted by the server while not all are loaded (D23)

/* the language of this site (Thai unless chosen): the flag in the top bar. The first time an owner or a manager switches
   to English, they are asked whether the shop's emails should come in English too (the setting itself is in ข้อมูลร้าน
   and stays the one that counts: shop.shops.language). Asked in English, the language they just chose. */
const ASKED = 'cn-lang-partner-asked';
const askMail = async (lang, anchor) => {
  const s = store.remote && store.me()?.shops?.[0];
  if (lang !== 'en' || !s || !['owner', 'manager'].includes(s.role)) return true;
  try { if (localStorage.getItem(ASKED)) return true; localStorage.setItem(ASKED, '1'); } catch { return true; }
  const now = await api('/partner/details', { shop: s.shopId }).then((r) => r.shop.language).catch(() => null);
  if (!now || now === 'en') return true;
  await loadDicts('en');   // a Thai page has not loaded the English words yet
  const en = (th) => translate('en', th);
  if (await confirm({ title: en('ส่งอีเมลถึงร้านเป็นภาษาอังกฤษด้วยไหม?'), body: en('อีเมลแจ้งการจองใหม่ การเปลี่ยนวัน การยกเลิก และจองซ้อน จะส่งถึงร้านเป็นภาษาอังกฤษ เปลี่ยนกลับได้ที่ ข้อมูลร้าน › ภาษาของอีเมลถึงร้าน'),
    ok: en('ส่งเป็นภาษาอังกฤษ'), cancel: en('ยังเป็นภาษาไทย'), anchor })) {
    await api('/partner/language', { method: 'PUT', body: { language: 'en' }, shop: s.shopId }).catch(() => toast(en('บันทึกภาษาของอีเมลไม่สำเร็จ เปลี่ยนได้ที่ การแจ้งเตือน'), { warn: true }));
  }
  return true;
};
const langButton = langSwitch({ before: askMail });

/* /partner/#/join for an account that has a shop: links to it are in emails, the footer and the customer site, and it says
   the account has a shop already. The kit's router opens a plain page only if a menu lists it; a pattern key needs no
   menu entry, and 'join/*' is 'join' with or without anything after it */
const JOIN_PAGE = { 'join/*': page(join) };
/* how this account signs in here, for someone the menu above does not list it for */
const SIGN_IN_PAGE = SHOP_SIGN_IN ? { 'sign-in/*': page(signIn) } : {};

const app = createShell({
  mount: '#app',
  storageKey: 'choungang',
  home: securing ? 'sign-in' : joining ? 'join' : 'overview',
  brand: { name: BRAND, sub: T('สำหรับร้านเช่า'), icon: 'store', href: securing ? '#/sign-in' : joining ? '#/join' : '#/overview' },
  nav: securing ? [{ label: T('เว็บสำหรับร้าน'), items: [{ id: 'sign-in', label: T('เลือกวิธีเข้าเว็บร้าน'), icon: 'lock' }] }] : joining ? [{ label: T('ร้านเช่ารถ'), items: [{ id: 'join', label: T('ลงทะเบียนร้านเช่า'), icon: 'store', blurb: T('สมัครเป็นพาร์ตเนอร์ ไม่มีค่าแรกเข้า') }] }] : pending ? [{ label: shopName(), items: [{ id: 'overview', label: T('ตั้งค่าร้าน'), icon: 'store', blurb: T('ข้อมูลร้าน รถและราคา แล้วส่งให้ทีมตรวจ') }] }] : [
    { label: shopName(), items: [
      { id: 'overview', label: T('ภาพรวม'), icon: 'home', blurb: T('รับรถ คืนรถวันนี้ รายได้ และยอดที่จะได้รับ'), count: () => store.overbookings().length },
      { id: 'bookings', label: T('การจอง·nav'), icon: 'book', blurb: T('การจองทั้งหมด ค้นหา ส่งมอบรถ'), count: waiting },
      { id: 'inbox', label: T('ข้อความ'), icon: 'chat', blurb: T('ตอบลูกค้า'), count: () => store.partnerUnread() },
      { id: 'reviews', label: T('รีวิว'), icon: 'star', blurb: T('อ่านและตอบรีวิวจากลูกค้า'), count: () => store.reviewsUnanswered() },
      { id: 'questions', label: T('คำถาม'), icon: 'help', blurb: T('ตอบคำถามที่ลูกค้าถามในหน้าร้าน'), count: () => store.questionsOpen() },
      { id: 'tours', label: T('ทริปและกิจกรรม'), icon: 'sparkle', blurb: T('ขายทริปดำน้ำ เที่ยวเกาะ ตกปลา ลูกค้าแต่ละรอบ และปิดรอบเมื่อคลื่นลมแรง'), subs: [['day', T('ลูกค้าแต่ละรอบ')], ['list', T('ทริปของร้าน')], ['packages', T('แพ็กเกจรถ + ทริป')]] },
      { id: 'guides', label: T('คู่มือจุดหมาย'), icon: 'pin', blurb: T('เขียนเคล็ดลับเกี่ยวกับจุดหมายของร้าน ขึ้นในคู่มือหลังทีมงานตรวจ') },
      { id: 'calendar', label: T('ปฏิทินรถ'), icon: 'calendar', blurb: T('รถทุกคันกับการจองของแต่ละวัน'), count: () => lateWalkIns().length + lateBookings().length },
      { id: 'fleet', label: T('รุ่นรถและราคา'), icon: 'moto', blurb: T('ราคาต่อวัน จำนวนรถ ปิดการขาย') },
      { id: 'details', label: T('ข้อมูลร้าน'), icon: 'image', blurb: T('รูปร้าน เบอร์โทร บริการ เวลาเปิดปิด วันหยุด ส่วนเสริม') },
      ...(canViewBusiness ? [{ id: 'business', label: T('ธุรกิจและภาษี'), icon: 'wallet', blurb: T('ผู้ประกอบการ เลขผู้เสียภาษี และ VAT ทีมงานตรวจก่อนใช้') }] : []),
      { id: 'rules', label: T('กฎและแพ็กเกจของร้าน'), icon: 'list', blurb: T('แพ็กเกจ น้ำมัน ระยะทาง อายุ ค่าคืนช้า วิธีรับเงิน ภาษา') },
      { id: 'policy', label: T('เงื่อนไขการยกเลิก'), icon: 'file', blurb: T('ลูกค้ายกเลิกฟรีได้ถึงเมื่อไร') },
      ...(canViewTax ? [{ id: 'tax-invoices', label: T('ใบกำกับภาษี'), icon: 'file', blurb: T('คำขอจากลูกค้า และเอกสารที่ร้านออกแล้ว'), count: () => store.taxTodo() }] : []),
      { id: 'team', label: T('พนักงาน'), icon: 'people', blurb: T('เชิญพนักงาน บทบาท และสิทธิ์ของแต่ละคน') },
      { id: 'notify', label: T('การแจ้งเตือน'), icon: 'bell', blurb: T('เลือกเรื่องที่จะได้อีเมลหรือขึ้นที่กระดิ่ง และภาษาของอีเมล') },
      ...(canViewInvoices ? [{ id: 'invoices', label: T('ใบแจ้งหนี้'), icon: 'file' }] : []),
      ...(canViewInvoices && payoutsOpen() ? [{ id: 'weekly-transfers', label: T('รายงานรอบจ่ายรายสัปดาห์'), icon: 'calendar' }] : []),
      ...(canViewCommission ? [{ id: 'commission', label: T('รายงานค่าคอมมิชชัน'), icon: 'file' }] : []),
      { id: 'promote', label: T('โปรโมตร้าน'), icon: 'sparkle', blurb: T('ป้ายร้านแนะนำและโฆษณา') },
      ...(SHOP_SIGN_IN ? [{ id: 'sign-in', label: T('การเข้าสู่ระบบ'), icon: 'lock', blurb: T('passkey, Google Authenticator และรหัสสำรองของบัญชีนี้') }] : []),
      ...(store.pmsOpen() ? [{ id: 'pms', label: T('เชื่อมต่อ PMS'), icon: 'refresh', blurb: T('ระบบหลังร้านของร้าน') }] : []),
    ] },
  ],
  /* no 'join' here once the account has a shop: every menu the kit draws (the sidebar, "เพิ่มเติม" on a phone, ⌘K) shows
     what is in nav and end, and has no way to hide an entry. The page itself still opens: JOIN_PAGE above */
  end: securing || joining || pending ? [] : [{ id: 'customer-site', label: T('เว็บสำหรับลูกค้า'), icon: 'eye', blurb: T('ดูร้านของคุณแบบที่ลูกค้าเห็น') }],
  user: account({ role: (me) => (!me ? T('พาร์ตเนอร์') : securing ? T('ยังไม่ได้ตั้งวิธีเข้าเว็บร้าน') : me.shops?.[0] ? `${me.shops[0].nameTh} · ${me.shops[0].role === 'owner' ? T('เจ้าของ') : me.shops[0].role === 'manager' ? T('ผู้จัดการ') : T('พนักงาน')}` : T('ยังไม่ได้เป็นพนักงานร้าน')) }),
  crumbsRoot: T('{brand} สำหรับร้าน', { brand: BRAND }),
  titleSuffix: ` · ${T('{brand} สำหรับร้าน', { brand: BRAND })}`,
  tabbar: securing || joining || pending ? [] : ['overview', 'bookings', 'inbox', 'calendar'],
  top: { ...(securing || joining ? {} : { search: { placeholder: T('ค้นหาการจอง ชื่อลูกค้า เบอร์โทร…') } }), html: `${shopButton()}${langButton}`,
    ...(!securing && !joining && !pending && { bell: { count: store.shopBellUnread(), onClick: (btn) => openShopBell(btn, app) } }) },   // the shop's bell (shop-bell.js)
  /* the palette finds the shop's bookings by name, booking number or phone */
  search: (q) => {
    const s = q.trim().toLowerCase(), digits = s.replace(/\D/g, '');
    if (!s) return [];
    const hits = store.shopBookings().filter((b) => `${b.guest?.first} ${b.guest?.last} ${riderName(b)} ${b.id}`.toLowerCase().includes(s)
      || (digits.length >= 3 && `${b.guest?.phone ?? ''}`.replace(/\D/g, '').includes(digits))).slice(0, 8);
    return hits.length ? [{ label: T('การจอง·nav'), items: hits.map((b) => ({ title: riderName(b) || b.id,
      sub: `${b.id} · ${dShort(b.from)} – ${dShort(b.to)}`, icon: 'calendar', run: () => app.go(`bookings/${b.id}`) })) }] : [];
  },
  pages: securing ? {
    'sign-in': page(signIn),
    404: page(signIn),
  } : joining ? {
    join: page(join),
    ...SIGN_IN_PAGE,
    404: page(join),
  } : pending ? {
    overview: page(setup),
    ...JOIN_PAGE,
    ...SIGN_IN_PAGE,
    404: page(setup),
  } : {
    overview: page(pages.overview),
    bookings: page(pages.bookings),
    'bookings/:id': page(pages.booking),
    inbox: page(pages.inbox),
    reviews: page(pages.reviews),
    questions: page(pages.questions),
    guides: page(guides),
    tours: page(tours, 'day'),
    'tours/day': page(tours, 'day'),
    'tours/list': page(tours, 'list'),
    'tours/packages': page(tours, 'packages'),
    calendar: page(pages.calendar),
    'calendar/:id': page(pages.calendar),   // one rental at the counter opened over it: the bell's link (walk-ins.js)
    fleet: page(pages.fleet),
    details: page(details),
    ...(canViewBusiness ? { business: page(business) } : {}),
    policy: page(policy),
    ...(canViewTax ? { 'tax-invoices': page(taxInvoices) } : {}),
    rules: page(rules),
    team: page(team),
    notify: page(notify),
    ...(canViewInvoices ? { invoices: page(invoices) } : {}),
    ...(canViewInvoices && payoutsOpen() ? { 'weekly-transfers': page(weeklyTransfers) } : {}),
    ...(canViewCommission ? { commission: page(commission) } : {}),
    promote: page(pages.promote),
    ...(store.pmsOpen() ? { pms: page(pages.pms) } : {}),
    ...(SHOP_SIGN_IN ? { 'sign-in': page(signIn) } : {}),
    ...JOIN_PAGE,
    'customer-site': goElsewhere(() => linkTo('customer', `search/${shopSlug()}`)),
    404: { head: () => ({ title: T('ไม่พบหน้านี้') }), body: () => C.empty('search', T('ไม่พบหน้าที่คุณเปิด'), T('ลิงก์อาจเก่าหรือพิมพ์ผิด'), `<a class="gk-btn gk-btn--primary" href="#/overview">${T('กลับภาพรวมร้าน')}</a>`) },
  },
});

finish(app, { self: 'partner', sync: ['partner', 'bookings', 'shopBell'] });
/* back from Google or LINE with the second step to do (server/lib/shop-sign-in.js shopSocialSecondStep): the window opens there */
const step = new URLSearchParams(location.search).get('signin');
if (step) { history.replaceState(null, '', location.pathname + withoutParam(location.search, 'signin') + location.hash); if (!store.me()) askLogin({ step }); }
/* the team suspended this shop: a red bar on every page, with the reason one tap away (suspended-bar.js) */
if (store.remote && store.me()?.shops?.[0]?.status === 'suspended') suspendedBar(store.me().shops[0]);
/* the team is closing this shop for good, or has closed it (0059): an orange bar, the same way */
if (store.remote && ['closing', 'closed'].includes(store.me()?.shops?.[0]?.status)) closingBar(store.me().shops[0]);
if (store.remote && !securing && !joining) {
  shopNotes();   // a link about another of their shops, or a shop they left (shop-switch.js)
  liveBar(app);   // the shop's data cannot be loaded (live-bar.js)
  /* taken out of this shop's team while its page was open: whichever shop is still theirs opens */
  let leaving = false;
  store.onNotMember = async () => {
    if (leaving) return;
    leaving = true;
    const now = await api('/me').catch(() => null), here = store.me()?.shops?.[0]?.shopId;
    if (now?.user && !now.shops.some((s) => s.shopId === here)) location.reload(); else leaving = false;
  };
}
if (!securing && !joining && !pending) store.on(() => app.setBell(store.shopBellUnread()));
if (!store.remote) startAutoSync();   // the sample PMS in this browser: on the API the server pulls each shop's PMS itself. Keeps pulling the shop's PMS events while the app is open (when one is connected)
