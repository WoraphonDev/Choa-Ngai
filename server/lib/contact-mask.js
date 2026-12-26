/* ช่องทางติดต่อในข้อความที่คนพิมพ์เอง: หา บัง และตรวจ (KickRent spec 3.6, 3.13).
   Pure functions: text in, answer out. No database, no settings, and no words of their own: the caller passes what to
   show in place of what is hidden, in the reader's language. Nothing calls this yet; the chat is joined to it later.

     findContacts(text, { sender })                [{ kind, start, end, text, maps? }] in order, never overlapping
     maskContacts(text, { mode, words, sender })   { text, found }   mode 'before' (not paid, or cancelled) | 'after' (paid)
     checkShopText(text)                           { ok, kinds, found }   for what a shop types about itself

   sender: 'shop' also takes @name with no app beside it for an account, as a shop's LINE is written. Without it
   (or 'guest') @name is left alone: travellers write @airport for "at the airport".

   How it reads: the text is first put in one plain form (Thai and other digits → 0-9, full-width and look-alike letters
   → Latin, invisible characters dropped), with the place each character came from. Everything is found in that form and
   cut from the original, so what is not hidden stays exactly as typed.

   Where a stricter rule would start to hide prices or dates, the text is left alone. Known to pass: numbers in words or
   over several messages; @name from a traveller; letters only after an app's name in English
   ("line somchai"); a foreign number with no + and no word such as โทร before it. */

export const KINDS = ['phone', 'account', 'email', 'link'];
export const MODES = ['before', 'after'];
export const SENDERS = ['guest', 'shop'];

/* ---------- one plain form ---------- */
const ZEROS = [0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xde6, 0xe50, 0xed0, 0xf20, 0x1040, 0x17e0, 0x1810];
const LOOKALIKE = new Map(Object.entries({
  а: 'a', в: 'b', с: 'c', ԁ: 'd', е: 'e', ё: 'e', һ: 'h', н: 'h', і: 'i', ї: 'i', ј: 'j', к: 'k', ӏ: 'l', м: 'm', п: 'n', о: 'o', р: 'p', ԛ: 'q', г: 'r', ѕ: 's', т: 't', ѵ: 'v', ԝ: 'w', х: 'x', у: 'y',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ω: 'w', ı: 'i', ɩ: 'i', ɡ: 'g', ɑ: 'a', ո: 'n', օ: 'o', ս: 'u', հ: 'h', ց: 'g',
  '。': '.', '․': '.', '⁄': '/', '∕': '/', '−': '-', '∶': ':', 'ː': ':', '꞉': ':',
}));
const DROPPED = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Me}\u0300-\u036f]/u;

function plain(text) {
  let out = '';
  const from = [], to = [];   // where in the original each plain character starts and ends
  let at = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0), next = at + ch.length;
    let s = ch;
    if (cp > 0x7e) {
      if (DROPPED.test(ch)) { if (to.length) to[to.length - 1] = next; at = next; continue; }
      const zero = ZEROS.find((z) => cp >= z && cp <= z + 9);
      if (zero !== undefined) s = String(cp - zero);
      else if (cp < 0xe00 || cp > 0xe7f) {   // NFKC would take Thai ำ apart
        s = ch.normalize('NFKC');
        if (/\s/u.test(s)) s = ' ';
        else if (/^\p{Pd}$/u.test(s)) s = '-';
        else if (cp > 0xffff || cp < 0x3000 || cp > 0xd7ff) s = [...s].map((c) => LOOKALIKE.get(c.toLowerCase()) ?? c).join('').replace(/[\u0300-\u036f]/g, '');
        else s = LOOKALIKE.get(s) ?? s;
      }
    }
    for (let i = 0; i < s.length; i++) {
      const low = s[i].toLowerCase();
          out += low.length === 1 ? low : s[i];
      from.push(at); to.push(next);
    }
    at = next;
  }
  return { s: out, from, to };
}

