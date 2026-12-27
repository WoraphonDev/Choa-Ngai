/* What each outbox event says, written at send time so a wording change reaches messages already queued.
   render(eventType, payload, { siteUrl, partnerUrl }) → email: { to, subject, text, html } · sms: { to, text }
   Money in the payload is in satang; times are ISO and shown in Thailand's time.
   A traveller's messages are in payload.lang ('th' or 'en': their account's language, or the site's language they
   asked for a sign-in code in); a shop's are in the shop's own choice (shop.shops.language, 0023: Thai unless the shop
   picked English in its details), passed in payload.lang too. */

import { shopHome } from './lib/partner-site.js';
import { HIDDEN_CONTACT, HIDDEN_LINK } from '../src/data/chat-words.js';
import { ruleLines } from '../src/data/rules.js';
import { lineHref } from '../src/data/shop-contact.js';
import { translate } from '../src/i18n/with-dicts.js';
import { count } from '../src/i18n/translate.js';
import { payoutsOpen, plansOpen } from './lib/switches.js';
import { mailText, shopNames } from './lib/shop-text.js';
import { BRAND } from '../src/data/brand.js';
import { HAND_REFUND_TIME, PART_REFUND_TIME, REFUND_TIME } from '../src/data/refund-time.js';
import { withShopWord } from '../src/data/shop-word.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const minutesLeft = (p, fallback) => (p.expiresAt ? Math.max(1, Math.round((new Date(p.expiresAt) - Date.now()) / 60000)) : fallback);
const baht = (satang) => `฿${(Number(satang || 0) / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 })}`;
/** a booked bike's plan by name, or '' for the only one sold, as planWord on the pages (src/ui.js): named again once another opens. An email
    queued before the code was kept with it has the name alone, and says it */
const planWord = (i) => (i.planCode === 'flex' && plansOpen().length === 1 ? '' : i.plan || '');
const langOf = (p) => (p?.lang === 'en' ? 'en' : 'th');
const INTL = { th: 'th-TH-u-ca-gregory', en: 'en-GB' };
const fmt = (L, o) => new Intl.DateTimeFormat(INTL[L], { timeZone: 'Asia/Bangkok', ...o });
const when = (iso, L = 'th') => {
  const s = fmt(L, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  return L === 'th' ? `${s.replace(/ ค\.ศ\./, '')} น.` : s;
};
const time = (iso, L = 'th') => fmt(L, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const day = (iso, L = 'th') => fmt(L, { day: 'numeric', month: 'short' }).format(new Date(iso));
/** "วันนี้" / "พรุ่งนี้" (today / tomorrow) or "" in Thailand's time, for the reminders */
const dayWord = (iso, L = 'th', now = Date.now()) => {
  const d = (t) => new Date(new Date(t).getTime() + 7 * 36e5).toISOString().slice(0, 10);
  const n = (Date.parse(d(iso)) - Date.parse(d(now))) / 864e5;
  return n === 0 ? W[L].today : n === 1 ? W[L].tomorrow : '';
};
/** a calendar day (YYYY-MM-DD), with its year */
const dayOnly = (d, L = 'th') => new Intl.DateTimeFormat(INTL[L], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* the words of the traveller's emails */
/* a greeting with the name, or without one when there is none: never "คุณundefined" (QA L36) */
const named = (n) => (n != null && String(n).trim() && String(n) !== 'undefined' ? String(n).trim() : '');
const hi = (n) => (named(n) ? `สวัสดีคุณ${named(n)}` : 'สวัสดีค่ะ');
const hiEn = (n) => (named(n) ? `Hi ${named(n)},` : 'Hi,');

const W = {
  th: {
    brand: BRAND, foot: `${BRAND} · จองรถมอเตอร์ไซค์เช่าทั่วไทย · อีเมลนี้ส่งอัตโนมัติ ตอบกลับไม่ได้`,
    optOut: ['ไม่อยากได้อีเมลแบบนี้', 'ปิดได้ในบัญชีของฉัน'], today: 'วันนี้', tomorrow: 'พรุ่งนี้',
    hello: (n) => hi(n), days: (n) => `${n} วัน`, open: (o, c) => `เปิด ${o}–${c} น.`, at: (t) => `${t} น.`,
    ref: 'หมายเลขการจอง', pin: 'รหัส PIN (แจ้งร้านตอนรับรถ)', pick: 'รับรถ', pickOld: 'รับรถ (เดิม)', ret: 'คืนรถ', retOld: 'คืนรถ (เดิม)',
    bikes: 'รถ', deliver: 'ส่งรถที่', arrival: 'มาถึงโดย', rider: 'ผู้ขับขี่', riderNote: 'นำบัตรประชาชนหรือพาสปอร์ต และใบขับขี่ของตัวเองมาแสดงที่ร้าน', request: 'คำขอพิเศษ', shop: 'ร้าน', address: 'ที่อยู่', tel: 'โทร', map: 'แผนที่', mapLink: 'ดูแผนที่',
    extended: (n) => `เช่าต่อ ${n} วัน (จ่ายที่ร้าน)`, added: (n) => `จองต่ออีก ${n} วัน (จ่ายที่ร้าน)`, discount: 'ส่วนลดที่ได้แล้ว', total: 'รวม', payNow: 'ชำระตอนจอง', payAtShop: 'ชำระที่ร้านตอนรับรถ', deposit: 'มัดจำที่ร้าน (ได้คืนตอนคืนรถ)',
    payAtShopShort: 'ชำระที่ร้าน', depositShort: 'มัดจำที่ร้าน',
    rentAtShop: 'ค่าเช่า (จ่ายที่ร้าน)', rentTotal: 'รวมค่าเช่า', feePaid: 'ค่าจอง (จ่ายแล้ว)', feeSaved: (n) => `ลดค่าจองลูกค้าเดิม ${n} บาท`,
    freeUntil: (w) => `ยกเลิกฟรีได้ถึง ${w}`, feeApplies: 'พ้นเวลายกเลิกฟรีแล้ว ถ้ายกเลิกจะไม่ได้ค่าจองคืน หรือมีค่ายกเลิก ดูรายละเอียดในหน้าการจอง',
    headRules: 'กฎของร้าน', rulesAsBooked: 'กฎตามวันที่จอง ร้านแก้กฎภายหลังไม่มีผลกับการจองนี้',
    headCancelled: 'การจองที่ยกเลิก', headWhen: 'วันและรถ', headShop: 'ร้าน', headPrice: 'ราคา', headPickup: 'วันรับรถ',
    pickupTip: 'แสดงหมายเลขการจองและ PIN ที่ร้าน นำบัตรประชาชนหรือพาสปอร์ต และใบขับขี่ไปด้วย',
    pickupTipText: 'วันรับรถ: แสดงหมายเลขการจองและ PIN นำบัตรประชาชนหรือพาสปอร์ต และใบขับขี่ไปด้วย',
    /* booked as having no licence (QA L49): nothing to bring but an ID, and the risk said plainly */
    pickupTipId: 'แสดงหมายเลขการจองและ PIN ที่ร้าน และนำบัตรประชาชนหรือพาสปอร์ตไปด้วย',
    pickupTipTextId: 'วันรับรถ: แสดงหมายเลขการจองและ PIN และนำบัตรประชาชนหรือพาสปอร์ตไปด้วย',
    riderNoteId: 'นำบัตรประชาชนหรือพาสปอร์ตของตัวเองมาแสดงที่ร้าน',
    noLicence: 'ผู้ขับขี่แจ้งว่ายังไม่มีใบขับขี่รถจักรยานยนต์: ร้านอาจไม่ส่งมอบรถ และประกันจะไม่คุ้มครองเมื่อเกิดอุบัติเหตุ',
    viewCancelled: 'ดูการจองที่ยกเลิก', bookAgain: 'จองรถใหม่', viewBooking: 'ดูการจอง',
    manage: 'เปลี่ยนวัน ยกเลิก หรือส่งข้อความถึงร้านได้จากหน้าการจอง', manageText: 'ดูการจอง เปลี่ยนวัน ยกเลิก หรือส่งข้อความถึงร้าน',
    write: 'ส่งข้อความถึงร้านได้จากหน้าการจอง', writeText: 'ดูการจอง หรือส่งข้อความถึงร้าน', choose: 'ย้ายไปร้านอื่นหรือยกเลิกได้จากหน้าการจอง', chooseText: 'ย้ายไปร้านอื่น หรือยกเลิก',
    optOutText: (u) => `ไม่อยากได้อีเมลเตือนแบบนี้ ปิดได้ที่ ${u}`,
  },
  en: {
    brand: BRAND, foot: `${BRAND} · Motorbike rentals across Thailand · This email was sent automatically; replies are not read`,
    optOut: ["Don't want emails like this?", 'Turn them off in My account'], today: 'today', tomorrow: 'tomorrow',
    hello: (n) => hiEn(n), days: (n) => `${n} ${Number(n) === 1 ? 'day' : 'days'}`, open: (o, c) => `Open ${o}–${c}`, at: (t) => t,
    ref: 'Booking number', pin: 'PIN (give it to the shop at pick-up)', pick: 'Pick-up', pickOld: 'Pick-up (was)', ret: 'Return', retOld: 'Return (was)',
    bikes: 'Bikes', deliver: 'Delivery to', arrival: 'Arriving on', rider: 'Rider', riderNote: 'brings their own ID or passport and driving licence to the shop', request: 'Special requests', shop: 'Shop', address: 'Address', tel: 'Phone', map: 'Map', mapLink: 'View map',
    extended: (n) => `${n} extra ${Number(n) === 1 ? 'day' : 'days'} (pay at the shop)`, added: (n) => `${n} more ${Number(n) === 1 ? 'day' : 'days'} booked (pay at the shop)`, discount: 'Discounts applied', total: 'Total', payNow: 'Paid when booking', payAtShop: 'Pay at the shop at pick-up', deposit: 'Deposit at the shop (refunded on return)',
    payAtShopShort: 'pay at the shop', depositShort: 'deposit at the shop',
    rentAtShop: 'Rental (pay at the shop)', rentTotal: 'Rental total', feePaid: 'Booking fee (paid)', feeSaved: (n) => `฿${n} off for renting from this shop again`,
    freeUntil: (w) => `Free cancellation until ${w}`, feeApplies: 'Free cancellation has ended. If you cancel, the booking fee is not refunded, or a fee applies. See the details on your booking page.',
    headRules: 'Shop rules', rulesAsBooked: 'These are the shop\'s rules on the day you booked. Later changes don\'t apply to this booking.',
    headCancelled: 'Cancelled booking', headWhen: 'Dates and bikes', headShop: 'Shop', headPrice: 'Price', headPickup: 'On pick-up day',
    pickupTip: 'Show your booking number and PIN at the shop, and bring your ID card or passport and your licence.',
    pickupTipText: 'On pick-up day: show your booking number and PIN, and bring your ID card or passport and your licence.',
    pickupTipId: 'Show your booking number and PIN at the shop, and bring your ID card or passport.',
    pickupTipTextId: 'On pick-up day: show your booking number and PIN, and bring your ID card or passport.',
    riderNoteId: 'brings their own ID or passport to the shop',
    noLicence: "The rider has no motorbike licence: the shop may not hand over the bike, and the insurance won't cover an accident.",
    viewCancelled: 'View the cancelled booking', bookAgain: 'Book again', viewBooking: 'View booking',
    manage: 'Change dates, cancel or message the shop from your booking page.', manageText: 'View, change or cancel the booking, or message the shop',
    write: 'Message the shop from your booking page.', writeText: 'View the booking, or message the shop', choose: 'Move to another shop or cancel from your booking page.', chooseText: 'Move to another shop, or cancel',
    optOutText: (u) => `Don't want reminders like this? Turn them off at ${u}`,
  },
};

/* ---------- the email page: tables and inline styles, what mail apps render reliably, in the site's colours ---------- */
const INK = '#26211d', MUTED = '#6f665e', LINE = '#ece6e1', ORANGE = '#e0603a', SOFT = '#fbeee8';
const page = ({ title, preheader = '', body, L = 'th' }) => `<!doctype html>
<html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f4f1ee;font-family:'Noto Sans Thai','Sarabun',Tahoma,Arial,sans-serif;color:${INK}">
<div style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ee;padding:32px 12px"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:32px 28px">
    <tr><td style="font-size:20px;font-weight:800;color:${ORANGE};padding-bottom:20px">${W[L].brand}</td></tr>
    ${body}
  </table>
  <p style="font-size:12px;color:#9a918a;margin:16px 0 0">${esc(W[L].foot)}</p>
</td></tr></table></body></html>`;
const row = (html, style = '') => `<tr><td style="font-size:15px;line-height:1.6;${style}">${html}</td></tr>`;
const heading = (t) => row(esc(t), `font-size:13px;font-weight:700;color:${MUTED};text-transform:uppercase;letter-spacing:.04em;padding:20px 0 8px;border-top:1px solid ${LINE}`);
const pairs = (list) => row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${list.filter(Boolean).map(([k, v, strong]) =>
  `<tr><td style="padding:3px 12px 3px 0;color:${MUTED};font-size:14px;vertical-align:top">${k}</td><td align="right" style="padding:3px 0;font-size:14px;${strong ? 'font-weight:800;font-size:16px' : ''}">${v}</td></tr>`).join('')}</table>`);
const optOut = (siteUrl, L = 'th') => row(`${esc(W[L].optOut[0])} <a href="${esc(`${siteUrl}/#/account/emails`)}" style="color:${MUTED}">${esc(W[L].optOut[1])}</a>`, `font-size:12px;color:${MUTED};padding-top:20px`);
const button = (href, label) => row(`<a href="${esc(href)}" style="display:inline-block;background:${ORANGE};color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">${esc(label)}</a>`, 'padding:24px 0 4px');

/** A booking email to the traveller: the news box (what changed), then when, the shop, the money, and a way back to the booking.
    cancelled: the booking is gone, so no PIN, no pick-up advice; a way to book again instead.
    ahead: what is still to come. 'pickup' (as a rule): the bike is to be picked up, so the last time to cancel and what to bring.
    'choice': the shop has no bike, so neither: cancelling is free and the email says so itself. 'none': the bike is out or back,
    so nothing of cancelling, new dates or bringing the PIN. */
/* the shop's LINE, email and social pages, as the booking's page shows them (0096); none once it is cancelled (lib/contact.js) */
const SOCIAL = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok']];
const reachRows = (x, L) => (!x ? [] : [x.line && ['LINE', x.line, lineHref(x.line)], x.email && [L === 'en' ? 'Email' : 'อีเมล', x.email, `mailto:${x.email}`],
  ...SOCIAL.map(([k, name]) => x[k] && [name, x[k].replace(/^https:\/\/www\./, ''), x[k]])].filter(Boolean));
const reachHTML = (x, L) => reachRows(x, L).map(([k, v, href]) => `<br><span style="font-size:14px">${esc(k)} ${href ? `<a href="${esc(href)}" style="color:${ORANGE}">${esc(v)}</a>` : esc(v)}</span>`).join('');
const reachText = (x, L) => reachRows(x, L).map(([k, v]) => `${k}: ${v}`);
/** a made-up payment page sent in the shop's name is the usual trick (spec 3.13): said once in the confirmation, as in the chat and on the page */
const SAFE_PAY = { th: `${BRAND} และร้านจะไม่ขอให้จ่ายเงินหรือกรอกบัตรผ่านแชต LINE หรือ WhatsApp`, en: `${BRAND} and the shop will never ask you to pay or enter card details in the chat, LINE or WhatsApp` };
const CHAT_FIRST = { th: 'มีเรื่องถามร้าน ทักทางแชตในหน้าการจองก่อนได้เลย', en: 'Questions for the shop? Start with the chat on your booking page' };

function bookingMail(p, { siteUrl }, { subject, preheader, headline, intro, news = [], cancelled = false, optional = false, more = null, rules = false, safe = false, ahead = 'pickup' }) {
  const L = langOf(p), s = p.shop, coming = !cancelled && ahead === 'pickup';
  /* no licence (QA L49): the tips ask for an ID only, and say what that means */
  const w = p.licence === 'none' ? { ...W[L], pickupTip: `${W[L].pickupTipId} ${W[L].noLicence}`, pickupTipText: `${W[L].pickupTipTextId} ${W[L].noLicence}`, riderNote: W[L].riderNoteId } : W[L];
  /* the shop's rules (0065): the copy kept with the booking, in the traveller's language (the same lines as the shop page) */
  const said = rules && !cancelled && p.rules ? ruleLines({ rules: p.rules }, { T: (th, vars) => translate(L, th, vars), money: (n) => baht(n * 100) }) : [];
  const link = `${siteUrl}/#/trips/${encodeURIComponent(p.ref)}`;
  const map = s.lat != null ? `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}` : null;
  const bikes = p.items.map((i) => `${i.qty} × ${i.model}`).join(', ');
  const [manage, manageText] = ahead === 'choice' ? [w.choose, w.chooseText] : ahead === 'none' ? [w.write, w.writeText] : [w.manage, w.manageText];
  const riderNote = cancelled || coming ? w.riderNote : null;
  const freeCancel = !coming ? null : p.freeCancelUntil && new Date(p.freeCancelUntil) > new Date() ? w.freeUntil(when(p.freeCancelUntil, L)) : w.feeApplies;
  const facts = news.filter(Boolean);
  /* the booking fee, in the confirmation once it is paid (routes/customer.js feePaidOf): the total is what they pay in all. Without it here
     (reminders, the return) the sum is the rent's, and says so: "รวม" on the booking's page has the fees in it */
  const fee = p.bookingFee || null, saved = fee?.saved > 0 ? w.feeSaved((fee.saved / 100).toLocaleString('en-US')) : '';
  /* more days agreed to after pick-up (0099): p.days counts them, the booking's own lines and total do not */
  const extra = p.extended || null, added = p.added || null, sum = p.total + (fee?.amount ?? 0) + (extra?.amount ?? 0) + (added?.amount ?? 0);
  const money = [
    ...p.items.map((i) => [`${esc(i.qty)} × ${esc(i.model)}<br><span style="font-size:12px">${planWord(i) ? `${esc(planWord(i))} · ` : ''}${esc(w.days(extra?.booked ?? p.days - (added?.days ?? 0)))}</span>`, baht(i.amount)]),
    ...p.addons.map((a) => [esc(a.name), baht(a.amount)]),
    p.discount > 0 && [w.discount, `−${baht(p.discount)}`],
    ...(fee ? [[w.rentAtShop, baht(p.total)], [`${w.feePaid}${saved ? `<br><span style="font-size:12px">${esc(saved)}</span>` : ''}`, baht(fee.amount)]] : []),
    extra && [w.extended(extra.days), baht(extra.amount)],
    added && [w.added(added.days), baht(added.amount)],
    [fee ? w.total : w.rentTotal, baht(sum), true],
    !cancelled && p.payNow > 0 && [w.payNow, baht(p.payNow)],
    !cancelled && !fee && p.payAtShop > 0 && [w.payAtShop, baht(p.payAtShop)],
    !cancelled && p.deposit > 0 && [w.deposit, baht(p.deposit)],
  ];
  const text = [
    ...(L === 'en' ? [w.hello(p.name), `${headline}. ${intro}`] : [`${w.hello(p.name)} ${headline}`, intro]),
    '',
    `${w.ref}: ${p.ref}`,
    p.pin && `${w.pin}: ${p.pin}`,
    ...facts.map(([k, , plain]) => `${k}: ${plain}`),
    '',
    `${cancelled ? w.pickOld : w.pick}: ${when(p.pickAt, L)}`,
    `${cancelled ? w.retOld : w.ret}: ${when(p.returnAt, L)} (${w.days(p.days)})`,
    `${w.bikes}: ${bikes}`,
    p.rider && `${w.rider}: ${p.rider}${riderNote ? ` (${riderNote})` : ''}`,
    p.delivery && `${w.deliver}: ${p.delivery}`,
    p.delivery && p.arrival && `${w.arrival}: ${p.arrival}`,
    '',
    `${w.shop}: ${s.name}, ${s.area}`,
    s.address && `${w.address}: ${s.address}`,
    `${s.phone ? `${w.tel}: ${s.phone} · ` : ''}${w.open(s.open, s.close)}`,
    ...reachText(s.contact, L),
    safe && CHAT_FIRST[L],
    safe && SAFE_PAY[L],
    !cancelled && map && `${w.map}: ${map}`,
    '',
    ...(fee ? [`${w.rentAtShop}: ${baht(p.total)}`, `${w.feePaid}: ${baht(fee.amount)}`, saved] : []),
    extra && `${w.extended(extra.days)}: ${baht(extra.amount)}`,
    added && `${w.added(added.days)}: ${baht(added.amount)}`,
    `${fee ? w.total : w.rentTotal} ${baht(sum)}${!cancelled && p.payNow > 0 ? ` · ${w.payNow} ${baht(p.payNow)}` : ''}${!cancelled && !fee && p.payAtShop > 0 ? ` · ${w.payAtShopShort} ${baht(p.payAtShop)}` : ''}${!cancelled && p.deposit > 0 ? ` · ${w.depositShort} ${baht(p.deposit)}` : ''}`,
    freeCancel,
    '',
    ...(said.length ? [`${w.headRules}:`, ...said.map(([, k, v]) => `${k}: ${v}`), p.rulesAsBooked ? w.rulesAsBooked : null, ''] : []),
    cancelled ? `${w.viewCancelled}: ${link}` : coming && w.pickupTipText,
    cancelled ? `${w.bookAgain}: ${siteUrl}/#/search` : `${manageText}: ${link}`,
    more && '',
    more?.text,
    optional && '',
    optional && w.optOutText(`${siteUrl}/#/account/emails`),
  ].filter((l) => l !== null && l !== undefined && l !== false).join('\n');

  const codes = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT};border-radius:12px"><tr>
      <td style="padding:14px 16px"><div style="font-size:12px;color:${MUTED}">${esc(w.ref)}</div><div style="font-size:20px;font-weight:800;font-family:Menlo,Consolas,monospace">${esc(p.ref)}</div></td>
      ${p.pin ? `<td style="padding:14px 16px"><div style="font-size:12px;color:${MUTED}">${esc(w.pin)}</div><div style="font-size:20px;font-weight:800;font-family:Menlo,Consolas,monospace;letter-spacing:4px">${esc(p.pin)}</div></td>` : ''}
    </tr>${facts.map(([k, html]) => `<tr><td colspan="2" style="padding:0 16px 10px;font-size:14px"><span style="color:${MUTED}">${esc(k)}</span> ${html}</td></tr>`).join('')}</table>`;
  const html = page({
    L,
    title: headline,
    preheader,
    body: row(`<b style="font-size:22px">${esc(headline)}</b><br>${esc(w.hello(p.name))} ${esc(intro)}`, 'padding-bottom:20px')
      + row(codes, 'padding-bottom:8px')
      + heading(cancelled ? w.headCancelled : w.headWhen)
      + pairs([[w.pick, when(p.pickAt, L)], [w.ret, `${when(p.returnAt, L)} · ${esc(w.days(p.days))}`], [w.bikes, esc(bikes)], p.rider && [w.rider, `<b>${esc(p.rider)}</b>${riderNote ? `<br><span style="font-size:12px;color:${MUTED}">${esc(riderNote)}</span>` : ''}`], p.delivery && [w.deliver, esc(p.delivery)], p.delivery && p.arrival && [w.arrival, esc(p.arrival)], !cancelled && p.request && [w.request, esc(p.request)]])
      + heading(w.headShop)
      + row(`<b>${esc(s.name)}</b> · ${esc(s.area)}${s.address ? `<br><span style="color:${MUTED};font-size:14px">${esc(s.address)}</span>` : ''}
          <br><span style="font-size:14px">${s.phone ? `${esc(w.tel)} <a href="tel:${esc(s.phone)}" style="color:${ORANGE}">${esc(s.phone)}</a> · ` : ''}${esc(w.open(s.open, s.close))}${!cancelled && map ? ` · <a href="${esc(map)}" style="color:${ORANGE}">${esc(w.mapLink)}</a>` : ''}</span>${reachHTML(s.contact, L)}`)
      + (safe ? row(`${esc(CHAT_FIRST[L])}<br><b>${esc(SAFE_PAY[L])}</b>`, `font-size:14px;color:${MUTED};padding-top:8px`) : '')
      + heading(w.headPrice)
      + pairs(money)
      + (freeCancel ? row(esc(freeCancel), `font-size:14px;color:${MUTED};padding-top:8px`) : '')
      + (!coming ? '' : heading(w.headPickup) + row(esc(w.pickupTip), 'font-size:14px'))
      + (said.length ? heading(w.headRules) + row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${said.map(([, k, v]) =>
          `<tr><td style="padding:4px 12px 4px 0;color:${MUTED};font-size:14px;vertical-align:top;width:34%">${esc(k)}</td><td style="padding:4px 0;font-size:14px">${esc(v)}</td></tr>`).join('')}</table>`)
        + (p.rulesAsBooked ? row(esc(w.rulesAsBooked), `font-size:12px;color:${MUTED};padding-top:6px`) : '') : '')
      + (cancelled ? button(`${siteUrl}/#/search`, w.bookAgain) + row(`<a href="${esc(link)}" style="color:${ORANGE}">${esc(w.viewCancelled)}</a>`, 'font-size:13px')
        : button(link, w.viewBooking) + row(esc(manage), `font-size:13px;color:${MUTED}`))
      + (more ? more.html : '')
      + (optional ? optOut(siteUrl, L) : ''),
  });
  return { to: p.to, subject, text, html };
}

/* the words of a shop's emails (payload.lang: the shop's choice, 0023) */
const SW = {
  th: {
    licence: { th: 'ใบขับขี่ไทย', idp: 'ใบขับขี่สากล (IDP)', none: 'ไม่มีใบขับขี่ (แจ้งว่าไม่มี)' },
    oldTotal: 'ยอดการจองเดิม', feeCharged: 'ค่ายกเลิกที่เรียกเก็บ', noFee: 'ไม่มี', total: 'ยอดการจอง', paidNow: 'ลูกค้าชำระแล้วตอนจอง',
    extended: (n) => `ค่าเช่าส่วนต่อ ${n} วัน (เก็บที่ร้าน ไม่คิดค่าคอม)`, added: (n) => `วันที่ลูกค้าจองต่อ ${n} วัน (เก็บที่ร้าน)`, collect: 'รวมที่ร้านต้องเก็บ', atShop: 'เก็บที่ร้านตอนรับรถ', deposit: 'มัดจำ (คืนตอนคืนรถ)', commission: 'ค่าคอมมิชชันแพลตฟอร์ม',
    tax: 'ใบกำกับภาษี', taxAsked: 'ลูกค้าขอใบกำกับภาษีเต็มรูป', taxIssued: (no) => `ออกเลขที่ ${no} ไปแล้ว ตรวจกับนักบัญชีว่าต้องออกใบลดหนี้หรือไม่`,
    ref: 'หมายเลขการจอง', rider: 'ผู้ขับขี่ (มารับรถ)', bookedBy: 'จองโดย', customer: 'ลูกค้า', name: 'ชื่อ', tel: 'โทร', email: 'อีเมล', licenceLabel: 'ใบขับขี่', country: 'ประเทศ',
    pick: 'รับรถ', pickOld: 'รับรถ (เดิม)', ret: 'คืนรถ', retOld: 'คืนรถ (เดิม)', days: (n) => `${n} วัน`, bikes: 'รถ', addon: 'บริการเสริม', deliver: 'ส่งรถที่', arrival: 'ลูกค้ามาถึงโดย', request: 'คำขอพิเศษ',
    headCancelled: 'การจองที่ยกเลิก', headWhen: 'วันและรถ', headMoney: 'เงิน', headCollect: 'เงินที่ต้องเก็บ',
    freed: 'รถของการจองนี้กลับมาว่างในปฏิทินแล้ว', pickupTip: 'วันรับรถ: ขอดูบัตรประชาชนหรือพาสปอร์ต และใบขับขี่ แล้วตรวจ PIN ที่ลูกค้าแจ้งในหน้าจัดการร้าน',
    see: 'ดูการจองนี้', open: 'เปิดการจองนี้', short: (x) => `${x.model} ${x.qty} คัน`,
    team: `ทีมพาร์ตเนอร์ ${BRAND}`, teamNote: 'ข้อความจากทีมงาน', setUp: 'ตั้งค่าร้านของคุณ',
  },
  en: {
    licence: { th: 'Thai licence', idp: 'International Driving Permit (IDP)', none: 'No licence (customer said so)' },
    oldTotal: 'Original booking total', feeCharged: 'Cancellation fee charged', noFee: 'None', total: 'Booking total', paidNow: 'Paid by the customer at booking',
    extended: (n) => `Rental for ${n} extra ${Number(n) === 1 ? 'day' : 'days'} (collect at the shop, no commission)`, added: (n) => `${n} more ${Number(n) === 1 ? 'day' : 'days'} the customer booked (collect at the shop)`, collect: 'Collect at the shop in all', atShop: 'Collect at the shop at pick-up', deposit: 'Deposit (returned at drop-off)', commission: 'Platform commission',
    tax: 'Tax invoice', taxAsked: 'The customer wants a full tax invoice', taxIssued: (no) => `${no} was already issued. Ask your accountant whether it needs a credit note`,
    ref: 'Booking number', rider: 'Rider (picks up)', bookedBy: 'Booked by', customer: 'Customer', name: 'Name', tel: 'Phone', email: 'Email', licenceLabel: 'Licence', country: 'country',
    pick: 'Pick-up', pickOld: 'Pick-up (was)', ret: 'Return', retOld: 'Return (was)', days: (n) => `${n} ${Number(n) === 1 ? 'day' : 'days'}`, bikes: 'Bikes', addon: 'Extra', deliver: 'Deliver to', arrival: 'Arriving on', request: 'Special requests',
    headCancelled: 'Cancelled booking', headWhen: 'Dates and bikes', headMoney: 'Money', headCollect: 'To collect',
    freed: 'The bikes of this booking are free again in your calendar.', pickupTip: 'On pick-up day: check the ID card or passport and the licence, then check the PIN the customer gives you on the shop site.',
    see: 'See this booking', open: 'Open this booking', short: (x) => `${x.qty} × ${x.model}`,
    team: `The ${BRAND} partner team`, teamNote: 'Message from our team', setUp: 'Set up your shop',
  },
};

/** A shop's email about one of its bookings: the news box, who is coming and how to reach them, when and what,
    the money to collect, and a way to the shop's side of the site. */
