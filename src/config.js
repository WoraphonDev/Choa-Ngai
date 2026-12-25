/* Switches and rates for the whole product. */

/* KheePai-style sponsors: the bar of outside brands on top of every page, the coupons page and brand ads among the
   results (src/data/sponsors.js, src/ads.js, src/apps/customer/pages/sponsors.js). Turned off once to be like
   Booking.com; on again since 2026-12-12 at the owner's request ("เพิ่มผู้สนับสนุนแบบ kheepai").
   In the search results the shops' own sponsored places come first; brand ads fill the places no shop takes.
   The back office switches it (sys.settings site.sponsors, 0061); applySettings below keeps this binding up to date. */
export let THIRD_PARTY_SPONSORS = true;

export const SAMPLE_BID = 3;                // what the sample shops bid per click for a sponsored place (the partner's own bid is set on its page)

/** The platform's settings. The back office changes them (sys.settings, db/migrations/0016_settings.sql); the server reads
    them from there (server/lib/settings.js) and these pages get them from GET /api/settings (applySettings below).
    The values here are that migration's defaults: what the demo without a server uses, and the fallback when the table
    cannot be read. Money in satang, percent as 0–1. Change a default in the migration's after/ file too. */
export const SETTINGS = {
  'commission.rate': 0.12,               // what a shop pays on a booking that happened (a new shop gets this rate)
  'commission.preferred_rate': 0.15,     // in the Preferred programme: more commission for a better place in "แนะนำ"
  'preferred.min_score': 8.0,            // a shop needs this review score to join it
  'insurance.small_per_day': 8000,       // full insurance per bike per day: up to 160cc
  'insurance.mid_per_day': 15000,        // 161–400cc
  'insurance.big_per_day': 25000,        // over 400cc
  'review.days': 30,                     // a rental can be reviewed for this many days after the bike is returned (else review_closed)
  'seo.index_min': 10,                   // a destination page asks search engines to index it only from this many bikes
  'seo.zh_reviewed': false,              // the Chinese pages (/zh/...) are a draft: noindex and out of the sitemap until a translator has checked them
  'legal.booking_records_years': 5,      // how long bookings are kept after the rental (accounting and tax records)
  'pms.overbooking_hours': 2,            // a shop has this long to settle an overbooking (its PMS had no bike) before the traveller may cancel free or move
  'pms.overbooking_before_pickup_hours': 3,   // ...and no later than this long before pick-up
  'review.packages': true,               // a new or changed package (bike + trip) waits for the team before it shows; off: it shows at once (0026)
  'pricing.package_max_discount': 0.5,   // the most a package may take off its full price (bike for the minimum days + the trip for one)
  /* 0061: what used to be written into the code. Text '' = not set yet: the pages show nothing rather than a made-up value */
  'company.name': '', 'company.reg_no': '', 'company.address': '', 'company.email': '', 'company.dpo_email': '', 'company.phone': '',
  'support.open_time': '', 'support.close_time': '',   // when the team answers, 'HH:MM' (both or neither)
  'site.sponsors': true,                 // THIRD_PARTY_SPONSORS
  'legal.updated_on': '2026-12-13',      // LEGAL_UPDATED
  'legal.reviewed': false,               // LEGAL_REVIEWED
  'ads.bid_min': 100, 'ads.bid_max': 2000, 'ads.bid_default': 400,   // a shop's bid per click, satang
  'ads.max_paid_clicks_hour': 60,        // clicks a shop pays for in an hour at most, from every visitor together (0074)
  'new_shop.commission_rate': 0,         // what a shop approved from now on pays (0085); the shops already here keep their own
  'new_shop.open_time': '08:00', 'new_shop.close_time': '20:00', 'new_shop.deposit': 100000, 'new_shop.free_cancel_hours': 24,
  /* 0066 */
  'pricing.round_to': 500,               // a price per day rounds to whole steps of this (satang)
  'booking.late_day_minutes': 60,        // returning later than the pickup time by more than this adds a day
  'new_shop.min_bikes': 5, 'admin.complaint_due_days': 2, 'admin.shop_cancel_max': 0.03,
  'booking.addons_cutoff_hours': 2,      // add-ons can be added to a confirmed booking until this long before pick-up
  'booking.hold_minutes': 15,            // how long the bikes are held for the booking fee to be paid (0088)
  'booking.no_show_hours': 2,            // a no-show can be recorded from this long after the pick-up time (0093)
  'booking.lead_hours': 1,               // a booking is confirmed at least this long before pick-up (0088)
  'booking.max_open_bookings': 3,        // bookings an account may have waiting for payment or confirmed, and not yet picked up (0072)
  'booking.max_open_bikes': 10,          // ...and the bikes in them, in all
  'booking.max_open_bikes_per_shop': 6,  // ...and at one shop, on days that overlap (0075)
  'booking.contact_days': 7,             // the shop sees the traveller's email and phone until this many days after the return
  'reminder.pickup_hours': 26, 'reminder.return_hours': 14, 'reminder.review_after_hours': 20,
  'admin.pickup_overdue_hours': 3, 'admin.low_review_score': 5, 'admin.question_waiting_days': 2, 'admin.no_show_days': 90,
  'shop_closing.notice_days': 7,
  /* ป้ายร้านแนะนำ (0102, src/badge.js): a shop's work over badge.days, with two sets of how many reviews and rentals */
  'badge.on': true,                      // off: no badge shows, none counts in the ranking
  'badge.stage': 'launch',               // which set: 'launch' or 'later'; the team switches it
  'badge.launch_reviews': 2, 'badge.launch_rentals': 3, 'badge.later_reviews': 5, 'badge.later_rentals': 10,
  'badge.min_score': 8, 'badge.cancel_max': 1, 'badge.cancel_over': 50, 'badge.cancel_share': 0.02,
  'badge.returns_on_time': 0.9, 'badge.return_hours': 24, 'badge.chat_on_time': 0.9, 'badge.chat_hours': 24, 'badge.days': 90,
  'badge.new_shop_days': 60,             // "ร้านใหม่" for this many days, the day the team opened the shop being day 1
  'legal.document_keep_days': 90,        // an application's papers are deleted this long after the team decided
};
/** the setting that prices full insurance for a bike of this engine size */
export const insuranceKey = (cc) => (cc <= 160 ? 'insurance.small_per_day' : cc <= 400 ? 'insurance.mid_per_day' : 'insurance.big_per_day');

