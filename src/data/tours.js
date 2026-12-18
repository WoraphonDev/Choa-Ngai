/* Trips and activities shops sell (0024_tours.sql): what they are, the limits both sides check, and the sample trips.
   The sample trips are the same rows scripts/seed/build-seed.mjs writes into the database, so the demo (no server) and
   the API show the same trips. Shops on the sample data are made up (the footer says so); trips have no reviews yet,
   so no scores are shown for them anywhere. Prices here are in baht (the database keeps satang). */
import { CHOICES, choicesOf, choiceName } from './choices.js';

/* categories: catalog.choices 'tour_category' (0062, หลังบ้าน › รายการตัวเลือก) — the live ones to pick, every one (an old
   trip may keep one since archived) to name and to filter by */
export const tourCategories = ({ all = false } = {}) => (all ? CHOICES.tour_category || [] : choicesOf('tour_category')).map((c) => c.code);
export const categoryName = (code, lang = 'th') => choiceName('tour_category', code, lang);
export const CATEGORY_ICON = {   // a category added later draws the pin
  snorkel: 'droplet', dive: 'droplet', island: 'sun', fishing: 'moon', land: 'pin' };
export const TOUR_LIMITS = { title: [5, 120], summary: 600, list: 500, meeting: [3, 300], pickupNote: 200, itinerary: 15, photos: 6, seats: [1, 200], group: [1, 60],
  minutes: [30, 1440], cancelHours: [0, 168], price: [1, 100000], pendingMax: 10, ahead: 120 };   // ahead: how many days ahead a trip can be booked
export const CANCEL_CHOICES = [0, 12, 24, 48, 72];
export const WEEKDAYS_TH = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

/* ---------- drawn photos for trips with none uploaded yet (the demo has no files) ---------- */
const uri = (svg) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">${svg}</svg>`)}`;
const ART = {
  snorkel: uri(`<rect width="400" height="300" fill="#2bb3c9"/><rect width="400" height="70" fill="#9fe3f2"/><path d="M0 70 Q100 60 200 70 T400 66 V80 H0z" fill="#fff" fill-opacity=".5"/>
    <g fill="#ffd166"><path d="M90 170 q30 -20 60 0 q-30 20 -60 0z"/><path d="M150 170 l14 -12 v24z"/></g><g fill="#ff8c69"><path d="M240 210 q24 -16 48 0 q-24 16 -48 0z"/><path d="M288 210 l12 -10 v20z"/></g>
    <path d="M0 260 Q80 236 160 258 T320 250 T400 256 V300 H0z" fill="#f2d49b"/><g fill="#f06d8c"><circle cx="60" cy="256" r="12"/><circle cx="78" cy="250" r="9"/></g><g fill="#7bd389"><path d="M330 258 q6 -40 -6 -60 q16 22 6 60z"/><path d="M346 258 q4 -30 14 -46 q-4 28 -14 46z"/></g>`),
  dive: uri(`<rect width="400" height="300" fill="#0d4f8b"/><rect width="400" height="300" fill="#062a4f" fill-opacity=".35"/><g fill="#fff" fill-opacity=".55"><circle cx="190" cy="80" r="6"/><circle cx="200" cy="56" r="4"/><circle cx="194" cy="34" r="3"/></g>
    <g fill="#1b1b1b"><ellipse cx="200" cy="130" rx="46" ry="14"/><rect x="176" y="112" width="40" height="12" rx="6" fill="#ffd166"/></g><path d="M246 130 l40 -10 l-6 22z" fill="#1b1b1b"/>
    <path d="M0 270 Q100 240 200 266 T400 258 V300 H0z" fill="#c9b98a"/><g fill="#e85d75"><path d="M50 270 q10 -40 30 -50 q-10 30 -6 50z"/></g><g fill="#5ec27a"><path d="M330 268 q4 -50 20 -70 q-6 40 -4 70z"/></g>`),
  island: uri(`<rect width="400" height="300" fill="#8fd3ff"/><circle cx="70" cy="60" r="26" fill="#fff6c9"/><path d="M220 160 q40 -90 120 -60 q30 20 60 10 V170 H220z" fill="#4c9c62"/>
    <rect y="160" width="400" height="140" fill="#22b0c4"/><path d="M60 196 h200 q-10 26 -40 30 h-140z" fill="#a0522d"/><path d="M60 196 q-26 -20 -30 -40 q20 10 30 40z" fill="#a0522d"/><path d="M40 156 l10 6 l-8 6z" fill="#ff6b6b"/>
    <rect x="120" y="170" width="70" height="26" fill="#f2e8cf"/><path d="M0 250 Q100 240 200 252 T400 246" stroke="#fff" stroke-opacity=".5" stroke-width="3" fill="none"/>`),
  fishing: uri(`<rect width="400" height="300" fill="#16204a"/><circle cx="320" cy="60" r="22" fill="#fff6d6"/><g fill="#fff" fill-opacity=".8"><circle cx="40" cy="40" r="1.5"/><circle cx="120" cy="70" r="1.5"/><circle cx="200" cy="30" r="1.5"/><circle cx="260" cy="90" r="1.5"/></g>
    <rect y="190" width="400" height="110" fill="#1d3d6e"/><path d="M110 190 h180 l-24 26 h-132z" fill="#e9e4d4"/><rect x="150" y="160" width="60" height="30" fill="#d9cfb8"/>
    <g fill="#fff3a6"><circle cx="130" cy="184" r="7"/><circle cx="170" cy="184" r="7"/><circle cx="210" cy="184" r="7"/><circle cx="250" cy="184" r="7"/></g><g fill="#fff3a6" fill-opacity=".18"><path d="M100 200 l60 100 h-120z"/><path d="M220 200 l80 100 h-140z"/></g>`),
  land: uri(`<rect width="400" height="300" fill="#ffb27a"/><rect y="120" width="400" height="80" fill="#ff8c61"/><circle cx="200" cy="170" r="40" fill="#ffe08a"/><rect y="190" width="400" height="110" fill="#3a6f8f"/>
    <path d="M0 200 L90 120 L160 190 L230 110 L320 200 z" fill="#2d4a3a"/><path d="M0 300 V230 Q120 200 240 236 T400 220 V300z" fill="#1f3329"/>`),
};
/** the trip's photos, or a drawing of its kind when the shop has not uploaded any */
export const tourPhotos = (t) => (t.photos?.length ? t.photos : [ART[t.category] || ART.island]);