/* ---------- links ---------- */
/* a name ending in one of these is a link by itself */
const TLD = new Set(`com net org info biz io co th gl ly gg app shop store site online xyz link page tv cc ai dev click top club vip live pro asia world bike bikes rent rentals travel tours bio ee
  jp cn uk de fr ru kr vn sg hk tw au nz eu ph kh example`.split(/\s+/));
/* and these only with a path after it: "ok.no problem" is a sentence with a space missing */
const TLD_WORD = new Set('me in it to no at be is my us so la am id mm ch se nl es pt gd gy'.split(' '));
/* names people also use as an account ("WhatsApp: somchai.bike") */
const TLD_NAME = new Set('bike bikes rent rentals shop store travel tours club pro live world bio vip top asia site online page link'.split(' '));
const THAI = /[\u0e00-\u0e7f]/;
const STOP = /[\s<>"'`“”‘’«»]/;

/* to the end of the link: Thai written right after it is left alone, unless the link goes on after the Thai (a place name) */
function linkEnd(s, start, hostEnd) {
  let end = hostEnd;
  while (end < s.length && !STOP.test(s[end])) end++;
  let cut = hostEnd;
  while (cut < end && !THAI.test(s[cut])) cut++;
  if (cut < end && !/[a-z0-9/=%&?]/.test(s.slice(cut, end))) end = cut;
  while (end > hostEnd && /[.,;:!?)\]}*]/.test(s[end - 1])) end--;
  return end;
}

