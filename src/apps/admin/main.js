/* KickRent หลังบ้าน (/admin/) — the platform's own team: shops that applied, every shop and booking, reviews and questions,
   the change history. Its API is a server of its own (server/admin/, npm run admin) on its own database role, with no
   access to payments (docs/FINANCE-PLAN.md). Only people on the team list (core.platform_staff) get in, and only after
   signing in with a passkey (a test machine with DEV_LOGIN lets the sample accounts in too). Payouts are not here yet. */
import { linkTo, page, goElsewhere, account, finish } from '../shell.js';
import { createShell } from '@gecko-ui-kit/shell';
import * as C from '@gecko-ui-kit/components';
import { store } from '../../store.js';
import { mountSignIn } from '../../login.js';
import { mountSetup } from './setup.js';
import { BRAND } from '../../ui.js';
import { adm, who } from './lib.js';
import overview from './pages/overview.js';
import goLivePage, { goLive, countGoLive } from './pages/go-live.js';
import { commissionPage } from '../commission-report.js';
import applications from './pages/applications.js';
import shops from './pages/shops.js';
import shopPage from './pages/shop.js';
import changes from './pages/changes.js';
import shopText from './pages/shop-text.js';
import shopSignals from './pages/shop-signals.js';
import badges from './pages/badges.js';
import { bookingsPage, bookingPage } from './pages/bookings.js';
import customers from './pages/customers.js';
import cases from './pages/cases.js';
import { reviewsPage, questionsPage } from './pages/moderation.js';
import guides from './pages/guides.js';
import tours from './pages/tours.js';
import audit from './pages/audit.js';
import reports from './pages/reports.js';
import settings from './pages/settings.js';
import catalog from './pages/catalog.js';
import { faqsPage, areaGuidesPage } from './pages/content.js';
import { sponsorsPage, shopAdsPage } from './pages/ads.js';
import staff from './pages/staff.js';
import chargeDrafts from './pages/charge-drafts.js';
import outstandingInvoices from './pages/outstanding-invoices.js';
import bookingMoney from './pages/booking-money.js';
import refunds from './pages/refunds.js';
import { countUnsaid, unsaid } from './hand-transfers.js';
import approvals from './pages/approvals.js';
import moneyBooks from './pages/money-books.js';
import { payoutsOpen } from '../../payouts.js';
import { weeklyBookingTransfersPage, weeklyTransfersQuery } from '../weekly-booking-transfers.js';
import '../../reauth.js';   // approving, opening or closing a shop, money and the team ask for a fresh passkey first (server/admin/app.js adminRisky)

/* who may come in: the back office's own server answers /me, or says why not */
let gate = null, gateHours = 12, gateMethod = null;
if (!store.remote) gate = 'offline';
else {
  try { Object.assign(who, await adm('/me')); } catch (e) { gate = e.code || 'error'; gateHours = e.body?.hours || 12; gateMethod = e.body?.method; }
}

const GATES = {
  offline: ['lock', 'หลังบ้านใช้ได้เมื่อต่อเซิร์ฟเวอร์', 'เครื่องนี้เปิดแบบข้อมูลตัวอย่าง ไม่มีหลังบ้าน ให้รัน npm run api และ npm run admin แล้วเปิดใหม่'],
  not_staff: ['lock', `บัญชีนี้ไม่ได้อยู่ในทีมงาน ${BRAND}`, 'หลังบ้านเปิดให้เฉพาะทีมงานที่อยู่ในรายชื่อ ถ้าคุณเป็นทีมงาน ให้ผู้ดูแลเพิ่มบัญชีนี้ก่อน'],
  strong_sign_in_required: ['key', 'รหัสทางอีเมลอย่างเดียวเข้าหลังบ้านไม่ได้', 'ออกจากระบบ แล้วเข้าใหม่ด้วย passkey หรือรหัสทางอีเมลคู่กับเลขจากแอปที่ตั้งไว้ ถ้าหายหมด ให้ admin อีกคนกด "ล้างวิธีเข้าและสร้างรหัสใหม่" ที่หน้าทีมงาน'],
  error: ['info', 'ติดต่อเซิร์ฟเวอร์หลังบ้านไม่ได้', 'ลองใหม่อีกครั้ง ถ้ายังไม่ได้ ให้ตรวจว่า npm run admin ทำงานอยู่'],
};
const signOut = async () => { await store.logout(); location.hash = ''; location.reload(); };
/* the sign-in form: nobody signed in, or signed in on the customer or shop site, whose session the back office on its
   own address does not take (ADMIN_URL, server/admin/session.js): signing in here makes one for the back office */