function shopMail(p, { shopUrl }, { subject, preheader, headline, intro, news = [], cancelled = false }) {
  const g = p.guest || {}, L = langOf(p), w = SW[L], LICENCE = w.licence;
  const link = `${shopUrl}#/bookings/${encodeURIComponent(p.ref)}`;   // the shop's own app
  const tax = p.tax && (cancelled ? p.tax.docNo && w.taxIssued(p.tax.docNo) : !p.tax.docNo && w.taxAsked);
  const facts = [...news, tax && [w.tax, esc(tax), tax]].filter(Boolean);
  const money = cancelled
    ? [[w.oldTotal, baht(p.total)], [w.feeCharged, p.cancelFee > 0 ? baht(p.cancelFee) : w.noFee, true]]
    : [
      [w.total, baht(p.total), true],
      p.payNow > 0 && [w.paidNow, baht(p.payNow)],
      [w.atShop, baht(p.payAtShop)],
      p.extended && [w.extended(p.extended.days), baht(p.extended.amount)],
      p.added && [w.added(p.added.days), baht(p.added.amount)],
      (p.extended || p.added) && [w.collect, baht(p.payAtShop + (p.extended?.amount ?? 0) + (p.added?.amount ?? 0)), true],
      p.deposit > 0 && [w.deposit, baht(p.deposit)],
      p.commission > 0 && [w.commission, baht(p.commission)],
    ];
  const text = [
    headline,
    intro,
    '',
    `${w.ref}: ${p.ref}`,
    ...facts.map(([k, , plain]) => `${k}: ${plain}`),
    '',
    p.rider ? `${w.rider}: ${p.rider} · ${w.bookedBy} ${g.name}` : `${w.customer}: ${g.name}`,
    g.phone && `${w.tel}: ${g.phone} · ${w.email}: ${g.email}`,
    `${w.licenceLabel}: ${LICENCE[g.licence] || g.licence}${g.country ? ` · ${w.country} ${g.country}` : ''}`,
    '',
    `${cancelled ? w.pickOld : w.pick}: ${when(p.pickAt, L)}`,
    `${cancelled ? w.retOld : w.ret}: ${when(p.returnAt, L)} (${w.days(p.days)})`,
    `${w.bikes}: ${p.items.map((i) => `${i.qty} × ${i.model}${planWord(i) ? ` (${planWord(i)})` : ''}`).join(', ')}`,
    ...p.addons.map((x) => `${w.addon}: ${x.name} ${baht(x.amount)}`),
    p.delivery && `${w.deliver}: ${p.delivery}`,
    p.delivery && p.arrival && `${w.arrival}: ${p.arrival}`,
    p.request && `${w.request}: ${p.request}`,
    '',
    ...money.filter(Boolean).map(([k, v]) => `${k}: ${v}`),
    '',
    cancelled ? w.freed : w.pickupTip,
    `${w.see}: ${link}`,
  ].filter((l) => l !== null && l !== undefined && l !== false).join('\n');

  const codes = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT};border-radius:12px">
      <tr><td style="padding:14px 16px"><div style="font-size:12px;color:${MUTED}">${esc(w.ref)}</div><div style="font-size:20px;font-weight:800;font-family:Menlo,Consolas,monospace">${esc(p.ref)}</div></td></tr>
      ${facts.map(([k, html]) => `<tr><td style="padding:0 16px 10px;font-size:14px"><span style="color:${MUTED}">${esc(k)}</span> ${html}</td></tr>`).join('')}</table>`;
  const html = page({
    title: headline,
    preheader,
    L,
    body: row(`<b style="font-size:22px">${esc(headline)}</b><br>${esc(intro)}`, 'padding-bottom:20px')
      + row(codes, 'padding-bottom:8px')
      + heading(w.customer)
      + pairs([p.rider && [w.rider, `<b>${esc(p.rider)}</b>`], [p.rider ? w.bookedBy : w.name, p.rider ? esc(g.name) : `<b>${esc(g.name)}</b>`], g.phone && [w.tel, `<a href="tel:${esc(g.phone)}" style="color:${ORANGE}">${esc(g.phone)}</a>`],
        g.email && [w.email, `<a href="mailto:${esc(g.email)}" style="color:${ORANGE}">${esc(g.email)}</a>`],
        [w.licenceLabel, `${g.licence === 'none' ? `<b style="color:#b3261e">${esc(LICENCE.none)}</b>` : esc(LICENCE[g.licence] || g.licence)}${g.country ? ` · ${esc(g.country)}` : ''}`]])
      + heading(cancelled ? w.headCancelled : w.headWhen)
      + pairs([[w.pick, when(p.pickAt, L)], [w.ret, `${when(p.returnAt, L)} · ${esc(w.days(p.days))}`],
        ...p.items.map((i) => [w.bikes, `${esc(i.qty)} × ${esc(i.model)}${planWord(i) ? `<br><span style="font-size:12px;color:${MUTED}">${esc(planWord(i))}</span>` : ''}`]),
        ...p.addons.map((x) => [w.addon, `${esc(x.name)} · ${baht(x.amount)}`]),
        p.delivery && [w.deliver, `<b>${esc(p.delivery)}</b>`], p.delivery && p.arrival && [w.arrival, esc(p.arrival)], p.request && [w.request, esc(p.request)]])
      + heading(cancelled ? w.headMoney : w.headCollect)
      + pairs(money)
      + row(esc(cancelled ? w.freed : w.pickupTip),
        `font-size:14px;color:${MUTED};padding-top:12px`)
      + button(link, w.open),
  });
  return { to: p.to, subject, text, html };
}

/** A short email about a tax invoice: what it is, the facts, one button. */
function taxMail(p, { subject, headline, intro, facts, link, cta, note }) {
  const L = langOf(p);
  const text = [headline, intro, '', ...facts.map(([k, v]) => `${k}: ${v}`), '', `${cta}: ${link}`, note && '', note].filter((l) => l !== null && l !== undefined && l !== false).join('\n');
  const html = page({ title: headline, preheader: intro, L,
    body: row(`<b style="font-size:22px">${esc(headline)}</b><br>${esc(intro)}`, 'padding-bottom:16px') + pairs(facts.map(([k, v]) => [esc(k), `<b>${esc(v)}</b>`]))
      + button(link, cta) + (note ? row(esc(note), `font-size:13px;color:${MUTED};padding-top:16px`) : '') });
  return { to: p.to, subject, text, html };
}

/** The emails of a new shop's way in (0014): applied → approved → set up → opened, or sent back, and the answers to its
    change requests. In the shop's language (payload.lang) once the shop exists; the application's answers stay Thai. */
const SHOP_SIGN_IN = {
  th: {
    passkey_added: ['มีการเพิ่ม passkey สำหรับเข้าเว็บร้าน', 'เพิ่งมีการเพิ่ม passkey ที่ใช้เข้าเว็บสำหรับร้านด้วยบัญชีนี้ได้'],
    passkey_removed: ['มีการลบ passkey ของเว็บร้าน', 'เพิ่งมีการลบ passkey ที่ใช้เข้าเว็บสำหรับร้านออกจากบัญชีนี้'],
    app_added: ['เปิดใช้แอปยืนยันของเว็บร้านแล้ว', 'การเข้าเว็บสำหรับร้านด้วยรหัสทางอีเมล ต้องใส่เลข 6 หลักจากแอปในมือถือด้วย'],
    app_changed: ['มีการเปลี่ยนแอปยืนยันของเว็บร้าน', 'เพิ่งมีการตั้งแอปยืนยันของเว็บสำหรับร้านใหม่ เลขจากแอปเดิมและรหัสสำรองชุดเดิมใช้ไม่ได้แล้ว'],
    app_removed: ['มีการเลิกใช้แอปยืนยันของเว็บร้าน', 'บัญชีนี้เข้าเว็บสำหรับร้านด้วยเลขจากแอปไม่ได้แล้ว ยังใช้ passkey ได้ตามเดิม'],
    codes_new: ['มีการขอรหัสสำรองของเว็บร้านชุดใหม่', 'รหัสสำรองชุดเดิมของเว็บสำหรับร้านใช้ไม่ได้แล้ว'],
    reset: ['ทีมงานล้างวิธีเข้าเว็บร้านของคุณแล้ว', 'ทีมงานล้าง passkey แอปยืนยัน และรหัสสำรองที่ใช้เข้าเว็บสำหรับร้านของบัญชีนี้ และออกจากเว็บร้านทุกเครื่องแล้ว'],
    next: 'เข้าเว็บร้านด้วยรหัสทางอีเมลอีกครั้ง แล้วตั้ง passkey หรือแอปยืนยันใหม่ทันที',
    odd: 'ถ้าไม่ใช่คุณ ให้เปิดหน้าการเข้าสู่ระบบของเว็บร้าน ลบสิ่งที่ไม่รู้จัก แล้วติดต่อทีมงานทันที',
    oddReset: 'ถ้าคุณไม่ได้ขอให้ล้าง ติดต่อทีมงานทันที', open: 'เปิดหน้าการเข้าสู่ระบบ', setUp: 'ตั้งวิธีเข้าใหม่' },
  en: {
    passkey_added: ['A passkey was added for the shop site', 'A passkey that opens the shop site was just added to this account.'],
    passkey_removed: ['A shop site passkey was removed', 'A passkey for the shop site was just removed from this account.'],
    app_added: ['Your authenticator app is on for the shop site', 'Signing in to the shop site with an emailed code now also takes the 6-digit number from the app on your phone.'],
    app_changed: ['The authenticator app for the shop site was changed', 'The authenticator app for the shop site was just set up again. Numbers from the old one and the old backup codes no longer work.'],
    app_removed: ['The authenticator app for the shop site was turned off', 'This account no longer opens the shop site with a number from the app. Your passkey still works.'],
    codes_new: ['New backup codes were made for the shop site', 'The old backup codes for the shop site no longer work.'],
    reset: ['Our team cleared how you sign in to the shop site', 'Our team cleared the passkeys, authenticator app and backup codes this account used for the shop site, and signed it out there on every device.'],
    next: 'Sign in to the shop site with an emailed code, then set up a passkey or an authenticator app right away.',
    odd: 'If this was not you, open the sign-in page of the shop site, remove anything you do not know, and contact our team right away.',
    oddReset: 'If you did not ask for this, contact our team right away.', open: 'Open the sign-in page', setUp: 'Set it up again' },
};
/* questions go to the help page, which says how to reach the team: nobody reads what is sent back to these emails (KickRent 3.4) */
const helpLine = (ctx, L) => (L === 'en' ? `Questions? See how to reach our team: ${ctx.siteUrl}/#/help` : `มีคำถาม ดูวิธีติดต่อทีมงานได้ที่ ${ctx.siteUrl}/#/help`);
function onboardMail(p, { shopUrl }, { subject, headline, lines, note, noteLabel, cta, link = `${shopUrl}`, team }) {
  const L = langOf(p), w = { ...SW[L], ...(team && { team }) };
  noteLabel ??= w.teamNote; cta ??= w.setUp; lines = lines.filter(Boolean);
  const text = [headline, '', ...lines, note && '', note && `${noteLabel}: ${note}`, link && '', link && `${cta}: ${link}`, '', w.team]
    .filter((l) => l !== null && l !== undefined && l !== false).join('\n');
  const html = page({
    title: headline,
    preheader: lines[0],
    L,
    body: row(`<b style="font-size:22px">${esc(headline)}</b>`, 'padding-bottom:12px')
      + lines.map((l) => row(esc(l), 'padding-bottom:8px')).join('')
      + (note ? row(`<div style="background:${SOFT};border-radius:12px;padding:14px 16px"><div style="font-size:12px;color:${MUTED}">${esc(noteLabel)}</div>${esc(note)}</div>`, 'padding:8px 0') : '')
      + (link ? button(link, cta) : '')
      + row(esc(w.team), `font-size:14px;color:${MUTED};padding-top:16px`),
  });
  return { to: p.to, subject, text, html };
}