/* the same settings under the names the pages use; live bindings, so a page that reads them when it draws sees applySettings */
export let COMMISSION = SETTINGS['commission.rate'];
export let PREFERRED_COMMISSION = SETTINGS['commission.preferred_rate'];
export let PREFERRED_MIN_SCORE = SETTINGS['preferred.min_score'];
export let REVIEW_DAYS = SETTINGS['review.days'];
export let INDEX_MIN = SETTINGS['seo.index_min'];
export let BOOKING_RECORDS_YEARS = SETTINGS['legal.booking_records_years'];
export let DOCUMENT_KEEP_DAYS = SETTINGS['legal.document_keep_days'];

/** take the server's settings ({ key: value }, keys this code does not know are ignored) */
export function applySettings(values = {}) {
  for (const k of Object.keys(SETTINGS)) if (typeof values[k] === typeof SETTINGS[k]) SETTINGS[k] = values[k];
  COMMISSION = SETTINGS['commission.rate'];
  PREFERRED_COMMISSION = SETTINGS['commission.preferred_rate'];
  PREFERRED_MIN_SCORE = SETTINGS['preferred.min_score'];
  REVIEW_DAYS = SETTINGS['review.days'];
  INDEX_MIN = SETTINGS['seo.index_min'];
  BOOKING_RECORDS_YEARS = SETTINGS['legal.booking_records_years'];
  DOCUMENT_KEEP_DAYS = SETTINGS['legal.document_keep_days'];
  THIRD_PARTY_SPONSORS = SETTINGS['site.sponsors'];
  LEGAL_UPDATED = SETTINGS['legal.updated_on'];
  LEGAL_REVIEWED = SETTINGS['legal.reviewed'];
  Object.assign(COMPANY, companyOf(SETTINGS));
}

/** Who runs the site, for ข้อกำหนดการใช้งาน and นโยบายความเป็นส่วนตัว (src/apps/customer/pages/legal.js), the footer,
    the help page and the suspended shop's bar. Set in หลังบ้าน › ค่าตั้งค่ากลาง › บริษัทและติดต่อ (sys.settings company.*,
    0061): an empty value shows as a highlighted blank on the legal pages and not at all elsewhere, and those pages say
    they are a draft until legal.reviewed is on (after a lawyer has read them). One object, filled in place. */
function companyOf(v) {
  return { name: v['company.name'], regNo: v['company.reg_no'], address: v['company.address'], email: v['company.email'],
    dpoEmail: v['company.dpo_email'], phone: v['company.phone'], supportOpen: v['support.open_time'], supportClose: v['support.close_time'] };
}
export const COMPANY = companyOf(SETTINGS);
export let LEGAL_UPDATED = SETTINGS['legal.updated_on'];
export let LEGAL_REVIEWED = SETTINGS['legal.reviewed'];

/* the score bands of the shop's "all reviews" filter, out of 10 as on the big booking sites: [from, below].
   Used by the reviews API (server/routes/public.js) and by the shop page when it runs on its sample data. */
export const REVIEW_BANDS = { great: [9, 10.01], good: [7, 9], okay: [5, 7], poor: [1, 5] };
/* the topics on the shop page ("เลือกหัวข้อเพื่ออ่านรีวิว"), as the big booking sites have: a review is about a topic
   when its text has one of the words, in Thai or English, case ignored. The reviews API (server/routes/public.js)
   and the sample data both read this list, so a topic finds the same reviews on both. Words are plain text (no % or _). */
export const REVIEW_TOPICS = {
  bike: ['รถใหม่', 'สภาพรถ', 'เบรก', 'ยาง', 'รอย', 'new bike', 'brake', 'tyre', 'tire', 'scratch', 'condition'],
  helmet: ['หมวก', 'helmet'],
  pickup: ['รับรถ', 'คืนรถ', 'รอรับ', 'pick-up', 'pickup', 'pick up', 'return'],
  delivery: ['ส่งรถ', 'ที่พัก', 'deliver', 'hotel'],
  deposit: ['มัดจำ', 'พาสปอร์ต', 'deposit', 'passport'],
  price: ['ราคา', 'ค่าใช้จ่าย', 'คุ้ม', 'price', 'cost', 'charge', 'value'],
  staff: ['พนักงาน', 'แนะนำ', 'staff', 'friendly', 'recommend'],
};