const SIGN_IN = ['not_signed_in', 'admin_sign_in_required', 'admin_session_expired'];
const gatePage = {
  head: () => ({ eyebrow: 'หลังบ้าน', title: SIGN_IN.includes(gate) ? 'เข้าสู่ระบบหลังบ้าน' : gate === 'staff_setup_required' ? 'ตั้งวิธีเข้าหลังบ้าน' : 'ยังเข้าหลังบ้านไม่ได้' }),
  body: () => {
    if (SIGN_IN.includes(gate)) return `<div class="cn-signpage"><section class="gk-card cn-signpage__form">
      <h2 class="cn-h3">เข้าสู่ระบบด้วยบัญชีทีมงาน</h2><p class="cn-muted">${gate === 'admin_session_expired'
        ? `เข้าหลังบ้านครบ ${gateHours} ชั่วโมงแล้ว เพื่อความปลอดภัย เข้าสู่ระบบอีกครั้ง`
        : gate === 'admin_sign_in_required'
        ? 'บัญชีนี้เข้าสู่ระบบไว้ที่เว็บลูกค้าหรือเว็บร้าน ซึ่งใช้กับหลังบ้านไม่ได้ เข้าสู่ระบบที่หน้านี้อีกครั้ง'
        : `เฉพาะทีมงาน ${BRAND} ที่อยู่ในรายชื่อทีม · การเข้าสู่ระบบที่เว็บลูกค้าหรือเว็บร้านใช้ที่นี่ไม่ได้ ถึงเข้าไว้แล้วก็ต้องเข้าที่หน้านี้อีกครั้ง`}</p>
      <div data-form><p class="cn-loading">กำลังโหลด…</p></div></section></div>`;
    if (gate === 'staff_setup_required') return '<div class="cn-signpage"><section class="gk-card cn-signpage__form cn-setup" data-setup><p class="cn-loading">กำลังโหลด…</p></section></div>';
    const [ic, title, text] = GATES[gate] || GATES.error;
    return C.empty(ic, title, text, gate === 'strong_sign_in_required'
      ? `${C.btn('ออกจากระบบแล้วเข้าใหม่', { variant: 'primary', attrs: 'data-out' })}`
      : gate === 'not_staff' ? C.btn('ออกจากระบบ', { attrs: 'data-out' }) : gate === 'offline' ? '' : C.btn('ลองใหม่', { variant: 'primary', attrs: 'data-retry' }));
  },
  mount(el) {
    const form = el.querySelector('[data-form]');
    if (form) mountSignIn(form, { next: '#/overview', admin: true });
    const setup = el.querySelector('[data-setup]'); if (setup) mountSetup(setup, { method: gateMethod, signOut });
    el.querySelector('[data-out]')?.addEventListener('click', signOut);
    el.querySelector('[data-retry]')?.addEventListener('click', () => location.reload());
  },
};

const commission = commissionPage({ allShops: true, fetchReport: (month, offset) => adm(`/commission-report?month=${month}&offset=${offset}`) });

const weeklyTransfers = weeklyBookingTransfersPage({
  loadReport: (q) => adm('/weekly-booking-transfers?' + weeklyTransfersQuery(q)), showShop: true,
});

