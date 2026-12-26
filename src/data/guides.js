/* The guide pages below a destination (คู่มือจุดหมาย ระดับย่านและสถานที่): districts (ย่าน, e.g. นิมมานเหมินท์) and the
   places people arrive at (สนามบิน ท่าเรือ สถานีขนส่ง สถานีรถไฟ), plus the rules both sides share.
   Plain data with no imports: the web app (src/guides.js), the seed script and the API's pages (server/seo.js,
   server/routes/guides.js) all read this file, so a district counts the same shops everywhere. */

/** a district page lists the shops within this many km of its centre (straight line), nearest first */
export const DISTRICT_KM = 3;
/** a place page (airport, pier, station) lists this many shops of its destination, nearest first */
export const NEAREST_SHOPS = 6;
/** the shops a district or a place lists, out of all its destination's: [{ m: metres from it, … }], nearest first. The one place
    this is decided: the pages for search engines, GET /api/guides/:city and the app all ask here */
export const nearShops = (kind, sorted) => (kind === 'district' ? sorted.filter((x) => x.m <= DISTRICT_KM * 1000) : sorted.slice(0, NEAREST_SHOPS));

/** what a place is: the words for it, its icon (src/data/nearby.js), and its schema.org type (a kind of Place) */
export const PLACE_KINDS = {
  airport: { icon: 'plane', schema: 'Airport', th: 'สนามบิน', en: 'airport', zh: '机场' },
  pier: { icon: 'ship', schema: 'BoatTerminal', th: 'ท่าเรือ', en: 'pier', zh: '码头' },
  bus: { icon: 'bus', schema: 'BusStation', th: 'สถานีขนส่ง', en: 'bus terminal', zh: '汽车站' },
  train: { icon: 'train', schema: 'TrainStation', th: 'สถานีรถไฟ', en: 'railway station', zh: '火车站' },
};
/** the kind of a 'go' entry of src/data/nearby.js, from its icon */
export const KIND_OF_ICON = { plane: 'airport', ship: 'pier', bus: 'bus', train: 'train' };

/** a URL part from an English name: 'Chiang Mai Airport (CNX)' → 'chiang-mai-airport' */
export const slugOf = (en) => String(en || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/['’]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
/** the airport code in an English name: 'Chiang Mai Airport (CNX)' → 'CNX' */
export const codeOf = (en) => String(en || '').match(/\(([A-Z]{3})\)/)?.[1] ?? null;

/* where each district's centre is ([lat, lng], approximate: the neighbourhoods are real). A district the list does not
   know (a new shop's own area name) is centred on the shops that name it. */
export const DISTRICT_AT = {
  'นิมมานเหมินท์': [18.7990, 98.9680], 'เมืองเก่า': [18.7885, 98.9860], 'ช้างคลาน': [18.7800, 99.0000],
  'ถนนคนเดิน': [19.3590, 98.4410], 'แม่ฮี้': [19.3460, 98.4470],
  'ป่าตอง': [7.8960, 98.2990], 'กะตะ': [7.8200, 98.2990], 'ราไวย์': [7.7790, 98.3250],
  'อ่าวนาง': [8.0330, 98.8270], 'เฉวง': [9.5300, 100.0600], 'ละไม': [9.4700, 100.0430],
  'แม่หาด': [10.0870, 99.8270], 'หาดทรายรี': [10.1000, 99.8270],
  'อารีย์': [13.7795, 100.5440], 'สุขุมวิท': [13.7380, 100.5600], 'จอมเทียน': [12.8900, 100.8700],
};

/* tips shops write about their destination: the parts of the guide they may write (SECTIONS in src/data/places.js),
   and the ones about the law, which must link to an official source (the API refuses them without one) */
export const TIP_SECTIONS = ['intro', 'roads', 'documents', 'fuel', 'seasons', 'tips'];
export const LEGAL_SECTIONS = ['documents'];
export const TIP_MIN = 20;
export const TIP_MAX = 1000;
/** a tip waits for the team; a shop can have this many waiting at once */
export const TIP_PENDING_MAX = 5;
/** an official address: Thai government and public bodies (.go.th, .or.th) or another country's government (.gov, .gov.uk).
    A tip on the law (LEGAL_SECTIONS) needs one: the API refuses others (source_not_official), the back office checks it again */
export const officialUrl = (url) => { try { const u = new URL(url), h = u.hostname; return u.protocol === 'https:' && (/\.(go|or)\.th$/.test(h) || /(^|\.)gov(\.[a-z]{2})?$/.test(h)); } catch { return false; } };

/* sample tips, as if a shop wrote them and the team checked them: the demo without a server shows them, and the seed
   (scripts/seed/build-seed.mjs) writes them as published. reviewedDaysAgo: when the team checked it. */
export const SAMPLE_TIPS = [
  { key: 'nimman-traffic', shop: 'nimman-wheels', city: 'cnx', scope: 'district', area: 'nimmanhaemin', section: 'fuel', lang: 'th', reviewedDaysAgo: 2,
    body: 'ถนนนิมมานซอย 1–17 รถติดช่วง 17:00–19:00 จอดรถได้ที่ One Nimman ชั่วโมงแรกฟรี' },
  { key: 'cnx-licence', shop: 'nimman-wheels', city: 'cnx', scope: 'city', area: null, section: 'documents', lang: 'th', reviewedDaysAgo: 2,
    body: 'ขี่มอเตอร์ไซค์ในไทยต้องมีใบขับขี่รถจักรยานยนต์ไทย หรือใบขับขี่สากลที่มีประเภทรถจักรยานยนต์ คู่กับใบขับขี่ตัวจริงจากประเทศของคุณ',
    url: 'https://www.dlt.go.th/' },
];