/* ---------- the sample trips (shop ids and city codes of src/data/catalog.js) ---------- */
const D = (start, end, days = ALL_DAYS, labelTh = '', labelEn = '', seats = null) => ({ start, end, days, label: { th: labelTh, en: labelEn }, seats });
export const SAMPLE_TOURS = [
  { id: 'koh-tao-snorkel-5-spots', shopId: 'maehaad-bikes', city: 'kto', category: 'snorkel', status: 'published',
    title: { th: 'ดำน้ำตื้นรอบเกาะเต่า 5 จุด รวมเกาะนางยวน', en: 'Koh Tao snorkelling, 5 spots with Koh Nang Yuan' },
    summary: { th: 'ล่องเรือรอบเกาะเต่า ดำน้ำดูปะการังที่อ่าวหินวง อ่าวม่วง ฉลามเบย์ อ่าวลึก และแวะเกาะนางยวน ขึ้นจุดชมวิวและกินข้าวกลางวันบนเกาะ',
               en: 'A boat around Koh Tao to snorkel the reefs of Hin Wong, Mango Bay, Shark Bay and Ao Leuk, with lunch and the viewpoint on Koh Nang Yuan.' },
    itinerary: [{ time: '09:00', th: 'รับจากที่พัก หรือเจอกันที่ท่าเรือแม่หาด', en: 'Pick-up at your stay, or meet at Mae Haad pier' },
      { time: '09:45', th: 'อ่าวหินวงและอ่าวม่วง ดำน้ำดูปะการัง', en: 'Hin Wong Bay and Mango Bay: coral reefs' },
      { time: '12:00', th: 'เกาะนางยวน อาหารกลางวัน เดินขึ้นจุดชมวิว', en: 'Koh Nang Yuan: lunch and the viewpoint' },
      { time: '14:30', th: 'ฉลามเบย์และอ่าวลึก', en: 'Shark Bay and Ao Leuk' }, { time: '16:00', th: 'ส่งกลับที่พัก', en: 'Back to your stay' }],
    includes: { th: 'หน้ากาก ท่อหายใจ เสื้อชูชีพ · อาหารกลางวัน น้ำดื่ม ผลไม้ · รถรับส่งที่พัก', en: 'Mask, snorkel, life jacket · lunch, water, fruit · transfer from your stay' },
    excludes: { th: 'ค่าขึ้นเกาะนางยวน ฿100 (จ่ายที่เกาะ)', en: 'Koh Nang Yuan landing fee ฿100 (paid on the island)' },
    pricing: 'person', adult: 850, child: 600, childAges: [4, 11], minAge: 4, seats: 20, minutes: 420, cancelHours: 24,
    meeting: { th: 'ท่าเรือแม่หาด หน้าร้านแม่หาด ไบค์ส', en: 'Mae Haad pier, in front of Mae Haad Bikes' }, pickup: true,
    pickupNote: { th: 'รับฟรีจากที่พักฝั่งตะวันตก (แม่หาด ทรายรี)', en: 'Free pick-up on the west side (Mae Haad, Sairee)' },
    departures: [D('09:00', '16:00', ALL_DAYS, 'เรือใหญ่', 'Big boat'), D('10:30', '17:00', [0, 6], 'เรือเร็ว', 'Speedboat', 12)] },
  { id: 'koh-tao-private-longtail', shopId: 'maehaad-bikes', city: 'kto', category: 'island', status: 'published',
    title: { th: 'เหมาเรือหางยาว เที่ยวเกาะนางยวนและอ่าวลับ (ไม่เกิน 6 คน)', en: 'Private longtail to Koh Nang Yuan and hidden bays (up to 6)' },
    summary: { th: 'เรือหางยาวทั้งลำสำหรับกลุ่มของคุณ เลือกอ่าวที่อยากไปเองได้ คนขับเรือรู้จักจุดดำน้ำที่คนน้อย', en: 'A whole longtail boat for your group. Pick the bays you like; the boatman knows the quiet snorkelling spots.' },
    itinerary: [], includes: { th: 'เรือและคนขับ น้ำมัน อุปกรณ์ดำน้ำตื้น เสื้อชูชีพ', en: 'Boat and boatman, fuel, snorkel gear, life jackets' },
    excludes: { th: 'อาหาร · ค่าขึ้นเกาะนางยวน ฿100 ต่อคน', en: 'Food · Koh Nang Yuan landing fee ฿100 a person' },
    pricing: 'group', adult: 3500, child: null, childAges: null, groupMax: 6, seats: 3, minutes: 240, cancelHours: 24,
    meeting: { th: 'ท่าเรือแม่หาด หน้าร้านแม่หาด ไบค์ส', en: 'Mae Haad pier, in front of Mae Haad Bikes' }, pickup: false, pickupNote: { th: '', en: '' },
    departures: [D('09:00', '13:00'), D('13:30', '17:30')] },
  { id: 'koh-tao-night-squid-fishing', shopId: 'sairee-moto', city: 'kto', category: 'fishing', status: 'published',
    title: { th: 'ตกหมึกกลางคืน ทำหมึกสดให้กินบนเรือ', en: 'Night squid fishing, cooked fresh on board' },
    summary: { th: 'ออกเรือตอนพระอาทิตย์ตก เปิดไฟล่อหมึกกลางทะเล สอนตกหมึกตั้งแต่เริ่ม ได้เท่าไรทำให้กินบนเรือ', en: 'Out at sunset, lights on to draw the squid, a lesson from the start, and what you catch cooked on board.' },
    itinerary: [{ time: '18:00', th: 'เจอกันที่หาดทรายรี', en: 'Meet on Sairee Beach' }, { time: '18:30', th: 'ออกเรือ ตกหมึก', en: 'Out to sea, fishing' }, { time: '21:00', th: 'กินหมึกย่างบนเรือ', en: 'Grilled squid on board' }, { time: '22:00', th: 'กลับถึงฝั่ง', en: 'Back on shore' }],
    includes: { th: 'อุปกรณ์ตกหมึก น้ำดื่ม ทำหมึกให้กิน', en: 'Fishing gear, water, your squid cooked' }, excludes: { th: 'เครื่องดื่มอื่น', en: 'Other drinks' },
    pricing: 'person', adult: 700, child: 500, childAges: [6, 11], minAge: 6, seats: 16, minutes: 240, cancelHours: 12,
    meeting: { th: 'หาดทรายรี หน้าร้านทรายรี มอเตอร์', en: 'Sairee Beach, in front of Sairee Motor' }, pickup: false, pickupNote: { th: '', en: '' },
    departures: [D('18:00', '22:00')] },
  { id: 'koh-tao-john-suwan-sunset', shopId: 'sairee-moto', city: 'kto', category: 'land', status: 'published',
    title: { th: 'เดินขึ้นจุดชมวิวจอห์น-สุวรรณ ดูพระอาทิตย์ตก', en: 'John-Suwan viewpoint hike at sunset' },
    summary: { th: 'ไกด์พาเดินขึ้นจุดชมวิวที่เห็นอ่าวสองฝั่งของเกาะ ใช้เวลาเดินประมาณ 20 นาที ทางชัน ใส่รองเท้าผ้าใบ', en: 'A guide takes you up to the viewpoint over both bays. About 20 minutes on a steep path: wear trainers.' },
    itinerary: [], includes: { th: 'ไกด์ ค่าเข้าจุดชมวิว น้ำดื่ม รถรับส่ง', en: 'Guide, viewpoint entry, water, transfer' }, excludes: { th: '', en: '' },
    pricing: 'person', adult: 450, child: 300, childAges: [7, 11], minAge: 7, seats: 12, minutes: 180, cancelHours: 24,
    meeting: { th: 'หน้าร้านทรายรี มอเตอร์', en: 'In front of Sairee Motor' }, pickup: true, pickupNote: { th: 'รับฟรีทั้งเกาะ', en: 'Free pick-up anywhere on the island' },
    departures: [D('16:00', '19:00')] },
  { id: 'samui-ang-thong-marine-park', shopId: 'chaweng-ride', city: 'usm', category: 'island', status: 'published',
    title: { th: 'อุทยานแห่งชาติหมู่เกาะอ่างทอง เรือใหญ่ เต็มวัน', en: 'Ang Thong Marine Park, big boat, full day' },
    summary: { th: 'เรือใหญ่ไปหมู่เกาะอ่างทอง พายคายัค ดำน้ำตื้น เดินขึ้นจุดชมวิวเกาะวัวตาหลับ และทะเลในเกาะแม่เกาะ', en: 'A big boat to Ang Thong: kayaking, snorkelling, the Koh Wua Talab viewpoint and the inland lake on Koh Mae Koh.' },
    itinerary: [], includes: { th: 'อาหารเช้าและกลางวัน คายัค อุปกรณ์ดำน้ำ รถรับส่ง', en: 'Breakfast and lunch, kayaks, snorkel gear, transfer' }, excludes: { th: 'ค่าอุทยาน ผู้ใหญ่ ฿300 เด็ก ฿150', en: 'Park fee: adults ฿300, children ฿150' },
    pricing: 'person', adult: 1900, child: 1300, childAges: [3, 11], minAge: 3, seats: 30, minutes: 600, cancelHours: 24,
    meeting: { th: 'ท่าเรือนาเทียน', en: 'Na Thian pier' }, pickup: true, pickupNote: { th: 'รับฟรีที่เฉวง ละไม บ่อผุด', en: 'Free pick-up in Chaweng, Lamai, Bophut' },
    departures: [D('07:30', '17:30')] },
  { id: 'samui-half-day-fishing', shopId: 'lamai-two-wheels', city: 'usm', category: 'fishing', status: 'published',
    title: { th: 'ตกปลาครึ่งวันทางใต้ของเกาะสมุย', en: 'Half-day fishing south of Koh Samui' },
    summary: { th: 'เรือประมงเล็กพาไปตกปลาที่กองหินใต้เกาะ ได้ปลาแล้วนำกลับไปให้ร้านอาหารทำให้ได้', en: 'A small fishing boat to the rocks south of the island. Take your catch to a restaurant to cook.' },
    itinerary: [], includes: { th: 'คันเบ็ด เหยื่อ น้ำดื่ม', en: 'Rods, bait, water' }, excludes: { th: '', en: '' },
    pricing: 'person', adult: 1200, child: null, childAges: null, minAge: 10, seats: 8, minutes: 240, cancelHours: 24,
    meeting: { th: 'ท่าเรือบ้านหัวถนน', en: 'Ban Hua Thanon pier' }, pickup: false, pickupNote: { th: '', en: '' },
    departures: [D('08:00', '12:00', [1, 2, 3, 4, 5, 6])] },
  { id: 'phuket-phi-phi-snorkel-day', shopId: 'patong-moto-hub', city: 'hkt', category: 'snorkel', status: 'published',
    title: { th: 'เกาะพีพี อ่าวมาหยา ดำน้ำตื้น เรือเร็ว เต็มวัน', en: 'Phi Phi and Maya Bay snorkelling by speedboat, full day' },
    summary: { th: 'เรือเร็วไปเกาะพีพีดอน พีพีเล อ่าวปิเละ และดำน้ำตื้นที่อ่าวโล๊ะซามะ', en: 'A speedboat to Phi Phi Don, Phi Phi Leh, Pileh Lagoon and snorkelling at Loh Samah Bay.' },
    itinerary: [], includes: { th: 'อาหารกลางวัน อุปกรณ์ดำน้ำ รถรับส่ง', en: 'Lunch, snorkel gear, transfer' }, excludes: { th: 'ค่าอุทยาน ผู้ใหญ่ ฿400 เด็ก ฿200', en: 'Park fee: adults ฿400, children ฿200' },
    pricing: 'person', adult: 2400, child: 1600, childAges: [4, 11], minAge: 4, seats: 35, minutes: 600, cancelHours: 24,
    meeting: { th: 'ท่าเรือรัษฎา', en: 'Rassada pier' }, pickup: true, pickupNote: { th: 'รับฟรีที่ป่าตอง กะตะ กะรน', en: 'Free pick-up in Patong, Kata, Karon' },
    departures: [D('07:00', '17:00')] },
  { id: 'ao-nang-four-islands-longtail', shopId: 'aonang-scooter', city: 'kbi', category: 'island', status: 'published',
    title: { th: '4 เกาะกระบี่ เรือหางยาว เกาะปอดะ ทะเลแหวก', en: 'Krabi four islands by longtail: Poda and the sandbar' },
    summary: { th: 'เกาะปอดะ เกาะไก่ ทะเลแหวก และถ้ำพระนาง ดำน้ำตื้นและเล่นน้ำ', en: 'Koh Poda, Chicken Island, the Thale Waek sandbar and Phra Nang cave, with snorkelling and swims.' },
    itinerary: [], includes: { th: 'อาหารกลางวัน อุปกรณ์ดำน้ำ เสื้อชูชีพ', en: 'Lunch, snorkel gear, life jackets' }, excludes: { th: 'ค่าอุทยาน ผู้ใหญ่ ฿400 เด็ก ฿200', en: 'Park fee: adults ฿400, children ฿200' },
    pricing: 'person', adult: 1200, child: 900, childAges: [4, 11], minAge: 4, seats: 20, minutes: 420, cancelHours: 24,
    meeting: { th: 'หาดอ่าวนาง จุดเรือหางยาว', en: 'Ao Nang Beach, longtail stand' }, pickup: false, pickupNote: { th: '', en: '' },
    departures: [D('08:30', '15:30')] },
  { id: 'chiang-mai-mon-jam-ride', shopId: 'nimman-wheels', city: 'cnx', category: 'land', status: 'published',
    title: { th: 'ขี่รถเที่ยวม่อนแจ่มกับไกด์ท้องถิ่น', en: 'Ride to Mon Jam with a local guide' },
    summary: { th: 'ขี่รถตามไกด์ขึ้นม่อนแจ่ม แวะน้ำตกแม่สา ไร่สตรอว์เบอร์รี และร้านกาแฟวิวดอย ใช้รถที่คุณเช่าไว้ หรือนั่งซ้อนไกด์', en: 'Follow a guide up to Mon Jam with stops at Mae Sa waterfall, a strawberry farm and a mountain café. On your rented bike, or ride pillion.' },
    itinerary: [{ time: '08:00', th: 'เจอกันที่ร้าน', en: 'Meet at the shop' }, { time: '09:00', th: 'น้ำตกแม่สา', en: 'Mae Sa waterfall' }, { time: '11:00', th: 'ม่อนแจ่ม กาแฟ', en: 'Mon Jam, coffee' }, { time: '14:00', th: 'กลับถึงร้าน', en: 'Back at the shop' }],
    includes: { th: 'ไกด์ เครื่องดื่ม 1 แก้ว', en: 'Guide, one drink' }, excludes: { th: 'น้ำมัน ค่าเข้าน้ำตก', en: 'Fuel, waterfall entry' },
    pricing: 'person', adult: 900, child: null, childAges: null, minAge: 12, seats: 8, minutes: 360, cancelHours: 24,
    meeting: { th: 'หน้าร้านนิมมาน วีลส์', en: 'At Nimman Wheels' }, pickup: false, pickupNote: { th: '', en: '' },
    departures: [D('08:00', '14:00', [0, 6])] },
  { id: 'chiang-mai-doi-suthep-trail', shopId: 'nimman-wheels', city: 'cnx', category: 'land', status: 'pending',
    title: { th: 'เดินป่าเส้นทางวัดผาลาด ขึ้นดอยสุเทพ', en: 'Monk’s Trail hike to Wat Pha Lat and Doi Suthep' },
    summary: { th: 'เดินป่าตามทางพระจากมหาวิทยาลัยถึงวัดผาลาด ต่อขึ้นวัดพระธาตุดอยสุเทพ แล้วนั่งรถแดงกลับ', en: 'The Monk’s Trail from the university to Wat Pha Lat, on up to Doi Suthep, then back by songthaew.' },
    itinerary: [], includes: { th: 'ไกด์ น้ำดื่ม ค่ารถแดงขากลับ', en: 'Guide, water, the songthaew back' }, excludes: { th: 'ค่าเข้าวัดพระธาตุ ฿30', en: 'Doi Suthep temple entry ฿30' },
    pricing: 'person', adult: 650, child: null, childAges: null, minAge: 10, seats: 10, minutes: 300, cancelHours: 24,
    meeting: { th: 'หน้าร้านนิมมาน วีลส์', en: 'At Nimman Wheels' }, pickup: false, pickupNote: { th: '', en: '' },
    departures: [D('07:00', '12:00', [1, 3, 5])] },
];

