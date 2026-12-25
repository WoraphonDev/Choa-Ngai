/* Short lines several pages say, chosen from the data. No page code in here, so a test can read them (page-words.test.js). */
import { errorText } from './error-words.js';
import { T } from './i18n.js';

/** the shop's lowest price a day, or null when it has no model on sale (the least of nothing is Infinity: "฿∞") */
export const cheapest = (shop) => (shop.fleet.length ? Math.min(...shop.fleet.map((l) => l.price)) : null);

/** the fewest days a model that cannot be booked asks for, when these dates are too short for it; else null */
export const tooShort = (a, days) => (!a.left && a.minDays > days ? a.minDays : null);
/** of a shop with nothing to book: the fewest days that would open a model, when dates too short are the reason */
export const shopTooShort = (avail, days) => { const n = avail.map((a) => tooShort(a, days)).filter(Boolean); return n.length ? Math.min(...n) : null; };

/** why the free bikes did not load: the server's own reason (more than 90 days, a day gone by), or the connection */
export const loadProblem = (e) => errorText(e) || T('ตรวจการเชื่อมต่อแล้วลองอีกครั้ง');

/** when a booking was cancelled and by whom, for the shop (time, brand: in words). The platform is our team or the site itself;
    not known on old and sample bookings, and then not said */
export const cancelledLine = (b, time, brand) => T({ guest: 'ลูกค้ายกเลิกเมื่อ {time}', shop: 'ร้านยกเลิกเมื่อ {time}', platform: '{brand}ยกเลิกเมื่อ {time}' }[b.cancelledBy] || 'ยกเลิกเมื่อ {time}', { time, brand });

/** what signing in takes: the phone is named only where a code can reach one (there is no SMS sender yet) */
export const wayIn = (m) => (m.phone ? T('ใช้เบอร์โทรหรืออีเมลที่ใช้จอง ถ้ายังไม่มีบัญชี เราจะสร้างให้ทันที ไม่ต้องตั้งรหัสผ่าน')
  : T('ใช้อีเมลที่ใช้จอง ถ้ายังไม่มีบัญชี เราจะสร้างให้ทันที ไม่ต้องตั้งรหัสผ่าน'));