const MAPS_START = /^(?:https?:\/\/)?(?:maps\.app\.goo\.gl\/|goo\.gl\/maps\/|maps\.google\.com(?=[/?]|$)|(?:www\.)?google\.(?:com|co\.th)\/maps(?=[/?@]|$))/i;
/** A Google Maps link by its real address, read from the text as it was typed: any odd character before the path fails. */
export function isGoogleMapsLink(raw) {
  if (typeof raw !== 'string' || !MAPS_START.test(raw) || /[\\\s]|\p{Cf}/u.test(raw)) return false;
  let u;
  try { u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`); } catch { return false; }
  if (u.username || u.password || u.port) return false;
  let rest = raw.replace(/^(?:https?:\/\/)?[^/?#]*/i, '');   // the path and what follows
  for (let i = 0; i < 3; i++) { try { rest = decodeURIComponent(rest); } catch { break; } }
  if (/:\/\/|\/\/|www\./i.test(rest)) return false;   // a second address inside it
  const path = u.pathname;   // with ../ already worked out, as a browser does
  if (u.hostname === 'maps.app.goo.gl') return /^\/[\w-]+\/?$/.test(path);
  if (u.hostname === 'goo.gl') return /^\/maps\/[\w-]+\/?$/.test(path);
  if (u.hostname === 'maps.google.com') return path === '/' || /^\/maps(\/|$)/.test(path);
  return ['google.com', 'www.google.com', 'google.co.th', 'www.google.co.th'].includes(u.hostname) && /^\/maps(\/|$)/.test(path);
}

function links(s, add) {
  let m;
  const scheme = /(?<![a-z0-9])[a-z][a-z0-9]{1,14} ?: ?[/\\]{2} ?/g;
  while ((m = scheme.exec(s))) {
    let host = scheme.lastIndex;
    while (host < s.length && !STOP.test(s[host]) && !THAI.test(s[host]) && !/[/?#\\]/.test(s[host])) host++;
    if (host === scheme.lastIndex || s[host - 1] === '.') while (host < s.length && !STOP.test(s[host]) && !/[/?#\\]/.test(s[host])) host++;
    if (host === scheme.lastIndex) continue;
    const end = linkEnd(s, m.index, host);
    add('link', m.index, end, 5);
    scheme.lastIndex = Math.max(end, scheme.lastIndex);
  }
  /* names with dots, no scheme: each run of name characters once */
  const dotted = (start, end, rank) => { add('link', start, end, rank); run.lastIndex = Math.max(run.lastIndex, end); };   // read on after it
  const run = /[a-z0-9\u00df-\u024f\u0370-\u052f._-]+/g;
  while ((m = run.exec(s))) {
    if (!m[0].includes('.')) continue;
    const lead = m[0].match(/^[._-]*/)[0].length, parts = m[0].slice(lead).split('.'), at = m.index + lead;
    const tagged = s[at - 1] === '@';
    if (tagged && /[a-z0-9._%+-] {0,3}@$/.test(s.slice(Math.max(0, at - 5), at))) continue;   // the emails' part
    const after = s[run.lastIndex] || '';
    const path = /[/\\?#]/.test(after) && /[a-z0-9@?=]/.test(s[run.lastIndex + 1] || '');
    const port = after === ':' && /\d/.test(s[run.lastIndex + 1] || '');
    if (/^www\d?$/.test(parts[0]) && parts[1]) { dotted(at, linkEnd(s, at, run.lastIndex), 4); continue; }
    if (parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && p <= 255) && (path || port)) { dotted(at, linkEnd(s, at, run.lastIndex), 4); continue; }
    let i = parts.length - 1;
    for (; i > 0; i--) {
      const last = i === parts.length - 1, p = parts[i];
      if (!parts[i - 1]) continue;
      if (TLD.has(p) || /^xn--/.test(p) || (TLD_WORD.has(p) && ((last && path) || /^(co|com|or|ac|go|net)$/.test(parts[i - 1])))) break;
    }
    if (i <= 0) continue;
    const nameEnd = at + parts.slice(0, i + 1).join('.').length, whole = nameEnd === run.lastIndex;
    const end = whole && (path || port) ? linkEnd(s, at, nameEnd) : nameEnd;
    if (tagged && end === nameEnd && TLD_NAME.has(parts[i])) continue;   // @somchai.bike is a name
    dotted(at, end, TLD_NAME.has(parts[i]) && end === nameEnd ? 1 : 4);
  }
  /* a dot written another way, and Thai names */
  for (const re of [
    /(?<![a-z0-9-])[a-z0-9-]{2,63}(?: ?[([{] ?(?:\.|dot|จุด) ?[)\]}] ?| dot | {1,2}\. {0,2}|\. {1,2})(?:com|net|org|co\.th|shop)(?![a-z0-9])(?:\/[^\s\u0e00-\u0e7f]*)?/g,
    /(?<![\u0e00-\u0e7f])[\u0e00-\u0e7f]{2,63}\.(?:com|net|org|co\.th|in\.th|shop)(?![a-z0-9])(?:\/[^\s\u0e00-\u0e7f]*)?/g,
    /* the short addresses of the apps with a space at the dot ("line .me/ti/p/abc"): only with a path no sentence has ("on line. me/my wife") */
    /(?<![a-z0-9.-])(?:(?:line|wa|t|m|fb) {0,2}\. {0,2}me\/(?=ti\/|r\/|qr\/|[@~+]|[a-z._-]*\d)|(?:lin {0,2}\. {0,2}ee|bit {0,2}\. {0,2}ly|is {0,2}\. {0,2}gd)\/)[^\s\u0e00-\u0e7f]+/g,
  ]) while ((m = re.exec(s))) add('link', m.index, m.index + m[0].length, 3);
}

/* ---------- email ---------- */
const MAILBOX = 'gmail|googlemail|hotmail|outlook|yahoo|icloud|live|proton|protonmail';
function emails(s, add) {
  const re = /@|[([{] ?(?:at|แอท) ?[)\]}]| at (?=[a-z0-9-]+(?: dot |\.))/g;
  let m;
  while ((m = re.exec(s))) {
    const left = s.slice(Math.max(0, m.index - 70), m.index).match(/[a-z0-9\u00df-\u024f._%+-]{1,64} {0,3}$/);
    if (!left) continue;
    const right = s.slice(re.lastIndex, re.lastIndex + 200);
    const spaced = m[0] !== '@' || left[0].endsWith(' ') || right[0] === ' ';
    const host = right.match(/^ {0,3}([a-z0-9\u00df-\u024f-]+(?:(?:\.| {0,2}\. {0,2}| ?[([{] ?(?:\.|dot) ?[)\]}] ?| dot )[a-z0-9-]+)+)/);
    let len = 0;
    if (host) {
      const tight = right.match(/^ {0,3}[a-z0-9\u00df-\u024f-]+(?:\.[a-z0-9-]+)+/);
      const ok = (h) => { const last = h.trim().split(/[^a-z0-9-]+/).pop(); return spaced || h !== tight?.[0] ? TLD.has(last) : /^(?:[a-z]{2,}|xn--.+)$/.test(last); };
      if (tight && ok(tight[0])) len = tight[0].length;
      else if (ok(host[0])) len = host[0].length;
    }
    if (!len) len = right.match(new RegExp(`^ {0,3}(?:${MAILBOX})(?![a-z0-9])`))?.[0].length || 0;
    if (!len || (m[0].includes('at') && m[0][0] === ' ' && !new RegExp(`^(?:${MAILBOX})`).test(right))) continue;
    const start = m.index - left[0].length, end = re.lastIndex + len;
    // name@host/path opens as a page on that host
    if (/[/?#\\]/.test(s[end] || '') && /[a-z0-9]/.test(s[end + 1] || '')) add('link', start, linkEnd(s, start, end), 5);
    else add('email', start, end, 4);
  }
}

/* ---------- accounts with an app's name ---------- */
const APP_EN = "(?:[l1|][ ._-]?i[ ._-]?n[ ._-]?e|[l1|i][!l1|i]ne|what'?s ?app|wa|ig|insta(?:gram)?|facebook|fb|messenger|telegram|tg|we ?chat|weixin|tik ?tok|twitter|viber|kakao(?: ?talk)?|zalo|snapchat|skype|discord)";
const APP_TH = '(?:ไลน์*|ไล น์|ลายน์|ไอ จี|วอท(?:ส์?)?แอ[ปพ]{1,2}|ไอจี|อินสตา(?:แกรม)?|เฟ[ซส](?:บุ๊?[กค])?|เทเลแกรม|วีแช[ทต]|ติ๊?ก ?ต[็๊]?อก|แมสเซนเจอร์|ไวเบอร์)';
const HANDLE = '(@? ?)([a-z0-9][a-z0-9._-]{1,38}[a-z0-9_])';
const JOIN = "((?: |id|ไอดี|ได้ที่|มาที่|ที่|คือ|ชื่อ|ของ|ผม|ฉัน|หนู|เรา|พี่|ร้าน|นะ|ครับ|ค่ะ|is|add|แอด|account|official|oa|[:=>()\\[\\]\"'~*-]){0,8})";
const ACCOUNT = new RegExp(`(?:(?<![a-z0-9])${APP_EN}(?=[^a-z0-9]|id)|${APP_TH})${JOIN}${HANDLE}`, 'g');
/* The same with a sign, an emoji or a new line between the app and the name ("LINE 👉 nimman99"). Any of them also ends a
   sentence ("คุยไลน์, english ok"), so only for a name of letters and digits together */
const JOIN_WORD = 'id|ไอดี|ได้ที่|มาที่|ที่|คือ|ชื่อ|ของ|ผม|ฉัน|หนู|เรา|พี่|ร้าน|นะ|ครับ|ค่ะ|is|add|แอด|account|official|oa';
const ACCOUNT_APART = new RegExp(`(?:(?<![a-z0-9])${APP_EN}(?=[^a-z0-9]|id)|${APP_TH})(?:${JOIN_WORD}|[^\\p{L}\\p{N}\\p{M}]){1,12}(?<![a-z0-9._-])([a-z][a-z0-9._-]{2,38}[a-z0-9_])`, 'gu');
const NOT_APART = /^(?:room|gate|soi|moo|exit|floor|level|zone|unit|house|hostel|terminal|highway|route|flight|top|part|step|day|week|page|type|size|vol|phase|covid|iphone|ios|android|bike|bikes|model|fazzio|giorno|monkey|ninja|versys|xsr|tmax|dio|mio|rebel|dream|gpx|ct|klx|jan|feb|mar|apr|may|jun|june|jul|july|aug|sep|sept|oct|nov|dec)[._-]?\d+[a-z]{0,2}$|^(?:[a-z]{2}\d{1,4}|[a-z]{3}\d)$/;   // the last two: a flight (cz3035), a place (bkk1)
const ACCOUNT_BEFORE = new RegExp(`(?<![a-z0-9._-])([a-z0-9][a-z0-9._-]{2,39}) ?[([] ?(?:${APP_EN}|${APP_TH}) ?[)\\]]`, 'g');
const NOT_NAMES = new Set(`the and for you your our are not yes none same here this that with only please thanks thank okay message messages chat call calls video group page pages post story card pay official account add
  text send contact whatsapp line facebook instagram messenger telegram wechat tiktok twitter viber kakao zalo skype discord insta email phone honda yamaha suzuki kawasaki vespa click wave scoopy filano fino code
  before after when from have can will tomorrow today later now available also number see soon`.split(/\s+/));
const NOT_HANDLE = /^(?:\d{1,4}[a-z]{1,5}|(?:pcx|nmax|n-max|adv|click|wave|xmax|x-max|aerox|forza|cbr|cb|crf|msx|mt|r|scoopy|lead|grand|filano|vespa|honda|yamaha)-?\d{2,4}[a-z]{0,3})$/;

/* two words joined by a sign or a missing space ("line check-in", "line ok.thanks"), and files: not names */
const SMALL_WORDS = new Set('a an as at by do go he if in is it me my no of off ok on one or out over so to up us we hi yes self full half first then see check pick drop walk follow e jpg jpeg png gif pdf doc'.split(' '));
const twoWords = (name) => name.split(/[.-]+/).some((w) => SMALL_WORDS.has(w) || NOT_NAMES.has(w));
const AMOUNT = /^\d[\d.-]*(?:am|pm|baht|thb|b|k|km|kms|cc|hr|hrs|h|day|days|min|mins|pcs)?$/;   // @1500, @10.30am: a price, a time

function accounts(s, add, shop) {
  let m;
  if (shop) for (const x of s.matchAll(/(?<![a-z0-9._%+-])@([a-z0-9][a-z0-9._-]*[a-z0-9_])/g))
    if (/[a-z0-9]{4}/.test(x[1].replace(/[._-]/g, '')) && !AMOUNT.test(x[1])) add('account', x.index, x.index + x[0].length, 2);
  while ((m = ACCOUNT.exec(s))) {
    const [all, join, at, name] = m, start = m.index + all.length - at.length - name.length;
    ACCOUNT.lastIndex = Math.max(m.index + 2, start);   // "line ig: name": the next app's name may be what was read as a name
    // letters straight after the app's name in Thai are fine (ไลน์somchai99); in English they are the rest of a word
    const named = at.includes('@') || /[:=>]|id|ไอดี/.test(join), letters = /[a-z]/.test(name), mixed = /[a-z]/.test(name) && /[\d_]/.test(name);
    if (!letters) { if (/^\d{8,15}$/.test(name) && !/^\d{4}(?:0[1-9]|1[0-2])\d\d$/.test(name)) add('account', start, start + at.length + name.length, 2); continue; }
    if (NOT_NAMES.has(name) || NOT_HANDLE.test(name)) continue;
    const thai = THAI.test(all.slice(0, all.length - at.length - name.length));
    const signed = /[a-z0-9][.-][a-z0-9]/.test(name), words = signed && !named && !mixed && twoWords(name);
    if (named || mixed || (thai && name.length >= 4 && !(words && name.includes('-'))) || (signed && !words && /[a-z]{3}/.test(name))) add('account', start, start + at.length + name.length, 2);
  }
  for (const x of s.matchAll(ACCOUNT_APART)) {
    const name = x[1];
    if (/\d/.test(name) && /[a-z]{2}/.test(name) && !NOT_HANDLE.test(name) && !NOT_APART.test(name) && !twoWords(name)) add('account', x.index + x[0].length - name.length, x.index + x[0].length, 2);
  }
  while ((m = ACCOUNT_BEFORE.exec(s))) if (/[a-z]/.test(m[1]) && /[\d_]/.test(m[1]) && !NOT_HANDLE.test(m[1])) add('account', m.index, m.index + m[1].length, 2);
}

/* ---------- phone numbers ---------- */
/* How many digits a number has with its country code; other countries take the longest run up to 13 */
const LENGTHS = { 1: [11], 7: [11], 31: [11], 32: [11], 33: [11], 34: [11], 39: [12, 11], 41: [11], 44: [12], 45: [10], 46: [11], 47: [10], 49: [13, 12], 60: [12, 11], 61: [11], 62: [13, 12, 11], 63: [12],
  64: [12, 11, 10], 65: [10], 81: [12, 11], 82: [12, 11], 84: [11], 86: [13], 91: [12], 95: [12, 11, 10], 852: [11], 853: [11], 855: [12, 11], 856: [13, 12], 886: [12], 971: [12], 972: [12] };
const lengthsOf = (d) => LENGTHS[d.slice(0, 3)] || LENGTHS[d.slice(0, 2)] || LENGTHS[d[0]];
const THAI_NUMBER = /^0(?:[689]\d{8}|[2-57]\d{7})$/;
const THAI_ABROAD = /^660?(?:[689]\d{8}|[2-57]\d{7})$/;

const DAY = '(?:0?[1-9]|[12]\\d|3[01])', MONTH = '(?:0?[1-9]|1[0-2])', YEAR = '(?:20[23]\\d|25[67]\\d)', YY = '(?:2[4-9]|6[7-9]|7[0-3])', HOUR = '(?:[01]?\\d|2[0-4])';
const CLEAR = '(?<!\\d)(?<!\\d[-./:])', END = '(?![-./:]?\\d)';
const NOT_PHONE = [
  `${CLEAR}[1-9]\\d{3}\\.\\d{3}\\.\\d{3}${END}`,                                    // booking number (lib/pricing.js newRef: never starts with 0)
  `(?<!\\d)(?<!\\d[./:])${DAY}([-./ ])${MONTH}\\1(?:${YEAR}|${YY}(?<! \\d\\d))(?![./:]?\\d)`,   // 25/12/2026, 28-12-2569, 25-12-26
  `(?<!\\d)(?<!\\d[./:])${YEAR}([-./])${MONTH}\\1${DAY}(?![./:]?\\d)`,               // 2026-12-25
  `(?<!\\d)(?<!\\d[./:])${DAY}/${MONTH}(?![./:]?\\d)`,                               // 25/12
  `(?<!\\d)(?<!\\d[./:])${HOUR}:[0-5]\\d(?![.:/]?\\d)`,                              // 09:00, 09:00-18:00
  `${CLEAR}${HOUR}\\.[0-5]\\d ?- ?${HOUR}\\.[0-5]\\d${END}`,                         // 09.00-18.00
  `${CLEAR}${HOUR}\\.(?:00|15|30|45)${END}`,                                         // 10.30
].map((x) => new RegExp(x, 'g'));
const DATE_WORD = new RegExp(`^(?:${DAY}[-./]${MONTH}|${HOUR}[.:][0-5]\\d)$`);
const BETWEEN = /^[^\p{L}\p{N}\p{M}\p{Sc}%+]{1,6}$/u;
/* a plus, or a long row of one sign, between the parts ("081+234+5678", "081........234"): joined only to make a whole Thai
   number, as sums and lists have them too */
const BETWEEN_FAR = /^ {0,2}(?:\+|([-._*~=•·])\1{0,14}) {0,2}$/;
const CALL = /(?:โทร(?:ศัพท์)?(?:มา|หา)?(?:ได้)?(?:ที่)?|เบอร์(?:โทร)?(?:ศัพท์)?(?:ผม|ร้าน|ฉัน)?(?:คือ)?|มือถือ|(?<![a-z])(?:tel|phone|mobile|call(?: me| us)?(?: at| on)?|whatsapp|wa|viber|line)|ไลน์)[^\p{L}\p{N}]{0,4}$/u;
const price = (g) => /^[1-9]\d{0,4}0$/.test(g);

function phones(s, add) {
  /* o and l typed for 0 and 1, beside a digit and not part of a word */
  const d = s.replace(/(?<![a-z])[ol|i](?=\d)|(?<=\d)[ol|i](?![a-z])|(?<![a-z])o(?=[ -]\d)/g, (c) => (c === 'o' ? '0' : '1'));
  const plainText = new Uint8Array(d.length);
  let m;
  for (const re of NOT_PHONE) { re.lastIndex = 0; while ((m = re.exec(d))) plainText.fill(1, m.index, m.index + m[0].length); }
  const groups = [...d.matchAll(/\d+/g)].map((x) => ({ d: x[0], start: x.index, end: x.index + x[0].length, off: plainText[x.index] === 1 }));
  const joined = groups.map((g, i) => { const n = groups[i + 1]; if (!n || g.off || n.off) return '';
    const gap = d.slice(g.end, n.start); return BETWEEN.test(gap) ? 'near' : BETWEEN_FAR.test(gap) ? 'far' : ''; });

  for (let i = 0; i < groups.length; i++) {
    const first = groups[i];
    if (first.off) continue;
    /* two or more numbers with nothing between them */
    if (first.d.length >= 20 && /^(?:0[689]\d{8}){2,}$/.test(first.d)) { add('phone', first.start, first.end, 3); continue; }
    const before = d.slice(Math.max(0, first.start - 24), first.start);
    const plus = /\+ ?\(? ?$/.exec(before), called = CALL.test(before);
    let digits = '', best = -1, longest = -1, far = false;
    const abroad = plus || (/^00[1-9]?/.test(first.d) && first.d !== '000');
    for (let j = i; j < groups.length; j++) {
      digits += groups[j].d;
      if (digits.length > 17) break;
      const own = digits.length < 9 ? null : groups.slice(i, j + 1).map((g) => g.d);   // no number is shorter
      if (own && !notNumber(own, first, groups[j])) {
        if (THAI_NUMBER.test(digits)) { best = j; break; }
        if (far) { if (!joined[j]) break; continue; }
        if ((THAI_ABROAD.test(digits) && (plus || called || digits.length > 10 || own[0] === '66'))) { best = j; break; }
        if (abroad) {
          const n = plus ? digits : digits.slice(2);
          const known = lengthsOf(n);
          if (/^660?[2-9]/.test(n)) { if (THAI_ABROAD.test(n)) { best = j; break; } }
          else if (known) { if (known.includes(n.length)) best = j; }
          else if (plus && n[0] !== '0' && n.length >= 9 && n.length <= 13) longest = j;
        } else if (called && digits.length >= 9 && digits.length <= 13 && best < 0) longest = j;
      }
      if (!joined[j]) break;
      far ||= joined[j] === 'far';
    }
    if (best < 0) best = longest;
    if (best < 0) continue;
    const end = groups[best].end;
    let start = first.start - (plus ? plus[0].length : 0);
    if (!plus && d[start - 1] === '(' && /^[^(]*\)/.test(d.slice(start, end))) start--;
    add('phone', start, end, 3);
    i = best;
  }

  /* a row of prices, days, dates or times that happens to have as many digits as a phone number */
  function notNumber(own, a, z) {
    if (own.length < 3) return false;
    if (own.slice(1).every(price) && (price(own[0]) || own[0] === '0' || own[0] === '66' || !own[0].startsWith('0'))) return true;
    if (own.every((g, k) => (g.length === 2 || (k && k === own.length - 1)) && +g <= 31 && (!k || +g > +own[k - 1]))) return true;
    let from = a.start, to = z.end;
    while (from > 0 && a.start - from < 12 && !/\s/.test(d[from - 1])) from--;
    while (to < d.length && to - z.end < 12 && !/\s/.test(d[to])) to++;
    const words = d.slice(from, to).split(/[\s,]+/).filter((w) => /\d/.test(w));
    return words.length > 1 && words.every((w) => DATE_WORD.test(w.replace(/^[^\d]+|[^\d]+$/g, '')));
  }
}

/* ---------- what the rest of the server calls ---------- */
/** Every contact in the text: [{ kind, start, end, text, maps? }], places in the original string. maps: a real Google Maps link. */
export function findContacts(text, { sender = 'guest' } = {}) {
  if (!SENDERS.includes(sender)) throw new TypeError(`findContacts: sender is ${SENDERS.join(' or ')}`);
  if (typeof text !== 'string' || !text) return [];
  const { s, from, to } = plain(text), all = [];
  const add = (kind, start, end, rank) => { if (end > start) all.push({ kind, start: from[start], end: to[end - 1], rank }); };
  links(s, add); emails(s, add); accounts(s, add, sender === 'shop'); phones(s, add);
  all.sort((a, b) => a.start - b.start || b.rank - a.rank || b.end - a.end);
  const found = [];
  for (const x of all) {
    const last = found.at(-1);
    if (!last || x.start >= last.end) { found.push({ ...x }); continue; }
    // two readings of the same place: hidden as one, by the surer of the two
    last.end = Math.max(last.end, x.end);
    if (x.rank > last.rank) { last.kind = x.kind; last.rank = x.rank; }
  }
  return found.map(({ kind, start, end }) => {
    const raw = text.slice(start, end);
    if (kind !== 'link') return { kind, start, end, text: raw };
    // Thai glued to the name of the site makes it another site; after the path has begun it is only the sentence going on
    const glued = !/^(?:https?:\/\/)?[^/?#]*[/?#]/i.test(raw) && /^[^\s.,;:!?)\]}*"'”’]/.test(text.slice(end));
    return { kind, start, end, text: raw, maps: !glued && isGoogleMapsLink(raw) };
  });
}

/* one word, by itself or with a name written on to it ("ไลน์สมชาย", "line-somchai"). Two letters and a hyphen begin real names (Wa-Ling),
   and so do the first letters of ไลน์ (ไลนา) */
const APP_WORD = new RegExp(`^(?:${APP_EN}|${APP_TH})$`), APP_JOINED = new RegExp(`^(?:${APP_TH}(?=[ก-ฮเ-ไa-z0-9])|${APP_EN}[^a-z0-9\\u0e00-\\u0e7f'’](?=.))`), SHORT_JOINED = /^[a-z]{2}-/;
/** is this word the name of a chat app? 'is', 'joined' (something is written on to it), or '' */
export function appIn(word) {
  const { s } = plain(String(word ?? ''));
  return APP_WORD.test(s) ? 'is' : APP_JOINED.test(s) && !SHORT_JOINED.test(s) ? 'joined' : '';
}

/** The text with contacts replaced. words: { contact, link }, already in the reader's language: contact stands for everything
    hidden before paying, link for a link hidden after it. Throws on an unknown mode or sender, or missing words rather than let a contact through. */
export function maskContacts(text, { mode, words, sender } = {}) {
  if (!MODES.includes(mode)) throw new TypeError(`maskContacts: mode is ${MODES.join(' or ')}`);
  const word = mode === 'before' ? words?.contact : words?.link;
  if (typeof word !== 'string' || !word) throw new TypeError(`maskContacts: words.${mode === 'before' ? 'contact' : 'link'} is missing`);
  if (typeof text !== 'string') return { text, found: [] };
  const found = findContacts(text, { sender }).filter((x) => mode === 'before' || (x.kind === 'link' && !x.maps));
  let out = '', at = 0;
  for (const x of found) { out += text.slice(at, x.start) + word; at = x.end; }
  return { text: out + text.slice(at), found };
}

/** What a shop types about itself (its description, a caption, a reply): which kinds to take out before it can be saved. */
export function checkShopText(text) {
  const found = findContacts(text, { sender: 'shop' });
  return { ok: !found.length, kinds: KINDS.filter((k) => found.some((x) => x.kind === k)), found };
}