/* ---------- แพ็กเกจรถ + ทริป (0026_packages.sql): a bike of the shop + a trip of the same shop, rented at least minDays
   days, at a discount the shop gives. Booked in one go; the discount comes off the bike rent, the trip is paid to the
   organiser on the day at its full price. The rule below is the one the server prices with (server/routes/packages.js). */
export const PACKAGE_LIMITS = { minDays: [1, 30], percent: [1, 90], baht: [1, 100000], pendingMax: 10, perShop: 30 };
/** The discount of a package on a booking: baht off, or a % of the bike rent + the trip, in whole baht; never more than
    the rent. rent and trip in baht, or in satang with unit 100 (the server). */
export const packageOff = (off, rent, trip, unit = 1) =>
  Math.max(0, Math.min(rent, off.type === 'baht' ? off.value : Math.round(((rent + trip) * off.value) / 100 / unit) * unit));

/** the sample packages (the seed writes the same rows) · trip: the slug of a SAMPLE_TOURS trip of the same shop */
export const SAMPLE_PACKAGES = [
  { id: 'click125-snorkel-5-spots', shopId: 'maehaad-bikes', city: 'kto', model: 'click125', trip: 'koh-tao-snorkel-5-spots', minDays: 3, off: { type: 'baht', value: 150 } },
  { id: 'adv160-private-longtail', shopId: 'maehaad-bikes', city: 'kto', model: 'adv160', trip: 'koh-tao-private-longtail', minDays: 2, off: { type: 'percent', value: 10 } },
  { id: 'scoopy-night-squid', shopId: 'sairee-moto', city: 'kto', model: 'scoopy', trip: 'koh-tao-night-squid-fishing', minDays: 2, off: { type: 'baht', value: 100 } },
  { id: 'click125-ang-thong', shopId: 'chaweng-ride', city: 'usm', model: 'click125', trip: 'samui-ang-thong-marine-park', minDays: 3, off: { type: 'baht', value: 200 } },
  { id: 'pcx160-phi-phi', shopId: 'patong-moto-hub', city: 'hkt', model: 'pcx160', trip: 'phuket-phi-phi-snorkel-day', minDays: 3, off: { type: 'percent', value: 5 } },
  { id: 'adv160-mon-jam', shopId: 'nimman-wheels', city: 'cnx', model: 'adv160', trip: 'chiang-mai-mon-jam-ride', minDays: 2, off: { type: 'percent', value: 8 } },
];