/* ป้ายร้านแนะนำ: the link goes to the shop's own numbers */
const badgeMail = (p, ctx, m) => onboardMail(p, ctx, { ...m, lines: [...m.lines, ...(p.plus ? [langOf(p) === 'en' ? 'Your shop also left Recommended Plus. New bookings are not charged for it. Those made while you were in it still are, once the bikes are back.' : 'ร้านออกจากร้านแนะนำพลัสด้วย การจองใหม่ไม่คิดค่าพลัส ส่วนการจองที่เกิดระหว่างอยู่ในพลัสยังคิดเมื่อคืนรถแล้ว'] : [])], note: p.reason, noteLabel: langOf(p) === 'en' ? 'Reason' : 'เหตุผล', link: `${ctx.shopUrl}#/promote`, cta: langOf(p) === 'en' ? 'See the checks' : 'ดูเกณฑ์ของร้าน' });
const failingLines = (p, L) => (p.failing || []).map((f) => (L === 'en' ? `• ${f.name}: ${f.have} (needed: ${f.need})` : `• ${f.name}: ${f.have} (ต้องได้: ${f.need})`));
const dayText = (iso, L) => new Date(`${iso}T12:00:00+07:00`).toLocaleDateString(L === 'en' ? 'en-GB' : 'th-TH-u-ca-gregory', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' });

/* the back office team's emails: the reason, a line for "wasn't expecting this", the back office's address (ADMIN_URL
   when it has its own, server/admin/app.js puts it in the payload) */
const STW = {
  th: { reason: 'เหตุผล', open: 'เปิดหลังบ้าน', team: `ทีมงาน ${BRAND}`, odd: 'ถ้าคุณไม่ได้คาดว่าจะได้รับอีเมลนี้ แจ้งทีมงานทันที', keys: 'ดู passkey ของบัญชี' },
  en: { reason: 'Reason', open: 'Open the back office', team: `The ${BRAND} team`, odd: 'If you did not expect this email, tell the team at once.', keys: 'See this account\'s passkeys' },
};
const setupTime = (at, en) => (at ? new Date(at) : new Date()).toLocaleString(en ? 'en-GB' : 'th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
/* what stands for a contact in a chat, kept in Thai, as an English email says it */
const HIDDEN_WORDS = [[HIDDEN_CONTACT, '[contact hidden]'], [HIDDEN_LINK, '[link hidden]'], ['[ซ่อนช่องทางติดต่อ]', '[contact hidden]']];
/* the kinds of pay.team_alerts, and what each matter is: [Thai, English] */
const MONEY_ALERT = {
  review: [['มีเงินเข้าที่รอคนตรวจ', 'ระบบยังไม่ยืนยันการจองและไม่คืนเอง'], ['Money came in that needs checking', 'No booking was confirmed and nothing goes back by itself.']],
  refund: [['มีการคืนเงินที่ต้องให้คนทำ', 'ระบบหยุดรายการเหล่านี้ไว้แล้ว ลูกค้ายังไม่ได้เงินคืน'], ['Refunds need a person', 'They are stopped. The customers do not have their money back yet.']],
  approval: [['มีเงินออกรออนุมัติ', 'ผ่านเมื่อเจ้าของอนุมัติ หรือ admin อื่นครบ 2 คน ขึ้นวันใหม่ไม่ส่งเอง'], ['Money going out waits for approval', 'It goes once the owner, or two other admins, approve it. A new day does not send it.']],
  paused: [['พักการส่งเงินคืน', 'ผู้ให้บริการไม่รับหรือไม่ตอบหลายรายการติดกัน ตรวจว่ายอดคงเหลือพอ เติมแล้วระบบส่งต่อเอง'], ['Refunds are paused', 'The provider refused or did not answer several in a row. Check that the balance is enough: once it is, they go on by themselves.']],
  dispute: [['ลูกค้าโต้แย้งรายการกับธนาคาร', 'ที่ยังไม่ได้คืน ระบบหยุดไว้ให้คนตัดสิน ที่คืนไปแล้ว ส่งหลักฐานการคืนโต้กลับ'], ['A customer disputed a payment', 'What has not gone back is stopped for a person to decide. What has: answer the dispute with proof of the refund.']],
  books: [['เทียบยอดกับผู้ให้บริการไม่ตรง', 'ระบบไม่แก้เงินหรือการจองเอง'], ["The books do not match the provider's", 'Nothing is changed by itself.']],
  unread: [['มีเรื่องจากผู้ให้บริการที่ระบบอ่านไม่ออก', 'ดูรายละเอียดที่ประวัติการแก้ไข'], ['Something from the provider could not be read', 'The details are in the history of changes.']],
  stuck: [['งานเรื่องเงินค้าง', 'ระบบยังลองต่อ ถ้าไม่หายใน 1 ชั่วโมง ให้แจ้งผู้พัฒนา'], ['Payment work is stuck', 'It is still being tried. If it does not clear within an hour, tell the developer.']],
  decided: [['มีการตัดสินเรื่องเงิน', 'ถ้าไม่ถูกต้อง กดหยุดเงินออกในค่าตั้งค่ากลางได้ทันที'], ['A decision about money was made', 'If it is not right, stop money going out in the settings at once.']],
  back: [['งานเรื่องเงินกลับมาทำงานแล้ว', 'ไม่ต้องทำอะไร ระบบกำลังตามงานที่ค้างระหว่างนั้นเอง'], ['Payment work is running again', 'Nothing to do. What was waiting meanwhile is being caught up with.']],
  no_result: [['ส่งคืนแล้วยังไม่รู้ผลเกิน 1 วัน', 'ระบบยังถามผู้ให้บริการต่อ และไม่ส่งซ้ำ ลูกค้ายังไม่ได้รับอีเมลว่าคืนแล้ว สอบถามผู้ให้บริการได้เลย เราเตือนวันละครั้งจนกว่าจะรู้ผล'], ['No result of a refund for over 1 day', 'The provider is still being asked, and nothing is sent twice. The customers have not been told that it went back. Ask the provider. This comes once a day until the result is known.']],
  money_in: [['เงินเข้าแล้วแต่ระบบยังตัดสินไม่ได้', 'ระบบยังลองต่อ การจองยังไม่เปลี่ยน ถ้าไม่หายใน 10 นาที ให้แจ้งผู้พัฒนา'], ['Money came in and is not dealt with yet', 'It is still being tried, and the booking has not changed. If it does not clear within 10 minutes, tell the developer.']],
  false_message: [['มีการแจ้งปลอมส่งเข้ามา', 'ไม่ต้องทำอะไร ถ้ายังมีต่อเนื่องหลายชั่วโมง ให้แจ้งผู้พัฒนา'], ['False payment messages came in', 'Nothing to do. If they keep coming for hours, tell the developer.']],
};
const MONEY_WHAT = {
  review: ['ยอดไม่ตรงหรือไม่รู้ว่าเป็นของการจองไหน', 'Another amount, or no booking of ours'], over_cap: ['เกินเพดานของวัน', "Over the day's cap"], off_rule: ['คืนนอกกติกา', 'Outside the rules'], retry: ['สั่งลองคืนใหม่', 'To be tried again'], not_refunded: ['ยืนยันว่ายังไม่ได้คืน', 'Confirmed as not refunded'],
  dispute: ['คืนต่อหลังลูกค้าโต้แย้ง', 'To be refunded in spite of a dispute'], close: ['ปิดเรื่องโต้แย้งโดยไม่คืน', 'A dispute to be closed with no refund'], failed_three: ['คืนไม่ผ่านครบ 3 ครั้ง', 'Failed three times'], cannot: ['ผู้ให้บริการไม่ให้คืนครบ 3 ครั้ง', 'Refused by the provider three times'], over_days: ['จ่ายมานานเกินที่คืนผ่านผู้ให้บริการได้', 'Paid too long ago to be refunded there'],
  refund_twice: ['ผู้ให้บริการแจ้งว่าคืนสำเร็จ ทั้งที่ทีมงานโอนไปแล้ว ลูกค้าอาจได้สองทาง', 'The provider says that its refund went through after the team had transferred it: the customer may have it twice'],
  manual: ['รอทีมงานโอนเอง', 'To be transferred by the team'], manual_cannot: ['คืนผ่านผู้ให้บริการไม่ได้ รอทีมงานโอนเอง', 'Cannot be refunded there: to be transferred by the team'], mismatch: ['ผลการคืนไม่ตรงกับที่ส่ง', 'The refund is not as it was sent'], unknown: ['คืนแล้วไม่รู้ผลเกิน 11 ชั่วโมง', 'No answer about a refund for over 11 hours'],
  refund_not_planned: ['ยอดที่เข้าไม่เท่ากับยอดที่ต้องคืน ต้องหาสาเหตุก่อน', 'What came in is not what is owed: find out why first'], refund_conflict: ['ผลการคืนที่จบแล้วเปลี่ยนไป', 'The end of a refund has changed'], refund_not_ours: ['มีการคืนที่ไม่ได้มาจากระบบ', 'A refund that this system did not make'],
  sending_paused: ['พักการส่งทั้งหมด', 'All of them wait'], before_refund: ['โต้แย้งก่อนเราส่งคืน', 'Disputed before we refunded'], after_refund: ['โต้แย้งทั้งที่คืนไปแล้วหรือกำลังคืน', 'Disputed although refunded, or on its way'], disputed: ['โต้แย้งเงินที่ใช้กับการจองแล้ว', 'Disputed, and used for a booking'], unknown_payment: ['โต้แย้งเงินที่จับคู่กับก้อนของเราไม่ได้', 'Disputed, and of no payment of ours'],
  not_here: ['ผู้ให้บริการมีรายการที่เราไม่มี', 'The provider has one that we do not'], not_there: ['เรามีรายการที่ผู้ให้บริการไม่มี', 'We have one that the provider does not'], not_there_used: ['ใช้กับการจองแล้ว แต่ผู้ให้บริการไม่มีเงินก้อนนี้ การจองยังไม่ถูกยกเลิก', 'Used for a booking, and the provider has no such payment. The booking still stands'], not_there_refund: ['รอคืนลูกค้า แต่ผู้ให้บริการไม่มีเงินก้อนนี้ ระบบหยุดการคืนไว้', 'To be refunded, and the provider has no such payment. The refund is stopped'], not_received: ['หยุดคืน เพราะผู้ให้บริการไม่มีเงินก้อนนี้', 'Stopped: the provider has no such payment'], undecided: ['ลองตัดสินมาเกิน 2 นาทีแล้ว', 'Tried for over 2 minutes'], amount: ['ยอดไม่ตรงกัน', 'Another amount'], state: ['ผู้ให้บริการคืนไปแล้ว แต่เราคิดว่าไม่สำเร็จ', 'Refunded there, and failed by our books'], unread: ['มีรายการบัญชีที่อ่านไม่ออก', 'Entries that could not be read'], new_type: ['รายการบัญชีชนิดใหม่ที่ไม่รู้จัก', 'An entry of a kind we do not know'],
  no_result: ['ส่งคืนไปเกิน 1 วันแล้ว ยังไม่รู้ผล', 'Sent over a day ago, no result yet'], doubtful: ['รายการจ่ายที่อ่านไม่ออก', 'A payment that could not be read'], message_unread: ['การแจ้งที่อ่านไม่ออก', 'A message that could not be read'], message_differs: ['แจ้งเรื่องเดิมด้วยข้อมูลที่ต่างไป', 'The same message again, saying something else'], stuck: ['ทำซ้ำหลายครั้งแล้วยังไม่สำเร็จ', 'Tried many times without success'],
  link_refused: ['สร้างลิงก์จ่ายเงินไม่ได้ ลูกค้าจ่ายค่าจองไม่ได้', 'No payment link could be made: a customer cannot pay'], link_left_open: ['ลิงก์ที่เลิกใช้แล้วยังเปิดอยู่ ระบบสั่งปิดแล้ว', 'A link given up on was open: it is being closed'], runner: ['ตัวทำงานเรื่องเงินหยุดนิ่งเกิน 10 นาที', 'The payment worker has been silent for over 10 minutes'],
  runner_told: ['รับแจ้งเงินเข้าหยุดนิ่งเกิน 2 นาที ลูกค้าที่จ่ายแล้วยังไม่ได้รับการยืนยัน', 'Payments coming in have not been handled for over 2 minutes: customers who paid are not confirmed yet'], runner_stop: ['งานหยุดรับเงินหยุดนิ่งเกิน 2 นาที ปุ่มหยุดรับเงินอาจยังไม่มีผลกับลิงก์ที่เปิดอยู่', 'The stop on taking money has not been looked at for over 2 minutes: open links may still take money'],
  decided_review: ['สั่งคืนเงินที่รอตรวจ', 'To refund money that was being checked'], decided_off_rule: ['สั่งคืนนอกกติกา', 'To refund outside the rules'], decided_retry: ['สั่งลองคืนใหม่', 'To try a refund again'], decided_cannot: ['ยืนยันว่าคืนผ่านผู้ให้บริการไม่ได้', 'Confirmed: cannot be refunded there'], decided_manual: ['ย้ายไปรอทีมงานโอนเอง', "Moved to the team's own transfers"],
  decided_not_refunded: ['ยืนยันว่ายังไม่ได้คืน', 'Confirmed as not refunded'], decided_close: ['ปิดเรื่องโต้แย้งโดยไม่คืน', 'A dispute closed with no refund'], decided_dispute_done: ['จบเรื่องโต้แย้งแล้ว', 'A dispute was seen to'], decided_reopen: ['เปิดเรื่องโต้แย้งกลับมา', 'A dispute opened again'], decided_refund_anyway: ['คืนต่อหลังลูกค้าโต้แย้ง', 'To refund in spite of a dispute'],
};
const MONEY_SETTING = { 'money.collect_on': 'Taking booking fees', 'money.send_on': 'Sending refunds', 'money.refund_day_cap': 'Automatic refunds a day', 'money.refund_days': 'Days a payment can be refunded through the provider', 'money.late_minutes': 'Minutes a late payment is still taken' };
/* the emails the database writes itself (sys.tell_admins, 0123) do not carry the back office's address */
const backOffice = (ctx) => (process.env.ADMIN_URL ? `${process.env.ADMIN_URL.replace(/\/+$/, '')}/admin/` : `${ctx.siteUrl}/admin/`);
const staffMail = (p, ctx, { link = p.adminUrl || backOffice(ctx), lines, cta, ...m }) => {
  const w = STW[langOf(p)];
  return onboardMail(p, ctx, { ...m, lines: [...lines, w.odd], note: p.note, noteLabel: w.reason, cta: cta || w.open, link, team: w.team });
};

/* ---------- trips and activities (0024, server/routes/tours.js): pay the organiser on the day ---------- */
const TW = {
  th: { ref: 'หมายเลขการจอง', pin: 'รหัส PIN (แจ้งผู้จัดตอนขึ้นเรือ/เริ่มทริป)', when: 'วันและเวลา', meet: 'จุดนัดพบ', pickup: 'รับที่', who: 'ผู้เดินทาง', note: 'ฝากถึงผู้จัด',
    organiser: 'ผู้จัด', tel: 'โทร', total: 'ยอดที่จ่ายผู้จัดวันเดินทาง', payDay: 'จ่ายที่ผู้จัดในวันเดินทาง ไม่ต้องจ่ายตอนนี้', group: 'เหมาทั้งกลุ่ม',
    people: (a, c, g) => (g ? `${a + c} คน (เหมา)` : `ผู้ใหญ่ ${a}${c ? ` · เด็ก ${c}` : ''}`), freeUntil: (w) => `ยกเลิกฟรีได้ถึง ${w} หลังจากนั้นติดต่อผู้จัด`,
    view: 'ดูการจองทริป', more: 'ดูทริปอื่น', ideas: 'ทริปใกล้ที่คุณเช่ารถ', ideasNote: 'จ่ายที่ผู้จัดวันเดินทาง จองในเว็บได้เลย', from: 'เริ่ม', perPerson: '/คน', perGroup: '/กลุ่ม',
    tip: 'แสดงหมายเลขการจองและ PIN กับผู้จัด ไปถึงจุดนัดพบก่อนเวลาออกเดินทาง 15 นาที', reason: 'เหตุผล', guest: 'ลูกค้า', email: 'อีเมล', open: 'ดูรายชื่อของรอบนี้' },
  en: { ref: 'Booking number', pin: 'PIN (give it to the organiser when you start)', when: 'Date and time', meet: 'Meeting point', pickup: 'Pick-up at', who: 'Travellers', note: 'Note to the organiser',
    organiser: 'Organiser', tel: 'Phone', total: 'Pay the organiser on the day', payDay: 'Pay the organiser on the day: nothing to pay now', group: 'Private group',
    people: (a, c, g) => (g ? `${count(a + c, 'person')} (private)` : `${count(a, 'adult')}${c ? ` · ${count(c, 'child')}` : ''}`), freeUntil: (w) => `Free cancellation until ${w}; after that, contact the organiser`,
    view: 'View trip booking', more: 'See other trips', ideas: 'Trips near where you rent', ideasNote: 'Pay the organiser on the day; book on the site', from: 'from', perPerson: '/person', perGroup: '/group',
    tip: 'Show your booking number and PIN to the organiser, and be at the meeting point 15 minutes early.', reason: 'Reason', guest: 'Guest', email: 'Email', open: 'See the list for this departure' },
};
/** p: mailOf in server/routes/tours.js · shop: the organiser's copy (guest details, no PIN) */
function tourMail(p, { siteUrl, shopUrl }, { subject, headline, intro, cancelled = false, shop = false, safe = false }) {
  const L = langOf(p), w = TW[L], g = p.pricing === 'group';
  const link = shop ? `${shopUrl}#/tours` : `${siteUrl}/#/tours/booking/${encodeURIComponent(p.ref)}`;
  const at = `${when(p.startAt, L)}${p.end ? (L === 'th' ? ` ถึง ${p.end} น.` : `–${p.end}`) : ''}${p.label ? ` · ${p.label}` : ''}`;
  const freeCancel = !cancelled && !shop && p.freeCancelUntil && new Date(p.freeCancelUntil) > new Date() ? w.freeUntil(when(p.freeCancelUntil, L)) : null;
  const rows = [[w.when, esc(at)], [w.meet, esc(p.meeting)], p.pickupAddress && [w.pickup, esc(p.pickupAddress)], [w.who, esc(w.people(p.adults, p.children, g))],
    p.note && [w.note, esc(p.note)], shop && p.guest && [w.guest, `${esc(p.guest.name)}${p.guest.country ? ` (${esc(p.guest.country)})` : ''}`],
    shop && p.guest?.phone && [w.tel, esc(p.guest.phone)], shop && p.guest?.email && [w.email, esc(p.guest.email)],
    !shop && [w.organiser, `${esc(p.shop.name)}${p.shop.phone ? ` · <a href="tel:${esc(p.shop.phone)}" style="color:${ORANGE}">${esc(p.shop.phone)}</a>` : ''}${reachHTML(p.shop.contact, L)}`],
    cancelled && p.cancelReason && [w.reason, esc(p.cancelReason)], [w.total, baht(p.total), true]];
  const codes = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT};border-radius:12px"><tr>
      <td style="padding:14px 16px"><div style="font-size:12px;color:${MUTED}">${esc(w.ref)}</div><div style="font-size:20px;font-weight:800;font-family:Menlo,Consolas,monospace">${esc(p.ref)}</div></td>
      ${p.pin ? `<td style="padding:14px 16px"><div style="font-size:12px;color:${MUTED}">${esc(w.pin)}</div><div style="font-size:20px;font-weight:800;font-family:Menlo,Consolas,monospace;letter-spacing:4px">${esc(p.pin)}</div></td>` : ''}</tr></table>`;
  const html = page({ L, title: headline, preheader: `${p.title} · ${at}`,
    body: row(`<b style="font-size:22px">${esc(headline)}</b><br>${esc(intro)}`, 'padding-bottom:20px') + row(codes, 'padding-bottom:8px')
      + heading(p.title) + pairs(rows)
      + (cancelled || shop ? '' : row(esc(w.payDay), `font-size:14px;color:${MUTED};padding-top:8px`))
      + (freeCancel ? row(esc(freeCancel), `font-size:14px;color:${MUTED}`) : '')
      + (cancelled || shop ? '' : row(esc(w.tip), 'font-size:14px;padding-top:12px'))
      + (safe ? row(`<b>${esc(SAFE_PAY[L])}</b>`, `font-size:14px;color:${MUTED}`) : '')
      + button(link, shop ? w.open : w.view) });
  const text = [intro, '', `${w.ref}: ${p.ref}`, p.pin && `${w.pin}: ${p.pin}`, '', p.title, `${w.when}: ${at}`, `${w.meet}: ${p.meeting}`, p.pickupAddress && `${w.pickup}: ${p.pickupAddress}`,
    `${w.who}: ${w.people(p.adults, p.children, g)}`, p.note && `${w.note}: ${p.note}`, shop && p.guest && `${w.guest}: ${[p.guest.name, p.guest.phone, p.guest.email].filter(Boolean).join(' · ')}`,
    !shop && `${w.organiser}: ${p.shop.name}${p.shop.phone ? ` · ${p.shop.phone}` : ''}`, ...(shop ? [] : reachText(p.shop.contact, L)), safe && SAFE_PAY[L], cancelled && p.cancelReason && `${w.reason}: ${p.cancelReason}`,
    `${w.total}: ${baht(p.total)}`, freeCancel, '', `${shop ? w.open : w.view}: ${link}`].filter((l) => l !== null && l !== undefined && l !== false).join('\n');
  return { to: p.to, subject, text, html };
}
/** trip ideas under the pickup reminder: payload.trips [{ title, price, pricing, url }] (server/reminders.js, only when the traveller wants them) */
function tripIdeas(p, { siteUrl }) {
  if (!p.trips?.length) return null;
  const L = langOf(p), w = TW[L];
  const price = (t) => `${w.from} ${baht(t.price)}${t.pricing === 'group' ? w.perGroup : w.perPerson}`;
  return {
    html: heading(w.ideas) + row(p.trips.map((t) => `<div style="padding:6px 0"><a href="${esc(siteUrl + t.url)}" style="color:${INK};font-weight:700;text-decoration:none">${esc(t.title)}</a><br><span style="font-size:13px;color:${MUTED}">${esc(t.shop)} · ${price(t)}</span></div>`).join('')
      + `<div style="font-size:12px;color:${MUTED};padding-top:4px">${esc(w.ideasNote)}</div>`),
    text: [`${w.ideas}:`, ...p.trips.map((t) => `- ${t.title} (${t.shop}, ${price(t)}): ${siteUrl}${t.url}`)].join('\n'),
  };
}

/** add-ons still to add under the pickup reminder (0025): payload.extras [{ name, price, per }], link to the booking with the
    add-ons panel open (#/trips/<ref>?add=1) · same switch as the trip ideas */
function addonIdeas(p, { siteUrl }) {
  if (!p.extras?.length) return null;
  const en = langOf(p) === 'en', url = `${siteUrl}/#/trips/${encodeURIComponent(p.ref)}?add=1`;
  const head = en ? 'You can still add' : 'ยังเพิ่มได้ก่อนรับรถ', cta = en ? 'Add extras' : 'เพิ่มบริการเสริม';
  const h = p.addonsCutoffHours ?? 2;   // ค่าตั้งค่ากลาง › การจอง (0061), put in the payload by server/reminders.js
  const note = en ? `Pay at the shop at pick-up. You can add them until ${count(h, 'hour')} before.` : `จ่ายที่ร้านตอนรับรถ เพิ่มได้ถึง ${h} ชั่วโมงก่อนรับรถ`;
  const price = (a) => (a.price ? `${baht(a.price)}${a.per === 'day' ? (en ? '/day' : '/วัน') : ''}` : (en ? 'free' : 'ฟรี'));
  return {
    html: heading(head) + row(p.extras.map((a) => `<div style="padding:4px 0">${esc(a.name)} <span style="color:${MUTED}">· ${price(a)}</span></div>`).join('')
      + `<div style="font-size:12px;color:${MUTED};padding-top:4px">${esc(note)}</div>`) + button(url, cta),
    text: [`${head}:`, ...p.extras.map((a) => `- ${a.name} (${price(a)})`), note, `${cta}: ${url}`].join('\n'),
  };
}
/** several blocks under one email */
const joinMore = (...parts) => { const x = parts.filter(Boolean); return x.length ? { html: x.map((m) => m.html).join(''), text: x.map((m) => m.text).join('\n\n') } : null; };

/* the hand-over emails (0054): fuel as a quarter, the documents checked, the deposit, one line per bike */
const FUEL_WORD = { th: ['หมด', '1/4', '1/2', '3/4', 'เต็ม'], en: ['empty', '1/4', '1/2', '3/4', 'full'] };
const DOC_WORD = { th: { id_card: 'บัตรประชาชน', passport: 'พาสปอร์ต', licence_th: 'ใบขับขี่ไทย', licence_intl: 'ใบขับขี่สากล (IDP)', licence_home: 'ใบขับขี่ประเทศของลูกค้า' },
  en: { id_card: 'ID card', passport: 'passport', licence_th: 'Thai driving licence', licence_intl: 'international driving permit', licence_home: 'home driving licence' } };
const DEPOSIT_WORD = { th: { cash: 'เงินสด', transfer: 'โอน', passport: 'ฝากพาสปอร์ตไว้ที่ร้าน', none: 'ไม่เก็บมัดจำ' },
  en: { cash: 'cash', transfer: 'bank transfer', passport: 'passport left with the shop', none: 'no deposit' } };
const docsText = (list, L) => list.map((d) => DOC_WORD[L][d] || d).join(' + ');
const depositText = (h, L) => (h.depositAmount > 0 ? `${baht(h.depositAmount)} · ${DEPOSIT_WORD[L][h.depositMethod]}` : DEPOSIT_WORD[L][h.depositMethod]);
const handBike = (x, stage, L) => {
  const en = L === 'en', km = (v) => `${Number(v).toLocaleString(en ? 'en-GB' : 'th-TH')} ${en ? 'km' : 'กม.'}`;
  const label = `${en ? 'Bike' : 'รถคันที่'} ${x.slot + 1}${x.plate ? ` · ${x.plate}` : ''}`;
  const plain = stage === 'out'
    ? `${km(x.outKm)} · ${en ? 'fuel' : 'น้ำมัน'} ${FUEL_WORD[L][x.outFuel]}${x.outMarks ? ` · ${en ? 'marks already there' : 'รอยเดิม'}: ${x.outMarks}` : ''}`
    : `${km(x.inKm)} (+${Number(x.inKm - x.outKm).toLocaleString(en ? 'en-GB' : 'th-TH')}) · ${en ? 'fuel' : 'น้ำมัน'} ${FUEL_WORD[L][x.inFuel]}${x.inDamage ? ` · ${en ? 'damage' : 'ความเสียหาย'}: ${x.inDamage}` : ''}`;
  return [label, esc(plain), plain];
};

/* what became of a paid booking fee, for the traveller only: payload.fee { paid, refund } (booking.queue_guest_mail, 0093).
   A refund goes out by itself (pay/refunds.js), and another email says when it was sent: here it is on its way, never sent. Pretended
   (payload.feePretend, a test machine): said so, there is no money */
const refundSaid = (amount, pretend, en) => `${baht(amount)} ${pretend ? (en ? '(pretended, no real money)' : '(จำลอง ไม่มีเงินจริง)') : (en ? '(being refunded the way you paid)' : '(กำลังคืนเข้าช่องทางที่จ่าย)')}`;
/** each way by itself: what the provider sends back, what the team transfers (hand, 0148) and what was only pretended. "The way you paid" is said of the first alone */
/** the difference of new dates: to the card, and by the team where that payment is too old for it */
const partSaid = ({ amount, hand = 0 }, en) => [amount > hand && (en ? `We are refunding the ${baht(amount - hand)} difference to the card you paid with` : `เรากำลังคืนส่วนต่าง ${baht(amount - hand)} เข้าบัตรที่คุณจ่าย`),
  hand > 0 && (en ? `Our team will transfer ${baht(hand)} to the bank account you give on your booking page` : `ทีมงานจะโอนคืน ${baht(hand)} เข้าบัญชีที่คุณใส่ในหน้าการจอง`)].filter(Boolean).join(' · ');
const waysSaid = (amount, { hand = 0, pretend = 0, back = 0 } = {}, en) => [back > 0 && `${baht(back)} ${en ? '(already refunded)' : '(คืนไปแล้ว)'}`, amount > hand + pretend + back && refundSaid(amount - hand - pretend - back, false, en),
  hand > 0 && (en ? `${baht(hand)} (our team transfers it to the bank account you give on your booking page)` : `${baht(hand)} (ทีมงานโอนเข้าบัญชีที่คุณใส่ในหน้าการจอง)`), pretend > 0 && refundSaid(pretend, true, en)].filter(Boolean).join(' · ');
/** when they have it, for the ways there are */
const timeOf = (amount, { hand = 0, pretend = 0, back = 0 } = {}, en, time = REFUND_TIME) => [amount > hand + pretend + back && time[en ? 'en' : 'th'], hand > 0 && HAND_REFUND_TIME[en ? 'en' : 'th']].filter(Boolean).join(' · ');
const payoutFacts = (p, en) => [[en ? 'Amount' : 'ยอดที่คืน', p.amount && baht(p.amount)], [en ? 'Account' : 'บัญชี', p.last4 && (en ? `${p.bank}, ending ${p.last4}` : `${p.bank} ลงท้าย ${p.last4}`)], [en ? 'Booking number' : 'หมายเลขการจอง', p.ref], [en ? 'Shop' : 'ร้าน', p.shop.name]].filter(([, v]) => v);
/* closed: their account here is gone, so they reach the team and not the booking's page */
const CLOSED_ASK = (en, amount, failed) => (en ? `${failed ? 'The bank did not accept our transfer, so your' : 'Your'} refund of ${amount} is still with us. Your account on our site is closed, so please contact our team through the help page. We will confirm who you are first, and never ask for a password or a code.`
  : `${failed ? 'ธนาคารไม่รับการโอน ' : ''}เงินคืน ${amount} ของคุณยังอยู่กับเรา บัญชีเว็บของคุณปิดไปแล้ว จึงขอให้ติดต่อทีมงานจากหน้าช่วยเหลือ เราจะยืนยันตัวคุณก่อน และไม่ขอรหัสผ่านหรือรหัสยืนยัน`);
const payoutWay = (p, ctx, cta, en) => (p.closed ? { link: `${ctx.siteUrl}/#/help`, cta: en ? 'Contact our team' : 'ติดต่อทีมงาน' } : { link: payoutLink(p, ctx), cta });
/** what had changed of a refund when its transfer was written down (pay.transfer_why, 0157) */
const TRANSFER_WHY = { account_changed: ['ลูกค้าเปลี่ยนบัญชีแล้ว', 'the customer had changed the account'], said_failed: ['เคยบันทึกว่าโอนไม่สำเร็จ', 'it had been recorded as failed'], approval_lapsed: ['คำอนุมัติเลิกนับแล้ว', 'its approval no longer counted'],
  disputed: ['ลูกค้าโต้แย้งกับธนาคาร', 'the customer disputed the payment'], refunded: ['คืนผ่านผู้ให้บริการแล้วหรือกำลังคืน', 'the provider had refunded it, or was doing so'], transferred: ['มีคนบันทึกว่าโอนไปแล้ว', 'a transfer had already been recorded'], cancelled: ['รายการถูกยกเลิกแล้ว', 'it had been called off'] };
const payoutLink = (p, ctx) => `${ctx.siteUrl}/#/trips/${encodeURIComponent(p.ref)}`;
const feeNews = (p, en) => {
  if (!p.fee?.paid) return null;
  const [k, v] = p.fee.refund ? [en ? 'Booking fee refund' : 'ค่าจองที่คืนให้คุณ', p.feePretend ? refundSaid(p.fee.refund, true, en) : waysSaid(p.fee.refund, p.fee, en)]
    : [en ? 'Booking fee' : 'ค่าจอง', en ? `${baht(p.fee.paid)}, not refunded` : `${baht(p.fee.paid)} ไม่คืน`];
  return [k, `<b>${v}</b>`, v];
};

const TEMPLATES = {
  'email.sign_in_code': (p) => {
    const mins = minutesLeft(p, 10);
    if (langOf(p) === 'en') return {
      to: p.to,
      subject: `Your ${BRAND} sign-in code: ${p.code}`,
      text: `Your ${BRAND} sign-in code is ${p.code}\nIt works for ${count(mins, 'minute')}.\n\nIf you didn't ask for this code, you don't need to do anything; your account is safe. Never share this code with anyone.`,
      html: page({
        L: 'en',
        title: 'Sign-in code',
        preheader: `Your code is ${p.code}`,
        body: row(`Use this code to sign in to ${BRAND}`, 'padding-bottom:20px')
          + row(`<div style="display:inline-block;font-size:34px;font-weight:800;letter-spacing:10px;padding:14px 22px;border-radius:12px;background:${SOFT};font-family:Menlo,Consolas,monospace">${esc(p.code)}</div>`, 'text-align:center;padding:8px 0 24px')
          + row(`The code works for ${count(mins, 'minute')}.<br>If you didn't ask for this code, you don't need to do anything; your account is safe. Never share this code with anyone.`, `font-size:14px;color:${MUTED}`),
      }),
    };
    return {
      to: p.to,
      subject: `รหัสเข้าสู่ระบบ ${BRAND}: ${p.code}`,
      text: `รหัสเข้าสู่ระบบ ${BRAND} ของคุณคือ ${p.code}\nใช้ได้ภายใน ${mins} นาที\n\nถ้าคุณไม่ได้ขอรหัสนี้ ไม่ต้องทำอะไร บัญชีของคุณยังปลอดภัย และอย่าบอกรหัสนี้กับใคร`,
      html: page({
        title: 'รหัสเข้าสู่ระบบ',
        preheader: `รหัสของคุณคือ ${p.code}`,
        body: row(`ใช้รหัสนี้เพื่อเข้าสู่ระบบ ${BRAND}`, 'padding-bottom:20px')
          + row(`<div style="display:inline-block;font-size:34px;font-weight:800;letter-spacing:10px;padding:14px 22px;border-radius:12px;background:${SOFT};font-family:Menlo,Consolas,monospace">${esc(p.code)}</div>`, 'text-align:center;padding:8px 0 24px')
          + row(`รหัสใช้ได้ภายใน ${mins} นาที<br>ถ้าคุณไม่ได้ขอรหัสนี้ ไม่ต้องทำอะไร บัญชีของคุณยังปลอดภัย และอย่าบอกรหัสนี้กับใคร`, `font-size:14px;color:${MUTED}`),
      }),
    };
  },

  /* booking emails: what was booked, where and how much, in the same parts; each adds its own news at the top */
  /* movedFrom: from a shop that had no bike (0093). The one email about it: the first booking, the new one, and the fee that went along */
  'email.booking_confirmed': (p, ctx) => bookingMail(p, ctx, p.movedFrom ? (langOf(p) === 'en' ? {
    subject: `Booking moved to ${p.shop.name} · ${p.ref} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: `${p.shop.name} · pick-up ${when(p.pickAt, 'en')}`,
    headline: 'Your booking has moved to another shop',
    intro: `${p.movedFrom.shop} couldn't give you the bike and cancelled booking ${p.movedFrom.ref}. ${p.byTeam ? 'Our team moved you to' : 'You moved to'} ${p.shop.name}. Use the booking number and PIN below; the old ones no longer work.`,
    news: [p.fee?.paid && ['Booking fee', `${baht(p.fee.paid)}, already paid, nothing more`, `${baht(p.fee.paid)}, already paid, nothing more`]],
    rules: true, safe: true,
  } : {
    subject: `ย้ายการจองไป ${p.shop.name} แล้ว · ${p.ref} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: `${p.shop.name} · รับรถ ${when(p.pickAt)}`,
    headline: 'ย้ายการจองไปร้านใหม่แล้ว',
    intro: `${withShopWord(p.movedFrom.shop)}จัดรถให้ไม่ได้และเป็นฝ่ายยกเลิกการจอง ${p.movedFrom.ref} ${p.byTeam ? 'ทีมงานย้ายให้คุณไปที่' : 'คุณย้ายไปที่'}${withShopWord(p.shop.name)} ใช้หมายเลขการจองและ PIN ด้านล่าง ของเดิมใช้ไม่ได้แล้ว`,
    news: [p.fee?.paid && ['ค่าจอง', `${baht(p.fee.paid)} จ่ายแล้ว ไม่เสียเพิ่ม`, `${baht(p.fee.paid)} จ่ายแล้ว ไม่เสียเพิ่ม`]],
    rules: true, safe: true,
  }) : langOf(p) === 'en' ? {
    subject: `Booking confirmed ${p.ref} · ${p.shop.name} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: `${p.shop.name} · pick-up ${when(p.pickAt, 'en')}`,
    headline: p.late ? 'We received your payment. Your booking is confirmed' : 'Your booking is confirmed',
    intro: p.late ? `Your payment came in after the time to pay, and the bikes were still free, so we confirmed your booking at ${p.shop.name}. You do not need to pay the booking fee again.` : `${p.shop.name} has your bike ready.`,
    rules: true, safe: true,
  } : {
    subject: `ยืนยันการจอง ${p.ref} · ${p.shop.name} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: `${p.shop.name} · รับรถ ${when(p.pickAt)}`,
    headline: p.late ? 'ได้รับเงินแล้ว ยืนยันการจองให้คุณแล้ว' : 'การจองของคุณได้รับการยืนยันแล้ว',
    intro: p.late ? `เงินของคุณเข้าหลังหมดเวลาจ่าย แต่รถยังว่างอยู่ เราจึงยืนยันการจองที่${withShopWord(p.shop.name)}ให้คุณแล้ว ไม่ต้องจ่ายค่าจองอีก` : `${withShopWord(p.shop.name)} เตรียมรถไว้ให้คุณแล้ว`,
    rules: true, safe: true,
  }),
  'email.booking_dates_changed': (p, ctx) => {
    const L = langOf(p), en = L === 'en';
    const was = `${when(p.before.pickAt, L)} – ${when(p.before.returnAt, L)}`, now = `${when(p.pickAt, L)} – ${when(p.returnAt, L)}`;
    /* what they pay in all, as the total below: the rent and the fee really paid, before the difference and with it */
    const fee = p.bookingFee?.amount ?? 0, sum = p.total + fee, back = p.feeBack, had = p.before.total + fee - (p.topUp || 0) + (back?.amount || 0);
    const diff = sum !== had && `${baht(had)} → ${baht(sum)} (${sum > had ? (en ? 'up' : 'เพิ่ม') : (en ? 'down' : 'ลด')} ${baht(Math.abs(sum - had))})`;
    const news = [
      [en ? 'Old dates' : 'วันเดิม', `<s>${was}</s>`, was],
      [en ? 'New dates' : 'วันใหม่', `<b>${now}</b>`, now],
      diff && [en ? 'Price' : 'ราคา', diff.replace(/→ (\S+)/, '→ <b>$1</b>'), diff],
      p.topUp && [en ? 'Booking fee' : 'ค่าจอง', en ? `${baht(p.topUp)} more paid` : `จ่ายส่วนต่างแล้ว ${baht(p.topUp)}`, en ? `${baht(p.topUp)} more paid` : `จ่ายส่วนต่างแล้ว ${baht(p.topUp)}`],   // to the traveller only (guestOnly)
      back && [en ? 'Booking fee' : 'ค่าจอง', ...Array(2).fill(en ? `${baht(back.fee)} for the new dates. ${partSaid(back, en)}` : `วันใหม่ ${baht(back.fee)} ${partSaid(back, en)}`)],   // the same (0143)
      back && [en ? 'When you have it' : 'ได้เงินคืนเมื่อไร', esc(timeOf(back.amount, back, en, PART_REFUND_TIME)), timeOf(back.amount, back, en, PART_REFUND_TIME)],
      p.feeKept && [en ? 'Booking fee' : 'ค่าจอง', ...Array(2).fill(en ? `${baht(p.feeKept.paid)} paid, unchanged. The ${baht(p.feeKept.spare)} difference is not refunded, as you chose` : `จ่ายแล้ว ${baht(p.feeKept.paid)} คงเดิม ไม่มีการคืนส่วนต่าง ${baht(p.feeKept.spare)} ตามที่คุณเลือก`)],   // the same (0114)
    ];
    return bookingMail(p, ctx, en ? {
      subject: `Dates changed: booking ${p.ref} · ${p.shop.name} · ${day(p.pickAt, L)}–${day(p.returnAt, L)}`,
      preheader: `New dates: pick-up ${when(p.pickAt, L)}`,
      headline: 'Your booking dates have been changed',
      intro: `${p.shop.name} will have your bike ready on the new dates. Your booking number and PIN stay the same.`,
      news,
    } : {
      subject: `เปลี่ยนวันแล้ว: การจอง ${p.ref} · ${p.shop.name} · ${day(p.pickAt)}–${day(p.returnAt)}`,
      preheader: `วันใหม่: รับรถ ${when(p.pickAt)}`,
      headline: 'เปลี่ยนวันการจองเรียบร้อยแล้ว',
      intro: `${withShopWord(p.shop.name)} เตรียมรถไว้ให้คุณตามวันใหม่ หมายเลขการจองและ PIN ยังเป็นชุดเดิม`,
      news,
    });
  },
  /* a request for more days came to an end (0099): the shop said yes or no, the bikes were gone when it said yes, or its time ran out
     (that one is written by the database, booking.expire_extension, with what it has) · p.result, p.extension */
  'email.booking_extension': (p, ctx) => {
    const L = langOf(p), en = L === 'en', shop = p.shop.name, e = p.extension, was = when(e?.was ?? p.returnAt, L), link = `${ctx.siteUrl}/#/trips/${encodeURIComponent(p.ref)}`;
    const ref = [en ? 'Booking number' : 'หมายเลขการจอง', p.ref], tel = p.shop.phone && [en ? 'Shop phone' : 'โทรร้าน', p.shop.phone], still = [en ? 'Return by' : 'คืนรถภายใน', was], cta = en ? 'View booking' : 'ดูการจอง';
    if (p.result === 'part') {   // days past the free ones, paid for (0100): the same rental, nothing to pick up, no new PIN
      const at = when(e.returnAt, L), dy = W[L].days(e.days);
      return taxMail(p, {
        subject: en ? `New return time: ${at} · ${shop} · ${p.ref}` : `วันคืนรถใหม่ ${at} · ${shop} · ${p.ref}`,
        headline: en ? 'Your rental is extended' : 'จองวันที่ต่อเพิ่มแล้ว',
        intro: (p.late ? (en ? 'Your payment came in after the time to pay, and the bike was still free. ' : 'เงินของคุณเข้าหลังหมดเวลาจ่าย แต่รถยังว่างอยู่ ') : '') + (en ? `You booked ${dy} more at ${shop}. Keep the bike: no need to return it first, and there is no new PIN. The added days cannot be cancelled or refunded.` : `คุณจองต่ออีก ${dy} ที่ ${shop} แล้ว ใช้รถคันเดิมต่อได้เลย ไม่ต้องคืนรถก่อนและไม่มี PIN ใหม่ วันที่ต่อส่วนนี้ยกเลิกไม่ได้และไม่คืนค่าจอง`),
        facts: [[en ? 'New return time' : 'คืนรถ (ใหม่)', at], [en ? 'Was' : 'คืนรถ (เดิม)', was], [en ? 'Pay at the shop' : 'จ่ายที่ร้านเพิ่ม', baht(e.amount)], p.partFee && [en ? 'Booking fee paid' : 'ค่าจองที่จ่ายแล้ว', baht(p.partFee)],
          [en ? 'Number of the added days' : 'เลขการจองของวันที่ต่อ', e.partRef], ref, tel].filter(Boolean), link, cta });
    }
    if (p.result === 'part_cancelled') return taxMail(p, {
      subject: en ? `Added days cancelled · return ${when(e.returnAt, L)} · ${p.ref}` : `ยกเลิกวันที่ต่อแล้ว · คืนรถ ${when(e.returnAt, L)} · ${p.ref}`,
      headline: en ? 'The added days are cancelled' : 'ทีมงานยกเลิกวันที่ต่อแล้ว',
      intro: en ? `Our team cancelled the ${W[L].days(e.days)} you added at ${shop}. The rest of your rental is as it was.` : `ทีมงานยกเลิกวันที่ต่อ ${W[L].days(e.days)} ที่ ${shop} การเช่าส่วนที่เหลือเหมือนเดิม`,
      facts: [[en ? 'Return by' : 'คืนรถภายใน', when(e.returnAt, L)], p.cancelReason && [en ? 'Reason' : 'เหตุผล', p.cancelReason], p.partRefund && [en ? 'Booking fee refund' : 'ค่าจองที่คืนให้คุณ', p.partPretend ? refundSaid(p.partRefund, true, en) : waysSaid(p.partRefund, { hand: p.partHand }, en)], p.partRefund && !p.partPretend && [en ? 'When you have it' : 'ได้เงินคืนเมื่อไร', timeOf(p.partRefund, { hand: p.partHand }, en)], [en ? 'Number of the added days' : 'เลขการจองของวันที่ต่อ', e.partRef], ref, tel].filter(Boolean), link, cta });
    if (p.result === 'accepted') {
      const at = when(e.returnAt, L), dy = W[L].days(e.days);
      return taxMail(p, {
        subject: en ? `New return time: ${at} · ${shop} · ${p.ref}` : `วันคืนรถใหม่ ${at} · ${shop} · ${p.ref}`,
        headline: en ? 'Your rental is extended' : 'ร้านยืนยันให้เช่าต่อแล้ว',
        intro: en ? `${shop} agreed to ${dy} more. There is no extra booking fee. Pay the extra rental at the shop.` : `${shop} ยืนยันให้เช่าต่ออีก ${dy} ไม่มีค่าจองเพิ่ม จ่ายค่าเช่าส่วนต่อที่ร้าน`,
        facts: [[en ? 'New return time' : 'คืนรถ (ใหม่)', at], [en ? 'Was' : 'คืนรถ (เดิม)', was], [en ? 'Pay at the shop' : 'จ่ายที่ร้านเพิ่ม', baht(e.amount)],
          e.overDays && [en ? 'Not booked yet' : 'ยังไม่ได้จอง', en ? `${W[L].days(e.overDays)} more, until ${when(e.overReturnAt, L)}. Pay the booking fee on your booking page to hold the bike` : `อีก ${W[L].days(e.overDays)} ถึง ${when(e.overReturnAt, L)} จ่ายค่าจองในหน้าการจองเพื่อกันรถ`], ref, tel].filter(Boolean), link, cta });
    }
    const say = { declined: en ? ['The shop did not agree to more days', `${shop} can't extend your rental. Nothing has changed on your booking.`] : ['ร้านไม่รับคำขอเช่าต่อ', `${shop} ให้เช่าต่อไม่ได้ การจองเดิมไม่เปลี่ยน`],
      sold_out: en ? ['No bike free for the days you asked for', 'Someone booked those days before the shop could answer. Nothing has changed on your booking. You can ask for fewer days.'] : ['รถไม่ว่างในวันที่ขอเช่าต่อ', 'มีคนจองวันนั้นไปก่อนร้านยืนยัน การจองเดิมไม่เปลี่ยน ขอจำนวนวันน้อยลงได้'],
      expired: en ? ['The shop did not answer in time', `${shop} did not answer your request to extend before the return time, so the return time is as it was. Return the bike now or contact the shop.`] : ['ร้านไม่ได้ตอบคำขอเช่าต่อ', `${shop} ไม่ได้ตอบก่อนถึงเวลาคืนรถ กำหนดคืนรถจึงยังเป็นเวลาเดิม คืนรถหรือติดต่อร้าน`],
      part_expired: en ? ['Payment time ran out for the added days', `${p.linked ? 'The' : 'Nothing was charged and the'} bike is no longer held for the added days. The rest of your rental is as it was. ${p.linked ? 'If you did pay, do not pay again: we will check it and either add the days or refund you in full.' : 'If the bike is still free you can try again on your booking page.'}`] : ['หมดเวลาจ่ายค่าจองของวันที่ต่อ', `${p.linked ? '' : 'ยังไม่มีการเก็บเงิน และ'}ไม่ได้กันรถของวันที่ต่อไว้แล้ว การเช่าส่วนที่เหลือเหมือนเดิม ${p.linked ? 'ถ้าคุณจ่ายไปแล้ว ไม่ต้องจ่ายซ้ำ เราจะตรวจสอบ แล้วต่อวันให้หรือคืนเงินเต็มจำนวน' : 'ถ้ารถยังว่าง กดจองใหม่ได้ในหน้าการจอง'}`] }[p.result];
    return taxMail(p, { subject: `${say[0]} · ${p.ref}`, headline: say[0], intro: say[1], facts: [still, ref, tel].filter(Boolean), link, cta });
  },
  /* byTeam: the platform's team cancelled it (server/admin/booking-actions.js), with the reason they gave */
  'email.booking_cancelled': (p, ctx) => {
    const en = langOf(p) === 'en', fee = p.cancelFee > 0 ? baht(p.cancelFee) : null;
    const why = p.byTeam && p.cancelReason ? [[en ? 'Reason' : 'เหตุผล', esc(p.cancelReason), p.cancelReason]] : [];
    /* paid online, but the money came after the pick-up time (routes/booking-payment-webhook.js): what they need to know
       is that it comes back. No date is promised: the team makes the refund by hand */
    if (p.paidLate) {
      const back = baht(p.refund);
      return bookingMail(p, ctx, en ? {
        subject: `Booking ${p.ref} cancelled, your ${back} will be refunded · ${p.shop.name}`,
        preheader: `Your payment arrived after the pick-up time. You will get ${back} back`,
        headline: 'Your booking was cancelled and you will be refunded',
        intro: `Your payment for ${p.shop.name} arrived after the pick-up time, so we could not confirm the booking. Our team will refund the full amount the way you paid. There is no fee and nothing for you to do.`,
        news: [['Refund', `<b>${back}</b>`, back]],
        cancelled: true,
      } : {
        subject: `ยกเลิกการจอง ${p.ref} และจะคืนเงิน ${back} · ${p.shop.name}`,
        preheader: `เงินเข้าหลังเวลารับรถ คุณจะได้เงินคืน ${back} เต็มจำนวน`,
        headline: 'การจองถูกยกเลิก และคุณจะได้เงินคืนเต็มจำนวน',
        intro: `เงินค่าจองที่${withShopWord(p.shop.name)}เข้ามาหลังเวลารับรถ เราจึงยืนยันการจองให้ไม่ได้ ทีมงานจะคืนเงินเต็มจำนวนไปยังช่องทางที่คุณจ่าย ไม่มีค่าธรรมเนียม และคุณไม่ต้องทำอะไรเพิ่ม`,
        news: [['เงินที่จะได้คืน', `<b>${back}</b>`, back]],
        cancelled: true,
      });
    }
    const back = feeNews(p, en), shopFee = (fee || !back) && [en ? 'Cancellation fee' : 'ค่ายกเลิก', `<b>${fee || (en ? 'Free' : 'ฟรี')}</b>`, fee || (en ? 'Free' : 'ฟรี')];
    const till = p.fee?.refund > 0 && !p.feePretend ? timeOf(p.fee.refund, p.fee, en) : '', time = till ? [en ? 'When you have it' : 'ได้เงินคืนเมื่อไร', esc(till), till] : null;   // the same words as before paying and before cancelling
    const lead = back ? `${back[0]} ${back[2]}` : null;
    /* the shop had no bike (0093), or cancelled: not the traveller's doing, and the email says so */
    if (p.cancelledBy === 'shop' && !p.byTeam) return bookingMail(p, ctx, en ? {
      subject: `${p.shop.name} cancelled booking ${p.ref}`,
      preheader: lead || 'The shop has no bike for you. Nothing to pay',
      headline: 'The shop cancelled this booking',
      intro: `${p.shop.name} could not give you the bike you booked${p.unanswered ? ', and the pick-up time came before you chose another shop' : ''}. You have nothing to pay the shop.`,
      news: [shopFee, back, time], cancelled: true,
    } : {
      subject: `ร้านยกเลิกการจอง ${p.ref} · ${p.shop.name}`,
      preheader: lead || 'ร้านจัดรถให้ไม่ได้ คุณไม่ต้องจ่ายอะไรให้ร้าน',
      headline: 'ร้านเป็นฝ่ายยกเลิกการจองนี้',
      intro: `${withShopWord(p.shop.name)}จัดรถที่คุณจองให้ไม่ได้${p.unanswered ? ' และถึงเวลารับรถแล้วโดยยังไม่ได้เลือกร้านใหม่' : ''} คุณไม่ต้องจ่ายอะไรให้ร้าน`,
      news: [shopFee, back, time], cancelled: true,
    });
    return bookingMail(p, ctx, en ? {
      subject: `Booking ${p.ref} cancelled · ${p.shop.name}`,
      preheader: lead || (fee ? `Cancellation fee ${fee}` : 'Free cancellation, no fee'),
      headline: 'Your booking has been cancelled',
      intro: p.byTeam ? `Our team cancelled this booking and told ${p.shop.name}. You don't need to pick up the bike.`
        : `We've told ${p.shop.name}. You don't need to pick up the bike for this booking.`,
      news: [shopFee, back, time, ...why],
      cancelled: true,
    } : {
      subject: `ยกเลิกการจอง ${p.ref} แล้ว · ${p.shop.name}`,
      preheader: lead || (fee ? `ค่ายกเลิก ${fee}` : 'ยกเลิกฟรี ไม่มีค่าธรรมเนียม'),
      headline: 'ยกเลิกการจองเรียบร้อยแล้ว',
      intro: p.byTeam ? `ทีมงานยกเลิกการจองนี้ให้และแจ้ง${withShopWord(p.shop.name)}แล้ว คุณไม่ต้องไปรับรถ`
        : `เราแจ้ง${withShopWord(p.shop.name)}ให้แล้ว คุณไม่ต้องไปรับรถตามการจองนี้`,
      news: [shopFee, back, time, ...why],
      cancelled: true,
    });
  },

  /* timed (server/reminders.js), each sent once per booking, and only while the traveller keeps them on (บัญชีของฉัน › อีเมลแจ้งเตือน) */
  'email.booking_reminder_pickup': (p, ctx) => {
    const L = langOf(p), dw = dayWord(p.pickAt, L), at = when(p.pickAt, L);
    const pay = p.payAtShop > 0 && (L === 'en'
      ? ['Pay at the shop', `<b>${baht(p.payAtShop)}</b>${p.deposit > 0 ? ` + ${baht(p.deposit)} deposit (refunded)` : ''}`, `${baht(p.payAtShop)}${p.deposit > 0 ? ` + ${baht(p.deposit)} deposit` : ''}`]
      : ['เตรียมจ่ายที่ร้าน', `<b>${baht(p.payAtShop)}</b>${p.deposit > 0 ? ` + มัดจำ ${baht(p.deposit)} (ได้คืน)` : ''}`, `${baht(p.payAtShop)}${p.deposit > 0 ? ` + มัดจำ ${baht(p.deposit)}` : ''}`]);
    return bookingMail(p, ctx, L === 'en' ? {
      subject: `${dw ? `${cap(dw)}: pick` : 'Pick'} up at ${p.shop.name} at ${time(p.pickAt, L)} · ${p.ref}`,
      preheader: `${p.shop.address || p.shop.area} · open ${p.shop.open}–${p.shop.close}`,
      headline: dw ? `Pick-up is ${dw}` : 'Time to pick up your bike',
      intro: `${p.shop.name} is expecting you ${at}. Don't forget your ID card or passport${p.licence === 'none' ? '' : ', your licence'} and the PIN from your confirmation email.`,
      news: [['Be there by', `<b>${at}</b>`, at], pay],
      optional: true, rules: true, more: joinMore(addonIdeas(p, ctx), tripIdeas(p, ctx)),
    } : {
      subject: `${dw}รับรถที่ ${p.shop.name} · ${time(p.pickAt)} น. · ${p.ref}`,
      preheader: `${p.shop.address || p.shop.area} · เปิด ${p.shop.open}–${p.shop.close} น.`,
      headline: `${dw}ได้เวลารับรถแล้ว`,
      intro: `${withShopWord(p.shop.name)}รอคุณ ${at} อย่าลืมบัตรประชาชนหรือพาสปอร์ต${p.licence === 'none' ? '' : ' ใบขับขี่'} และ PIN ในอีเมลยืนยันการจอง`,
      news: [['ไปให้ทันเวลา', `<b>${at}</b>`, at], pay],
      optional: true, rules: true, more: joinMore(addonIdeas(p, ctx), tripIdeas(p, ctx)),
    });
  },
  'email.booking_reminder_return': (p, ctx) => {
    const L = langOf(p), dw = dayWord(p.returnAt, L), by = when(p.returnAt, L), more = !!p.extendOpen;   // more: they may ask for more days on the booking page (0099)
    return bookingMail(p, ctx, L === 'en' ? {
      subject: `${dw ? `${cap(dw)}: return` : 'Return'} to ${p.shop.name} by ${time(p.returnAt, L)} · ${p.ref}`,
      preheader: `Late returns may cost extra. ${more ? 'To keep the bike longer, ask on your booking page before the return time.' : 'If you will be late, message the shop first.'}`,
      headline: dw ? `Your bike is due back ${dw}` : 'Your bike is due back',
      intro: `Return the bike to ${p.shop.name} by ${by}, with as much fuel as when you picked it up. ${more ? 'To keep it longer, press "Ask for more days" on your booking page before the return time. ' : ''}If you will be late, message the shop first.`,
      news: [['Return by', `<b>${by}</b>`, by]],
      optional: true, ahead: 'none',
    } : {
      subject: `${dw}คืนรถที่ ${p.shop.name} ก่อน ${time(p.returnAt)} น. · ${p.ref}`,
      preheader: `คืนช้าอาจมีค่าเช่าเพิ่ม ${more ? 'ถ้าอยากเช่าต่อ กดขอในหน้าการจองก่อนเวลาคืนรถ' : 'ถ้าจะคืนช้า ส่งข้อความถึงร้านก่อน'}`,
      headline: `${dw}ครบกำหนดคืนรถ`,
      intro: `คืนรถที่${withShopWord(p.shop.name)}ภายใน ${by} เติมน้ำมันตามที่รับมา ${more ? 'ถ้าอยากเช่าต่อ กด "ขอเช่าต่อ" ในหน้าการจองก่อนเวลาคืนรถ ' : ''}ถ้าจะคืนช้า ส่งข้อความถึงร้านก่อน`,
      news: [['คืนรถภายใน', `<b>${by}</b>`, by]],
      optional: true, ahead: 'none',
    });
  },
  /* the hand-over record (0054): what each bike was like when it went out, and what came back · payload.handover (lib/handover.js handoverOf) */
  'email.booking_handover': (p, ctx) => {
    const L = langOf(p), h = p.handover, en = L === 'en';
    const rows = [...h.bikes.map((x) => handBike(x, 'out', L)), [en ? 'Documents checked' : 'เอกสารที่ตรวจ', esc(docsText(h.docsChecked, L)), docsText(h.docsChecked, L)],
      [en ? 'Deposit' : 'มัดจำ', esc(depositText(h, L)), depositText(h, L)]];
    return bookingMail(p, ctx, en ? {
      subject: `Bike handed over · ${p.shop.name} · ${p.ref}`,
      preheader: 'Keep this email: it is the record of the bike when you picked it up.',
      headline: 'You have the bike',
      intro: `${p.shop.name} recorded the bike as below. If anything is wrong, message the shop now, before you ride off.`,
      news: rows, ahead: 'none',
    } : {
      subject: `รับรถแล้ว · ${p.shop.name} · ${p.ref}`,
      preheader: 'เก็บอีเมลนี้ไว้ เป็นบันทึกสภาพรถตอนรับ',
      headline: 'รับรถเรียบร้อย',
      intro: `${p.shop.name}บันทึกสภาพรถตามนี้ ถ้ามีอะไรไม่ตรง ส่งข้อความถึงร้านตอนนี้ก่อนออกเดินทาง`,
      news: rows, ahead: 'none',
    });
  },
  'email.booking_return_summary': (p, ctx) => {
    const L = langOf(p), h = p.handover, en = L === 'en';
    const charges = [[en ? 'Fuel' : 'ค่าน้ำมัน', h.fuelCharge], [en ? 'Late return' : 'ค่าคืนช้า', h.lateCharge], [en ? 'Damage' : 'ค่าความเสียหาย', h.damageCharge]].filter(([, v]) => v > 0);
    const rows = [...h.bikes.map((x) => handBike(x, 'in', L)),
      ...charges.map(([k, v]) => [k, baht(v), baht(v)]),
      h.depositAmount > 0 && [en ? 'Deposit returned' : 'คืนมัดจำ', `<b>${baht(h.depositReturned)}</b> / ${baht(h.depositAmount)}`, `${baht(h.depositReturned)} / ${baht(h.depositAmount)}`],
      h.returnNote && [en ? 'Note from the shop' : 'หมายเหตุจากร้าน', esc(h.returnNote), h.returnNote]];
    return bookingMail(p, ctx, en ? {
      subject: `Bike returned · ${p.shop.name} · ${p.ref}`,
      preheader: charges.length ? 'The shop recorded charges. The details are inside.' : 'No extra charges. Thanks for riding safely.',
      headline: 'Thanks for bringing the bike back',
      intro: charges.length ? `${p.shop.name} recorded the return and the charges below. If you disagree, message the shop from your booking.` : `${p.shop.name} recorded the return with no extra charges.`,
      news: rows, ahead: 'none',
    } : {
      subject: `คืนรถแล้ว · ${p.shop.name} · ${p.ref}`,
      preheader: charges.length ? 'ร้านบันทึกค่าใช้จ่ายเพิ่ม ดูรายละเอียดในอีเมล' : 'ไม่มีค่าใช้จ่ายเพิ่ม ขอบคุณที่ขับขี่ปลอดภัย',
      headline: 'คืนรถเรียบร้อย',
      intro: charges.length ? `${p.shop.name}บันทึกการคืนรถและค่าใช้จ่ายตามนี้ ถ้าไม่ตรงกับที่ตกลง ส่งข้อความถึงร้านจากหน้าการจอง` : `${p.shop.name}บันทึกการคืนรถแล้ว ไม่มีค่าใช้จ่ายเพิ่ม`,
      news: rows, ahead: 'none',
    });
  },
  /* the team recorded the return for a shop that forgot (0087, lib/late-return.js): no figures, nobody wrote any down */
  'email.booking_returned_by_team': (p, ctx) => bookingMail(p, ctx, langOf(p) === 'en' ? {
    subject: `Return recorded · ${p.shop.name} · ${p.ref}`,
    preheader: 'Our team recorded it. You can now review the shop.',
    headline: 'Our team recorded your return',
    intro: `${p.shop.name} had not recorded the return, so our team did. You can review the shop from your booking. If you still have the bike, or your deposit has not come back, message the shop from your booking.`,
    news: [['Odometer, fuel and deposit at return', 'Not recorded', 'Not recorded']],
    ahead: 'none',
  } : {
    subject: `บันทึกการคืนรถแล้ว · ${p.shop.name} · ${p.ref}`,
    preheader: 'ทีมงานบันทึกให้ คุณรีวิวร้านได้แล้ว',
    headline: 'ทีมงานบันทึกการคืนรถให้แล้ว',
    intro: `${p.shop.name}ยังไม่ได้บันทึกการคืนรถ ทีมงานจึงบันทึกให้ คุณรีวิวร้านได้จากหน้าการจอง ถ้ายังไม่ได้คืนรถ หรือยังไม่ได้มัดจำคืน ส่งข้อความถึงร้านจากหน้าการจอง`,
    news: [['เลขไมล์ น้ำมัน และมัดจำตอนคืน', 'ไม่ได้บันทึก', 'ไม่ได้บันทึก']],
    ahead: 'none',
  }),
  'email.tour_booked': (p, ctx) => tourMail(p, ctx, { safe: true, ...(langOf(p) === 'en'
    ? { subject: `Trip booked: ${p.title} · ${day(p.startAt, 'en')} ${p.start} · ${p.ref}`, headline: 'Your trip is booked', intro: `${hiEn(p.name)} ${p.shop.name} has your places for ${when(p.startAt, 'en')}.` }
    : { subject: `จองทริปแล้ว: ${p.title} · ${day(p.startAt)} ${p.start} น. · ${p.ref}`, headline: 'จองทริปเรียบร้อย', intro: `${hi(p.name)} ${p.shop.name}จองที่ให้คุณแล้ว ${when(p.startAt)}` }) }),
  'email.tour_cancelled': (p, ctx) => tourMail(p, ctx, { cancelled: true, ...(p.withBike ? (langOf(p) === 'en'   // the trip of a package, gone with its bike (0027)
    ? { subject: `Trip cancelled with your bike booking · ${p.ref}`, headline: 'Your package trip is cancelled too', intro: `${hiEn(p.name)} ${p.title} was part of a bike + trip package. The bike booking was cancelled, so the trip is cancelled too. You pay nothing for the trip.` }
    : { subject: `ยกเลิกทริปพร้อมการจองรถแล้ว · ${p.ref}`, headline: 'ทริปในแพ็กเกจถูกยกเลิกด้วย', intro: `${hi(p.name)} ${p.title} อยู่ในแพ็กเกจรถ + ทริป การจองรถถูกยกเลิก ทริปจึงถูกยกเลิกด้วย ไม่มีค่าใช้จ่ายของทริป` }) : langOf(p) === 'en'
    ? (p.cancelledBy === 'shop'
      ? { subject: `${p.shop.name} cancelled ${p.title} on ${day(p.startAt, 'en')} · ${p.ref}`, headline: 'The organiser cancelled this departure', intro: `${hiEn(p.name)} ${p.shop.name} cancelled the departure you booked. You pay nothing. Pick another day or trip on the site.` }
      : { subject: `Trip booking cancelled · ${p.ref}`, headline: 'Your trip booking is cancelled', intro: `${hiEn(p.name)} your booking for ${p.title} is cancelled. You pay nothing.` })
    : (p.cancelledBy === 'shop'
      ? { subject: `${p.shop.name}ยกเลิกรอบ ${p.title} วันที่ ${day(p.startAt)} · ${p.ref}`, headline: 'ผู้จัดยกเลิกรอบที่คุณจอง', intro: `${hi(p.name)} ${p.shop.name}ยกเลิกรอบที่คุณจองไว้ ไม่มีค่าใช้จ่าย เลือกวันอื่นหรือทริปอื่นได้ในเว็บ` }
      : { subject: `ยกเลิกการจองทริปแล้ว · ${p.ref}`, headline: 'ยกเลิกการจองทริปแล้ว', intro: `${hi(p.name)} การจอง ${p.title} ถูกยกเลิกแล้ว ไม่มีค่าใช้จ่าย` })) }),
  'email.tour_reminder': (p, ctx) => tourMail(p, ctx, langOf(p) === 'en'
    ? { subject: `${cap(dayWord(p.startAt, 'en') || 'soon')}: ${p.title} at ${p.start} · ${p.ref}`, headline: `Your trip is ${dayWord(p.startAt, 'en') || 'soon'}`, intro: `${hiEn(p.name)} ${p.shop.name} is expecting you ${when(p.startAt, 'en')}. Bring your booking number and PIN.` }
    : { subject: `${dayWord(p.startAt) || 'ใกล้ถึงวัน'}ไปทริป ${p.title} · ${p.start} น. · ${p.ref}`, headline: `${dayWord(p.startAt) || 'ใกล้ถึงวัน'}ไปทริปแล้ว`, intro: `${hi(p.name)} ${p.shop.name}รอคุณ ${when(p.startAt)} เตรียมหมายเลขการจองและ PIN ไว้ด้วย` }),
  'email.shop_tour_booked': (p, ctx) => tourMail(p, ctx, { shop: true, ...(langOf(p) === 'en'
    ? { subject: `New trip booking: ${p.title} · ${day(p.startAt, 'en')} ${p.start} · ${p.guest?.name}`, headline: 'New trip booking', intro: `${p.guest?.name} booked ${p.title} for ${when(p.startAt, 'en')}. They pay you on the day.` }
    : { subject: `จองทริปใหม่: ${p.title} · ${day(p.startAt)} ${p.start} น. · ${p.guest?.name}`, headline: 'มีการจองทริปใหม่', intro: `คุณ${p.guest?.name} จอง ${p.title} ${when(p.startAt)} ลูกค้าจ่ายที่ร้านในวันเดินทาง` }) }),
  'email.shop_tour_cancelled': (p, ctx) => tourMail(p, ctx, { shop: true, cancelled: true, ...(langOf(p) === 'en'
    ? { subject: `Trip booking cancelled: ${p.title} · ${day(p.startAt, 'en')} · ${p.ref}`, headline: p.withBike ? 'Cancelled with its bike booking (package)' : p.cancelledBy === 'shop' ? 'You cancelled this booking' : 'A guest cancelled', intro: `${p.guest?.name}'s booking for ${when(p.startAt, 'en')} is cancelled; the seats are free again.` }
    : { subject: `ยกเลิกการจองทริป: ${p.title} · ${day(p.startAt)} · ${p.ref}`, headline: p.withBike ? 'ยกเลิกพร้อมการจองรถในแพ็กเกจ' : p.cancelledBy === 'shop' ? 'ร้านยกเลิกการจองนี้แล้ว' : 'ลูกค้ายกเลิกการจอง', intro: `การจองของคุณ${p.guest?.name} ${when(p.startAt)} ถูกยกเลิก ที่นั่งกลับมาว่างแล้ว` }) }),
  'email.review_request': (p, { siteUrl }) => {
    const L = langOf(p), en = L === 'en';
    const link = `${siteUrl}/#/trips/${encodeURIComponent(p.ref)}`, off = `${siteUrl}/#/account/emails`;
    const dates = `${day(p.pickAt, L)}–${day(p.returnAt, L)}`;
    const subject = en ? `How was your rental at ${p.shop.name}?` : `การเช่าที่ ${p.shop.name} เป็นอย่างไรบ้าง`;
    const thanks = en ? `Thanks for renting with ${p.shop.name} (${dates}).` : `ขอบคุณที่เช่ารถกับ${withShopWord(p.shop.name)} (${dates})`;
    const ask = en ? 'A quick rating takes under a minute. It helps other travellers choose, and helps good shops get noticed.'
      : 'ให้คะแนนสั้นๆ ไม่ถึงนาที ช่วยนักเดินทางคนอื่นเลือกร้าน และช่วยร้านดีๆ ให้คนเห็นมากขึ้น';
    const write = en ? 'Write a review' : 'เขียนรีวิว';
    const text = [W[L].hello(p.name), thanks, ask, '', `${write}: ${link}`, '',
      en ? `Don't want review requests? Turn them off at ${off}` : `ไม่อยากได้อีเมลชวนรีวิว ปิดได้ที่ ${off}`].join('\n');
    const html = page({ L, title: subject, preheader: en ? 'Rate the shop in under a minute to help other travellers decide' : 'ให้คะแนนร้านไม่ถึงนาที ช่วยนักเดินทางคนอื่นตัดสินใจ',
      body: row(`<b style="font-size:22px">${esc(subject)}</b><br>${esc(W[L].hello(p.name))} ${esc(thanks)}`, 'padding-bottom:12px')
        + row(esc(ask))
        + button(link, write) + optOut(siteUrl, L) });
    return { to: p.to, subject, text, html };
  },

  /* the full tax invoice (0082): the shop issued it (to the address typed for the paper, with a link that opens it without
     an account), or asks for the buyer's details to be corrected (to the booking's own address) */
  'email.tax_invoice_issued': (p, ctx) => {
    const en = langOf(p) === 'en', shop = p.shop[en ? 'en' : 'th'];
    return taxMail(p, {
      subject: en ? `Tax invoice ${p.docNo} from ${shop}` : `ใบกำกับภาษี ${p.docNo} จาก${shop}`,
      headline: en ? 'Your tax invoice is ready' : 'ใบกำกับภาษีของคุณออกแล้ว',
      intro: en ? `${shop} issued a full tax invoice for the rental on ${BRAND}.` : `${shop} ออกใบกำกับภาษีเต็มรูปของค่าเช่าที่จองผ่าน ${BRAND} แล้ว`,
      facts: en ? [['Number', p.docNo], ['Date', dayOnly(p.issuedOn, 'en')], ['Buyer', p.buyer], ['Issued by', p.seller || shop], ['Booking number', p.ref], ['Total, VAT included', baht(p.total)]]
        : [['เลขที่', p.docNo], ['วันที่ออก', dayOnly(p.issuedOn)], ['ผู้ซื้อ', p.buyer], ['ออกโดย', p.seller || shop], ['หมายเลขการจอง', p.ref], ['ยอดรวม VAT', baht(p.total)]],
      link: `${ctx.siteUrl}/#/tax-invoice/${p.openToken}`, cta: en ? 'Open the tax invoice' : 'เปิดใบกำกับภาษี',
      note: en ? 'Anyone with this link can open the document, so forward it only to people who need it. For a correction or a paper original, contact the shop.'
        : 'ใครมีลิงก์นี้ก็เปิดเอกสารได้ ส่งต่อเฉพาะคนที่ต้องใช้ ถ้าต้องการแก้ไขหรือขอต้นฉบับกระดาษ ติดต่อร้านได้โดยตรง',
    });
  },
  'email.tax_invoice_fix': (p, ctx) => {
    const en = langOf(p) === 'en', shop = p.shop[en ? 'en' : 'th'];
    const why = (en ? { tax_id: 'The tax ID is not right', name: 'The name does not match the registration', address: 'The address is not complete' }
      : { tax_id: 'เลขผู้เสียภาษีไม่ถูกต้อง', name: 'ชื่อไม่ตรงกับทะเบียน', address: 'ที่อยู่ไม่ครบ' })[p.reason];
    return taxMail(p, {
      subject: en ? `Please check your tax invoice details · ${p.ref}` : `ช่วยแก้ข้อมูลใบกำกับภาษี · ${p.ref}`,
      headline: en ? 'The shop needs a correction' : 'ร้านขอให้แก้ข้อมูลใบกำกับภาษี',
      intro: en ? `${hiEn(p.name)} ${shop} cannot issue your tax invoice yet.` : `${hi(p.name)} ${shop} ยังออกใบกำกับภาษีให้ไม่ได้`,
      facts: [[en ? 'What to correct' : 'สิ่งที่ต้องแก้', why], [en ? 'Booking number' : 'หมายเลขการจอง', p.ref]],
      link: `${ctx.siteUrl}/#/trips/${encodeURIComponent(p.ref)}?tax=1`, cta: en ? 'Correct the details' : 'แก้ข้อมูล',   // opens the form over the booking (trip.js)
    });
  },
  /* to the shop's owner and managers: asked for after booking, or corrected */
  'email.shop_tax_invoice': (p, ctx) => {
    const en = langOf(p) === 'en';
    return onboardMail(p, ctx, en ? {
      subject: `${p.corrected ? 'Tax invoice details corrected' : 'Tax invoice requested'} · ${p.ref}`,
      headline: p.corrected ? 'The customer corrected the tax invoice details' : 'A customer asked for a tax invoice',
      lines: [`${p.guest} · ${p.bikes} · ${baht(p.total)}`, p.ready ? 'You have been paid for this booking, so you can issue it now.' : p.starts ? `These are added days. You can issue it once they begin, ${when(p.starts, 'en')}.` : 'You can issue it once the customer has picked up the bike and paid.'],
      cta: 'Open the request', link: `${ctx.shopUrl}#/tax-invoices?ref=${encodeURIComponent(p.ref)}`,
    } : {
      subject: `${p.corrected ? 'ลูกค้าแก้ข้อมูลใบกำกับภาษีแล้ว' : 'ลูกค้าขอใบกำกับภาษี'} · ${p.ref}`,
      headline: p.corrected ? 'ลูกค้าแก้ข้อมูลใบกำกับภาษีแล้ว' : 'ลูกค้าขอใบกำกับภาษี',
      lines: [`${p.guest} · ${p.bikes} · ${baht(p.total)}`, p.ready ? 'ร้านได้รับเงินของการจองนี้แล้ว ออกเอกสารได้เลย' : p.starts ? `เป็นวันที่ลูกค้าจองต่อ ออกเอกสารได้เมื่อวันที่ต่อเริ่มแล้ว ${when(p.starts)}` : 'ออกเอกสารได้หลังลูกค้ารับรถและจ่ายเงินแล้ว'],
      cta: 'เปิดคำขอ', link: `${ctx.shopUrl}#/tax-invoices?ref=${encodeURIComponent(p.ref)}`,
    });
  },

  /* the shop's side of the same changes (to the shop's email and its owners and managers: see 0006) */
  'email.shop_booking_new': (p, ctx) => shopMail(p, ctx, langOf(p) === 'en' ? {
    subject: `New booking ${p.ref} · ${p.items.map((i) => `${i.qty} × ${i.model}`).join(', ')} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: `${p.guest?.name} · pick-up ${when(p.pickAt, 'en')}`,
    headline: 'New booking',
    intro: `${p.guest?.name} booked with ${p.shop.name} on ${BRAND}. The bikes are already off your calendar.`,
  } : {
    subject: `การจองใหม่ ${p.ref} · ${p.items.map((i) => `${i.qty} × ${i.model}`).join(', ')} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: `${p.guest?.name} · รับรถ ${when(p.pickAt)}`,
    headline: 'มีการจองใหม่',
    intro: `${p.guest?.name} จองรถกับ${p.shop.name} ผ่าน ${BRAND} รถถูกตัดออกจากปฏิทินแล้ว`,
  }),
  /* the traveller added add-ons after booking (0025): payload.added [{ name, nameEn, amount }], addedAmount */
  'email.shop_booking_addons_added': (p, ctx) => {
    const en = langOf(p) === 'en', list = (p.added || []).map((a) => (en && a.nameEn) || a.name).join(', ');
    return shopMail(p, ctx, en ? {
      subject: `Extras added ${p.ref} · ${list} · pick-up ${day(p.pickAt, 'en')}`,
      preheader: `${p.guest?.name} · ${baht(p.addedAmount)} more at pick-up`,
      headline: 'A customer added extras',
      intro: `${p.guest?.name} added ${list} to the booking. Have them ready at pick-up; they pay at the shop.`,
      news: [['Added', `<b>${esc(list)}</b> · ${baht(p.addedAmount)}`, `${list} · ${baht(p.addedAmount)}`], p.delivery && ['Deliver to', `<b>${esc(p.delivery)}</b>`, p.delivery],
        p.delivery && p.arrival && ['Arriving on', esc(p.arrival), p.arrival]],
    } : {
      subject: `ลูกค้าเพิ่มบริการเสริม ${p.ref} · ${list} · รับรถ ${day(p.pickAt)}`,
      preheader: `${p.guest?.name} · เก็บเพิ่มที่ร้าน ${baht(p.addedAmount)}`,
      headline: 'ลูกค้าเพิ่มบริการเสริม',
      intro: `${p.guest?.name} เพิ่ม${list}ในการจอง เตรียมไว้ให้พร้อมวันรับรถ ลูกค้าจ่ายที่ร้าน`,
      news: [['เพิ่ม', `<b>${esc(list)}</b> · ${baht(p.addedAmount)}`, `${list} · ${baht(p.addedAmount)}`], p.delivery && ['ส่งรถที่', `<b>${esc(p.delivery)}</b>`, p.delivery],
        p.delivery && p.arrival && ['ลูกค้ามาถึงโดย', esc(p.arrival), p.arrival]],
    });
  },
  /* more days asked for (0099): what the shop says yes or no to · p.extension, nothing of the booking fee */
  'email.shop_extension_asked': (p, ctx) => {
    const L = langOf(p), en = L === 'en', e = p.extension, at = when(e.returnAt, L), was = when(e.was, L), dy = SW[L].days(e.days);
    return onboardMail(p, ctx, { link: `${ctx.shopUrl}#/bookings/${encodeURIComponent(p.ref)}`, ...(en ? {
      subject: `${p.guest?.name} asks for ${dy} more · ${p.ref} · answer before ${was}`,
      headline: 'A customer wants to keep the bike longer',
      lines: [`${p.guest?.name} · ${p.items.map((i) => `${i.qty} × ${i.model}`).join(', ')} · ${p.ref}`, `Return now: ${was}`, `Asked for: ${at} (${dy} more)`, `Collect at the shop: ${baht(e.amount)} more, ${baht(e.collect)} in all. No commission on the extra days.`,
        e.overDays && `They also want ${SW[L].days(e.overDays)} past their free days, until ${when(e.overReturnAt, L)}. Those are not part of your answer: they book them once you agree, and we email you.`,
        'The bikes are not held while you decide. Without an answer the request ends at the return time above.'],
      cta: 'Answer the request',
    } : {
      subject: `${p.guest?.name} ขอเช่าต่อ ${dy} · ${p.ref} · ตอบก่อน ${was}`,
      headline: 'ลูกค้าขอเช่าต่อ',
      lines: [`${p.guest?.name} · ${p.items.map((i) => `${i.qty} × ${i.model}`).join(', ')} · ${p.ref}`, `กำหนดคืนตอนนี้: ${was}`, `ขอคืน: ${at} (ต่ออีก ${dy})`, `เก็บที่ร้านเพิ่ม ${baht(e.amount)} รวมทั้งหมด ${baht(e.collect)} ไม่คิดค่าคอมจากวันที่ต่อ`,
        e.overDays && `ลูกค้าอยากต่อเกินวันฟรีอีก ${SW[L].days(e.overDays)} ถึง ${when(e.overReturnAt, L)} ส่วนนี้ไม่ต้องตอบ ลูกค้าจะจองเองหลังร้านยืนยัน และเราจะส่งอีเมลบอก`,
        'ระหว่างรอคำตอบรถยังไม่ถูกกันไว้ ถ้าไม่ตอบ คำขอหมดอายุเมื่อถึงกำหนดคืนด้านบน'],
      cta: 'ตอบคำขอ',
    }) });
  },
  'email.shop_extended': (p, ctx) => {
    if (p.extension.removed) {   // the team cancelled days that had not begun (0100)
      const L = langOf(p), en = L === 'en', e = p.extension, at = when(e.returnAt, L), was = when(e.was, L);
      return onboardMail(p, ctx, { link: `${ctx.shopUrl}#/bookings/${encodeURIComponent(p.ref)}`, ...(en ? {
        subject: `Return time back to ${at} · ${p.guest?.name} · ${p.ref}`, headline: 'Our team cancelled the added days',
        lines: [`${p.guest?.name} · ${p.ref} · added days ${e.partRef}`, `Old return: ${was}`, `Return now: ${at}`, 'Those days are free again in your calendar. The rest of the rental is as it was.'], note: p.cancelReason, noteLabel: 'Reason', cta: 'Open this booking',
      } : {
        subject: `วันคืนรถกลับเป็น ${at} · ${p.guest?.name} · ${p.ref}`, headline: 'ทีมงานยกเลิกวันที่ต่อแล้ว',
        lines: [`${p.guest?.name} · ${p.ref} · เลขของวันที่ต่อ ${e.partRef}`, `วันคืนเดิม: ${was}`, `วันคืนตอนนี้: ${at}`, 'วันที่ยกเลิกกลับมาว่างในปฏิทินแล้ว การเช่าส่วนที่เหลือเหมือนเดิม'], note: p.cancelReason, noteLabel: 'เหตุผล', cta: 'เปิดการจองนี้',
      }) });
    }
    const L = langOf(p), en = L === 'en', e = p.extension, at = when(e.returnAt, L), was = when(e.was, L), dy = SW[L].days(e.days);
    return onboardMail(p, ctx, { link: `${ctx.shopUrl}#/bookings/${encodeURIComponent(p.ref)}`, ...(en ? {
      subject: `New return time ${at} · ${p.guest?.name} · ${p.ref}`,
      headline: 'The return time has changed',
      lines: [`${p.guest?.name} · ${p.items.map((i) => `${i.qty} × ${i.model}`).join(', ')} · ${p.ref}`, `Old return: ${was}`, `New return: ${at} (${dy} more)`, e.partRef && `The customer booked these days themselves, number ${e.partRef}. It is the same rental: no hand-over, and one return at the end.`, `Collect at the shop: ${baht(e.amount)} more, ${baht(e.collect)} in all`, 'Your bike calendar has been updated.'],
      cta: 'Open this booking',
    } : {
      subject: `วันคืนรถใหม่ ${at} · ${p.guest?.name} · ${p.ref}`,
      headline: 'วันคืนรถเปลี่ยนแล้ว',
      lines: [`${p.guest?.name} · ${p.items.map((i) => `${i.qty} × ${i.model}`).join(', ')} · ${p.ref}`, `วันคืนเดิม: ${was}`, `วันคืนใหม่: ${at} (ต่ออีก ${dy})`, e.partRef && `ลูกค้าจองวันที่ต่อเอง เลข ${e.partRef} เป็นการเช่าเดิม ไม่ต้องส่งมอบรถใหม่ และกดรับคืนครั้งเดียวตอนจบ`, `เก็บที่ร้านเพิ่ม ${baht(e.amount)} รวมทั้งหมด ${baht(e.collect)}`, 'ปฏิทินรถปรับให้แล้ว'],
      cta: 'เปิดการจองนี้',
    }) });
  },
  'email.shop_booking_dates_changed': (p, ctx) => shopMail(p, ctx, langOf(p) === 'en' ? {
    subject: `Dates changed ${p.ref} · ${p.guest?.name} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: `New dates: pick-up ${when(p.pickAt, 'en')}`,
    headline: 'A customer changed their dates',
    intro: `${p.guest?.name} moved the booking to new dates. Your bike calendar has been updated.`,
    news: [
      ['Old dates', `<s>${when(p.before.pickAt, 'en')} – ${when(p.before.returnAt, 'en')}</s>`, `${when(p.before.pickAt, 'en')} – ${when(p.before.returnAt, 'en')}`],
      ['New dates', `<b>${when(p.pickAt, 'en')} – ${when(p.returnAt, 'en')}</b>`, `${when(p.pickAt, 'en')} – ${when(p.returnAt, 'en')}`],
      p.total !== p.before.total && ['Total', `${baht(p.before.total)} → <b>${baht(p.total)}</b>`, `${baht(p.before.total)} → ${baht(p.total)}`],
    ],
  } : {
    subject: `ลูกค้าเปลี่ยนวัน ${p.ref} · ${p.guest?.name} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: `วันใหม่: รับรถ ${when(p.pickAt)}`,
    headline: 'ลูกค้าเปลี่ยนวันการจอง',
    intro: `${p.guest?.name} ย้ายการจองไปวันใหม่ ปฏิทินรถปรับให้แล้ว`,
    news: [
      ['วันเดิม', `<s>${when(p.before.pickAt)} – ${when(p.before.returnAt)}</s>`, `${when(p.before.pickAt)} – ${when(p.before.returnAt)}`],
      ['วันใหม่', `<b>${when(p.pickAt)} – ${when(p.returnAt)}</b>`, `${when(p.pickAt)} – ${when(p.returnAt)}`],
      p.total !== p.before.total && ['ยอด', `${baht(p.before.total)} → <b>${baht(p.total)}</b>`, `${baht(p.before.total)} → ${baht(p.total)}`],
    ],
  }),
  'email.shop_booking_cancelled': (p, ctx) => shopMail(p, ctx, p.byTeam ? (langOf(p) === 'en' ? {
    subject: `Our team cancelled ${p.ref} · ${p.guest?.name} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: p.cancelledBy === 'shop' ? 'As your shop asked' : p.cancelledBy === 'guest' ? 'As the customer asked' : 'Decided by our team',
    headline: 'Our team cancelled this booking',
    intro: `${p.cancelledBy === 'shop' ? 'As your shop asked, ' : p.cancelledBy === 'guest' ? `As ${p.guest?.name} asked, ` : ''}our team cancelled this booking. The bikes are free again in your calendar.`,
    news: [p.cancelReason && ['Reason', esc(p.cancelReason), p.cancelReason], ['Cancellation fee', `<b>${p.cancelFee > 0 ? baht(p.cancelFee) : 'None'}</b>`, p.cancelFee > 0 ? baht(p.cancelFee) : 'None']],
    cancelled: true,
  } : {
    subject: `ทีมงานยกเลิก ${p.ref} · ${p.guest?.name} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: p.cancelledBy === 'shop' ? 'ตามที่ร้านขอ' : p.cancelledBy === 'guest' ? 'ตามที่ลูกค้าขอ' : 'ทีมงานตัดสิน',
    headline: 'ทีมงานยกเลิกการจองนี้แล้ว',
    intro: `${p.cancelledBy === 'shop' ? 'ตามที่ร้านขอ ' : p.cancelledBy === 'guest' ? `ตามที่ ${p.guest?.name} ขอ ` : ''}ทีมงานยกเลิกการจองนี้แล้ว รถกลับมาว่างในปฏิทินแล้ว`,
    news: [p.cancelReason && ['เหตุผล', esc(p.cancelReason), p.cancelReason], ['ค่ายกเลิก', `<b>${p.cancelFee > 0 ? baht(p.cancelFee) : 'ไม่มี'}</b>`, p.cancelFee > 0 ? baht(p.cancelFee) : 'ไม่มี']],
    cancelled: true,
  }) : p.moved || p.cannotSupply ? (langOf(p) === 'en' ? {   // the shop had no bike (0093): what the traveller did, or the pick-up time
    subject: `Cancelled by the shop ${p.ref} · ${p.guest?.name} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: 'Your shop had no bike for this booking', headline: 'This booking is cancelled: your shop had no bike',
    intro: `${p.moved ? `${p.guest?.name} has moved to another shop` : p.unanswered ? `${p.guest?.name} did not choose another shop by the pick-up time` : `${p.guest?.name} chose to cancel`}. No need to get the bikes ready. It counts as a cancellation by your shop.`,
    news: [], cancelled: true,
  } : {
    subject: `ร้านยกเลิกแล้ว ${p.ref} · ${p.guest?.name} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: 'ร้านจัดรถให้การจองนี้ไม่ได้', headline: 'การจองนี้ยกเลิกแล้ว เพราะร้านจัดรถให้ไม่ได้',
    intro: `${p.moved ? `${p.guest?.name} ย้ายไปร้านอื่นแล้ว` : p.unanswered ? `${p.guest?.name} ไม่ได้เลือกร้านใหม่จนถึงเวลารับรถ` : `${p.guest?.name} เลือกยกเลิก`} ไม่ต้องเตรียมรถ นับเป็นการยกเลิกของร้าน`,
    news: [], cancelled: true,
  }) : langOf(p) === 'en' ? (p.cancelledBy === 'shop' ? {
    subject: `You cancelled ${p.ref} · ${p.guest?.name} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: 'The customer has been told. No fee.',
    headline: 'You cancelled this booking',
    intro: `We told ${p.guest?.name} that the shop cancelled. The customer pays no fee, and the bikes are free again in your calendar.`,
    news: [p.cancelReason && ['Reason', esc(p.cancelReason), p.cancelReason]],
    cancelled: true,
  } : {
    subject: `Cancelled ${p.ref} · ${p.guest?.name} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: `${p.guest?.name} cancelled the booking`,
    headline: 'A customer cancelled',
    intro: `${p.guest?.name} cancelled this booking. No need to get the bikes ready.`,
    news: [p.cancelReason && ['Reason', esc(p.cancelReason), p.cancelReason]],
    cancelled: true,
  }) : p.cancelledBy === 'shop' ? {
    subject: `ร้านยกเลิกแล้ว ${p.ref} · ${p.guest?.name} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: 'ลูกค้าได้รับแจ้งแล้ว ไม่มีค่าธรรมเนียม',
    headline: 'ร้านยกเลิกการจองนี้แล้ว',
    intro: `เราแจ้ง ${p.guest?.name} แล้วว่าร้านยกเลิก ลูกค้าไม่เสียค่าธรรมเนียม รถกลับมาว่างในปฏิทินแล้ว`,
    news: [p.cancelReason && ['เหตุผล', esc(p.cancelReason), p.cancelReason]],
    cancelled: true,
  } : {
    subject: `ยกเลิกแล้ว ${p.ref} · ${p.guest?.name} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: `${p.guest?.name} ยกเลิกการจอง`,
    headline: 'ลูกค้ายกเลิกการจอง',
    intro: `${p.guest?.name} ยกเลิกการจองนี้แล้ว ไม่ต้องเตรียมรถ`,
    news: [p.cancelReason && ['เหตุผล', esc(p.cancelReason), p.cancelReason]],
    cancelled: true,
  }),
  /* overbooking (server/pms/engine.js): the shop's system had no bike for a booking already confirmed to the traveller */
  'email.shop_overbooking': (p, ctx) => shopMail(p, ctx, langOf(p) === 'en' ? {
    subject: `Urgent: overbooking ${p.ref} · resolve by ${when(p.deadline, 'en')}`,
    preheader: `The PMS has no free ${(p.short || []).map(SW.en.short).join(', ')}`,
    headline: 'Overbooking: action needed',
    intro: `This booking is confirmed with ${p.guest?.name}, but your back-office system (PMS) has no free bike for it. Find a replacement and press "Replacement arranged", or cancel and tell the customer, by ${when(p.deadline, 'en')}. After that, the customer can cancel for free or move to another shop, and our team will call you.`,
    news: [['Short', esc((p.short || []).map(SW.en.short).join(', ')), (p.short || []).map(SW.en.short).join(', ')],
      ['Resolve by', `<b>${when(p.deadline, 'en')}</b>`, when(p.deadline, 'en')]],
  } : {
    subject: `ด่วน: จองซ้อน ${p.ref} · จัดการก่อน ${when(p.deadline)}`,
    preheader: `PMS ไม่มี ${(p.short || []).map((x) => `${x.model} ${x.qty} คัน`).join(', ')} ว่าง`,
    headline: 'จองซ้อน ต้องจัดการ',
    intro: `การจองนี้ยืนยันกับ ${p.guest?.name} แล้ว แต่ระบบหลังร้าน (PMS) ไม่มีรถว่างให้ หารถทดแทนแล้วกด "จัดรถทดแทนแล้ว" หรือยกเลิกและแจ้งลูกค้า ภายใน ${when(p.deadline)} ถ้าเกินเวลา ลูกค้าจะยกเลิกฟรีหรือย้ายไปร้านอื่นได้ และทีมงานจะโทรหาร้าน`,
    news: [['ขาด', esc((p.short || []).map((x) => `${x.model} ${x.qty} คัน`).join(', ')), (p.short || []).map((x) => `${x.model} ${x.qty} คัน`).join(', ')],
      ['ต้องจัดการก่อน', `<b>${when(p.deadline)}</b>`, when(p.deadline)]],
  }),
  /* the booking fee was not paid in time (0088; written by booking.expire_one): the bikes are free again. linked: they were given a way to pay, so they may have paid (0121) */
  'email.booking_payment_expired': (p, { siteUrl }) => {
    const L = langOf(p), en = L === 'en', bikes = p.items.map((i) => `${i.qty} × ${i.model}`).join(', ');
    const link = p.linked ? `${siteUrl}/#/booking-payment/${encodeURIComponent(p.ref)}` : `${siteUrl}/#/search/${encodeURIComponent(p.shop.slug)}`;   // they had a way to pay: to what became of it, and not to book, and pay, again
    const headline = en ? 'The time to pay ran out' : 'หมดเวลาจ่ายค่าจอง';
    const intro = en ? `We did not receive the booking fee for ${p.ref} in time, so the bikes${p.trips?.length ? ' and the trip seats' : ''} are no longer held. ${p.linked ? 'If you did pay, do not pay or book again: we will check it and either confirm your booking or refund you in full. See the latest status on your booking page.' : 'Nothing was charged. You can book again if they are still free.'}`
      : `เราไม่ได้รับค่าจองของการจอง ${p.ref} ภายในเวลา จึงปล่อยรถ${p.trips?.length ? 'และที่นั่งทริป' : ''}ที่กันไว้แล้ว ${p.linked ? 'ถ้าคุณจ่ายไปแล้ว ไม่ต้องจ่ายซ้ำหรือจองใหม่ เราจะตรวจสอบ แล้วยืนยันการจองหรือคืนเงินเต็มจำนวน ดูสถานะล่าสุดได้ที่หน้าการจอง' : 'ยังไม่มีการเก็บเงิน ถ้ายังว่างอยู่ คุณจองใหม่ได้'}`;
    const facts = [[en ? 'Booking number' : 'หมายเลขการจอง', p.ref], [en ? 'Shop' : 'ร้าน', p.shop.name], [en ? 'Bikes' : 'รถ', bikes], [en ? 'Pick-up' : 'รับรถ', when(p.pickAt, L)], [en ? 'Return' : 'คืนรถ', when(p.returnAt, L)],
      ...(p.trips || []).map((t) => [en ? 'Trip' : 'ทริป', t]), [en ? 'Payment was due by' : 'ต้องจ่ายก่อน', when(p.expiredAt, L)]].filter(([, v]) => v);
    const cta = p.linked ? (en ? 'See the status' : 'ดูสถานะการจอง') : en ? 'Book again' : 'จองใหม่';
    return { to: p.to, subject: en ? `Payment time ran out: booking ${p.ref}` : `หมดเวลาจ่ายค่าจอง: การจอง ${p.ref}`,
      html: page({ L, title: headline, preheader: intro, body: row(esc(en ? hiEn(p.name) : hi(p.name))) + row(`<b style="font-size:22px">${esc(headline)}</b><br>${esc(intro)}`, 'padding-bottom:20px') + pairs(facts.map(([k, v]) => [esc(k), esc(v)])) + button(link, cta) }),
      text: [en ? hiEn(p.name) : hi(p.name), '', intro, '', ...facts.map(([k, v]) => `${k}: ${v}`), '', `${cta}: ${link}`].join('\n') };
  },

  /* a payment came in and is not used for the booking (pay/settle.js; routes/customer.js queueFeeReturning): it is going back. Never that it was sent */
  'email.booking_fee_returning': (p, ctx) => {
    const en = langOf(p) === 'en', amount = baht(p.amount), link = `${ctx.siteUrl}/#/trips/${encodeURIComponent(p.ref)}`;
    const why = en ? { twice: 'We received more than one payment for this. One was used, and this one is refunded.', cancelled: 'This booking was cancelled before your payment came in, so it stays cancelled.', dates: 'Your payment for the new dates came in after the change had ended. The dates were not changed, and your booking is as it was.',
      part: 'Your payment for the added days came in after the time to pay, and we could not add them. The return time is as it was.', late: 'Your payment came in after the time to pay, and we could no longer confirm this booking.' }[p.why]
      : { twice: 'มีเงินเข้ามามากกว่า 1 ครั้งสำหรับรายการนี้ เราใช้ไปแล้ว 1 ครั้ง ส่วนครั้งนี้คืนให้คุณ', cancelled: 'การจองนี้ยกเลิกไปก่อนที่เงินของคุณจะเข้า การจองจึงยังยกเลิกอยู่', dates: 'เงินส่วนต่างของคุณเข้าหลังจากคำขอเปลี่ยนวันจบไปแล้ว จึงไม่ได้เปลี่ยนวัน และการจองเดิมไม่เปลี่ยน',
        part: 'เงินค่าจองของวันที่ต่อเข้าหลังหมดเวลาจ่าย เราจึงต่อวันให้ไม่ได้ กำหนดคืนรถเหมือนเดิม', late: 'เงินของคุณเข้าหลังหมดเวลาจ่าย และเรายืนยันการจองนี้ให้ไม่ได้แล้ว' }[p.why];
    return taxMail(p, { subject: en ? `We are refunding ${amount} · booking ${p.ref}` : `กำลังคืนเงิน ${amount} ให้คุณ · การจอง ${p.ref}`,
      headline: en ? 'We received your payment and are refunding it' : 'ได้รับเงินแล้ว กำลังคืนให้คุณ',
      intro: en ? `${why} We are refunding the full ${amount}. There is nothing you need to do.` : `${why} เรากำลังคืนเงินเต็มจำนวน ${amount} คุณไม่ต้องทำอะไร`,
      facts: [[en ? 'Amount being refunded' : 'ยอดที่กำลังคืน', amount], [en ? 'Booking number' : 'หมายเลขการจอง', p.ref], [en ? 'Shop' : 'ร้าน', p.shop.name]], link, cta: en ? 'View booking' : 'ดูการจอง', note: REFUND_TIME[en ? 'en' : 'th'] });
  },

  /* a refund the team transfers itself (0148; routes/customer.js queuePayoutMail). An account is taken on the booking's page alone: said each time, as others may write and ask for one */
  'email.booking_payout_ask': (p, ctx) => {
    const en = langOf(p) === 'en', amount = baht(p.amount), again = p.step > 0;
    return taxMail(p, { subject: en ? `${again ? 'Reminder: add' : 'Add'} a bank account for your ${amount} refund · booking ${p.ref}` : `${again ? 'เตือน: ' : ''}ใส่บัญชีรับเงินคืน ${amount} · การจอง ${p.ref}`,
      headline: en ? 'Add a bank account for your refund' : 'ใส่บัญชีรับเงินคืน',
      intro: p.closed ? CLOSED_ASK(en, amount) : en ? `We owe you a refund of ${amount}, and our team will transfer it to your bank account. Add the account on your booking page. The account must be in the name on the booking. We never ask for it by chat, LINE or email.`
        : `เรามีเงินคืนให้คุณ ${amount} ทีมงานจะโอนเข้าบัญชีธนาคารของคุณ ใส่บัญชีได้ที่หน้าการจอง ชื่อบัญชีต้องตรงกับชื่อผู้จอง เราไม่ขอเลขบัญชีทางแชต LINE หรืออีเมล`,
      facts: payoutFacts(p, en), ...payoutWay(p, ctx, en ? 'Add my account' : 'ใส่บัญชี', en), note: HAND_REFUND_TIME[en ? 'en' : 'th'] });
  },
  'email.booking_payout_account': (p, ctx) => {
    const en = langOf(p) === 'en';
    return taxMail(p, { subject: en ? `${p.changed ? 'Your refund account was changed' : 'Your refund account is saved'} · booking ${p.ref}` : `${p.changed ? 'เปลี่ยนบัญชีรับเงินคืนแล้ว' : 'บันทึกบัญชีรับเงินคืนแล้ว'} · การจอง ${p.ref}`,
      headline: en ? (p.changed ? 'Your refund account was changed' : 'Your refund account is saved') : p.changed ? 'เปลี่ยนบัญชีรับเงินคืนแล้ว' : 'บันทึกบัญชีรับเงินคืนแล้ว',
      intro: p.closed ? (en ? 'Your account on our site is closed, so our team saved this bank account for you, as you asked. If you did not ask for it, tell our team from the help page now. Nothing is transferred in the first 24 hours.'
        : 'บัญชีเว็บของคุณปิดไปแล้ว ทีมงานจึงบันทึกบัญชีธนาคารนี้ให้ตามที่คุณแจ้ง ถ้าคุณไม่ได้แจ้ง ให้บอกทีมงานจากหน้าช่วยเหลือทันที เราไม่โอนเงินใน 24 ชั่วโมงแรก')
        : en ? 'If this was you, there is nothing to do: our team checks it and then transfers your refund. If it was not you, change the account on your booking page now and tell our team from the help page. Nothing is transferred in the first 24 hours.'
        : 'ถ้าคุณเป็นคนทำ ไม่ต้องทำอะไรเพิ่ม ทีมงานจะตรวจแล้วโอนเงินคืนให้ ถ้าไม่ใช่คุณ ให้เปลี่ยนบัญชีในหน้าการจองทันที แล้วแจ้งทีมงานจากหน้าช่วยเหลือ เราไม่โอนเงินใน 24 ชั่วโมงแรก',
      facts: payoutFacts(p, en), ...payoutWay(p, ctx, en ? 'View booking' : 'ดูการจอง', en) });
  },
  'email.booking_payout_done': (p, ctx) => {
    const en = langOf(p) === 'en', amount = baht(p.amount);
    return taxMail(p, { subject: en ? `We transferred your ${amount} refund · booking ${p.ref}` : `โอนเงินคืน ${amount} แล้ว · การจอง ${p.ref}`, headline: en ? 'We transferred your refund' : 'โอนเงินคืนให้คุณแล้ว',
      intro: en ? `Our team transferred the full ${amount} to your bank account. We paid the transfer fee.${p.abroad ? ' It may take a few days to arrive, and your bank may charge its own fee to receive it.' : ''}`
        : `ทีมงานโอนเงินคืนเต็มจำนวน ${amount} เข้าบัญชีของคุณแล้ว เราออกค่าโอนให้${p.abroad ? ' อาจใช้เวลาหลายวันกว่าเงินจะถึง และธนาคารปลายทางอาจหักค่ารับโอนเอง' : ''}`,
      facts: payoutFacts(p, en), ...payoutWay(p, ctx, en ? 'View booking' : 'ดูการจอง', en) });
  },
  'email.booking_payout_failed': (p, ctx) => {
    const en = langOf(p) === 'en', amount = baht(p.amount);
    return taxMail(p, { subject: en ? `The transfer did not go through: add another account · booking ${p.ref}` : `โอนเงินคืนไม่สำเร็จ ขอบัญชีใหม่ · การจอง ${p.ref}`, headline: en ? 'The transfer did not go through' : 'โอนเงินคืนไม่สำเร็จ',
      intro: p.closed ? CLOSED_ASK(en, amount, true) : en ? `The bank did not accept our transfer to the account you gave, so your ${amount} is still with us. Check the details and add the account again, or another one, on your booking page. We never ask for it by chat, LINE or email.`
        : `ธนาคารไม่รับการโอนเข้าบัญชีที่คุณใส่ เงินคืน ${amount} จึงยังอยู่กับเรา ตรวจรายละเอียดแล้วใส่บัญชีอีกครั้งหรือใส่บัญชีอื่นได้ที่หน้าการจอง เราไม่ขอเลขบัญชีทางแชต LINE หรืออีเมล`,
      facts: payoutFacts(p, en), ...payoutWay(p, ctx, en ? 'Add my account' : 'ใส่บัญชี', en), note: HAND_REFUND_TIME[en ? 'en' : 'th'] });
  },

  /* a payment that a person has to look at first (pay/settle.js; routes/customer.js queueFeeChecking): not why, and nothing of what will come of it */
  'email.booking_fee_checking': (p, ctx) => {
    const en = langOf(p) === 'en', link = `${ctx.siteUrl}/#/trips/${encodeURIComponent(p.ref)}`;
    return taxMail(p, { subject: en ? `We received your payment and are checking it · booking ${p.ref}` : `ได้รับเงินแล้ว กำลังตรวจสอบ · การจอง ${p.ref}`,
      headline: en ? 'We received your payment and are checking it' : 'ได้รับเงินแล้ว กำลังตรวจสอบ',
      intro: en ? 'Your payment came in, and our team is checking it. Please don’t pay again. We will email you the result.' : 'เงินของคุณเข้ามาแล้ว ทีมงานกำลังตรวจสอบรายการนี้ ไม่ต้องจ่ายซ้ำ เราจะส่งอีเมลบอกผล',
      facts: [[en ? 'Booking number' : 'หมายเลขการจอง', p.ref], [en ? 'Shop' : 'ร้าน', p.shop.name]], link, cta: en ? 'View booking' : 'ดูการจอง' });
  },

  /* the provider has sent the money back (pay/refunds.js; routes/customer.js queueRefundSent). Sent: their bank has yet to show it, so never that they have it */
  'email.booking_refund_sent': (p, ctx) => {
    const en = langOf(p) === 'en', amount = baht(p.amount), link = `${ctx.siteUrl}/#/trips/${encodeURIComponent(p.ref)}`;
    return taxMail(p, { subject: en ? `Refund of ${amount} sent · booking ${p.ref}` : `ส่งเงินคืน ${amount} แล้ว · การจอง ${p.ref}`,
      headline: en ? 'We sent your refund' : 'ส่งเงินคืนเข้าช่องทางเดิมแล้ว',
      intro: en ? `We sent your refund of ${amount} to the card or account you paid with. Your bank is processing it.` : `ส่งเงินคืน ${amount} เข้าช่องทางเดิมแล้ว ธนาคารกำลังดำเนินการ`,
      facts: [[en ? 'Refund' : 'ยอดที่ส่งคืน', amount], [en ? 'Booking number' : 'หมายเลขการจอง', p.ref], [en ? 'Shop' : 'ร้าน', p.shop.name]], link, cta: en ? 'View booking' : 'ดูการจอง', note: (p.part ? PART_REFUND_TIME : REFUND_TIME)[en ? 'en' : 'th'] });
  },

  /* cannotSupply: the shop said so itself (0093); else its system had no bike and it did not answer in time (server/pms/engine.js) */
  'email.booking_overbooked': (p, ctx) => {
    const en = langOf(p) === 'en', L = langOf(p), by = when(p.pickAt, L), paid = p.fee?.paid ? baht(p.fee.paid) : null;
    if (p.cannotSupply) return bookingMail(p, ctx, en ? {
      subject: `Please choose: ${p.shop.name} can't give you a bike · ${p.ref}`,
      preheader: 'Move to another shop with no new booking fee, or cancel',
      headline: "The shop can't give you the bike you booked",
      intro: `Choose from your booking page before ${by}: move to another shop with bikes free on the same days, with no new booking fee, or cancel${paid ? ` and get the full ${paid} booking fee back` : ' at no cost'}. If you don't choose by then, the booking is cancelled${paid ? ' and the booking fee is refunded in full' : ''}.`,
      news: [p.supplyReason && ['From the shop', esc(p.supplyReason), p.supplyReason], ['Choose by', `<b>${by}</b>`, by]],
      ahead: 'choice',
    } : {
      subject: `ร้านจัดรถให้ไม่ได้ เลือกได้เลย: การจอง ${p.ref} · ${p.shop.name}`,
      preheader: 'ย้ายไปร้านอื่นโดยไม่เสียค่าจองเพิ่ม หรือยกเลิก',
      headline: 'ร้านจัดรถที่คุณจองให้ไม่ได้',
      intro: `เลือกได้จากหน้าการจองก่อน ${by}: ย้ายไปร้านอื่นที่มีรถว่างวันเดียวกันโดยไม่เสียค่าจองเพิ่ม หรือยกเลิก${paid ? `และได้ค่าจองคืนเต็มจำนวน ${paid}` : 'โดยไม่เสียอะไร'} ถ้าไม่ได้เลือกภายในเวลานี้ ระบบจะยกเลิกให้${paid ? 'และคืนค่าจองเต็มจำนวนเช่นกัน' : ''}`,
      news: [p.supplyReason && ['ร้านแจ้งว่า', esc(p.supplyReason), p.supplyReason], ['เลือกก่อน', `<b>${by}</b>`, by]],
      ahead: 'choice',
    });
    return bookingMail(p, ctx, en ? {
      subject: `Action may be needed: booking ${p.ref} · ${p.shop.name}`,
      preheader: 'The shop has not confirmed a bike yet. You can cancel for free or switch shops.',
      headline: 'The shop has not confirmed your bike yet',
      intro: `${p.shop.name}'s system shows the bike you booked may not be free. They have not confirmed a replacement in time. Your booking still stands, and you can now cancel it for free, or move it to another shop with a free bike on the same days from the booking page. Our team is also contacting the shop.`,
      news: [['Cancellation', '<b>Free</b>', 'Free']],
      ahead: 'choice',
    } : {
      subject: `ร้านยังจัดรถให้ไม่ได้: การจอง ${p.ref} · ${p.shop.name}`,
      preheader: 'ยกเลิกฟรี หรือย้ายไปร้านอื่นที่มีรถว่างได้',
      headline: 'ร้านยังยืนยันรถให้คุณไม่ได้',
      intro: `ระบบของ${withShopWord(p.shop.name)}แจ้งว่ารถที่คุณจองอาจไม่ว่าง และร้านยังจัดคันทดแทนไม่ทันเวลา การจองของคุณยังอยู่ แต่ตอนนี้คุณยกเลิกได้ฟรี หรือย้ายไปร้านอื่นที่มีรถว่างวันเดียวกันได้จากหน้าการจอง ทีมงาน ${BRAND} กำลังติดต่อร้านให้อยู่`,
      news: [['การยกเลิก', '<b>ฟรี</b>', 'ฟรี']],
      ahead: 'choice',
    });
  },

  'email.booking_supplied': (p, ctx) => bookingMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shop.name} has your bike: booking ${p.ref} goes ahead`,
    preheader: `Pick-up ${when(p.pickAt, 'en')}`, headline: 'The shop has your bike after all',
    intro: `${p.shop.name} found the bike for you. Your booking goes ahead as it was, with the same booking number and PIN. There is nothing to choose any more.`,
  } : {
    subject: `ร้านจัดรถให้ได้แล้ว: การจอง ${p.ref} · ${p.shop.name}`,
    preheader: `รับรถ ${when(p.pickAt)}`, headline: 'ร้านจัดรถให้คุณได้แล้ว',
    intro: `${withShopWord(p.shop.name)}หารถให้คุณได้แล้ว การจองเป็นไปตามเดิม หมายเลขการจองและ PIN ชุดเดิม ไม่ต้องเลือกอะไรแล้ว`,
  }),
  /* the traveller never came (0093): by the shop or the team. The booking fee is not refunded, and how to say it is wrong */
  'email.booking_no_show': (p, ctx) => {
    const en = langOf(p) === 'en';
    return bookingMail(p, ctx, en ? {
      subject: `Recorded as not picked up: booking ${p.ref} · ${p.shop.name}`,
      preheader: 'If this is wrong, tell us from your booking', headline: 'You were recorded as not picking up the bike',
      intro: `${p.byTeam ? 'Our team' : p.shop.name} recorded that nobody came for the bike at ${when(p.pickAt, 'en')}, so it is free for others again. If this is wrong, message the shop from the booking page or contact our team as soon as you can.`,
      news: [feeNews(p, true)], cancelled: true,
    } : {
      subject: `บันทึกว่าไม่ได้มารับรถ: การจอง ${p.ref} · ${p.shop.name}`,
      preheader: 'ถ้าไม่ถูกต้อง แจ้งได้จากหน้าการจอง', headline: 'บันทึกว่าคุณไม่ได้มารับรถ',
      intro: `${p.byTeam ? 'ทีมงาน' : withShopWord(p.shop.name)}บันทึกว่าไม่มีคนมารับรถตามเวลา ${when(p.pickAt)} รถจึงเปิดให้คนอื่นจองแล้ว ถ้าไม่ถูกต้อง ส่งข้อความถึงร้านจากหน้าการจอง หรือติดต่อทีมงานโดยเร็วที่สุด`,
      news: [feeNews(p, false)], cancelled: true,
    });
  },
  'email.booking_restored': (p, ctx) => bookingMail(p, ctx, langOf(p) === 'en' ? {
    subject: `Your booking is back on: ${p.ref} · ${p.shop.name}`,
    preheader: `Pick-up ${when(p.pickAt, 'en')}`, headline: 'Your booking is confirmed again',
    intro: `Our team took back the "not picked up" on this booking. ${p.shop.name} has your bike, and your booking number and PIN are the same.`,
  } : {
    subject: `การจองกลับมาใช้ได้แล้ว: ${p.ref} · ${p.shop.name}`,
    preheader: `รับรถ ${when(p.pickAt)}`, headline: 'การจองของคุณยืนยันแล้วเหมือนเดิม',
    intro: `ทีมงานแก้รายการ "ไม่มารับรถ" ของการจองนี้ให้แล้ว ${withShopWord(p.shop.name)}ยังมีรถให้คุณ หมายเลขการจองและ PIN ชุดเดิม`,
  }),
  'email.shop_booking_no_show': (p, ctx) => shopMail(p, ctx, langOf(p) === 'en' ? {
    subject: `Not picked up ${p.ref} · ${p.guest?.name} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: 'The bikes are free again', headline: 'This booking is recorded as not picked up',
    intro: `${p.byTeam ? 'Our team recorded' : 'Your shop recorded'} that ${p.guest?.name} did not come. The bikes are free again in your calendar. If it was a mistake, contact our team: only they can take it back.`,
    news: [p.teamReason && ['Reason', esc(p.teamReason), p.teamReason]], cancelled: true,
  } : {
    subject: `ไม่มารับรถ ${p.ref} · ${p.guest?.name} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: 'รถกลับมาว่างในปฏิทินแล้ว', headline: 'บันทึกว่าลูกค้าไม่มารับรถแล้ว',
    intro: `${p.byTeam ? 'ทีมงาน' : 'ร้าน'}บันทึกว่า ${p.guest?.name} ไม่มารับรถ รถกลับมาว่างในปฏิทินแล้ว ถ้ากดผิด ติดต่อทีมงาน ร้านแก้กลับเองไม่ได้`,
    news: [p.teamReason && ['เหตุผล', esc(p.teamReason), p.teamReason]], cancelled: true,
  }),
  'email.shop_booking_restored': (p, ctx) => shopMail(p, ctx, langOf(p) === 'en' ? {
    subject: `Back on: booking ${p.ref} · ${p.guest?.name} · ${day(p.pickAt, 'en')}–${day(p.returnAt, 'en')}`,
    preheader: `Pick-up ${when(p.pickAt, 'en')}`, headline: 'This booking is confirmed again',
    intro: `Our team took back the "not picked up". ${p.guest?.name} is still coming: please have the bikes ready. They are taken in your calendar again.`,
    news: [p.teamReason && ['Reason', esc(p.teamReason), p.teamReason]],
  } : {
    subject: `การจองกลับมาแล้ว ${p.ref} · ${p.guest?.name} · ${day(p.pickAt)}–${day(p.returnAt)}`,
    preheader: `รับรถ ${when(p.pickAt)}`, headline: 'การจองนี้กลับเป็นยืนยันแล้ว',
    intro: `ทีมงานแก้รายการ "ไม่มารับรถ" แล้ว ${p.guest?.name} ยังมารับรถ เตรียมรถไว้ให้พร้อม ปฏิทินกันรถให้แล้ว`,
    news: [p.teamReason && ['เหตุผล', esc(p.teamReason), p.teamReason]],
  }),

  'email.shop_application_approved': (p, ctx) => onboardMail(p, ctx, {
    subject: `อนุมัติแล้ว: ${p.shopName} เข้าร่วม ${BRAND}`,
    headline: `ยินดีต้อนรับสู่ ${BRAND}`,
    lines: [`ทีมงานอนุมัติ ${p.shopName} แล้ว และสร้างร้านให้คุณในเว็บสำหรับร้านเช่า โดยคุณเป็นเจ้าของร้าน`,
      'ขั้นต่อไป: เข้าสู่ระบบด้วยบัญชีเดียวกับที่ใช้สมัคร ใส่ข้อมูลร้าน ตำแหน่งร้าน รุ่นรถและราคา แล้วกด "ส่งให้ทีมตรวจ"',
      'ทีมงานตรวจภายใน 1 วันทำการ แล้วร้านจะขึ้นในผลค้นหาให้นักเดินทางจองได้ทันที'],
  }),
  /* reasons (0058, lib/application-review.js): what the team picked, as the applicant reads it; message: the team's own words */
  'email.shop_application_rejected': (p, ctx) => onboardMail(p, ctx, {
    subject: `ผลการสมัครของ ${p.shopName}`,
    headline: 'ยังรับร้านของคุณเข้าร่วมไม่ได้ในตอนนี้',
    lines: [`ขอบคุณที่สนใจร่วมกับ ${BRAND} ทีมงานพิจารณาใบสมัครของ ${p.shopName} แล้ว และยังรับเข้าร่วมไม่ได้ในตอนนี้${p.reasons?.length ? ' เพราะ' : ''}`,
      ...(p.reasons || []).map((x) => `• ${x}`),
      `อยากสมัครใหม่เมื่อพร้อม ส่งใบสมัครได้ที่ ${ctx.shopUrl}#/join`, helpLine(ctx, 'th')],
    note: p.message || null, noteLabel: 'ข้อความจากทีมงาน',
    link: null,
  }),
  /* the team sent the application back (0058, server/admin/shop-page.js): what to fix, by when, and where to send it again */
  'email.shop_application_needs_fix': (p, ctx) => onboardMail(p, ctx, {
    subject: `${p.shopName}: ขอให้แก้ใบสมัครอีกนิด`,
    headline: 'ขอให้แก้ใบสมัครอีกนิดก่อนอนุมัติ',
    lines: [`ขอบคุณที่สมัคร ${p.shopName} กับ ${BRAND} ทีมงานตรวจแล้ว ขอให้แก้ตามรายการนี้`,
      ...(p.items || []).map((x) => `• ${x}`),
      `แก้แล้วกดส่งใบสมัครอีกครั้งได้ภายใน ${when(p.dueAt)} ถ้าเกินวันนี้ใบสมัครจะปิดเอง`],
    note: p.message || null, noteLabel: 'ข้อความจากทีมงาน',
    cta: 'แก้ใบสมัคร', link: `${ctx.shopUrl}#/join`,
  }),
  /* the team changed the shop's commission (0058, server/admin/shop-page.js): the base rate, a promo for some days, or
     a promo taken back. Bookings made before keep the rate they were made with. */
  'email.shop_commission_changed': (p, ctx) => {
    const en = langOf(p) === 'en', d = (x) => (x ? fmt(en ? 'en' : 'th', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${x}T12:00:00+07:00`)).replace(/ ค\.ศ\./, '') : '');
    const T = en ? {
      base: [`${p.shopName}: your commission is now ${p.rate}%`, `Your commission is now ${p.rate}%`, `From now on, new bookings at ${p.shopName} use ${p.rate}% (was ${p.from}%).`],
      deal: [`${p.shopName}: ${p.rate}% commission from ${d(p.startsOn)}`, `A lower commission for a while`, `New bookings at ${p.shopName} made from ${d(p.startsOn)} to ${d(p.endsOn)} use ${p.rate}%. After that, it goes back to ${p.from}% by itself.`],
      deal_cancelled: [`${p.shopName}: the ${p.from}% commission promo has ended`, 'The commission promo has ended', `New bookings at ${p.shopName} use ${p.rate}% again.`],
      keep: 'Bookings made before keep the rate they were made with.', label: 'Reason', cta: 'Open your shop',
    } : {
      base: [`${p.shopName}: ค่าคอมเปลี่ยนเป็น ${p.rate}%`, `ค่าคอมของร้านเปลี่ยนเป็น ${p.rate}%`, `ตั้งแต่ตอนนี้ การจองใหม่ของ ${p.shopName} ใช้ค่าคอม ${p.rate}% (เดิม ${p.from}%)`],
      deal: [`${p.shopName}: ค่าคอม ${p.rate}% ตั้งแต่ ${d(p.startsOn)}`, 'ค่าคอมโปรช่วงหนึ่ง', `การจองใหม่ของ ${p.shopName} ที่สร้างระหว่าง ${d(p.startsOn)} ถึง ${d(p.endsOn)} ใช้ค่าคอม ${p.rate}% หลังจากนั้นกลับเป็น ${p.from}% เอง`],
      deal_cancelled: [`${p.shopName}: สิ้นสุดค่าคอมโปร ${p.from}%`, 'สิ้นสุดค่าคอมโปรแล้ว', `การจองใหม่ของ ${p.shopName} กลับมาใช้ค่าคอม ${p.rate}%`],
      keep: 'การจองที่มีอยู่แล้วใช้อัตราตอนจองเหมือนเดิม', label: 'เหตุผล', cta: 'เปิดเว็บร้าน',
    };
    const [subject, headline, line] = T[p.kind] || T.base;
    return onboardMail(p, ctx, { subject, headline, lines: [line, T.keep], note: p.reason || null, noteLabel: T.label, cta: T.cta, link: `${ctx.shopUrl}#/overview` });
  },
  /* a shop closing for good (0059, server/admin/shop-close.js and reminders.js closeShops): kind closing (no new
     bookings, closes after the last one on closesOn), reminder (7 days before), closed */
  /* what the shop's bell says, by email to the people who turned email on for it (shop.notify_team, 0060): a message, a review,
     a question · test: the "send a test email" button on the shop's notification settings */
  'email.shop_bell': (p, ctx) => {
    const en = langOf(p) === 'en';
    const WHAT = en ? { message: 'New message', review: 'New review', question: 'New question' } : { message: 'ข้อความใหม่', review: 'รีวิวใหม่', question: 'คำถามใหม่' };
    const link = p.link && String(p.link).startsWith('/partner/') ? `${ctx.shopUrl}${String(p.link).slice('/partner/'.length)}` : `${ctx.shopUrl}`;
    if (p.test) {
      return onboardMail(p, ctx, en ? {
        subject: `Test email from ${BRAND} · ${p.shop}`, headline: 'Your emails reach you',
        lines: [`This is a test from ${p.shop}'s notification settings. Emails about the things you ticked will come to this address.`],
        link: `${ctx.shopUrl}#/notify`, cta: 'Open notification settings',
      } : {
        subject: `อีเมลทดสอบจาก ${BRAND} · ${p.shop}`, headline: 'อีเมลถึงคุณแล้ว',
        lines: [`อีเมลนี้ส่งจากหน้าการแจ้งเตือนของ ${p.shop} เรื่องที่คุณเลือกไว้จะส่งมาที่อีเมลนี้`],
        link: `${ctx.shopUrl}#/notify`, cta: 'เปิดหน้าการแจ้งเตือน',
      });
    }
    const what = WHAT[p.event] || (en ? 'News' : 'เรื่องใหม่');
    return onboardMail(p, ctx, {
      subject: `${what} · ${p.shop}`, headline: p.title || what, lines: [p.body].filter(Boolean),
      link, cta: en ? 'Open your shop site' : 'เปิดเว็บร้าน',
      ...(en && { team: `The ${BRAND} team · Change what you get by email in Notifications on your shop site` }),
      ...(!en && { team: `ทีมงาน ${BRAND} · เลือกเรื่องที่จะได้อีเมลที่หน้า การแจ้งเตือน ในเว็บร้าน` }),
    });
  },
  'email.shop_closing': (p, ctx) => {
    const en = langOf(p) === 'en', d = (x) => (x ? fmt(en ? 'en' : 'th', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${x}T12:00:00+07:00`)).replace(/ ค\.ศ\./, '') : '');
    const T = en ? {
      closing: [`${p.shopName} takes no new bookings and closes on ${d(p.closesOn)}`, 'Your shop is closing', [
        `Our team has stopped new bookings at ${p.shopName}. Travellers no longer find it in search.`,
        `The ${p.bookings} booking(s) you already have go ahead as usual: hand over and take back the bikes, and reply to messages. Once the last bike is back (${d(p.closesOn)}), the shop closes by itself.`]],
      reminder: [`${p.shopName} closes on ${d(p.closesOn)}`, 'Your shop closes in a week', [
        `${p.shopName} closes once the last booking is over, on ${d(p.closesOn)}. Please make sure every bike comes back on time.`]],
      closed: [`${p.shopName} is closed`, 'Your shop is closed', [
        `${p.shopName} is now closed. It is no longer in search and takes no bookings.`,
        'You can still open your shop site to see past bookings and reports.', helpLine(ctx, 'en')]],
      label: 'Reason', cta: 'Open your shop site',
    } : {
      closing: [`${p.shopName} หยุดรับจองใหม่ และจะปิดวันที่ ${d(p.closesOn)}`, 'ร้านของคุณกำลังปิด', [
        `ทีมงานหยุดรับจองใหม่ของ ${p.shopName} แล้ว ลูกค้าจะค้นหาร้านไม่เจออีก`,
        `การจองที่มีอยู่ ${p.bookings} รายการเดินต่อตามปกติ ส่งมอบรถ รับคืน และตอบข้อความได้เหมือนเดิม เมื่อคืนรถคันสุดท้ายแล้ว (${d(p.closesOn)}) ร้านจะปิดเอง`]],
      reminder: [`${p.shopName} จะปิดวันที่ ${d(p.closesOn)}`, 'อีก 7 วันร้านของคุณจะปิด', [
        `${p.shopName} จะปิดเมื่อการจองสุดท้ายจบ วันที่ ${d(p.closesOn)} ช่วยดูให้รถทุกคันคืนตรงเวลา`]],
      closed: [`${p.shopName} ปิดแล้ว`, 'ร้านของคุณปิดแล้ว', [
        `${p.shopName} ปิดแล้ว ไม่อยู่ในผลค้นหาและรับจองไม่ได้อีก`,
        'ยังเข้าเว็บร้านเพื่อดูการจองเก่าและรายงานได้', helpLine(ctx, 'th')]],
      label: 'เหตุผล', cta: 'เปิดเว็บร้าน',
    };
    const [subject, headline, lines] = T[p.kind] || T.closed;
    return onboardMail(p, ctx, { subject, headline, lines, note: p.kind === 'reminder' ? null : p.note || null, noteLabel: T.label, cta: T.cta, link: `${ctx.shopUrl}#/overview` });
  },
  'email.shop_returned': (p, ctx) => onboardMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName}: a few changes before opening`,
    headline: 'A few changes before we open your shop',
    lines: [`We checked ${p.shopName}. Please make the changes below, then press "Send for review" again.`],
    note: p.note,
    cta: 'Edit your shop',
  } : {
    subject: `${p.shopName}: ขอแก้ไขเล็กน้อยก่อนเปิดร้าน`,
    headline: 'ขอแก้ไขอีกนิดก่อนเปิดร้าน',
    lines: [`ทีมงานตรวจ ${p.shopName} แล้ว ขอให้แก้ไขตามข้อความด้านล่าง แล้วกด "ส่งให้ทีมตรวจ" อีกครั้ง`],
    note: p.note,
    cta: 'แก้ไขร้าน',
  }),
  /* the team checked one part of the shop's business details (server/admin/app.js PUT /shops/:id/business/review, 0053,
     0079): identity, vat or payout. A mail queued before the parts were split has none: it is about the payout account */
  'email.business_approved': (p, ctx) => {
    const url = `${ctx.shopUrl}#/business`, W = {
      identity: { en: ['business details approved', 'Your business details are approved', `We checked the registered name, tax ID and address of ${p.shopName}. They are used on tax papers.`, `If you change the registered name or the tax ID, our team checks your ${payoutsOpen() ? 'payout account and ' : ''}VAT registration again.`],
        th: ['ข้อมูลผู้ประกอบการผ่านการตรวจแล้ว', 'ข้อมูลผู้ประกอบการผ่านการตรวจแล้ว', `ทีมงานตรวจชื่อตามทะเบียน เลขผู้เสียภาษี และที่อยู่ของ ${p.shopName} แล้ว ข้อมูลนี้ใช้ในเอกสารภาษี`, `ถ้าแก้ชื่อหรือเลขผู้เสียภาษี ทีมงานจะตรวจ${payoutsOpen() ? 'บัญชีรับเงินและ' : ''}ทะเบียน VAT อีกครั้ง`] },
      vat: { en: ['VAT registration approved', 'Your VAT registration is approved', `We checked the VAT certificate (P.P.20) of ${p.shopName}. Travellers can ask your shop for a full tax invoice, which your shop issues.`, 'Your prices already include VAT. Travellers pay the same price as before.'],
        th: ['ทะเบียน VAT ผ่านการตรวจแล้ว', 'ทะเบียน VAT ผ่านการตรวจแล้ว', `ทีมงานตรวจใบ ภ.พ.20 ของ ${p.shopName} แล้ว ลูกค้าขอใบกำกับภาษีเต็มรูปแบบจากร้านได้ ร้านเป็นผู้ออก`, 'ราคาที่ตั้งไว้รวม VAT อยู่แล้ว ลูกค้าจ่ายเท่าเดิม'] },
      payout: { en: ['payout account approved', 'Your payout account is approved', `We checked the payout account of ${p.shopName}. Money travellers pay online will go to this account in the weekly payout.`, 'If you change the account, our team checks it again before the next payout.'],
        th: ['บัญชีรับเงินผ่านการตรวจแล้ว', 'บัญชีรับเงินผ่านการตรวจแล้ว', `ทีมงานตรวจบัญชีรับเงินของ ${p.shopName} แล้ว เงินค่าเช่าที่ลูกค้าจ่ายออนไลน์จะโอนเข้าบัญชีนี้ในรอบโอนรายสัปดาห์`, 'ถ้าแก้บัญชี ทีมงานจะตรวจอีกครั้งก่อนรอบโอนถัดไป'] },
    };
    const en = langOf(p) === 'en', [subject, headline, ...lines] = (W[p.part] || W.payout)[en ? 'en' : 'th'];
    return onboardMail(p, ctx, { subject: `${p.shopName}: ${subject}`, headline, lines, cta: en ? 'See the details' : 'ดูข้อมูล', link: url });
  },
  'email.business_returned': (p, ctx) => {
    const url = `${ctx.shopUrl}#/business`, en = langOf(p) === 'en';
    const what = ({ identity: ['ข้อมูลผู้ประกอบการ', 'business details'], vat: ['ข้อมูล VAT', 'VAT registration'] }[p.part] || ['ข้อมูลบัญชีรับเงิน', 'payout details'])[en ? 1 : 0];
    return onboardMail(p, ctx, en ? {
      subject: `${p.shopName}: please check your ${what}`, headline: `Please check your ${what}`,
      lines: [`We could not approve the ${what} of ${p.shopName} yet. Please fix what is below, then press "Send for review" again.`],
      note: p.note, cta: 'Fix the details', link: url,
    } : {
      subject: `${p.shopName}: ขอให้แก้${what}`, headline: `ขอให้แก้${what}`,
      lines: [`ทีมงานยังอนุมัติ${what}ของ ${p.shopName} ไม่ได้ ขอให้แก้ตามข้อความด้านล่าง แล้วกด "ส่งให้ทีมงานตรวจ" อีกครั้ง`],
      note: p.note, cta: 'แก้ข้อมูล', link: url,
    });
  },
  /* the team suspended the shop, or opened it again (server/admin/app.js PUT /shops/:id/status): the reason is the one
     the team typed, which the shop also sees in the red bar on its site (0039 app.my_shops) */
  'email.shop_suspended': (p, ctx) => onboardMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName} is suspended for now`,
    headline: 'Your shop is suspended for now',
    lines: [`Our team has suspended ${p.shopName}. Travellers cannot find it in search or open its page, and it takes no new bookings.`,
      'Bookings you already have stay as they are: hand over and take back the bikes, and reply to messages as usual. If you have no bike for one of them, say so on its page.',
      'Our team will open the shop again once the matter below is sorted out.', helpLine(ctx, 'en')],
    note: p.note, noteLabel: 'Reason', cta: 'Open your shop site',
  } : {
    subject: `${p.shopName} ถูกระงับชั่วคราว`,
    headline: 'ร้านของคุณถูกระงับชั่วคราว',
    lines: [`ทีมงานระงับ ${p.shopName} ชั่วคราว ระหว่างนี้ลูกค้าค้นหาร้านและเปิดหน้าร้านไม่ได้ และจองใหม่ไม่ได้`,
      'การจองที่มีอยู่แล้วยังดูแลได้ตามปกติ: ส่งมอบรถ รับรถคืน และตอบข้อความ ถ้าจัดรถให้การจองไหนไม่ได้ แจ้งในหน้าการจองนั้น',
      'ทีมงานจะเปิดร้านให้อีกครั้งเมื่อเรื่องด้านล่างเรียบร้อย', helpLine(ctx, 'th')],
    note: p.note, noteLabel: 'เหตุผล', cta: 'เปิดเว็บร้าน',
  }),
  'email.shop_reinstated': (p, ctx) => onboardMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName} is open again`,
    headline: 'Your shop is open again',
    lines: [`Our team has opened ${p.shopName} again. It is back in search and takes bookings as before.`],
    cta: 'Open your shop site',
  } : {
    subject: `${p.shopName} เปิดรับจองอีกครั้งแล้ว`,
    headline: 'ร้านของคุณกลับมาเปิดแล้ว',
    lines: [`ทีมงานเปิด ${p.shopName} อีกครั้งแล้ว ร้านกลับมาอยู่ในผลค้นหาและรับจองได้ตามปกติ`],
    cta: 'เปิดเว็บร้าน',
  }),
  /* the back office's own team (0041, server/admin/staff.js): told when their access to it changes, so an access given
     or taken away without them knowing (an admin account in the wrong hands) is noticed. A note-only change sends nothing. */
  'email.staff_added': (p, ctx) => staffMail(p, ctx, langOf(p) === 'en' ? {
    subject: `You can now open the ${BRAND} back office (${p.role})`,
    headline: 'You are on the back office team',
    lines: [`${p.by} added this account to the ${BRAND} back office team, as ${p.role}.`,
      'The first time, you need a setup code. An admin makes it and tells you by phone or in person. We never send it by email.',
      'Open the back office, sign in with a code sent to this address, type the setup code, then add a passkey or an authenticator app. Passkeys and apps this account already had are removed then.'],
  } : {
    subject: `คุณเข้าหลังบ้าน ${BRAND} ได้แล้ว (บทบาท ${p.role})`,
    headline: 'คุณอยู่ในทีมงานหลังบ้านแล้ว',
    lines: [`${p.by} เพิ่มบัญชีนี้เข้าทีมงานหลังบ้าน ${BRAND} บทบาท ${p.role}`,
      'ครั้งแรกต้องใช้รหัสตั้งค่า ขอจาก admin ทางโทรศัพท์หรือต่อหน้า เราไม่ส่งรหัสนี้ทางอีเมล',
      'เปิดหลังบ้าน เข้าด้วยรหัสที่ส่งมาที่อีเมลนี้ ใส่รหัสตั้งค่า แล้วเพิ่ม passkey หรือแอปยืนยัน ตอนนั้น passkey และแอปเดิมของบัญชีนี้จะถูกลบ'],
  }),
  'email.staff_role_changed': (p, ctx) => staffMail(p, ctx, langOf(p) === 'en' ? {
    subject: `Your back office role is now ${p.role}`,
    headline: `Your role is now ${p.role}`,
    lines: [`${p.by} changed this account's role in the ${BRAND} back office from ${p.fromRole} to ${p.role}.`],
  } : {
    subject: `บทบาทของคุณในหลังบ้านเปลี่ยนเป็น ${p.role}`,
    headline: `บทบาทของคุณเปลี่ยนเป็น ${p.role}`,
    lines: [`${p.by} เปลี่ยนบทบาทของบัญชีนี้ในหลังบ้าน ${BRAND} จาก ${p.fromRole} เป็น ${p.role}`],
  }),
  /* to every other admin when someone becomes one (0122): two admins can let money out, a week after they became one */
  'email.staff_new_admin': (p, ctx) => staffMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.who} is now an admin of the ${BRAND} back office`,
    headline: 'The back office has a new admin',
    lines: [`${p.by || 'A command on the server'} ${p.how === 'promoted' ? 'made' : 'added'} ${p.who} (${p.whoEmail})${p.how === 'promoted' ? ' an admin' : ' to the team as an admin'}.`, 'After 7 days they can be one of the two people who approve a refund. If this is not right, take their access away now on the team page.'],
  } : {
    subject: `${p.who} เป็น admin ของหลังบ้าน ${BRAND} แล้ว`,
    headline: 'หลังบ้านมี admin เพิ่ม 1 คน',
    lines: [`${p.by || 'คำสั่งบนเครื่องเซิร์ฟเวอร์'} ${p.how === 'promoted' ? 'เลื่อน' : 'เพิ่ม'} ${p.who} (${p.whoEmail}) เป็น admin`, 'ครบ 7 วันแล้วคนนี้ร่วมอนุมัติคืนเงินได้ ถ้าไม่ถูกต้อง เอาสิทธิ์ออกทันทีที่หน้าทีมงาน'],
  }),
  /* to every admin when someone joins the team as support, or is no longer an admin (0140, core.tell_team_change). A new admin is staff_new_admin */
  'email.staff_team_change': (p, ctx) => staffMail(p, ctx, langOf(p) === 'en' ? {
    subject: p.fromRole ? `${p.who}: back office role changed to ${p.role}` : `${p.who} joined the ${BRAND} back office as ${p.role}`,
    headline: p.fromRole ? 'A role on the team was changed' : 'The team has a new member',
    lines: [p.fromRole ? `${p.by || 'A command on the server'} changed the role of ${p.who} (${p.whoEmail}) from ${p.fromRole} to ${p.role}.` : `${p.by || 'A command on the server'} added ${p.who} (${p.whoEmail}) to the team as ${p.role}.`, 'If this is not right, change it on the team page.'],
  } : {
    subject: p.fromRole ? `เปลี่ยนบทบาทของ ${p.who} ในหลังบ้านเป็น ${p.role}` : `${p.who} เข้าทีมงานหลังบ้าน ${BRAND} เป็น ${p.role}`,
    headline: p.fromRole ? 'มีการเปลี่ยนบทบาทในทีมงาน' : 'ทีมงานมีคนเพิ่ม 1 คน',
    lines: [p.fromRole ? `${p.by || 'คำสั่งบนเครื่องเซิร์ฟเวอร์'} เปลี่ยนบทบาทของ ${p.who} (${p.whoEmail}) จาก ${p.fromRole} เป็น ${p.role}` : `${p.by || 'คำสั่งบนเครื่องเซิร์ฟเวอร์'} เพิ่ม ${p.who} (${p.whoEmail}) เข้าทีมงาน บทบาท ${p.role}`, 'ถ้าไม่ถูกต้อง แก้ที่หน้าทีมงาน'],
  }),
  /* a team member's account and wrong sign-in codes (0140, core.wrong_staff_code): which account, never what was typed */
  'email.staff_wrong_codes': (p, ctx) => {
    const en = langOf(p) === 'en', whose = p.whoEmail && p.whoEmail !== p.who ? `${p.who} (${p.whoEmail})` : p.who, at = setupTime(p.at, en);
    return staffMail(p, ctx, en ? {
      subject: `Wrong sign-in codes ${p.times} times on the team account of ${p.who}`, headline: 'Someone is typing wrong sign-in codes',
      lines: [`Wrong sign-in codes were typed ${p.times} times within 15 minutes on the back office account of ${whose}, the last on ${at}.`, 'Ask its owner whether it was them. If not, have them make their email account safe, and check their ways to sign in on the team page.', 'If it goes on without a break, we tell you again once a day.'],
    } : {
      subject: `ใส่รหัสเข้าสู่ระบบผิด ${p.times} ครั้งที่บัญชีทีมงาน ${p.who}`, headline: 'มีคนใส่รหัสเข้าสู่ระบบผิดหลายครั้ง',
      lines: [`มีการใส่รหัสเข้าสู่ระบบผิด ${p.times} ครั้งภายใน 15 นาทีที่บัญชีทีมงาน ${whose} ครั้งล่าสุดเมื่อ ${at}`, 'ถามเจ้าของบัญชีว่าใส่เองไหม ถ้าไม่ใช่ ให้เจ้าของบัญชีดูแลอีเมลของตัวเองให้ปลอดภัย และตรวจวิธีเข้าสู่ระบบที่หน้าทีมงาน', 'ถ้ายังมีต่อเนื่องไม่หยุด เราจะเตือนอีกวันละครั้ง'],
    });
  },
  /* the owner is set on the server only (0123, deploy/make-owner.sh) */
  'email.staff_new_owner': (p, ctx) => staffMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.who} is now the owner of ${BRAND}`,
    headline: 'The owner has been set',
    lines: [`${p.who} (${p.whoEmail}) was set as the owner by a command on the server.`, 'The owner can approve money going out alone. If this is not right, someone else can reach the server: stop money going out in the settings now.'],
  } : {
    subject: `${p.who} เป็นเจ้าของ ${BRAND} แล้ว`,
    headline: 'ตั้งเจ้าของแล้ว',
    lines: [`${p.who} (${p.whoEmail}) ถูกตั้งเป็นเจ้าของจากคำสั่งบนเครื่องเซิร์ฟเวอร์`, 'เจ้าของอนุมัติเงินออกคนเดียวได้ ถ้าไม่ถูกต้อง แปลว่ามีคนอื่นเข้าเครื่องเซิร์ฟเวอร์ได้ ให้กดหยุดเงินออกในค่าตั้งค่ากลางทันที'],
  }),
  /* an admin's ways in are what approve money going out: every admin hears when one is added to or removed from any admin's account, a backup code was used, or new ones were made (0146,
     core.tell_admin_way). Never a code or a key · role: owner or admin · from: when that account may approve again */
  'email.staff_admin_way': (p, ctx) => {
    const en = langOf(p) === 'en', own = p.role === 'owner', at = when(p.at, en ? 'en' : 'th'), M = en ? { passkey_added: 'A passkey was added', passkey_removed: 'A passkey was removed', app_added: 'An authenticator app was set up', app_removed: 'The authenticator app was turned off', backup_code: 'A backup code was used to sign in', codes_made: 'New backup codes were made' }
      : { passkey_added: 'เพิ่ม passkey', passkey_removed: 'ลบ passkey', app_added: 'ตั้งแอปยืนยันใหม่', app_removed: 'ปิดแอปยืนยัน', backup_code: 'เข้าสู่ระบบด้วยรหัสสำรอง', codes_made: 'สร้างรหัสสำรองชุดใหม่' }, what = M[p.what] ?? (en ? 'A way to sign in was changed' : 'วิธีเข้าเปลี่ยน');
    return staffMail(p, ctx, en ? { subject: `${own ? `The owner's account` : `The account of admin ${p.who}`}: ${what.charAt(0).toLowerCase()}${what.slice(1)}`, headline: what,
      lines: [`${what} on the account of ${own ? 'the owner' : 'an admin'}, ${p.who}, on ${at}.`, ...(p.from ? [own ? `The owner can approve money going out alone from ${when(p.from, 'en')}. Until then two other admins can.` : `This account counts as one of the two who approve money going out from ${when(p.from, 'en')}.`] : []),
        `If this was not ${own ? 'the owner' : p.who}, stop money going out in the settings now, and clear their ways to sign in ${own ? 'on the server' : 'on the Team page'}.`] }
      : { subject: `${own ? 'บัญชีเจ้าของ' : `บัญชี admin ${p.who}`}: ${what}`, headline: `${own ? 'บัญชีเจ้าของ' : 'บัญชี admin'}: ${what}`,
        lines: [`${what}ที่บัญชีของ${own ? 'เจ้าของ' : ' admin'} (${p.who}) เมื่อ ${at}`, ...(p.from ? [own ? `เจ้าของอนุมัติเงินออกคนเดียวได้ตั้งแต่ ${when(p.from, 'th')} ระหว่างนี้ใช้ admin อื่น 2 คน` : `บัญชีนี้นับเป็น 1 ใน 2 คนที่อนุมัติเงินออกได้ตั้งแต่ ${when(p.from, 'th')}`] : []),
          `ถ้า${own ? 'เจ้าของ' : ` ${p.who} `}ไม่ได้ทำเอง ให้กดหยุดเงินออกในค่าตั้งค่ากลางทันที แล้วล้างวิธีเข้าของบัญชีนี้${own ? 'ที่เครื่องเซิร์ฟเวอร์' : 'ที่หน้าทีมงาน'}`] });
  },
  /* a refund the team transfers, out of the ordinary (0148, 0157). Never the number · what: entered: an account given for one who closed theirs here · changed: written down though
     something had changed since the number was opened (why) · opened_again: a second person has the number open · no_answer: opened an hour ago, and no word of what came of it */
  'email.staff_hand_transfer': (p, ctx) => {
    const en = langOf(p) === 'en', L = en ? 'en' : 'th', at = when(p.at, L), first = p.firstAt && when(p.firstAt, L), why = (p.why ?? []).map((k) => TRANSFER_WHY[k]?.[en ? 1 : 0]).filter(Boolean);
    const say = { entered: en ? [`${p.by} added a bank account for the customer`, 'A bank account was added for a customer', [`${p.by} added a bank account for the refund of booking ${p.ref} on ${at}. The customer has closed their account on the site.`, `How the customer was identified: ${p.reason}`, `${p.by} cannot be one of the two people who approve this transfer. If this is not right, do not approve it.`]]
        : [`${p.by} ใส่บัญชีแทนลูกค้า`, 'ใส่บัญชีรับเงินคืนแทนลูกค้า', [`${p.by} ใส่บัญชีรับเงินคืนของการจอง ${p.ref} เมื่อ ${at} เพราะลูกค้าปิดบัญชีเว็บไปแล้ว`, `ยืนยันตัวลูกค้าโดย: ${p.reason}`, `${p.by} นับเป็น 1 ใน 2 คนที่อนุมัติรายการนี้ไม่ได้ ถ้าไม่ถูกต้อง อย่าอนุมัติ`]],
      changed: en ? ['a transfer was recorded after the refund had changed', 'A transfer was recorded after the refund had changed', [`${p.by} recorded that ${baht(p.amount)} for booking ${p.ref} was transferred on ${at}.`, `What had changed: ${why.join(' · ')}`, `Note: ${p.reason}`, p.twice ? `The customer may have ${baht(p.twice)} more than was owed. Check, and ask for it back on the transfers page.` : 'Check the slip against the account that was opened.']]
        : ['บันทึกการโอนหลังรายการเปลี่ยนไป', 'บันทึกการโอนหลังรายการเปลี่ยนไป', [`${p.by} บันทึกว่าโอน ${baht(p.amount)} ของการจอง ${p.ref} เมื่อ ${at}`, `สิ่งที่เปลี่ยนไป: ${why.join(' · ')}`, `หมายเหตุ: ${p.reason}`, p.twice ? `ลูกค้าอาจได้เงินเกินที่ต้องคืน ${baht(p.twice)} ตรวจแล้วตามเงินคืนที่หน้าโอนคืนเอง` : 'ตรวจสลิปกับบัญชีที่เปิดไว้']],
      opened_again: en ? ['two people have the account number open', 'Two people opened the same account number to transfer', [`${p.first} opened the account number for the refund of booking ${p.ref} on ${first} and has not said what came of it. ${p.by} opened it again on ${at}.`, 'Make sure that only one of them transfers it.']]
        : ['มีคนเปิดเลขบัญชีไปโอนซ้ำ', 'เปิดเลขบัญชีเดียวกันไปโอน 2 คน', [`${p.first} เปิดเลขบัญชีของการคืนเงิน ${p.ref} เมื่อ ${first} และยังไม่บอกผล แล้ว ${p.by} เปิดอีกครั้งเมื่อ ${at}`, 'คุยกันให้แน่ใจว่าโอนแค่คนเดียว']],
      no_answer: en ? ['was it transferred?', 'An account number was opened an hour ago, and nobody has said if it was transferred', [`${p.by || 'An admin'} opened the account number for the refund of booking ${p.ref}, ${baht(p.amount)}, on ${at}.`, 'On the transfers page, record that it was transferred, that it did not go through, or that it was not sent. Any admin can. Do not transfer it again before that.']]
        : ['โอนไปแล้วหรือยัง', 'เปิดเลขบัญชีไปโอนครบ 1 ชั่วโมงแล้ว ยังไม่บอกผล', [`${p.by || 'admin'} เปิดเลขบัญชีของการคืนเงิน ${p.ref} ยอด ${baht(p.amount)} เมื่อ ${at}`, 'บอกผลที่หน้าโอนคืนเองว่าโอนแล้ว โอนไม่สำเร็จ หรือยังไม่ได้โอน admin คนไหนตอบก็ได้ ก่อนนั้นอย่าโอนซ้ำ']] }[p.what];
    return staffMail(p, ctx, { subject: `${en ? 'Refund' : 'การคืนเงิน'} ${p.ref}: ${say[0]}`, headline: say[1], lines: say[2] });
  },
  /* one for all that was approved at once (0123): booking numbers and amounts, nothing of the travellers */
  'email.staff_approved_alone': (p, ctx) => {
    const en = langOf(p) === 'en', refs = (p.refs ?? []).join(', '), more = p.items - (p.refs ?? []).length;
    return staffMail(p, ctx, en ? { subject: `${p.by} approved ${baht(p.total)} going out, alone`, headline: 'The owner approved money going out',
      lines: [`${p.by} approved ${count(p.items, 'refund')}, ${baht(p.total)} in all, without a second person.`, ...(refs ? [`Bookings: ${refs}${more > 0 ? ` and ${more} more` : ''}`] : [])] }
      : { subject: `${p.by} อนุมัติเงินออก ${baht(p.total)} คนเดียว`, headline: 'เจ้าของอนุมัติเงินออกแล้ว',
        lines: [`${p.by} อนุมัติการคืนเงิน ${p.items} รายการ รวม ${baht(p.total)} โดยไม่มีคนที่สอง`, ...(refs ? [`การจอง: ${refs}${more > 0 ? ` และอีก ${more} รายการ` : ''}`] : [])] });
  },
  /* any money setting changed, whoever did it and however (0123, sys.money_setting_told) · what: now, waits (counts at p.at), dropped (what waited is called off) */
  'email.staff_money_setting': (p, ctx) => {
    const en = langOf(p) === 'en', L = en ? 'en' : 'th', name = (en && MONEY_SETTING[p.key]) || p.name, by = p.by || (en ? 'A command on the server' : 'คำสั่งบนเครื่องเซิร์ฟเวอร์');
    const say = (v) => (typeof v === 'boolean' ? (en ? (v ? 'on' : 'off') : v ? 'เปิด' : 'ปิด') : p.key === 'money.refund_day_cap' ? baht(v) : p.key === 'money.refund_days' ? (en ? count(v, 'day') : `${v} วัน`) : en ? count(v, 'minute') : `${v} นาที`);
    const was = say(p.was), value = say(p.value), gone = p.dropped == null ? [] : [en ? `The change to ${say(p.dropped)} that was waiting is called off.` : `ค่าที่รออยู่ (${say(p.dropped)}) ถูกยกเลิก`];
    return staffMail(p, ctx, en ? { subject: p.what === 'dropped' ? `${name}: the waiting change is called off` : `${name}: ${was} to ${value}`, headline: 'A money setting was changed',
      lines: [p.what === 'now' ? `${by} changed "${name}" from ${was} to ${value}. It counts from now.` : p.what === 'waits' ? `${by} raised "${name}" from ${was} to ${value}. It counts from ${when(p.at, L)}. Until then it stays ${was}, and any admin can call it off.`
        : `${by} called off the change of "${name}" to ${value}. It stays ${was}.`, ...gone] }
      : { subject: p.what === 'dropped' ? `${name}: ยกเลิกค่าที่รออยู่แล้ว` : `${name}: ${was} เป็น ${value}`, headline: 'มีการแก้ค่าตั้งเรื่องเงิน',
        lines: [p.what === 'now' ? `${by} แก้ "${name}" จาก ${was} เป็น ${value} มีผลแล้ว` : p.what === 'waits' ? `${by} เพิ่ม "${name}" จาก ${was} เป็น ${value} มีผล ${when(p.at, L)} ระหว่างนี้ยังใช้ ${was} และ admin คนไหนก็ยกเลิกได้`
          : `${by} ยกเลิกการเปลี่ยน "${name}" เป็น ${value} ค่ายังเป็น ${was}`, ...gone] });
  },
  /* what about money needs the team (0125, pay.send_alerts): one email for all of a kind that waited. Codes of ours, booking numbers and amounts: nothing of a traveller, no
     address of a link, no word of the provider's */
  'email.staff_money_alert': (p, ctx) => {
    const en = langOf(p) === 'en', [subject, todo] = MONEY_ALERT[p.kind]?.[en ? 1 : 0] ?? [en ? 'Money needs a look' : 'มีเรื่องเงินที่ต้องดู', ''], n = Number(p.count), word = (w) => MONEY_WHAT[w]?.[en ? 1 : 0] ?? w;
    const items = (p.items ?? []).map((i) => [word(i.what), i.ref && (en ? `booking ${i.ref}` : `การจอง ${i.ref}`), i.amount != null && baht(i.amount)].filter(Boolean).join(' · '));
    const lines = p.kind === 'back' ? [en ? `It was not running for ${Number(p.times).toLocaleString('en-US')} minutes, and is working again now.` : `หยุดทำงานไป ${Number(p.times).toLocaleString('en-US')} นาที ตอนนี้กลับมาทำงานแล้ว`, todo]
      : p.kind === 'false_message' ? [en ? `Messages with a wrong signature, all of them refused: ${Number(p.times).toLocaleString('en-US')}. None changed anything.` : `ปฏิเสธการแจ้งที่ลายเซ็นไม่ถูกไป ${Number(p.times).toLocaleString('en-US')} ครั้ง ไม่มีรายการไหนเปลี่ยน`, todo]
      : [en ? `${count(n, 'new matter')}.` : `มีเรื่องใหม่ ${n} เรื่อง`, ...(p.today != null ? [en ? `Refunded automatically today: ${baht(p.today)}. Waiting for approval over the cap: ${Number(p.waiting)}.` : `วันนี้ระบบคืนเองไปแล้ว ${baht(p.today)} · เกินเพดาน รออนุมัติ ${Number(p.waiting)} รายการ`] : []), ...items, ...(n > items.length ? [en ? `and ${n - items.length} more` : `และอีก ${n - items.length} เรื่อง`] : []), todo];
    return staffMail(p, ctx, { subject: n > 1 && !['false_message', 'back'].includes(p.kind) ? `${subject} (${n})` : subject, headline: subject, lines: lines.filter(Boolean) });
  },
  'email.staff_removed': (p, ctx) => staffMail(p, ctx, langOf(p) === 'en' ? {
    subject: 'Your account was taken off the back office team',
    headline: 'You can no longer open the back office',
    lines: [`${p.by} took this account off the ${BRAND} back office team.`, `Your ${BRAND} account itself works as before.`],
    link: null,
  } : {
    subject: 'บัญชีของคุณถูกเอาออกจากทีมงานหลังบ้าน',
    headline: 'คุณเข้าหลังบ้านไม่ได้แล้ว',
    lines: [`${p.by} เอาบัญชีนี้ออกจากทีมงานหลังบ้าน ${BRAND}`, `บัญชี ${BRAND} ของคุณยังใช้ได้ตามปกติ`],
    link: null,
  }),
  /* a team member's setup code (0130): made, used or typed wrong five times, their ways in cleared, and the new one set. To every admin
     and to the person. The code itself is never in it */
  'email.staff_setup': (p, ctx) => {
    const en = langOf(p) === 'en', who = p.self ? (en ? 'your account' : 'บัญชีของคุณ') : `${p.name}${p.account && p.account !== p.name ? ` (${p.account})` : ''}`;
    const by = p.server ? (en ? 'A command on the server' : 'คำสั่งบนเครื่องเซิร์ฟเวอร์') : p.by || (en ? 'An admin' : 'admin');
    const way = p.way === 'app' ? (en ? 'an authenticator app' : 'แอปยืนยัน') : 'passkey', at = setupTime(p.at, en);
    const M = en ? {
      made: [`A setup code was made for ${who}`, [`${by} made a back office setup code for ${who} on ${at}.`, 'It works once, for 24 hours. The code is not in this email: the admin tells it by phone or in person.']],
      reset: [`The ways to sign in of ${who} were cleared`, [`${by} removed the passkeys and the authenticator app of ${who}, signed it out everywhere and made a new setup code on ${at}.`, 'The code is not in this email: the admin tells it by phone or in person.']],
      used: [`The setup code of ${who} was used`, [`The setup code of ${who} was typed correctly on ${at}. The passkeys and the app it had before were removed, and it was signed out everywhere.`]],
      failed: [`A wrong setup code was typed 5 times for ${who}`, [`Someone who can read the email of ${who} typed a wrong setup code 5 times, the last on ${at}. The code no longer works; an admin has to make a new one.`]],
      done: [`${p.self ? 'Your account' : p.name} can now open the back office`, [`${p.way === 'app' ? 'An authenticator app' : 'A passkey'} was set up for ${who} on ${at}.`]],
    } : {
      made: [`มีการสร้างรหัสตั้งค่าให้${p.self ? '' : ' '}${who}`, [`${by} สร้างรหัสตั้งค่าหลังบ้านให้${p.self ? '' : ' '}${who} เมื่อ ${at}`, 'ใช้ได้ครั้งเดียวใน 24 ชั่วโมง รหัสไม่ได้อยู่ในอีเมลนี้ admin จะบอกทางโทรศัพท์หรือต่อหน้า']],
      reset: [`วิธีเข้าหลังบ้านของ${p.self ? '' : ' '}${who} ถูกล้าง`, [`${by} ลบ passkey และแอปยืนยันของ${p.self ? '' : ' '}${who} ออกจากระบบทุกเครื่อง และสร้างรหัสตั้งค่าใหม่ เมื่อ ${at}`, 'รหัสไม่ได้อยู่ในอีเมลนี้ admin จะบอกทางโทรศัพท์หรือต่อหน้า']],
      used: [`รหัสตั้งค่าของ${p.self ? '' : ' '}${who} ถูกใช้แล้ว`, [`มีการใส่รหัสตั้งค่าของ${p.self ? '' : ' '}${who} ถูกต้อง เมื่อ ${at} passkey และแอปเดิมถูกลบ และออกจากระบบทุกเครื่องแล้ว`]],
      failed: [`ใส่รหัสตั้งค่าของ${p.self ? '' : ' '}${who} ผิดครบ 5 ครั้ง`, [`คนที่อ่านอีเมลของ${p.self ? '' : ' '}${who} ได้ ใส่รหัสตั้งค่าผิดครบ 5 ครั้ง ครั้งสุดท้ายเมื่อ ${at}`, 'รหัสนี้ใช้ไม่ได้แล้ว admin ต้องสร้างใหม่']],
      done: [`${p.self ? 'บัญชีของคุณ' : p.name} เข้าหลังบ้านได้แล้ว`, [`${who} ตั้ง${p.way === 'app' ? '' : ' '}${way} เมื่อ ${at}`]],
    };
    const [subject, lines] = M[p.what];
    return staffMail({ ...p, note: p.server ? null : p.note }, ctx, { subject, headline: subject, lines });
  },
  /* a passkey was added to or removed from a team member's account (server/better-auth.js noteStaffPasskey): a passkey
     added without them knowing is how someone else would get into the back office */
  'email.staff_passkey': (p, ctx) => {
    const en = langOf(p) === 'en', link = p.securityUrl || `${ctx.siteUrl}/#/account/security`, cta = STW[en ? 'en' : 'th'].keys;
    return staffMail(p, ctx, en ? {
      subject: p.added ? 'A passkey was added to your back office account' : 'A passkey was removed from your back office account',
      headline: p.added ? 'A new passkey can open the back office' : 'A passkey was removed',
      lines: [p.added ? `A passkey was just added to this ${BRAND} account. It can open the back office.` : `A passkey was just removed from this ${BRAND} account.`,
        `This account now has ${p.passkeys} passkey${p.passkeys === 1 ? '' : 's'}.`],
      link, cta,
    } : {
      subject: p.added ? 'มีการเพิ่ม passkey ให้บัญชีหลังบ้านของคุณ' : 'มีการลบ passkey ออกจากบัญชีหลังบ้านของคุณ',
      headline: p.added ? 'มี passkey ใหม่ที่เปิดหลังบ้านได้' : 'passkey ถูกลบออกแล้ว',
      lines: [p.added ? `เพิ่งมีการเพิ่ม passkey ให้บัญชี ${BRAND} นี้ passkey นี้เปิดหลังบ้านได้` : `เพิ่งมีการลบ passkey ออกจากบัญชี ${BRAND} นี้`,
        `ตอนนี้บัญชีนี้มี passkey ${p.passkeys} อัน`],
      link, cta,
    });
  },
  /* anyone's account (not on the team): a passkey was added or removed (server/better-auth.js, FIX-01) */
  'email.account_passkey': (p, ctx) => {
    const en = langOf(p) === 'en', link = p.securityUrl || `${ctx.siteUrl}/#/account/security`;
    return onboardMail(p, ctx, en ? {
      subject: p.added ? `A passkey was added to your ${BRAND} account` : `A passkey was removed from your ${BRAND} account`,
      headline: p.added ? 'A new passkey can sign in to your account' : 'A passkey was removed',
      lines: [p.added ? `A passkey was just added to this ${BRAND} account. It signs in with a fingerprint, a face or a phone, without a code.` : `A passkey was just removed from this ${BRAND} account.`,
        `This account now has ${p.passkeys} passkey${p.passkeys === 1 ? '' : 's'}.`,
        'If this was not you, open your security page, remove any passkey you do not know and sign out of every device.'],
      cta: 'Open my security page', link,
    } : {
      subject: p.added ? `มีการเพิ่ม passkey ในบัญชี ${BRAND} ของคุณ` : `มีการลบ passkey ออกจากบัญชี ${BRAND} ของคุณ`,
      headline: p.added ? 'มี passkey ใหม่ที่เข้าสู่ระบบบัญชีของคุณได้' : 'passkey ถูกลบออกแล้ว',
      lines: [p.added ? `เพิ่งมีการเพิ่ม passkey ให้บัญชี ${BRAND} นี้ passkey เข้าสู่ระบบได้ด้วยลายนิ้วมือ ใบหน้า หรือโทรศัพท์ โดยไม่ต้องใช้รหัส` : `เพิ่งมีการลบ passkey ออกจากบัญชี ${BRAND} นี้`,
        `ตอนนี้บัญชีนี้มี passkey ${p.passkeys} อัน`,
        'ถ้าไม่ใช่คุณ ให้เปิดหน้าความปลอดภัย ลบ passkey ที่ไม่รู้จัก แล้วออกจากระบบทุกอุปกรณ์'],
      cta: 'เปิดหน้าความปลอดภัย', link,
    });
  },
  /* the same account: two-step sign-in (the authenticator app) turned on or off (server/better-auth.js) */
  'email.account_two_factor': (p, ctx) => {
    const en = langOf(p) === 'en', link = p.securityUrl || `${ctx.siteUrl}/#/account/security`;
    return onboardMail(p, ctx, en ? {
      subject: `Two-step sign-in was turned ${p.on ? 'on' : 'off'} for your ${BRAND} account`,
      headline: p.on ? 'Two-step sign-in is on' : 'Two-step sign-in is off',
      lines: [p.on ? `An authenticator app was just set up on this ${BRAND} account. Signing in with a code now asks for a number from that app too.`
        : `The authenticator app was just removed from this ${BRAND} account. A code alone now signs in.`,
        'If this was not you, open your security page, check your ways to sign in and sign out of every device.'],
      cta: 'Open my security page', link,
    } : {
      subject: `${p.on ? 'เปิด' : 'ปิด'}ยืนยัน 2 ขั้นตอนของบัญชี ${BRAND} ของคุณแล้ว`,
      headline: p.on ? 'เปิดยืนยัน 2 ขั้นตอนแล้ว' : 'ปิดยืนยัน 2 ขั้นตอนแล้ว',
      lines: [p.on ? `เพิ่งมีการตั้งแอป Authenticator ให้บัญชี ${BRAND} นี้ ตั้งแต่นี้เข้าสู่ระบบด้วยรหัสต้องใส่เลขจากแอปด้วย`
        : `เพิ่งมีการเอาแอป Authenticator ออกจากบัญชี ${BRAND} นี้ ตั้งแต่นี้ใช้รหัสอย่างเดียวก็เข้าสู่ระบบได้`,
        'ถ้าไม่ใช่คุณ ให้เปิดหน้าความปลอดภัย ตรวจวิธีเข้าสู่ระบบ แล้วออกจากระบบทุกอุปกรณ์'],
      cta: 'เปิดหน้าความปลอดภัย', link,
    });
  },
  /* to a shop's owners: someone on the team signed in from a device new to them (lib/shop-devices.js, 0091). self: this owner */
  'email.shop_new_device': (p, ctx) => {
    const L = langOf(p), en = L === 'en', at = when(p.at, L), shops = p.shops.join(', '), help = `${ctx.siteUrl}/#/help`;
    const who = [p.name, p.account].filter(Boolean).join(' · '), device = p.device || (en ? 'Not known' : 'ไม่ทราบ');
    return onboardMail(p, ctx, en ? {
      subject: p.self ? `You signed in to ${shops} from a new device` : `${p.name || p.account} signed in to ${shops} from a new device`,
      headline: 'A sign-in from a new device',
      lines: [`Who: ${who}`, `When: ${at}`, `Device: ${device}`, `Shop: ${shops}`,
        p.self ? `If this was not you, contact our team at once to sign your account out everywhere: ${help}`
          : `If this is not someone on your team, or they did not sign in, remove them on the Team page now. It closes the shop to them at once. Then contact our team: ${help}`,
        'If you know this sign-in, there is nothing to do.'],
      link: `${ctx.shopUrl}#/${p.self ? 'sign-in' : 'team'}`, cta: p.self ? 'See how I sign in' : 'Open the Team page',
    } : {
      subject: p.self ? `คุณเข้าเว็บ${withShopWord(shops, ' ')} จากเครื่องใหม่` : `${p.name || p.account} เข้าเว็บ${withShopWord(shops, ' ')} จากเครื่องใหม่`,
      headline: 'มีการเข้าเว็บร้านจากเครื่องใหม่',
      lines: [`ใคร: ${who}`, `เมื่อ: ${at}`, `อุปกรณ์: ${device}`, `ร้าน: ${shops}`,
        p.self ? `ถ้าไม่ใช่คุณ ติดต่อทีมงานทันทีเพื่อให้ออกจากระบบทุกเครื่อง: ${help}`
          : `ถ้าไม่ใช่คนในร้าน หรือเจ้าตัวไม่ได้เข้าเอง เอาคนนี้ออกจากทีมที่หน้าพนักงานทันที จะเข้าร้านไม่ได้อีก แล้วติดต่อทีมงาน: ${help}`,
        'ถ้ารู้จักการเข้าครั้งนี้ ไม่ต้องทำอะไร'],
      link: `${ctx.shopUrl}#/${p.self ? 'sign-in' : 'team'}`, cta: p.self ? 'ดูวิธีเข้าสู่ระบบของฉัน' : 'เปิดหน้าพนักงาน',
    });
  },
  /* how someone signs in to the shop site was changed, by them (server/lib/shop-sign-in.js) or cleared by the team (what: 'reset',
     server/admin/customers.js) */
  'email.shop_sign_in': (p, ctx) => {
    const en = langOf(p) === 'en', link = p.securityUrl || `${shopHome(ctx)}#/sign-in`, W = SHOP_SIGN_IN[en ? 'en' : 'th'], [subject, line] = W[p.what];
    return onboardMail(p, ctx, { subject, headline: subject, link, cta: p.what === 'reset' ? W.setUp : W.open,
      lines: [line, p.what === 'reset' ? W.next : null, p.what === 'reset' ? W.oddReset : W.odd].filter(Boolean) });
  },
  /* a team member turned the authenticator app (two-step sign-in) on or off for their own account (server/better-auth.js) */
  'email.staff_two_factor': (p, ctx) => {
    const en = langOf(p) === 'en', link = p.securityUrl || `${ctx.siteUrl}/#/account/security`, cta = STW[en ? 'en' : 'th'].keys;
    return staffMail(p, ctx, en ? {
      subject: p.on ? 'Two-step sign-in was turned on for your back office account' : 'Two-step sign-in was turned off for your back office account',
      headline: p.on ? 'An authenticator app can now open the back office' : 'Two-step sign-in is off',
      lines: [p.on ? `An authenticator app was just set up on this ${BRAND} account. An email code plus a number from that app now opens the back office.`
        : `The authenticator app was just removed from this ${BRAND} account. An email code alone does not open the back office.`,
        'If this was not you, sign in with a passkey and check your security page now.'],
      link, cta,
    } : {
      subject: p.on ? 'เปิดยืนยัน 2 ขั้นตอนให้บัญชีหลังบ้านของคุณแล้ว' : 'ปิดยืนยัน 2 ขั้นตอนของบัญชีหลังบ้านของคุณแล้ว',
      headline: p.on ? 'แอป Authenticator เปิดหลังบ้านได้แล้ว' : 'ปิดยืนยัน 2 ขั้นตอนแล้ว',
      lines: [p.on ? `เพิ่งมีการตั้งแอป Authenticator ให้บัญชี ${BRAND} นี้ ตอนนี้รหัสทางอีเมลคู่กับเลขจากแอปนี้เปิดหลังบ้านได้`
        : `เพิ่งมีการเอาแอป Authenticator ออกจากบัญชี ${BRAND} นี้ รหัสทางอีเมลอย่างเดียวเปิดหลังบ้านไม่ได้`,
        'ถ้าไม่ใช่คุณ ให้เข้าสู่ระบบด้วย passkey แล้วตรวจหน้าความปลอดภัยทันที'],
      link, cta,
    });
  },
  /* พนักงาน (0030): a shop invited this email to its team; it is accepted on the shop site after signing in with this email */
  'email.shop_invite': (p, ctx) => {
    const en = langOf(p) === 'en', until = new Date(p.expiresAt);
    const day = until.toLocaleDateString(en ? 'en-GB' : 'th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });
    const by = p.inviter ? (en ? `${p.inviter} invited you` : `คุณ${p.inviter}เชิญคุณ`) : (en ? 'You are invited' : 'คุณได้รับเชิญ');
    return onboardMail(p, ctx, en ? {
      subject: `Join ${p.shopName} on ${BRAND}`,
      headline: `Join the team of ${p.shopName}`,
      lines: [`${by} to help run ${p.shopName} on ${BRAND} as ${p.role === 'manager' ? 'a manager' : 'staff'}.`,
        `Sign in with this email address (${p.to}), then press "Accept". The invitation is open until ${day}.`,
        p.role === 'manager' ? 'A manager handles bookings, messages, prices, shop details and promotion, and can invite staff.'
          : 'Staff handle bookings, hand-overs and returns, messages, reviews and questions.'],
      cta: 'See the invitation',
      link: `${ctx.shopUrl}`,
    } : {
      subject: `เชิญร่วมทีม ${p.shopName} บน ${BRAND}`,
      headline: `ร่วมทีมของ ${p.shopName}`,
      lines: [`${by}ช่วยดูแล${withShopWord(p.shopName, ' ')} บน ${BRAND} ในบทบาท${p.role === 'manager' ? 'ผู้จัดการ' : 'พนักงาน'}`,
        `เข้าสู่ระบบด้วยอีเมลนี้ (${p.to}) แล้วกด "รับคำเชิญ" คำเชิญเปิดถึง ${day}`,
        p.role === 'manager' ? 'ผู้จัดการดูแลการจอง ข้อความ ราคา ข้อมูลร้าน โปรโมต และเชิญพนักงานได้'
          : 'พนักงานดูแลการจอง รับ–คืนรถ ข้อความ รีวิว และคำถามของลูกค้า'],
      cta: 'ดูคำเชิญ',
      link: `${ctx.shopUrl}`,
    });
  },
  /* another owner of the shop invited a manager (server/routes/partner.js, FIX-10) */
  'email.shop_manager_invited': (p, ctx) => onboardMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName}: a manager was invited`,
    headline: 'A new manager was invited to your shop',
    lines: [`${p.inviter || 'Another owner'} invited ${p.invited} to be a manager of ${p.shopName} on ${BRAND}.`,
      'A manager handles bookings, prices, shop details and promotion. If you did not expect this, remove the invitation on the shop site under Team.'],
    cta: 'Open the team page', link: `${ctx.shopUrl}#/team`,
  } : {
    subject: `${p.shopName}: มีการเชิญผู้จัดการ`,
    headline: 'มีการเชิญผู้จัดการคนใหม่เข้าร้านของคุณ',
    lines: [`${p.inviter ? `คุณ${p.inviter}` : 'เจ้าของอีกคน'}เชิญ ${p.invited} เป็นผู้จัดการของ${withShopWord(p.shopName, ' ')} บน ${BRAND}`,
      'ผู้จัดการดูแลการจอง ราคา ข้อมูลร้าน และโปรโมตได้ ถ้าไม่ได้คาดไว้ ให้ยกเลิกคำเชิญในเว็บร้าน หน้าพนักงาน'],
    cta: 'เปิดหน้าพนักงาน', link: `${ctx.shopUrl}#/team`,
  }),
  'email.shop_change_approved': (p, ctx) => onboardMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName}: your shop details are updated`,
    headline: 'We approved the change to your shop details',
    lines: [`The new details of ${p.shopName} (${p.fields}) are now on your shop page.`],
    cta: 'See shop details',
    link: `${ctx.shopUrl}#/details`,
  } : {
    subject: `${p.shopName}: แก้ข้อมูลร้านแล้ว`,
    headline: 'ทีมงานอนุมัติการแก้ข้อมูลร้านแล้ว',
    lines: [`ข้อมูลใหม่ของ ${p.shopName} (${p.fields}) ขึ้นที่หน้าร้านแล้ว`],
    cta: 'ดูข้อมูลร้าน',
    link: `${ctx.shopUrl}#/details`,
  }),
  'email.shop_change_rejected': (p, ctx) => onboardMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName}: we couldn't change your shop details`,
    headline: "We didn't approve the change to your shop details",
    lines: [`The request to change ${p.fields} of ${p.shopName} wasn't approved, so the current details stay. Read why below; you can send a new request.`],
    note: p.note,
    cta: 'See shop details',
    link: `${ctx.shopUrl}#/details`,
  } : {
    subject: `${p.shopName}: ยังแก้ข้อมูลร้านไม่ได้`,
    headline: 'ทีมงานยังไม่อนุมัติการแก้ข้อมูลร้าน',
    lines: [`คำขอแก้ ${p.fields} ของ ${p.shopName} ยังไม่ผ่าน ข้อมูลเดิมยังแสดงอยู่ อ่านเหตุผลด้านล่าง แล้วส่งคำขอใหม่ได้`],
    note: p.note,
    cta: 'ดูข้อมูลร้าน',
    link: `${ctx.shopUrl}#/details`,
  }),
  /* รถแต่ละคัน (0054, server/reminders.js bikePaperReminders): insurance or road tax runs out within 30 days */
  /* a shop wrote in the chat and it has not been read (0118, lib/chat-mail.js): the words are already without contacts */
  'email.chat_unread': (p, ctx) => {
    const L = langOf(p), en = L === 'en', link = `${ctx.siteUrl}/#/messages/${encodeURIComponent(p.slug)}`, messages = p.messages ?? [], n = p.count ?? messages.length;
    const said = messages.map((m) => (m.picture ? (en ? 'Sent a picture' : 'ส่งรูป') : en ? HIDDEN_WORDS.reduce((t, [th, x]) => t.replaceAll(th, x), m.text) : m.text));
    const w = en ? { subject: `New message from ${p.shop}`, headline: `${p.shop} sent you ${n === 1 ? 'a message' : `${n} messages`}`, more: `The latest ${said.length} of ${n}`, cta: 'Read and reply', once: 'We will not email you about this chat again until you have read it.', safe: 'For your safety, phone numbers, links and other contacts are hidden in this email.' }
      : { subject: `ข้อความใหม่จาก ${p.shop}`, headline: `${p.shop} ส่งข้อความถึงคุณ${n === 1 ? '' : ` ${n} ข้อความ`}`, more: `ล่าสุด ${said.length} จาก ${n} ข้อความ`, cta: 'อ่านและตอบ', once: 'เราจะไม่ส่งอีเมลเรื่องแชตนี้อีกจนกว่าคุณจะเปิดอ่าน', safe: 'เพื่อความปลอดภัย อีเมลนี้ไม่แสดงเบอร์ ลิงก์ และช่องทางติดต่อ' };
    const off = `${ctx.siteUrl}/#/account/emails`, more = n > said.length;
    return { to: p.to, subject: w.subject,
      text: [w.headline, '', ...said, more && `(${w.more})`, '', `${w.cta}: ${link}`, '', w.once, w.safe, '', W[L].optOutText(off)].filter((x) => x !== false).join('\n'),
      html: page({ title: w.headline, preheader: said.at(-1) ?? w.headline, L,
        body: row(`<b style="font-size:22px">${esc(w.headline)}</b>`, 'padding-bottom:12px')
          + said.map((t) => row(`<div style="background:${SOFT};border-radius:12px;padding:12px 16px">${esc(t).replaceAll('\n', '<br>')}</div>`, 'padding-bottom:8px')).join('')
          + (more ? row(esc(w.more), `font-size:13px;color:${MUTED}`) : '')
          + button(link, w.cta) + row(`${esc(w.once)}<br>${esc(w.safe)}`, `font-size:13px;color:${MUTED};padding-top:12px`) + optOut(ctx.siteUrl, L) }) };
  },
  /* someone asked for the ad rate card (0119, routes/ad-requests.js): to the team, in Thai */
  'email.rate_card_request': (p, ctx) => onboardMail(p, ctx, {
    subject: `ขอเรทการ์ดโฆษณา · ${p.brand}`, headline: 'มีคนขอเรทการ์ดโฆษณา',
    lines: [`แบรนด์: ${p.brand}`, `ผู้ติดต่อ: ${p.contact}`, `อีเมล: ${p.email}`, p.phone && `โทร: ${p.phone}`, p.at && `ส่งเมื่อ: ${when(p.at)}`, 'หน้าเว็บบอกไว้ว่าทีมโฆษณาจะติดต่อกลับภายใน 1 วันทำการ'],
    note: p.message, noteLabel: 'ข้อความ', link: `mailto:${encodeURIComponent(p.email ?? '').replace('%40', '@')}`, cta: 'ตอบทางอีเมล', team: `ส่งจากหน้าสิทธิพิเศษของ ${BRAND}` }),
  /* the account shops pay their invoices to was changed (server/admin/master.js): every admin */
  'email.billing_account_changed': (p, ctx) => {
    const en = langOf(p) === 'en', NAMES = en ? { bank_name: 'Bank', account_name: 'Account name' } : { bank_name: 'ธนาคาร', account_name: 'ชื่อบัญชี' }, none = en ? 'not set' : 'ยังไม่ได้ตั้ง', end = (x) => (x ? (en ? `ending ${x}` : `ลงท้าย ${x}`) : none);
    const who = `${p.by}${p.byEmail ? ` (${p.byEmail})` : ''}`, names = (p.names ?? []).map((x) => `${NAMES[x.what] ?? x.what}: ${x.from || none} → ${x.to || none}`);
    const no = `${en ? 'Account number' : 'เลขบัญชี'}: ${p.number ? `${end(p.oldEnd)} → ` : ''}${end(p.newEnd)}`;
    return staffMail(p, ctx, en ? { subject: `The account shops pay ${BRAND} to was changed`, headline: 'The account shops pay their invoices to was changed',
      lines: [`${who} changed it on ${when(p.at, 'en')}.`, no, ...names, 'Every shop now sees the new account on its invoices. If you do not know about this, check with the person by phone, set it back in the settings, and take their access away.'] }
      : { subject: `เปลี่ยนบัญชีที่ร้านโอนค่าใบแจ้งหนี้ให้ ${BRAND}`, headline: 'บัญชีที่ร้านโอนค่าใบแจ้งหนี้ถูกเปลี่ยน',
        lines: [`${who} เปลี่ยนเมื่อ ${when(p.at)}`, no, ...names, 'ทุกร้านเห็นบัญชีใหม่ในใบแจ้งหนี้แล้ว ถ้าคุณไม่ทราบเรื่องนี้ โทรถามคนที่แก้ แก้กลับในค่าตั้งค่ากลาง และเอาสิทธิ์ของบัญชีนั้นออก'] });
  },
  'email.shop_bike_papers': (p, ctx) => {
    const en = langOf(p) === 'en';
    const day = (d) => new Date(`${d}T12:00:00+07:00`).toLocaleDateString(en ? 'en-GB' : 'th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });
    const soon = (d) => d && new Date(`${d}T12:00:00+07:00`) - Date.now() <= 31 * 864e5;
    const line = (k) => `${k.plate} · ${k.model} — ${[soon(k.insurance) && `${en ? 'insurance' : 'พ.ร.บ.'} ${day(k.insurance)}`, soon(k.tax) && `${en ? 'road tax' : 'ภาษี'} ${day(k.tax)}`].filter(Boolean).join(', ')}`;
    const n = p.bikes.length;
    return onboardMail(p, ctx, en ? {
      subject: `${n} bike${n > 1 ? 's' : ''} at ${p.shop}: insurance or road tax runs out soon`,
      headline: 'Insurance or road tax runs out soon',
      lines: ['These bikes need their compulsory insurance (พ.ร.บ.) or road tax renewed within 30 days:', ...p.bikes.map(line),
        'Once a date has passed, the bike cannot be picked at hand-over. Enter the new date on the Bikes tab after renewing.'],
      link: `${ctx.shopUrl}#/fleet`, cta: 'Open Bikes',
    } : {
      subject: `${p.shop}: พ.ร.บ./ภาษีรถใกล้หมด ${n} คัน`,
      headline: 'พ.ร.บ. หรือภาษีรถใกล้หมดอายุ',
      lines: ['รถเหล่านี้ต้องต่อ พ.ร.บ. หรือภาษีภายใน 30 วัน:', ...p.bikes.map(line),
        'รถที่เลยวันหมดอายุแล้วจะเลือกตอนส่งมอบไม่ได้ ต่อแล้วใส่วันหมดอายุใหม่ที่แท็บรถแต่ละคัน'],
      link: `${ctx.shopUrl}#/fleet`, cta: 'เปิดหน้ารถแต่ละคัน',
    });
  },
  /* the shop's public text has a phone, LINE, email or link from before the check (server/admin/shop-text.js): the team asks for it out */
  'email.shop_contact_text': (p, ctx) => onboardMail(p, ctx, langOf(p) === 'en' ? {
    subject: `Please fix the text on ${p.shopName}'s page`,
    headline: 'Some of your text has contact details in it',
    lines: ['Phone numbers, LINE accounts, email addresses and links cannot be in text every customer sees. We hide them for now. The rest of the text still shows.',
      'Please take them out of:', ...p.fields.map((f) => `• ${f}`), 'Customers see your phone number once their booking is confirmed.'],
    link: `${ctx.shopUrl}#/details`, cta: 'Open my shop details',
  } : {
    subject: `แก้ข้อความในหน้า${withShopWord(p.shopName, ' ')}`,
    headline: 'ข้อความของร้านมีช่องทางติดต่ออยู่',
    lines: ['ข้อความที่ลูกค้าทุกคนเห็นใส่เบอร์โทร LINE อีเมล หรือลิงก์ไม่ได้ ตอนนี้เราซ่อนส่วนนั้นไว้ ข้อความส่วนอื่นยังแสดงตามเดิม',
      'ช่องที่ต้องแก้:', ...p.fields.map((f) => `• ${f}`), 'ลูกค้าเห็นเบอร์ของร้านเมื่อการจองยืนยันแล้ว'],
    link: `${ctx.shopUrl}#/details`, cta: 'เปิดข้อมูลร้าน',
  }),
  /* a warning from the team, in their own words (0097, server/admin/shop-signals.js) */
  'email.shop_warned': (p, ctx) => onboardMail(p, ctx, langOf(p) === 'en' ? {
    subject: `A warning from our team · ${p.shopName}`,
    headline: 'Our team has a warning for your shop',
    lines: ['Please read what our team wrote and put it right. If something in it is wrong, contact our team.'], note: p.reason,
    link: `${ctx.shopUrl}#/overview`, cta: 'Open my shop',
  } : {
    subject: `คำเตือนจากทีมงาน · ${p.shopName}`,
    headline: 'ทีมงานมีคำเตือนถึงร้านของคุณ',
    lines: ['อ่านข้อความจากทีมงานด้านล่างแล้วแก้ให้เรียบร้อย ถ้ามีอะไรไม่ตรง ติดต่อทีมงานได้'], note: p.reason,
    link: `${ctx.shopUrl}#/overview`, cta: 'เปิดเว็บร้าน',
  }),
  /* ป้ายร้านแนะนำ (0102, server/lib/shop-badge.js), in the reader's own language. failing: [{ name, need, have }] */
  'email.shop_badge_given': (p, ctx) => badgeMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName} now has the Recommended shop badge`, headline: 'Your shop has the Recommended shop badge',
    lines: ['Your shop passed every check on its work over the last 90 days. Customers now see the badge on your shop, and it comes higher when they sort by "Recommended". It is free.',
      'We check again on the 1st of each month.'],
  } : {
    subject: `${p.shopName} ได้ป้ายร้านแนะนำแล้ว`, headline: 'ร้านของคุณได้ป้ายร้านแนะนำแล้ว',
    lines: ['ร้านผ่านเกณฑ์ผลงาน 90 วันครบทุกข้อ ลูกค้าเห็นป้ายบนร้านของคุณ และร้านอยู่สูงขึ้นเมื่อลูกค้าเรียงแบบ "แนะนำ" ไม่มีค่าใช้จ่าย', 'เราตรวจอีกครั้งทุกวันที่ 1 ของเดือน'],
  }),
  'email.shop_badge_warned': (p, ctx) => badgeMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName} may lose its badge on ${dayText(p.endsOn, 'en')}`, headline: `Your badge will be taken off on ${dayText(p.endsOn, 'en')}`,
    lines: ['Your shop no longer passes every check for the Recommended shop badge. The badge stays until then, and stays for good if your shop passes again before that day.', 'Not passed yet:', ...failingLines(p, 'en')],
  } : {
    subject: `ป้ายร้านแนะนำของ ${p.shopName} จะถูกถอดวันที่ ${dayText(p.endsOn, 'th')}`, headline: `ป้ายร้านแนะนำจะถูกถอดวันที่ ${dayText(p.endsOn, 'th')}`,
    lines: ['ร้านของคุณไม่ผ่านเกณฑ์ป้ายร้านแนะนำครบทุกข้อแล้ว ป้ายยังแสดงจนถึงวันนั้น ถ้าร้านกลับมาผ่านก่อน ป้ายจะอยู่ต่อ', 'ข้อที่ยังไม่ผ่าน:', ...failingLines(p, 'th')],
  }),
  'email.shop_badge_ended': (p, ctx) => badgeMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName} no longer has the Recommended shop badge`, headline: 'The Recommended shop badge was taken off',
    lines: ['Your shop still did not pass every check a month after our warning. You get the badge back as soon as your shop passes again.', 'Not passed yet:', ...failingLines(p, 'en')],
  } : {
    subject: `ถอดป้ายร้านแนะนำของ ${p.shopName} แล้ว`, headline: 'ป้ายร้านแนะนำถูกถอดแล้ว',
    lines: ['ครบกำหนดหลังเตือนแล้ว ร้านยังไม่ผ่านเกณฑ์ครบทุกข้อ เมื่อผ่านครบอีกครั้ง ร้านได้ป้ายคืนเอง', 'ข้อที่ยังไม่ผ่าน:', ...failingLines(p, 'th')],
  }),
  'email.shop_badge_removed': (p, ctx) => badgeMail(p, ctx, langOf(p) === 'en' ? {
    subject: `Our team took the Recommended shop badge off ${p.shopName}`, headline: 'Our team took the badge off your shop',
    lines: ['It does not come back by itself. If something in the reason is wrong, contact our team.'],
  } : {
    subject: `ทีมงานถอดป้ายร้านแนะนำของ ${p.shopName}`, headline: 'ทีมงานถอดป้ายร้านแนะนำของร้านคุณ',
    lines: ['ร้านไม่ได้ป้ายคืนเองจนกว่าทีมงานจะยกเลิกการถอด ถ้าเหตุผลมีอะไรไม่ตรง ติดต่อทีมงานได้'],
  }),
  /* a day past the return time and not marked as back (0087, lib/late-return.js) */
  'email.shop_return_overdue': (p, ctx) => {
    const L = langOf(p), due = when(p.returnAt, L), who = [p.guest?.name, p.guest?.phone].filter(Boolean).join(' · ');
    const bikes = p.items.map((i) => `${i.qty} × ${i.model}`).join(', '), link = `${ctx.shopUrl}#/bookings/${encodeURIComponent(p.ref)}`;
    if (p.neverPicked) return onboardMail(p, ctx, L === 'en' ? {   // neither a hand-over nor a no-show was ever recorded (0093)
      subject: `Did the customer come? ${p.ref} ended ${due}`,
      headline: 'This booking is over and nothing is recorded',
      lines: [`Booking ${p.ref} · ${bikes}`, `Due back: ${due}`, `Customer: ${who}`,
        'If the customer rented the bike, record the pick-up, then the return. If they never came, record it as not picked up.'],
      link, cta: 'Open this booking',
    } : {
      subject: `ลูกค้ามารับรถหรือเปล่า ${p.ref} ครบกำหนดคืน ${due}`,
      headline: 'การจองนี้เลยวันคืนแล้ว แต่ยังไม่มีการบันทึก',
      lines: [`การจอง ${p.ref} · ${bikes}`, `ครบกำหนดคืน: ${due}`, `ลูกค้า: ${who}`,
        'ถ้าลูกค้ามารับรถไปแล้ว กดรับรถแล้วกดคืนรถ ถ้าลูกค้าไม่ได้มา กดไม่มารับ'],
      link, cta: 'เปิดการจองนี้',
    });
    return onboardMail(p, ctx, L === 'en' ? {
      subject: `Is the bike back? ${p.ref} was due ${due}`,
      headline: 'This return is not recorded yet',
      lines: [`Booking ${p.ref} · ${bikes}`, `Due back: ${due}`, `Customer: ${who}`,
        'If the bike is back, record the return. Until then the customer cannot review your shop. If it is not back, contact the customer.'],
      link, cta: 'Open this booking',
    } : {
      subject: `ได้รถคืนหรือยัง ${p.ref} ครบกำหนดคืน ${due}`,
      headline: 'การจองนี้ยังไม่ได้กดคืนรถ',
      lines: [`การจอง ${p.ref} · ${bikes}`, `ครบกำหนดคืน: ${due}`, `ลูกค้า: ${who}`,
        'ถ้าได้รถคืนแล้ว กดรับรถคืนในหน้าการจอง ลูกค้ายังรีวิวร้านไม่ได้จนกว่าจะกด ถ้ายังไม่ได้คืน ติดต่อลูกค้า'],
      link, cta: 'เปิดการจองนี้',
    });
  },
  'email.shop_returned_by_team': (p, ctx) => {
    const L = langOf(p), due = when(p.returnAt, L), link = `${ctx.shopUrl}#/bookings/${encodeURIComponent(p.ref)}`;
    return onboardMail(p, ctx, L === 'en' ? {
      subject: `Our team recorded the return of ${p.ref}`,
      headline: 'Our team recorded this return for you',
      lines: [`Booking ${p.ref} was due back ${due} and the return was not recorded, so our team did it.`,
        'The odometer, fuel, charges and deposit at return are not recorded. It counts as a late return record for your shop.'],
      note: p.teamReason, noteLabel: 'Reason', link, cta: 'Open this booking',
    } : {
      subject: `ทีมงานกดคืนรถ ${p.ref} แทนร้านแล้ว`,
      headline: 'ทีมงานกดคืนรถแทนร้านแล้ว',
      lines: [`การจอง ${p.ref} ครบกำหนดคืน ${due} และร้านยังไม่ได้กดคืนรถ ทีมงานจึงกดแทน`,
        'เลขไมล์ น้ำมัน ค่าใช้จ่าย และมัดจำตอนคืนไม่ได้บันทึก และนับว่าร้านกดคืนรถช้า'],
      note: p.teamReason, noteLabel: 'เหตุผล', link, cta: 'เปิดการจองนี้',
    });
  },
  /* เรื่องร้องเรียน (0055, server/admin/customers.js): a message from the team, or the outcome, to the traveller or the shop */
  'email.complaint_update': (p, ctx) => {
    const en = langOf(p) === 'en', shop = p.audience === 'shop';
    const baht = (n) => `฿${Math.round(n / 100).toLocaleString('en-US')}`;
    const OUT = en
      ? { shop_right: 'The shop was right: no refund', partial_refund: `Partial refund of ${baht(p.amount || 0)} to the traveller`, full_refund: `Full refund of ${baht(p.amount || 0)} to the traveller`,
          customer_pays: `The traveller pays the shop ${baht(p.amount || 0)}`, withdrawn: 'The case was withdrawn' }
      : { shop_right: 'ร้านถูกต้อง ไม่คืนเงิน', partial_refund: `คืนเงินลูกค้าบางส่วน ${baht(p.amount || 0)}`, full_refund: `คืนเงินลูกค้าเต็มจำนวน ${baht(p.amount || 0)}`,
          customer_pays: `ลูกค้าจ่ายให้ร้าน ${baht(p.amount || 0)}`, withdrawn: 'ผู้แจ้งถอนเรื่อง' };
    const closed = p.kind === 'closed';
    const link = shop ? `${ctx.shopUrl}#/bookings/${encodeURIComponent(p.bookingRef)}` : `${ctx.siteUrl}/#/trips/${encodeURIComponent(p.bookingRef)}`;
    return onboardMail(p, ctx, en ? {
      subject: closed ? `Case ${p.ref} closed: ${p.title}` : `About case ${p.ref}: ${p.title}`,
      headline: closed ? `Case ${p.ref} is closed` : `A message about case ${p.ref}`,
      lines: [`${p.title} · booking ${p.bookingRef} · ${p.shop}`, ...(closed ? [`Outcome: ${OUT[p.outcome]}`] : []),
        `More to add? Contact our team and give case number ${p.ref}: ${ctx.siteUrl}/#/help`],
      note: p.message, noteLabel: closed ? 'Why' : `From the ${BRAND} team`, link, cta: shop ? 'Open the booking' : 'Open your trip', team: `The ${BRAND} team`,
    } : {
      subject: closed ? `ปิดเรื่อง ${p.ref}: ${p.title}` : `เรื่อง ${p.ref}: ${p.title}`,
      headline: closed ? `ปิดเรื่อง ${p.ref} แล้ว` : `ข้อความเรื่อง ${p.ref}`,
      lines: [`${p.title} · การจอง ${p.bookingRef} · ${p.shop}`, ...(closed ? [`ผล: ${OUT[p.outcome]}`] : []),
        `มีข้อมูลเพิ่ม ติดต่อทีมงานและแจ้งเลขเรื่อง ${p.ref}: ${ctx.siteUrl}/#/help`],
      note: p.message, noteLabel: closed ? 'เหตุผล' : `จากทีมงาน ${BRAND}`, link, cta: shop ? 'เปิดการจอง' : 'เปิดทริปของคุณ', team: `ทีมงาน ${BRAND}`,
    });
  },
  'email.shop_opened': (p, ctx) => onboardMail(p, ctx, langOf(p) === 'en' ? {
    subject: `${p.shopName} is open for bookings`,
    headline: 'Your shop is open for bookings',
    lines: [`${p.shopName} now shows in ${BRAND}'s search results. Travellers can book from now on.`,
      "When a new booking comes in, we'll email the shop, and the booking shows on the shop site.",
      `Your shop page: ${ctx.siteUrl}/en/shop/${p.slug}`],
    cta: 'Open the shop site',
  } : {
    subject: `${p.shopName} เปิดรับจองแล้ว`,
    headline: 'ร้านของคุณเปิดรับจองแล้ว',
    lines: [`${p.shopName} ขึ้นในผลค้นหาของ ${BRAND} แล้ว นักเดินทางจองได้ตั้งแต่ตอนนี้`,
      'เมื่อมีการจองใหม่ เราจะส่งอีเมลแจ้งร้าน และการจองจะขึ้นในเว็บสำหรับร้านเช่า',
      `หน้าร้านของคุณ: ${ctx.siteUrl}/th/shop/${p.slug}`],
    cta: 'เปิดเว็บสำหรับร้านเช่า',
  }),

  'sms.sign_in_code': (p) => ({ to: p.to, text: langOf(p) === 'en'
    ? `Your ${BRAND} sign-in code is ${p.code}. It works for ${count(minutesLeft(p, 5), 'minute')}. Never share this code.`
    : `รหัสเข้าสู่ระบบ ${BRAND} ${p.code} ใช้ได้ ${minutesLeft(p, 5)} นาที ห้ามบอกรหัสนี้กับใคร` }),
};

/** every message there is, for a test that reads them all */
export const EVENTS = Object.keys(TEMPLATES);

const TO_SHOP = /^email\.(shop|staff|business|billing)_/;

export function render(eventType, payload, ctx = { siteUrl: 'http://localhost:5192' }) {
  const t = TEMPLATES[eventType];
  if (!t) throw Object.assign(new Error(`no template for ${eventType}`), { permanent: true });
  if (eventType.startsWith('email.') && !payload.to) throw Object.assign(new Error('no email address'), { permanent: true });
  /* a shop's name as the site shows it (lib/shop-text.js), but its own as typed in what is sent to it */
  const p = TO_SHOP.test(eventType) || payload.audience === 'shop' ? payload : mailText(shopNames(payload, { mail: true }));
  return t(p, { ...ctx, shopUrl: `${shopHome(ctx)}${ctx.shop ? `?shop=${encodeURIComponent(ctx.shop)}` : ''}` });
}