const NAV = gate ? [{ label: 'หลังบ้าน', items: [{ id: 'overview', label: 'เข้าสู่ระบบ', icon: 'lock' }] }] : [
  { label: 'หลังบ้าน', items: [{ id: 'overview', label: 'ภาพรวม', icon: 'home' }, { id: 'go-live', label: 'ก่อนเปิดใช้จริง', icon: 'check', count: () => goLive.left }, { id: 'applications', label: 'ร้านที่สมัคร', icon: 'mail' },
    { id: 'shops', label: 'ร้านเช่า', icon: 'store' }, { id: 'changes', label: 'คำขอแก้ข้อมูลร้าน', icon: 'edit' }, { id: 'shop-text', label: 'ข้อความที่มีช่องทางติดต่อ', icon: 'phone' }, { id: 'shop-signals', label: 'สัญญาณร้าน', icon: 'alert' }, { id: 'badges', label: 'ป้ายร้านแนะนำ', icon: 'sparkle' }, { id: 'bookings', label: 'การจองทุกร้าน', icon: 'calendar' }, { id: 'customers', label: 'ลูกค้า', icon: 'people' }, { id: 'cases', label: 'เรื่องร้องเรียน', icon: 'flag' }, { id: 'commission', label: 'รายงานค่าคอมมิชชัน', icon: 'file' }, { id: 'reports', label: 'รายงาน', icon: 'layers' }] },
  { label: 'ดูแลเนื้อหา', items: [{ id: 'reviews', label: 'รีวิว', icon: 'star' }, { id: 'questions', label: 'คำถาม', icon: 'help' }, { id: 'guides', label: 'เคล็ดลับในคู่มือ', icon: 'pin' }, { id: 'area-guides', label: 'คู่มือจุดหมาย', icon: 'book' },
    { id: 'faqs', label: 'คำถามที่พบบ่อย', icon: 'list' }, { id: 'tours', label: 'ทริปและกิจกรรม', icon: 'sparkle' }] },
  { label: 'โฆษณา', items: [{ id: 'sponsors', label: 'ผู้สนับสนุน', icon: 'tag' }, { id: 'shop-ads', label: 'โฆษณาของร้าน', icon: 'zap' }] },
  ...(who.role === 'admin' ? [{ label: 'การเงิน', items: [{ id: 'charge-drafts', label: 'ร่างยอดเรียกเก็บ', icon: 'file' }, { id: 'outstanding-invoices', label: 'ใบแจ้งหนี้ค้างชำระ', icon: 'clock' }, { id: 'approvals', label: 'รออนุมัติ', icon: 'check' }, { id: 'refunds', label: 'เงินที่ต้องคืน', icon: 'refresh', count: () => unsaid.left }, { id: 'money-books', label: 'เทียบยอด', icon: 'book' }, ...(who.oldMoney ? [{ id: 'booking-money', label: 'คืนเงินและโอนให้ร้าน', icon: 'file' }] : []), ...(payoutsOpen() ? [{ id: 'weekly-transfers', label: 'รายงานรอบจ่ายรายสัปดาห์', icon: 'calendar' }] : [])] }] : []),
  { label: 'ข้อมูลกลาง', items: [{ id: 'catalog', label: 'รายการตัวเลือก', icon: 'layers' }, { id: 'settings', label: 'ค่าตั้งค่ากลาง', icon: 'sliders' }] },
  { label: 'ทีมและการตรวจสอบ', items: [{ id: 'staff', label: 'ทีมงาน', icon: 'people' }, { id: 'audit', label: 'ประวัติการแก้ไข', icon: 'book' }] },
];

const app = createShell({
  mount: '#app',
  storageKey: 'choungang',
  home: 'overview',
  brand: { name: BRAND, sub: 'หลังบ้าน', icon: 'lock', href: '#/overview' },
  nav: NAV,
  end: [{ id: 'customer-site', label: 'เว็บสำหรับลูกค้า', icon: 'eye' }],
  user: account({ role: () => (who.role === 'admin' ? 'ทีมงาน · admin' : who.role ? 'ทีมงาน · support' : 'ยังไม่ใช่ทีมงาน') }),
  crumbsRoot: `${BRAND} หลังบ้าน`,
  titleSuffix: ` · ${BRAND} หลังบ้าน`,
  pages: gate ? {
    overview: page(gatePage),
    'customer-site': goElsewhere(linkTo('customer', 'home')),
    404: page(gatePage),
  } : {
    overview: page(overview),
    'go-live': page(goLivePage),
    applications: page(applications),
    shops: page(shops),
    'shops/:id': page(shopPage),
    changes: page(changes),
    'shop-text': page(shopText),
    'shop-signals': page(shopSignals),
    badges: page(badges),
    ...(who.role === 'admin' ? { 'charge-drafts': page(chargeDrafts), 'outstanding-invoices': page(outstandingInvoices), 'booking-money': page(bookingMoney), refunds: page(refunds), approvals: page(approvals), 'money-books': page(moneyBooks), ...(payoutsOpen() && { 'weekly-transfers': page(weeklyTransfers) }) } : {}),
    commission: page(commission),
    bookings: page(bookingsPage),
    'bookings/:ref': page(bookingPage),
    customers: page(customers),
    cases: page(cases),
    reviews: page(reviewsPage),
    questions: page(questionsPage),
    guides: page(guides),
    'area-guides': page(areaGuidesPage),
    faqs: page(faqsPage),
    sponsors: page(sponsorsPage),
    'shop-ads': page(shopAdsPage),
    tours: page(tours),
    audit: page(audit),
    reports: page(reports),
    catalog: page(catalog),
    settings: page(settings),
    staff: page(staff),
    'customer-site': goElsewhere(linkTo('customer', 'home')),
    404: { head: () => ({ title: 'ไม่พบหน้านี้' }), body: () => C.empty('search', 'ไม่พบหน้าที่คุณเปิด', '', `<a class="gk-btn gk-btn--primary" href="#/overview">กลับภาพรวม</a>`) },
  },
});

finish(app, { self: 'admin' });
if (!gate && who.role === 'admin') countUnsaid(app);   // the number on เงินที่ต้องคืน: accounts opened to transfer to, with no word yet (hand-transfers.js)
if (!gate) countGoLive(app);   // the number on ก่อนเปิดใช้จริง: what is still needed before opening (pages/go-live.js)
