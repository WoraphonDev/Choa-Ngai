/* Switches and rates for the whole product. */

/* KheePai-style sponsors: the bar of outside brands on top of every page, the coupons page and brand ads among the
   results (src/data/sponsors.js, src/ads.js, src/apps/customer/pages/sponsors.js). Turned off once to be like
   Booking.com; on again since 2026-12-12 at the owner's request ("เพิ่มผู้สนับสนุนแบบ kheepai").
   In the search results the shops' own sponsored places come first; brand ads fill the places no shop takes. */
export const THIRD_PARTY_SPONSORS = true;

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

/** take the server's settings ({ key: value }, keys this code does not know are ignored) */
export function applySettings(values = {}) {
  for (const k of Object.keys(SETTINGS)) if (typeof values[k] === typeof SETTINGS[k]) SETTINGS[k] = values[k];
  COMMISSION = SETTINGS['commission.rate'];
  PREFERRED_COMMISSION = SETTINGS['commission.preferred_rate'];
  PREFERRED_MIN_SCORE = SETTINGS['preferred.min_score'];
  REVIEW_DAYS = SETTINGS['review.days'];
  INDEX_MIN = SETTINGS['seo.index_min'];
  BOOKING_RECORDS_YEARS = SETTINGS['legal.booking_records_years'];
}

/** Who runs the site, for ข้อกำหนดการใช้งาน and นโยบายความเป็นส่วนตัว (src/apps/customer/pages/legal.js).
    Fill in before launch: an empty value shows as a highlighted blank, and the pages say they are a draft until
    LEGAL_REVIEWED is true (after a lawyer has read them). */
export const COMPANY = { name: '', regNo: '', address: '', email: '', dpoEmail: '', phone: '' };
export const LEGAL_UPDATED = '2026-12-13';
export const LEGAL_REVIEWED = false;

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
